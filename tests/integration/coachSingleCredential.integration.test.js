import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import { coachTicketCredentials } from '../../src/lib/ticketCredentials.js'
import { authHeaders, buildStaffUser, createPrismaDouble, loginStaff } from './helpers/staffSession.js'
import { createSupabaseTestClient, listen } from './helpers/supabaseTestClient.js'

/**
 * Un QR por entrenador (20280131100000), contra Postgres real y por las rutas
 * del puesto que corren en producción.
 *
 * El pase de entrenador es UNA credencial con puerta general y entrada en
 * calor. Entra una vez por día por la puerta (una persona) y una vez por día
 * al calor con el mismo QR. El ingreso al calor queda con la clave
 * `warmup:<jornada>`: la unicidad (entrada, clave) separa las dos zonas. Lo ya
 * emitido con dos QRs entra igual que antes.
 */

const admin = createSupabaseTestClient()
const AR_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
const arDate = (offsetDays = 0) => AR_DAY.format(new Date(Date.now() + offsetDays * 86_400_000))
const KEY_TODAY = `event_day:${arDate(0)}`

const GATE = 'gate_tickets'
const WARMUP = 'athletes_coaches'

const createdEventIds = []
const prismaUsers = []
const zones = []
let target
let event
let types
let cookies
let dniSeq = 33_000_000 + Math.floor(Math.random() * 500_000)

