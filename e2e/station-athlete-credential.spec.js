import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { hashPassword } from '../server/services/passwordService.js'
import { buildCredentialUrl } from '../src/lib/credentialQr.js'
import { resolveLocalSupabase } from './local-supabase.js'
import { createPrisma } from './staff-fixture.js'
import {
  IDENTIFIED,
  assertMarkEntryHidden,
  assertScanResult,
  loginSecurityGate,
  markGateEntry,
  openSecurityGate,
  scanCredential,
} from './security-gate-helpers.js'

/**
 * La credencial de ATLETA en el puesto real, contra la base local: lo que van
 * a usar la puerta y la entrada en calor el día del torneo. Hasta ahora solo
 * estaban la RPC (supabase/tests/competitor_coach_warmup_flow.sql) y la ruta
 * con la base simulada; esto lo recorre de punta a punta (QR → ruta → RPC →
 * ficha del puesto).
 *
 * Evento propio con un día HOY y otro MAÑANA (hora argentina):
 *  - Lola compite hoy: entra por la puerta una vez por día y también a calor.
 *  - Marco compite mañana: por la puerta entra (la inscripción lo deja), a
 *    calor no ("hoy no compite ni entrena").
 *  - El código XXX-XXX del atleta abre lo mismo que su QR.
 */

const PASSWORD = 'E2e-Atleta-Puesto-2026!'
const run = randomUUID().slice(0, 8)
const eventSlug = `e2e-atleta-puesto-${run}`
const eventTitle = `E2E Atleta Puesto ${run}`

let admin
let prisma
const state = {}

function argentinaDate(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(now)
}

async function insertRow(table, row, columns = 'id') {
  const { data, error } = await admin.from(table).insert(row).select(columns).single()
  if (error) throw new Error(`${table}: ${error.message}`)
  return data
}

async function seedAthlete(name, eventDayId) {
  const athlete = await insertRow(
    'athletes',
    {
      full_name: name,
      document_id: String(60_000_000 + Math.floor(Math.random() * 9_999_999)),
      email: `e2e-atleta-puesto-${run}-${name.split(' ')[0].toLowerCase()}@pluarg.test`,
      status: 'registrado',
    },
    'id, credential_token',
  )
  const registration = await insertRow('event_registrations', {
    event_id: state.event.id,
    athlete_id: athlete.id,
    division: 'Open',
    category: 'Raw',
    status: 'confirmada',
    event_day_id: eventDayId,
  })
  const { data: code, error } = await admin
    .from('athlete_gate_codes')
    .select('gate_code')
    .eq('athlete_id', athlete.id)
    .single()
  if (error) throw new Error(`athlete_gate_codes: ${error.message}`)
  return {
    id: athlete.id,
    name,
    registrationId: registration.id,
    qr: buildCredentialUrl({ code: athlete.credential_token }),
    doorCode: code.gate_code,
  }
}

async function seedStaff(zone, label) {
  const email = `e2e-gate-atleta-${label}-${run}@pluarg.test`
  const accessRole = await prisma.accessRole.findUnique({ where: { key: 'seguridad_plu_arg' } })
  await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(PASSWORD),
      role: 'seguridad_plu_arg',
      status: 'active',
      mustChangePassword: false,
      eventId: state.event.id,
      eventSlug,
      accessRoleId: accessRole.id,
      securityZoneId: zone.id,
      profile: { create: { firstName: 'E2E', lastName: label, displayName: `E2E ${label}` } },
    },
  })
  return email
}

async function checkInsFor(registrationId) {
  const { data, error } = await admin
    .from('check_ins')
    .select('access_window_key')
    .eq('registration_id', registrationId)
  if (error) throw new Error(error.message)
  return data.map((row) => row.access_window_key).sort()
}

async function loginAs(page, email) {
  await openSecurityGate(page, eventSlug)
  await loginSecurityGate(page, { email, password: PASSWORD })
}

test.describe.configure({ mode: 'serial', timeout: 120_000 })

