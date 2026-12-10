import { fetchSupabaseEventsByIds, securityEventClosesAt } from '../services/securityEventService.js'

/**
 * securityUserLifecycleJob.js — PLU ARG
 *
 * Ciclo de vida automático de las cuentas seguridad_plu_arg (personal de
 * puerta que escanea QR). Se crean con contraseña temporal + credencial de
 * puerta atadas a un evento de Supabase (User.eventId), y hasta ahora la baja
 * era 100% manual (POST /auth/security-users/deactivate-all). Este job cierra
 * el ciclo en dos fases, sin acción del admin:
 *
 *   Fase 1 — desactivar: el barrido da de baja al equipo después de la última
 *     jornada. Login y escáner chequean el mismo corte en cada solicitud.
 *   Fase 2 — purgar: pasada la gracia desde el cierre, las cuentas
 *     se borran definitivamente. prisma.user.delete es seguro para estas
 *     cuentas — las relaciones que podrían bloquearlo son Cascade o SetNull, y
 *     el historial de escaneos vive en Supabase check_ins (scanned_by_id ->
 *     auth.users, on delete set null), así que se conserva.
 *
 * Por qué un job de Express y no pg_cron: las cuentas viven en Prisma
 * (schema plu_prisma) y los eventos en Supabase (schema public). Solo el server
 * tiene ambos clientes.
 */

const SECURITY_ROLE = 'seguridad_plu_arg'
const DEFAULT_INTERVAL_MS = 60 * 60 * 1000 // 1 h
const DEFAULT_GRACE_MS = 24 * 60 * 60 * 1000 // 24 h
const MIN_INTERVAL_MS = 60_000

/**
 * Lógica pura de clasificación (sin I/O, testeable). Dado el padrón de cuentas
 * de seguridad, los eventos leídos de Supabase y el reloj, decide qué eventos
 * hay que desactivar y cuáles purgar.
 *
 * - Evento en curso (antes del cierre de la última jornada): sin cambios.
 * - Evento terminado, dentro de la gracia: desactivar sus cuentas activas.
 * - Evento terminado + gracia cumplida: purgar todas sus cuentas.
 * - Evento ausente del Map (consultado pero no volvió = borrado de Supabase,
 *   NO lectura fallida): huérfano -> desactivar ya. Purgar recién cuando
 *   todas sus cuentas llevan la gracia desactivadas (`updatedAt` de la baja):
 *   un evento que no volvió por un error de lectura o de configuración no
 *   borra el equipo en una sola corrida (auditoría 10/12). La baja se revierte
 *   reactivando; el borrado no.
 *
 * @param {{ users: Array<{ eventId: string | null, status: string, updatedAt?: Date | string | null }>, eventsById: Map<string, { endsAt: string | null }>, now: Date, graceMs: number }} params
 * @returns {{ disableEventIds: string[], purgeEventIds: string[] }}
 */
export function classifySecurityUsers({ users, eventsById, now, graceMs }) {
  const eventIds = new Set(users.map((user) => user.eventId).filter(Boolean))
  const disableEventIds = []
  const purgeEventIds = []
  const nowMs = now.getTime()

  for (const eventId of eventIds) {
    const event = eventsById.get(eventId)

    // Huérfano: el evento ya no existe en Supabase -> desactivar ya; purgar
    // cuando todas sus cuentas cumplieron la gracia desactivadas.
    if (!event) {
      disableEventIds.push(eventId)
      const accounts = users.filter((user) => user.eventId === eventId)
      const settled = accounts.every((user) => {
        const since = user.updatedAt ? new Date(user.updatedAt).getTime() : Number.NaN
        return user.status !== 'active' && Number.isFinite(since) && nowMs >= since + graceMs
      })
      if (settled) purgeEventIds.push(eventId)
      continue
    }

    const closesAt = securityEventClosesAt(event)?.getTime()
    if (closesAt == null || closesAt > nowMs) continue

    disableEventIds.push(eventId)
    if (nowMs >= closesAt + graceMs) purgeEventIds.push(eventId)
  }

  return { disableEventIds, purgeEventIds }
}