function must({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

async function createEvent() {
  const created = must(
    await admin
      .from('events')
      .insert({
        slug: `un-qr-entrenador-${randomUUID()}`,
        title: 'Un QR por entrenador',
        venue: 'Test',
        location: 'Test',
        starts_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        ends_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
        published: true,
        status: 'cupos_limitados',
        rules: { ticketsEnabled: true },
      })
      .select('id, slug')
      .single(),
  )
  createdEventIds.push(created.id)
  const days = must(
    await admin
      .from('event_days')
      .insert([
        { event_id: created.id, day_index: 0, label: 'Día 1', date: arDate(0) },
        { event_id: created.id, day_index: 1, label: 'Día 2', date: arDate(1) },
      ])
      .select('id, day_index'),
  )
  const byIndex = Object.fromEntries(days.map((day) => [day.day_index, day.id]))
  return { ...created, today: byIndex[0], tomorrow: byIndex[1] }
}

async function createType({ name, mode, usage, credentials }) {
  const type = must(
    await admin
      .from('ticket_types')
      .insert({ event_id: event.id, name, price: 0, qr_validity_mode: mode, access_usage_mode: usage })
      .select('id')
      .single(),
  )
  must(
    await admin
      .from('ticket_type_days')
      .insert([event.today, event.tomorrow].map((dayId) => ({ ticket_type_id: type.id, event_day_id: dayId })))
      .select('ticket_type_id'),
  )
  must(
    await admin
      .from('ticket_type_credentials')
      .insert(
        credentials.map((credential, index) => ({
          ticket_type_id: type.id,
          label: credential.label,
          zone_scopes: credential.zoneScopes,
          sort_order: index,
        })),
      )
      .select('id'),
  )
  return type.id
}

async function staffAccount(key, { role = 'seguridad_plu_arg', zone = null } = {}) {
  const user = await buildStaffUser({
    role,
    email: `un-qr-${key}-${randomUUID().slice(0, 8)}@pluarg.test`,
    eventId: role === 'seguridad_plu_arg' ? event.id : null,
    eventSlug: role === 'seguridad_plu_arg' ? event.slug : null,
  })
  if (zone) {
    const zoneRow = {
      id: `zone-${zones.length + 1}`,
      eventId: event.id,
      name: zone === GATE ? `Puerta ${key}` : `Calor ${key}`,
      scope: zone,
      sortOrder: zones.length,
      shiftStart: null,
      shiftEnd: null,
    }
    zones.push(zoneRow)
    user.securityZoneId = zoneRow.id
    user.securityZone = zoneRow
  }
  prismaUsers.push(user)
  const { cookie } = await loginStaff(target.url, {
    email: user.email,
    eventSlug: role === 'seguridad_plu_arg' ? event.slug : undefined,
  })
  return cookie
}

/** Una persona por la ruta real de cortesías; devuelve sus credenciales (puerta primero). */
async function issue(typeId) {
  dniSeq += 1
  const guest = { fullName: `Entrenador ${dniSeq}`, dni: String(dniSeq), email: '' }
  const response = await fetch(`${target.url}/api/tickets/guests/${event.slug}`, {
    method: 'POST',
    headers: authHeaders(cookies.admin),
    body: JSON.stringify({ ticketTypeId: typeId, sendEmail: false, guests: [guest] }),
  })
  const body = await response.json()
  expect(response.status, JSON.stringify(body)).toBe(201)
  const rows = must(
    await admin
      .from('tickets')
      .select('id, qr_token, gate_code, bundle_id, credential_label, credential_scopes')
      .eq('event_id', event.id)
      .eq('attendee_dni', guest.dni),
  )
  // Primero la que abre la puerta; a igual alcance, el Espectador antes que
  // el ENTRENADOR (el par con las dos zonas).
  const spectatorFirst = (row) => (row.credential_label === 'Espectador' ? 0 : 1)
  return rows.sort(
    (a, b) =>
      Number(b.credential_scopes.includes(GATE)) - Number(a.credential_scopes.includes(GATE)) ||
      spectatorFirst(a) - spectatorFirst(b),
  )
}

function stationScan(cookie, code) {
  return fetch(`${target.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers: authHeaders(cookie),
    body: JSON.stringify({ eventSlug: event.slug, code }),
  }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }))
}

function panelScan(cookie, code) {
  return fetch(`${target.url}/api/tickets/checkin/${encodeURIComponent(code)}`, {
    method: 'POST',
    headers: authHeaders(cookie),
    body: JSON.stringify({ eventSlug: event.slug, gate: 'Panel' }),
  }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }))
}

async function checkIns(ticketIds) {
  const rows = must(
    await admin.from('check_ins').select('ticket_id, access_window_key').in('ticket_id', [].concat(ticketIds)),
  )
  return rows.map((row) => `${row.ticket_id}|${row.access_window_key}`).sort()
}

beforeAll(async () => {
  target = listen(createApp({ supabaseAdmin: admin, prisma: createPrismaDouble(prismaUsers, { zones }) }))
  event = await createEvent()
  types = {
    // La plantilla nueva: un solo QR con las dos zonas.
    coachDay: await createType({
      name: 'Entrenador 1 día',
      mode: 'first_entry_day',
      usage: 'once_total',
      credentials: coachTicketCredentials(),
    }),
    coachTwoDays: await createType({
      name: 'Entrenador 2 días',
      mode: 'event_days',
      usage: 'once_per_event_day',
      credentials: coachTicketCredentials(),
    }),
    // Lo ya emitido: el par de siempre.
    legacyPair: await createType({
      name: 'Entrenador dos QRs',
      mode: 'first_entry_day',
      usage: 'once_total',
      credentials: [
        { label: 'Espectador', zoneScopes: [GATE] },
        { label: 'ENTRENADOR', zoneScopes: [WARMUP] },
      ],
    }),
    // Producción del 13/12: las dos credenciales del par abren las dos zonas.
    pairBothZones: await createType({
      name: 'Entrenador dos QRs, las dos zonas',
      mode: 'first_entry_day',
      usage: 'once_total',
      credentials: [
        { label: 'Espectador', zoneScopes: [GATE, WARMUP] },
        { label: 'ENTRENADOR', zoneScopes: [GATE, WARMUP] },
      ],
    }),
  }
  cookies = { admin: await staffAccount('admin', { role: 'admin_plu_arg' }) }
  cookies.gateA = await staffAccount('gate-a', { zone: GATE })
  cookies.gateB = await staffAccount('gate-b', { zone: GATE })
  cookies.warmup = await staffAccount('warmup', { zone: WARMUP })
}, 60_000)

afterAll(async () => {
  for (const eventId of createdEventIds) {
    await admin.from('checkin_scan_events').delete().eq('event_id', eventId)
    await admin.from('check_ins').delete().eq('event_id', eventId)
    await admin.from('tickets').delete().eq('event_id', eventId)
    await admin.from('ticket_orders').delete().eq('event_id', eventId)
    await admin.from('ticket_types').delete().eq('event_id', eventId)
    await admin.from('events').delete().eq('id', eventId)
  }
  await target?.close()
})

describe('un QR por entrenador', { retry: 0 }, () => {
  it('la compra emite una sola credencial con puerta y calor', async () => {
    const credentials = await issue(types.coachDay)
    expect(credentials).toHaveLength(1)
    expect(credentials[0].credential_label).toBe('ENTRENADOR')
    expect(credentials[0].credential_scopes).toEqual([GATE, WARMUP])
  })

  it('el mismo QR entra por la puerta y por la entrada en calor el mismo día', async () => {
    const [coach] = await issue(types.coachDay)

    expect((await stationScan(cookies.gateA, coach.qr_token)).body?.outcome).toBe('checked_in')
    const warmup = await stationScan(cookies.warmup, coach.qr_token)
    expect(warmup.body?.outcome, JSON.stringify(warmup.body)).toBe('checked_in')

    expect(await checkIns(coach.id)).toEqual([`${coach.id}|${KEY_TODAY}`, `${coach.id}|warmup:${KEY_TODAY}`].sort())
  })

  it('primero el calor y después la puerta también entra (el calor no gasta la puerta)', async () => {
    const [coach] = await issue(types.coachTwoDays)

    expect((await stationScan(cookies.warmup, coach.gate_code)).body?.outcome).toBe('checked_in')
    expect((await stationScan(cookies.gateA, coach.qr_token)).body?.outcome).toBe('checked_in')

    expect(await checkIns(coach.id)).toEqual([`${coach.id}|${KEY_TODAY}`, `${coach.id}|warmup:${KEY_TODAY}`].sort())
  })

  it('no entra dos veces por la puerta ni dos veces al calor, aunque se escanee a la vez', async () => {
    const [coach] = await issue(types.coachDay)

    const gate = await Promise.all([
      stationScan(cookies.gateA, coach.qr_token),
      stationScan(cookies.gateB, coach.gate_code),
      panelScan(cookies.admin, coach.qr_token),
    ])
    const admittedAtGate = gate.filter(
      (result) => result.status === 200 && (result.body?.outcome ? result.body.outcome === 'checked_in' : Boolean(result.body?.checkIn)),
    )
    expect(admittedAtGate, JSON.stringify(gate)).toHaveLength(1)

    const warmup = await Promise.all([
      stationScan(cookies.warmup, coach.qr_token),
      stationScan(cookies.warmup, coach.gate_code),
    ])
    expect(warmup.map((result) => result.body?.outcome).sort()).toEqual(['already_used', 'checked_in'])

    // Y otra vez por la puerta, ya con el calor usado: sigue siendo "ya ingresó".
    expect((await stationScan(cookies.gateB, coach.qr_token)).body?.outcome).toBe('already_used')
    expect(await checkIns(coach.id)).toHaveLength(2)
  })
})

describe('lo ya emitido entra igual', { retry: 0 }, () => {
  it('el par de dos QRs: Espectador por la puerta, ENTRENADOR al calor, una vez cada uno', async () => {
    const [spectator, coach] = await issue(types.legacyPair)
    expect(spectator.credential_scopes).toEqual([GATE])
    expect(coach.credential_scopes).toEqual([WARMUP])

    expect((await stationScan(cookies.warmup, coach.qr_token)).body?.outcome).toBe('checked_in')
    expect((await stationScan(cookies.gateA, spectator.qr_token)).body?.outcome).toBe('checked_in')
    expect((await stationScan(cookies.gateB, spectator.qr_token)).body?.outcome).toBe('already_used')
    expect((await stationScan(cookies.warmup, coach.qr_token)).body?.outcome).toBe('already_used')

    // Las claves de siempre: ninguna `warmup:` en una credencial de una zona.
    expect(await checkIns([spectator.id, coach.id])).toEqual(
      [`${spectator.id}|${KEY_TODAY}`, `${coach.id}|${KEY_TODAY}`].sort(),
    )
  })

  it('el par con las dos zonas (producción 13/12): si el ENTRENADOR entró al calor, el Espectador no pasa por la puerta como otra persona', async () => {
    const [spectator, coach] = await issue(types.pairBothZones)
    expect(spectator.credential_scopes).toEqual([GATE, WARMUP])
    expect(coach.credential_scopes).toEqual([GATE, WARMUP])

    expect((await stationScan(cookies.warmup, coach.qr_token)).body?.outcome).toBe('checked_in')

    // Caso del CI (supabase/tests/ticket_bundle_one_entry_per_person.sql, 4):
    // el Espectador del mismo juego no entra por la puerta, ni por el puesto
    // ni desde el panel sin zona.
    const station = await stationScan(cookies.gateA, spectator.qr_token)
    expect(station.body?.outcome, JSON.stringify(station.body)).toBe('already_used')
    const panel = await panelScan(cookies.admin, spectator.qr_token)
    expect(panel.status, JSON.stringify(panel.body)).toBe(409)
    expect(await checkIns([spectator.id, coach.id])).toEqual([`${coach.id}|warmup:${KEY_TODAY}`])

    // La misma persona entra por la puerta con el QR que usó en el calor, una vez.
    expect((await stationScan(cookies.gateB, coach.qr_token)).body?.outcome).toBe('checked_in')
    expect((await stationScan(cookies.gateA, coach.qr_token)).body?.outcome).toBe('already_used')
    expect((await stationScan(cookies.gateA, spectator.qr_token)).body?.outcome).toBe('already_used')
    expect(await checkIns([spectator.id, coach.id])).toEqual(
      [`${coach.id}|${KEY_TODAY}`, `${coach.id}|warmup:${KEY_TODAY}`].sort(),
    )
  })

  it('el par con las dos zonas: el ENTRENADOR que entró por la puerta frena al Espectador', async () => {
    const [spectator, coach] = await issue(types.pairBothZones)

    expect((await stationScan(cookies.gateA, coach.qr_token)).body?.outcome).toBe('checked_in')
    expect((await stationScan(cookies.gateB, spectator.qr_token)).body?.outcome).toBe('already_used')
    expect((await panelScan(cookies.admin, spectator.qr_token)).status).toBe(409)
    expect(await checkIns([spectator.id, coach.id])).toEqual([`${coach.id}|${KEY_TODAY}`])
  })
})
