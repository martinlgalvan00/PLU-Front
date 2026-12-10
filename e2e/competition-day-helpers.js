import { createHash, randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { hashPassword } from '../server/services/passwordService.js'
import { deleteEventsByIds } from './fixture-cleanup.js'
import { LOCAL_WEB_URL } from './local-env.js'
import { ORG_ID, resolveLocalSupabase } from './local-supabase.js'
import {
  IDENTIFIED,
  assertScanResult,
  loginSecurityGate,
  openSecurityGate,
  scanCredential,
  ticketCredentialScanValue,
} from './security-gate-helpers.js'
import { GATE_PASSWORD, createPrisma } from './staff-fixture.js'

/**
 * Ensayo del día de la competencia: cada spec arma SU evento (jornada de hoy,
 * dos puestos de puerta general en la misma zona, uno de entrada en calor) para
 * que los contadores del tablero se puedan comparar con números exactos, sin
 * lo que dejan las demás specs en el evento compartido de global-setup.
 *
 * Los prefijos `e2e-` (evento, zona) y `e2e-gate-` (cuentas) son los que ya
 * barren global-setup y global-teardown: una corrida que aborta no deja nada.
 */

export const STATION_RESULT = '.station-result'
export const STATION_SYNC = '.checkin-app__station-sync'
export const STATION_ROUTE = '**/api/tickets/checkin/station'

export function adminClient() {
  const supabase = resolveLocalSupabase()
  return createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export function argentinaDate(offsetDays = 0) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(new Date())
  const [year, month, day] = today.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + offsetDays)).toISOString().slice(0, 10)
}

function must({ data, error }, label) {
  if (error) throw new Error(`${label}: ${error.message}`)
  return data
}

/**
 * Evento de competencia con la jornada de HOY, público general y entrenador
 * (Espectador + ENTRENADOR), y su equipo de puerta en Prisma.
 */
export async function seedCompetitionDay(admin, { label }) {
  const run = randomUUID().slice(0, 8)
  const slug = `e2e-dia-${label}-${run}`
  const title = `E2E Día de competencia ${run}`
  const event = must(
    await admin
      .from('events')
      .insert({
        organization_id: ORG_ID,
        slug,
        title,
        venue: 'QA Gym',
        location: 'CABA',
        price: 15000,
        currency: 'ARS',
        status: 'cupos_limitados',
        published: true,
        // Como global-setup: la venta no depende de la fecha del evento, y la
        // puerta habilita por la jornada (`event_days`), que es hoy.
        starts_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        ends_at: new Date(Date.now() + 31 * 86_400_000).toISOString(),
        rules: { ticketsEnabled: true },
      })
      .select('id, slug')
      .single(),
    'evento',
  )
  const day = must(
    await admin
      .from('event_days')
      .insert({ event_id: event.id, day_index: 0, label: 'Jornada E2E', date: argentinaDate(0) })
      .select('id')
      .single(),
    'jornada',
  )
  const types = must(
    await admin
      .from('ticket_types')
      .insert([
        { event_id: event.id, name: 'Público general', price: 15000, sort_order: 1, active: true },
        { event_id: event.id, name: 'Entrenadores', price: 10000, sort_order: 2, active: true },
      ])
      .select('id, name'),
    'tipos',
  )
  const generalTypeId = types.find((type) => type.name === 'Público general').id
  const coachTypeId = types.find((type) => type.name === 'Entrenadores').id
  must(
    await admin
      .from('ticket_type_days')
      .insert(types.map((type) => ({ ticket_type_id: type.id, event_day_id: day.id })))
      .select('ticket_type_id'),
    'jornadas de los tipos',
  )
  must(
    await admin.rpc('staff_merge_ticket_type_credentials', {
      p_event_slug: slug,
      p_credentials: [
        {
          ticketTypeId: generalTypeId,
          credentials: [{ label: 'Entrada general', zoneScopes: ['gate_tickets'] }],
        },
        {
          ticketTypeId: coachTypeId,
          credentials: [
            { label: 'Espectador', zoneScopes: ['gate_tickets'] },
            { label: 'ENTRENADOR', zoneScopes: ['athletes_coaches'] },
          ],
        },
      ],
    }),
    'credenciales',
  )

  const staff = await seedDoorTeam({ run, eventId: event.id, eventSlug: slug })
  return { run, eventId: event.id, eventSlug: slug, eventTitle: title, dayId: day.id, generalTypeId, coachTypeId, ...staff }
}