test.beforeAll(async () => {
  const supabase = resolveLocalSupabase()
  admin = createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  prisma = createPrisma()

  state.event = await insertRow('events', {
    slug: eventSlug,
    title: eventTitle,
    venue: 'Sede E2E',
    location: 'CABA',
    starts_at: new Date(Date.now() - 3_600_000).toISOString(),
    ends_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    published: true,
    status: 'inscripcion_abierta',
    currency: 'ARS',
    requires_membership: false,
  })
  const today = await insertRow('event_days', {
    event_id: state.event.id,
    day_index: 0,
    label: 'Día 1',
    date: argentinaDate(0),
  })
  const tomorrow = await insertRow('event_days', {
    event_id: state.event.id,
    day_index: 1,
    label: 'Día 2',
    date: argentinaDate(1),
  })

  const gateZone = await prisma.eventSecurityZone.create({
    data: { eventId: state.event.id, eventSlug, name: 'Puerta atletas', scope: 'gate_tickets', sortOrder: 0 },
  })
  const warmupZone = await prisma.eventSecurityZone.create({
    data: { eventId: state.event.id, eventSlug, name: 'Calor atletas', scope: 'athletes_coaches', sortOrder: 1 },
  })
  state.gateEmail = await seedStaff(gateZone, 'puerta')
  state.warmupEmail = await seedStaff(warmupZone, 'calor')

  state.lola = await seedAthlete('Lola Compite Hoy', today.id)
  state.marco = await seedAthlete('Marco Compite Mañana', tomorrow.id)
})

test.afterAll(async () => {
  if (state.event?.id) {
    await admin.from('check_ins').delete().eq('event_id', state.event.id)
    await admin.from('checkin_scan_events').delete().eq('event_id', state.event.id)
    await admin.from('event_registrations').delete().eq('event_id', state.event.id)
    const athleteIds = [state.lola?.id, state.marco?.id].filter(Boolean)
    if (athleteIds.length) await admin.from('athletes').delete().in('id', athleteIds)
    await admin.from('event_days').delete().eq('event_id', state.event.id)
    await admin.from('events').delete().eq('id', state.event.id)
  }
  if (prisma) {
    await prisma.user.deleteMany({ where: { email: { startsWith: `e2e-gate-atleta-` } } })
    await prisma.eventSecurityZone.deleteMany({ where: { eventSlug } })
    await prisma.$disconnect()
  }
})

test('puerta: el QR de una atleta que compite hoy la identifica y registra un ingreso por día', async ({
  page,
}) => {
  await loginAs(page, state.gateEmail)

  await scanCredential(page, state.lola.qr)
  await assertScanResult(page, { outcome: IDENTIFIED, name: state.lola.name })
  await markGateEntry(page)
  await assertMarkEntryHidden(page)

  // El mismo QR otra vez el mismo día: no abre la ficha de confirmar.
  await scanCredential(page, state.lola.qr)
  await expect(page.locator('.station-result')).toContainText(/ya ingres/i)
  await assertMarkEntryHidden(page)

  expect(await checkInsFor(state.lola.registrationId)).toEqual([`event_day:${argentinaDate(0)}`])
})

test('puerta: quien compite mañana entra igual por la puerta, y su código XXX-XXX abre lo mismo que el QR', async ({
  page,
}) => {
  await loginAs(page, state.gateEmail)

  await scanCredential(page, state.marco.doorCode)
  await assertScanResult(page, { outcome: IDENTIFIED, name: state.marco.name })
  await markGateEntry(page)

  expect(await checkInsFor(state.marco.registrationId)).toEqual([`event_day:${argentinaDate(0)}`])
})

test('entrada en calor: entra quien compite hoy (aunque ya pasó por la puerta), no quien compite mañana', async ({
  page,
}) => {
  await loginAs(page, state.warmupEmail)

  await scanCredential(page, state.lola.qr)
  await assertScanResult(page, { outcome: IDENTIFIED, name: state.lola.name })
  await markGateEntry(page)
  expect(await checkInsFor(state.lola.registrationId)).toEqual([
    `event_day:${argentinaDate(0)}`,
    `warmup:event_day:${argentinaDate(0)}`,
  ])

  // Marco compite mañana y no entrena a nadie: la ficha no ofrece confirmar.
  await scanCredential(page, state.marco.qr)
  const result = page.locator('.station-result')
  await expect(result).not.toContainText(IDENTIFIED)
  await expect(result).toContainText(/no abre esta zona|hoy no compite/i)
  await assertMarkEntryHidden(page)
  expect(await checkInsFor(state.marco.registrationId)).toEqual([`event_day:${argentinaDate(0)}`])
})