export async function runSecurityUserLifecycleJob({
  prisma,
  client,
  env = process.env,
  now = new Date(),
} = {}) {
  if (!prisma || !client) {
    throw new Error('Prisma y Supabase son obligatorios para el ciclo de vida de seguridad.')
  }
  const graceMs = Number(env.SECURITY_USER_PURGE_GRACE_MS) || DEFAULT_GRACE_MS
  const users = await prisma.user.findMany({
    where: { role: SECURITY_ROLE },
    select: { id: true, eventId: true, status: true, updatedAt: true },
  })
  const eventIds = users.map((user) => user.eventId).filter(Boolean)
  if (eventIds.length === 0) {
    return { disabled: 0, purged: 0, orphanGrants: await purgeOrphanEventGrants({ prisma, client }) }
  }

  // Si esta lectura falla, fetchSupabaseEventsByIds tira -> el caller aborta la
  // corrida y no se toca ninguna cuenta (nunca borrar sobre lectura fallida).
  const eventsById = await fetchSupabaseEventsByIds(client, eventIds)
  // Ningún evento de ninguna cuenta: lo más probable es una lectura contra
  // otro proyecto o sin permisos, no que se hayan borrado todos. No se toca
  // ninguna cuenta: dar de baja a todo el equipo la víspera de un torneo por
  // un error de configuración es peor que esperar a la próxima corrida.
  if (eventsById.size === 0) {
    console.warn('security-user-lifecycle-job: la lectura no devolvió ningún evento; no se toca ninguna cuenta.')
    return { disabled: 0, purged: 0, skipped: 'no_events_found', orphanGrants: 0 }
  }
  const { disableEventIds, purgeEventIds } = classifySecurityUsers({
    users,
    eventsById,
    now,
    graceMs,
  })

  let disabled = 0
  let purged = 0

  if (disableEventIds.length) {
    const result = await prisma.user.updateMany({
      where: { role: SECURITY_ROLE, eventId: { in: disableEventIds }, status: 'active' },
      data: {
        status: 'disabled',
        securityAccessCode: null,
        securityAccessExpiresAt: null,
        securityAccessVersion: { increment: 1 },
      },
    })
    disabled = result.count
  }

  if (purgeEventIds.length) {
    const result = await prisma.user.deleteMany({
      where: { role: SECURITY_ROLE, eventId: { in: purgeEventIds } },
    })
    purged = result.count
  }

  // La fase 1 corta acceso apoyándose en que `readSession` relee `users.status`
  // en cada request. Desde que esa lectura tiene caché en memoria
  // (server/lib/sessionCache.js), un `updateMany` masivo como el de arriba no
  // alcanza: la sesión ya resuelta seguiría entrando hasta que venciera su TTL.
  //
  return { disabled, purged, orphanGrants: await purgeOrphanEventGrants({ prisma, client }) }
}

/**
 * Asignaciones de organizador cuyo evento ya no existe en Supabase. La baja de
 * un evento las borra desde 12/2026; las de bajas anteriores quedaron, y como
 * varias rutas por evento comparan solo el slug, un evento nuevo con el mismo
 * slug le quedaba abierto al organizador del borrado. Misma regla que arriba:
 * si la lectura de eventos falla, tira y no se borra nada.
 */
export async function purgeOrphanEventGrants({ prisma, client }) {
  if (typeof prisma.userEventAccess?.findMany !== 'function') return 0
  const grants = await prisma.userEventAccess.findMany({ select: { eventId: true } })
  const grantEventIds = [...new Set(grants.map((grant) => grant.eventId).filter(Boolean))]
  if (grantEventIds.length === 0) return 0
  const existing = await fetchSupabaseEventsByIds(client, grantEventIds)
  const orphanIds = grantEventIds.filter((eventId) => !existing.has(eventId))
  if (orphanIds.length === 0) return 0
  const result = await prisma.userEventAccess.deleteMany({ where: { eventId: { in: orphanIds } } })
  return result.count
}

export function startSecurityUserLifecycleJob({ prisma, client, env = process.env } = {}) {
  if (!prisma || !client || env.SECURITY_USER_LIFECYCLE_JOB_ENABLED === 'false') return null

  let running = false
  const run = async () => {
    if (running) return
    running = true
    try {
      const { disabled, purged } = await runSecurityUserLifecycleJob({ prisma, client, env })
      if (disabled || purged) {
        console.info(`security-user-lifecycle-job: disabled=${disabled} purged=${purged}`)
      }
    } catch (error) {
      console.error('security-user-lifecycle-job:', error)
    } finally {
      running = false
    }
  }

  void run()
  const intervalMs = Math.max(
    MIN_INTERVAL_MS,
    Number(env.SECURITY_USER_LIFECYCLE_JOB_INTERVAL_MS) || DEFAULT_INTERVAL_MS,
  )
  const timer = setInterval(run, intervalMs)
  timer.unref()
  return timer
}