/** Dos cuentas en la misma puerta general (dos teléfonos) y una en el calor. */
async function seedDoorTeam({ run, eventId, eventSlug }) {
  const prisma = createPrisma()
  try {
    const role = await prisma.accessRole.findUnique({ where: { key: 'seguridad_plu_arg' } })
    if (!role) throw new Error('Falta AccessRole seguridad_plu_arg en el schema plu_prisma.')
    const passwordHash = await hashPassword(GATE_PASSWORD)
    const gateZone = await prisma.eventSecurityZone.create({
      data: { eventId, eventSlug, name: 'Puerta principal', scope: 'gate_tickets', sortOrder: 0 },
    })
    const warmupZone = await prisma.eventSecurityZone.create({
      data: { eventId, eventSlug, name: 'Entrada en calor', scope: 'athletes_coaches', sortOrder: 1 },
    })
    const accounts = [
      { key: 'gateA', email: `e2e-gate-dia-a-${run}@pluarg.test`, zone: gateZone, name: 'Puesto A' },
      { key: 'gateB', email: `e2e-gate-dia-b-${run}@pluarg.test`, zone: gateZone, name: 'Puesto B' },
      { key: 'warmup', email: `e2e-gate-dia-calor-${run}@pluarg.test`, zone: warmupZone, name: 'Calor' },
    ]
    const result = { gateZoneName: gateZone.name, warmupZoneName: warmupZone.name, password: GATE_PASSWORD }
    for (const account of accounts) {
      const user = await prisma.user.create({
        data: {
          email: account.email,
          passwordHash,
          role: 'seguridad_plu_arg',
          status: 'active',
          mustChangePassword: false,
          eventId,
          eventSlug,
          accessRoleId: role.id,
          securityZoneId: account.zone.id,
          profile: { create: { firstName: 'E2E', lastName: account.name, displayName: `E2E ${account.name}` } },
        },
      })
      result[`${account.key}Email`] = account.email
      result[`${account.key}UserId`] = user.id
    }
    return result
  } finally {
    await prisma.$disconnect()
  }
}

export async function cleanupCompetitionDay(admin, day) {
  if (!day) return
  await admin.from('checkin_scan_events').delete().eq('event_id', day.eventId)
  await deleteEventsByIds(admin, [day.eventId])
  const prisma = createPrisma()
  try {
    await prisma.user.deleteMany({ where: { email: { in: [day.gateAEmail, day.gateBEmail, day.warmupEmail] } } })
    await prisma.eventSecurityZone.deleteMany({ where: { eventSlug: day.eventSlug } })
  } finally {
    await prisma.$disconnect()
  }
}

/** DNI de 8 dígitos que no choca entre corridas ni dentro de una ráfaga. */
let dniSequence = 0
export function uniqueDni(prefix = '4') {
  dniSequence += 1
  const tail = `${Date.now() % 100_000}${dniSequence}`.slice(-7)
  return `${prefix}${tail.padStart(7, '0')}`
}

