import { execFileSync } from 'node:child_process'

/**
 * Credenciales del stack LOCAL de Supabase (Docker, `npx supabase start`).
 *
 * Nunca lee `.env`: ese archivo apunta al proyecto hosteado (real y
 * persistente — ver bootstrap-all.mjs, que por diseño rechaza una
 * `SUPABASE_DATABASE_URL` en localhost). Este E2E sigue el mismo patrón que
 * `scripts/e2e-mercado-pago.mjs`: resuelve el proyecto local por su cuenta y
 * no toca la base hosteada en ningún punto.
 */
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

/** true sólo para una URL de esta máquina (el stack de Docker). */
export function isLocalUrl(value) {
  try {
    return LOCAL_HOSTS.has(new URL(value).hostname)
  } catch {
    return false
  }
}

/**
 * `SUPABASE_WORKDIR` apunta a otra copia de `supabase/` (otro project_id y
 * otros puertos): así una sesión levanta su propio stack sin pisar el que
 * está usando otra. Sin la variable, el `supabase/` del repo, como siempre.
 */
export function supabaseStatusArgs(workdir = process.env.SUPABASE_WORKDIR) {
  const args = ['supabase', 'status', '-o', 'json']
  if (workdir?.trim()) args.push('--workdir', workdir.trim())
  return args
}

export function resolveLocalSupabase() {
  const raw = execFileSync('npx', supabaseStatusArgs(), {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  const status = JSON.parse(raw.slice(raw.indexOf('{')))
  if (!status.API_URL || !status.SERVICE_ROLE_KEY) {
    throw new Error(
      'Supabase local no está corriendo. Corré `npx supabase start` antes de los tests E2E.',
    )
  }
  // Freno explícito: nada de lo que arma este módulo puede salir de la máquina.
  for (const value of [status.API_URL, status.DB_URL].filter(Boolean)) {
    if (!isLocalUrl(value)) {
      throw new Error(`El stack resuelto no es local (${new URL(value).hostname}): se corta acá.`)
    }
  }
  return {
    url: status.API_URL,
    serviceRoleKey: status.SERVICE_ROLE_KEY,
    anonKey: status.ANON_KEY ?? status.PUBLISHABLE_KEY ?? '',
    databaseUrl: status.DB_URL,
  }
}

/**
 * Prisma del E2E vive en el schema `plu_prisma` del Postgres local de
 * Supabase. El server fuerza ese schema al arrancar
 * (`buildRuntimeDatabaseUrl`); las tablas de entradas siguen en `public`.
 */
export const PRISMA_E2E_SCHEMA = 'plu_prisma'

export function localPrismaDatabaseUrl(status = resolveLocalSupabase()) {
  if (!status.databaseUrl) {
    throw new Error('Supabase local no expone DB_URL. ¿Está corriendo `npx supabase start`?')
  }
  const url = new URL(status.databaseUrl)
  url.searchParams.set('schema', PRISMA_E2E_SCHEMA)
  return url.toString()
}

/** Organización de QA que ya usan los demás scripts E2E del repo. */
export const ORG_ID = '00000000-0000-4000-8000-000000000001'

/**
 * Siembra un ingreso histórico (otro día) directo en el Postgres LOCAL.
 *
 * Desde 20280103100000 `service_role` no puede insertar en `check_ins`: todo
 * ingreso pasa por las RPC con sus reglas (invariante I-8 del motor). Un
 * ingreso "de ayer" no lo crea ningún flujo legítimo, así que el e2e lo
 * escribe con el usuario dueño de la tabla del stack local, nunca con la API.
 * Sólo acepta una URL de localhost: no puede apuntar a la base hosteada.
 */
export async function seedHistoricalCheckIn({
  eventId,
  organizationId,
  ticketId,
  gate,
  accessWindowKey,
  scannedAt = null,
}) {
  const { databaseUrl } = resolveLocalSupabase()
  const host = databaseUrl ? new URL(databaseUrl).hostname : ''
  if (!['127.0.0.1', 'localhost'].includes(host)) {
    throw new Error('seedHistoricalCheckIn sólo escribe en el Postgres local de Supabase.')
  }
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } })
  try {
    await prisma.$executeRaw`
      insert into public.check_ins
        (event_id, organization_id, attendee_kind, ticket_id, gate, access_window_key, scanned_at)
      values
        (${eventId}::uuid, ${organizationId}::uuid, 'spectator', ${ticketId}::uuid, ${gate},
         ${accessWindowKey}, coalesce(${scannedAt}::timestamptz, now()))`
  } finally {
    await prisma.$disconnect()
  }
}