/** Compra por la misma RPC que el sitio y la marca paga (el pago no es lo que se ensaya). */
export async function buyPaidTicket(admin, day, { fullName, ticketTypeId = day.generalTypeId }) {
  const dni = uniqueDni()
  const idempotencyKey = `e2e-dia-${randomUUID()}`
  const order = must(
    await admin.rpc('create_ticket_order_v2', {
      p_event_slug: day.eventSlug,
      p_attendees: [{ fullName, dni, ticketTypeId }],
      p_buyer: { name: fullName, email: `${dni}@e2e.test`, provider: 'mercado_pago' },
      p_idempotency_key: idempotencyKey,
      p_access_token_hash: createHash('sha256').update(idempotencyKey).digest('hex'),
    }),
    `compra de ${fullName}`,
  )
  const orderId = order.order.id
  must(await admin.from('ticket_orders').update({ status: 'aprobado' }).eq('id', orderId).select('id'), 'orden paga')
  must(await admin.from('tickets').update({ status: 'pagada' }).eq('order_id', orderId).select('id'), 'entradas pagas')
  const credentials = must(
    await admin
      .from('tickets')
      .select('id, qr_token, gate_code, credential_label, attendee_name')
      .eq('order_id', orderId)
      .order('is_primary_credential', { ascending: false }),
    'credenciales emitidas',
  )
  return { fullName, credentials, primary: credentials[0] }
}

export async function checkInCounts(admin, ticketIds) {
  const rows = must(
    await admin.from('check_ins').select('ticket_id').in('ticket_id', ticketIds),
    'ingresos',
  )
  const counts = Object.fromEntries(ticketIds.map((id) => [id, 0]))
  for (const row of rows) counts[row.ticket_id] += 1
  return counts
}

export async function scanEvents(admin, eventId) {
  return must(
    await admin
      .from('checkin_scan_events')
      .select('ticket_id, outcome, offline, device_id, actor_label, error_code')
      .eq('event_id', eventId),
    'escaneos',
  )
}

export function scanValue(day, ticket) {
  return ticketCredentialScanValue(ticket.qr_token, day.eventSlug)
}

/** Abre un puesto con su cuenta y espera la lista del evento en el teléfono. */
export async function openStation(page, day, email) {
  const listed = page.waitForResponse(
    (response) => response.url().includes('/allowlist') && response.status() === 200,
    { timeout: 30_000 },
  )
  await openSecurityGate(page, day.eventSlug)
  await loginSecurityGate(page, { email, password: day.password })
  await listed
}

/** Identifica a la persona ("Cotejá y confirmá") sin registrar todavía el ingreso. */
export async function identify(page, day, ticket, name) {
  await scanCredential(page, scanValue(day, ticket))
  await assertScanResult(page, { outcome: IDENTIFIED, name })
}

export function confirmButton(page) {
  return page.locator('.station-confirm').getByRole('button', { name: /confirmar ingreso/i })
}

/**
 * Corta la red del teléfono y espera a que el puesto diga que valida con su
 * lista (mismo patrón que security-gate-offline.spec.js).
 */
export async function goOffline(page, context) {
  await expect(async () => {
    await context.setOffline(false)
    await context.setOffline(true)
    await expect(page.locator(STATION_SYNC)).toContainText(/sin señal · validando con la lista/i, {
      timeout: 3_000,
    })
  }).toPass({ timeout: 20_000 })
}

/**
 * Tablero del operativo por la API real, con la cuenta admin de global-setup.
 * Va por el proxy de Vite, como el panel.
 */
export async function readCommandCenter(playwright, fixture, eventSlug) {
  const api = await playwright.request.newContext({
    baseURL: LOCAL_WEB_URL,
    extraHTTPHeaders: { Origin: LOCAL_WEB_URL, 'X-PLU-Request': 'browser' },
  })
  try {
    const login = await api.post('/api/auth/login', {
      data: { email: fixture.adminEmail, password: fixture.adminPassword },
    })
    expect(login.status(), 'login admin para el tablero').toBe(200)
    const response = await api.get(`/api/tickets/checkin/command-center/${eventSlug}`)
    expect(response.status(), 'tablero del operativo').toBe(200)
    return await response.json()
  } finally {
    await api.dispose()
  }
}

/** Revoca las sesiones de una cuenta, como el coordinador que la da de baja. */
export async function revokeSessions(userId) {
  const prisma = createPrisma()
  try {
    await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })
  } finally {
    await prisma.$disconnect()
  }
}
