import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import { createSupabaseTicketRepository } from '../../server/modules/ticketing/supabaseTicketRepository.js'
import { stationFailureIsOutage } from '../../src/services/securityStation.js'
import { authHeaders, buildStaffUser, createPrismaDouble, loginStaff } from './helpers/staffSession.js'
import { createSupabaseTestClient, listen } from './helpers/supabaseTestClient.js'

/**
 * Auditoría independiente de la puerta (09/12/2026): carreras e invariantes
 * contra Postgres real, por el camino que corre en producción (motor de
 * acreditación apagado: `staff_check_in_ticket` directo).
 *
 * A diferencia de `concurrencyGuards.integration`, las entradas NO se fuerzan a
 * vigentes con la excepción de acceso: se emiten por la ruta real de cortesías
 * (`staff_issue_guest_tickets`: juego por persona, código de puerta, foto de
 * vigencia) y abren por las jornadas del evento, que es lo que pasa en la
 * puerta. Cada caso cuenta filas en `check_ins`: un 409 de más no alcanza si
 * quedó una segunda fila escrita.
 */

const admin = createSupabaseTestClient()
const AR_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
const arDate = (offsetDays = 0) => AR_DAY.format(new Date(Date.now() + offsetDays * 86_400_000))

const GATE_ZONE = 'gate_tickets'
const WARMUP_ZONE = 'athletes_coaches'
const GATE_CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}$/

const createdEventIds = []
const prismaUsers = []
const zones = []
let target
let event
let otherEvent
let types
let cookies
let dniSeq = 31_000_000

function must({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

async function createEvent(label) {
  const created = must(
    await admin
      .from('events')
      .insert({
        slug: `audit-${label}-${randomUUID()}`,
        title: `Auditoría ${label}`,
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

async function createType(eventRow, { name, mode, usage, days, credentials = null }) {
  const type = must(
    await admin
      .from('ticket_types')
      .insert({
        event_id: eventRow.id,
        name,
        price: 0,
        qr_validity_mode: mode,
        access_usage_mode: usage,
      })
      .select('id')
      .single(),
  )
  must(
    await admin
      .from('ticket_type_days')
      .insert(days.map((dayId) => ({ ticket_type_id: type.id, event_day_id: dayId })))
      .select('ticket_type_id'),
  )
  if (credentials) {
    must(
      await admin
        .from('ticket_type_credentials')
        .insert(
          credentials.map((credential, index) => ({
            ticket_type_id: type.id,
            label: credential.label,
            zone_scopes: credential.scopes,
            sort_order: index,
          })),
        )
        .select('id'),
    )
  }
  return type.id
}

async function staffAccount(key, { role = 'seguridad_plu_arg', zone = null, eventRow = event } = {}) {
  const user = await buildStaffUser({
    role,
    email: `audit-${key}-${randomUUID().slice(0, 8)}@pluarg.test`,
    eventId: role === 'seguridad_plu_arg' ? eventRow.id : null,
    eventSlug: role === 'seguridad_plu_arg' ? eventRow.slug : null,
  })
  if (zone) {
    const zoneRow = {
      id: `zone-${zones.length + 1}`,
      eventId: eventRow.id,
      name: zone === GATE_ZONE ? `Puerta ${key}` : `Calor ${key}`,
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
    eventSlug: role === 'seguridad_plu_arg' ? eventRow.slug : undefined,
  })
  return cookie
}

/** Emite cortesías pagas por la ruta real y devuelve sus entradas, una lista por persona. */
async function issue(typeId, count, eventRow = event) {
  const guests = Array.from({ length: count }, () => {
    dniSeq += 1
    return { fullName: `Asistente ${dniSeq}`, dni: String(dniSeq), email: '' }
  })
  const response = await fetch(`${target.url}/api/tickets/guests/${eventRow.slug}`, {
    method: 'POST',
    headers: authHeaders(cookies.admin),
    body: JSON.stringify({ ticketTypeId: typeId, sendEmail: false, guests }),
  })
  const body = await response.json()
  expect(response.status, JSON.stringify(body)).toBe(201)
  const rows = must(
    await admin
      .from('tickets')
      .select(
        'id, order_id, qr_token, gate_code, bundle_id, status, credential_label, credential_scopes, attendee_dni, access_activated_at',
      )
      .eq('event_id', eventRow.id)
      .eq('ticket_type_id', typeId)
      .in(
        'attendee_dni',
        guests.map((guest) => guest.dni),
      ),
  )
  return guests.map((guest) =>
    rows
      .filter((row) => row.attendee_dni === guest.dni)
      .sort((a, b) => Number(b.credential_scopes.includes(GATE_ZONE)) - Number(a.credential_scopes.includes(GATE_ZONE))),
  )
}

function stationScan(cookie, code, { mode, eventRow = event, dniEntry } = {}) {
  // Como la pestaña DNI: un DNI viaja con la marca de tipeado (sin ella, el
  // servidor lo trata como leído por cámara y no busca a nadie).
  const entry = dniEntry === undefined ? (String(code).startsWith('DNI:') ? 'typed' : null) : dniEntry
  return fetch(`${target.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers: authHeaders(cookie),
    body: JSON.stringify({ eventSlug: eventRow.slug, code, ...(mode ? { mode } : {}), ...(entry ? { dniEntry: entry } : {}) }),
  }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }))
}

function panelScan(cookie, code, body = {}) {
  return fetch(`${target.url}/api/tickets/checkin/${encodeURIComponent(code)}`, {
    method: 'POST',
    headers: authHeaders(cookie),
    body: JSON.stringify({ eventSlug: event.slug, gate: 'Panel', ...body }),
  }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }))
}

function stationSync(cookie, payload) {
  return fetch(`${target.url}/api/tickets/checkin/station/sync`, {
    method: 'POST',
    headers: authHeaders(cookie),
    body: JSON.stringify({ eventSlug: event.slug, kind: 'ticket', ...payload }),
  }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }))
}

async function checkIns(ticketIds) {
  return must(
    await admin
      .from('check_ins')
      .select('id, ticket_id, access_window_key, gate, scanned_at')
      .in('ticket_id', [].concat(ticketIds)),
  )
}

/** Un ingreso efectivo, venga del puesto (outcome) o del panel (200). */
const admitted = (result) =>
  result.status === 200 && (result.body?.outcome ? result.body.outcome === 'checked_in' : Boolean(result.body?.checkIn))

beforeAll(async () => {
  target = listen(createApp({ supabaseAdmin: admin, prisma: createPrismaDouble(prismaUsers, { zones }) }))
  event = await createEvent('puerta')
  otherEvent = await createEvent('otro')
  types = {
    general: await createType(event, {
      name: 'Público 1 día',
      mode: 'first_entry_day',
      usage: 'once_total',
      days: [event.today, event.tomorrow],
    }),
    pass: await createType(event, {
      name: 'Pase 2 días',
      mode: 'event_days',
      usage: 'once_per_event_day',
      days: [event.today, event.tomorrow],
    }),
    coach: await createType(event, {
      name: 'Entrenador 1 día',
      mode: 'first_entry_day',
      usage: 'once_total',
      days: [event.today, event.tomorrow],
      credentials: [
        { label: 'Espectador', scopes: [GATE_ZONE] },
        { label: 'ENTRENADOR', scopes: [WARMUP_ZONE] },
      ],
    }),
    tomorrow: await createType(event, {
      name: 'Sólo día 2',
      mode: 'event_days',
      usage: 'once_total',
      days: [event.tomorrow],
    }),
    other: await createType(otherEvent, {
      name: 'General otro evento',
      mode: 'event_days',
      usage: 'once_total',
      days: [otherEvent.today, otherEvent.tomorrow],
    }),
  }
  cookies = { admin: await staffAccount('admin', { role: 'admin_plu_arg' }) }
  cookies.gateA = await staffAccount('gate-a', { zone: GATE_ZONE })
  cookies.gateB = await staffAccount('gate-b', { zone: GATE_ZONE })
  cookies.gateC = await staffAccount('gate-c', { zone: GATE_ZONE })
  cookies.warmup = await staffAccount('warmup', { zone: WARMUP_ZONE })
  cookies.noZone = await staffAccount('sin-zona')
  cookies.otherGate = await staffAccount('otro-evento', { zone: GATE_ZONE, eventRow: otherEvent })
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

describe('emisión: cada persona es un juego y cada credencial tiene su código', { retry: 0 }, () => {
  it('30 pases de entrenador emitidos juntos: 60 credenciales, 30 juegos, códigos y QR sin repetir', async () => {
    const people = await issue(types.coach, 30)
    const all = people.flat()

    expect(all).toHaveLength(60)
    for (const [spectator, coach] of people) {
      expect(spectator.credential_scopes).toEqual([GATE_ZONE])
      expect(coach.credential_scopes).toEqual([WARMUP_ZONE])
      expect(spectator.bundle_id).toBeTruthy()
      expect(coach.bundle_id).toBe(spectator.bundle_id)
      expect(spectator.status).toBe('pagada')
    }
    expect(new Set(people.map(([spectator]) => spectator.bundle_id)).size).toBe(30)
    expect(new Set(all.map((ticket) => ticket.gate_code)).size).toBe(60)
    expect(new Set(all.map((ticket) => ticket.qr_token)).size).toBe(60)
    expect(all.every((ticket) => GATE_CODE.test(ticket.gate_code))).toBe(true)
  })
})

describe('uso único con ventanas reales', { retry: 0 }, () => {
  it('60 pedidos a la vez sobre una entrada (QR y código dictado, tres puestos y el panel): un solo ingreso', async () => {
    const [[ticket]] = await issue(types.general, 1)
    const senders = [
      () => stationScan(cookies.gateA, ticket.qr_token),
      () => stationScan(cookies.gateB, ticket.gate_code),
      () => stationScan(cookies.gateC, ticket.gate_code.toLowerCase().replace('-', '')),
      () => panelScan(cookies.admin, ticket.qr_token),
      () => panelScan(cookies.admin, ticket.gate_code),
      () => stationScan(cookies.noZone, ticket.qr_token),
    ]

    const results = await Promise.all(Array.from({ length: 60 }, (_, index) => senders[index % senders.length]()))

    const statuses = results.map((result) => result.status)
    expect(statuses.filter((status) => status >= 500), JSON.stringify(results.filter((r) => r.status >= 500))).toEqual([])
    expect(results.filter(admitted)).toHaveLength(1)
    const rows = await checkIns(ticket.id)
    expect(rows).toHaveLength(1)
    expect(rows[0].access_window_key).toBe(`event_day:${arDate(0)}`)

    // El día quedó trabado en hoy: es un pase de 1 día a elección.
    const stored = must(await admin.from('tickets').select('access_activated_at').eq('id', ticket.id).single())
    expect(stored.access_activated_at).toBeTruthy()
  })

  it('un pase de dos jornadas entra una vez hoy, por QR o por código', async () => {
    const [[ticket]] = await issue(types.pass, 1)

    const results = await Promise.all([
      stationScan(cookies.gateA, ticket.gate_code),
      stationScan(cookies.gateB, ticket.qr_token),
      panelScan(cookies.admin, ticket.qr_token),
    ])

    expect(results.filter(admitted)).toHaveLength(1)
    const rows = await checkIns(ticket.id)
    expect(rows.map((row) => row.access_window_key)).toEqual([`event_day:${arDate(0)}`])
  })
})

describe('juego de credenciales: una persona en la puerta general', { retry: 0 }, () => {
  // 12/12: el ENTRENADOR mostrado en la puerta general entra a través del
  // Espectador de su juego (staff_check_in_ticket redirige a la hermana). Las
  // cuatro lecturas apuntan a la misma credencial: entra una sola vez.
  it('las dos credenciales de 12 juegos a la vez en puestos de la puerta general: entra una vez, con el Espectador', async () => {
    const people = await issue(types.coach, 12)

    const results = await Promise.all(
      people.flatMap(([spectator, coach]) => [
        stationScan(cookies.gateA, spectator.qr_token),
        stationScan(cookies.gateB, coach.qr_token),
        stationScan(cookies.gateC, spectator.gate_code),
        stationScan(cookies.gateA, coach.gate_code),
      ]),
    )

    expect(results.every((result) => result.status === 200), JSON.stringify(results.filter((r) => r.status !== 200))).toBe(true)
    for (const [index, [spectator, coach]] of people.entries()) {
      const mine = results.slice(index * 4, index * 4 + 4).map((result) => result.body.outcome)
      expect([...mine].sort()).toEqual(['already_used', 'already_used', 'already_used', 'checked_in'])
      const rows = await checkIns([spectator.id, coach.id])
      expect(rows.map((row) => row.ticket_id)).toEqual([spectator.id])
    }

    // La entrada en calor sigue: el ENTRENADOR entra a su zona una vez.
    const [spectator, coach] = people[0]
    const warmup = await Promise.all([
      stationScan(cookies.warmup, coach.qr_token),
      stationScan(cookies.warmup, coach.gate_code),
    ])
    expect(warmup.map((result) => result.body.outcome).sort()).toEqual(['already_used', 'checked_in'])
    expect(await checkIns([spectator.id, coach.id])).toHaveLength(2)
  })

  it('si el ENTRENADOR entró primero a la entrada en calor, el Espectador abre la puerta general una sola vez', async () => {
    // Decisión del usuario (10/12, 20280123100000): el ENTRENADOR sólo abre
    // el calor, así que su ingreso no gasta la puerta general. Tres intentos
    // simultáneos del Espectador (QR, código y panel): entra uno.
    const [[spectator, coach]] = await issue(types.coach, 1)

    const first = await stationScan(cookies.warmup, coach.qr_token)
    expect(first.body.outcome).toBe('checked_in')
    const second = await Promise.all([
      stationScan(cookies.gateA, spectator.qr_token),
      stationScan(cookies.gateB, spectator.gate_code),
      panelScan(cookies.admin, spectator.qr_token),
    ])

    expect(second.filter(admitted)).toHaveLength(1)
    expect((await checkIns([spectator.id, coach.id])).map((row) => row.ticket_id).sort()).toEqual(
      [spectator.id, coach.id].sort(),
    )
  })
})

describe('credenciales que no abren', { retry: 0 }, () => {
  it('otra jornada, otro evento, cancelada e inexistente no dejan ninguna fila', async () => {
    const [[tomorrowTicket]] = await issue(types.tomorrow, 1)
    const [[foreign]] = await issue(types.other, 1, otherEvent)
    const [[cancelled]] = await issue(types.general, 1)
    const cancel = await fetch(`${target.url}/api/tickets/guests/${event.slug}/${cancelled.order_id}/cancel`, {
      method: 'POST',
      headers: authHeaders(cookies.admin),
      body: JSON.stringify({ reason: 'auditoría: baja antes de la puerta' }),
    })
    expect(cancel.status, await cancel.text()).toBe(200)

    const upcoming = await stationScan(cookies.gateA, tomorrowTicket.qr_token)
    const upcomingByCode = await stationScan(cookies.gateA, tomorrowTicket.gate_code)
    const foreignQr = await stationScan(cookies.gateA, foreign.qr_token)
    const foreignCode = await stationScan(cookies.gateA, foreign.gate_code)
    const foreignPanel = await panelScan(cookies.admin, foreign.qr_token)
    const ownAtOther = await stationScan(cookies.otherGate, tomorrowTicket.qr_token, { eventRow: otherEvent })
    const cancelledQr = await stationScan(cookies.gateA, cancelled.qr_token)
    const cancelledCode = await stationScan(cookies.gateB, cancelled.gate_code)
    const cancelledPanel = await panelScan(cookies.admin, cancelled.qr_token)
    const missing = await stationScan(cookies.gateA, randomUUID())
    const missingCode = await stationScan(cookies.gateA, 'ZZZ-ZZ9')

    expect(upcoming.body.outcome).toBe('not_yet_valid')
    expect(upcomingByCode.body.outcome).toBe('not_yet_valid')
    expect(foreignQr.body.outcome).toBe('other_event')
    // El código dictado de otro evento responde igual que uno inexistente.
    expect(foreignCode.body.outcome).toBe('not_found')
    expect(missingCode.body.outcome).toBe('not_found')
    expect(foreignPanel.status).toBe(403)
    expect(ownAtOther.body.outcome).toBe('other_event')
    expect(cancelledQr.body.outcome).toBe('not_ready')
    expect(cancelledCode.body.outcome).toBe('not_ready')
    expect(cancelledPanel.status).toBe(409)
    expect(missing.body.outcome).toBe('not_found')
    expect(await checkIns([tomorrowTicket.id, foreign.id, cancelled.id])).toEqual([])
  })

  it('sin sesión o con una cuenta de otro evento no se registra nada', async () => {
    const [[ticket]] = await issue(types.general, 1)

    const anonymous = await stationScan(null, ticket.qr_token)
    const anonymousPanel = await panelScan(null, ticket.qr_token)
    const otherAccount = await stationScan(cookies.otherGate, ticket.qr_token)
    const otherAccountSync = await stationSync(cookies.otherGate, {
      qrToken: ticket.qr_token,
      deviceId: 'audit-device',
      clientId: randomUUID(),
    })

    expect(anonymous.status).toBe(401)
    expect(anonymousPanel.status).toBe(401)
    expect(otherAccount.status).toBe(403)
    expect(otherAccountSync.status).toBe(403)
    expect(await checkIns(ticket.id)).toEqual([])
  })
})

describe('lo escaneado no puede sacar al puesto del modo en línea', { retry: 0 }, () => {
  // Auditoría 09/12 (A-06): sin claves de firma, un QR con el texto "PT1:A"
  // recibe un 503. El puesto lo tomaba por una caída y quedaba 30 s validando
  // contra su lista. La respuesta real tiene que poder distinguirse de una caída.
  it('un texto con forma de QR firmado responde con código propio y no registra nada', async () => {
    const [[ticket]] = await issue(types.general, 1)

    for (const code of ['PT1:A', 'pt9:zz', 'PT1:']) {
      const scan = await stationScan(cookies.gateA, code, { mode: 'preview' })
      const commit = await stationScan(cookies.gateA, code)
      for (const response of [scan, commit]) {
        expect(response.status, code).toBe(503)
        expect(response.body?.code, code).toBe('TICKET_CREDENTIAL_UNAVAILABLE')
        expect(stationFailureIsOutage(response), code).toBe(false)
      }
    }

    // El servidor sigue contestando: la entrada de al lado entra en línea, una vez.
    expect((await stationScan(cookies.gateA, ticket.qr_token)).body.outcome).toBe('checked_in')
    expect((await stationScan(cookies.gateB, ticket.qr_token)).body.outcome).toBe('already_used')
    expect(await checkIns(ticket.id)).toHaveLength(1)
  })
})

describe('baja y reemisión contra un ingreso en vuelo', { retry: 0 }, () => {
  it('cancelar la orden y escanear a la vez (12 carreras): nunca queda un ingreso sin que la baja lo vea', async () => {
    const people = await issue(types.general, 12)

    for (const [ticket] of people) {
      const [scan, cancel] = await Promise.all([
        stationScan(cookies.gateA, ticket.qr_token),
        fetch(`${target.url}/api/tickets/guests/${event.slug}/${ticket.order_id}/cancel`, {
          method: 'POST',
          headers: authHeaders(cookies.admin),
          body: JSON.stringify({ reason: 'auditoría: carrera con la puerta' }),
        }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) })),
      ])
      const rows = await checkIns(ticket.id)

      expect(scan.status).toBe(200)
      expect(cancel.status, JSON.stringify(cancel.body)).toBe(200)
      expect(['checked_in', 'not_ready']).toContain(scan.body.outcome)
      // El veredicto y la base dicen lo mismo.
      expect(rows).toHaveLength(scan.body.outcome === 'checked_in' ? 1 : 0)
      // Después de la baja, la entrada no vuelve a abrir por ninguna vía.
      const after = await Promise.all([
        stationScan(cookies.gateB, ticket.qr_token),
        stationScan(cookies.gateC, ticket.gate_code),
        panelScan(cookies.admin, ticket.qr_token),
      ])
      expect(after.filter(admitted)).toHaveLength(0)
      expect(await checkIns(ticket.id)).toHaveLength(rows.length)
    }
  })

  it('reemitir con rotación y escanear el QR viejo a la vez (12 carreras): el QR viejo no entra después de la reemisión', async () => {
    const people = await issue(types.general, 12)

    for (const [ticket] of people) {
      const [scan, reissue] = await Promise.all([
        stationScan(cookies.gateA, ticket.qr_token),
        fetch(`${target.url}/api/ticket-credentials/tickets/${ticket.id}/reissue`, {
          method: 'POST',
          headers: authHeaders(cookies.admin),
          body: JSON.stringify({ rotateLegacy: true, reason: 'auditoría: captura filtrada' }),
        }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) })),
      ])
      expect(reissue.status, JSON.stringify(reissue.body)).toBe(200)
      expect(scan.status).toBe(200)
      expect(['checked_in', 'not_found']).toContain(scan.body.outcome)

      const current = must(await admin.from('tickets').select('qr_token, gate_code').eq('id', ticket.id).single())
      expect(current.qr_token).not.toBe(ticket.qr_token)
      // El código dictado viaja impreso junto al QR: se revoca con él (20280116100000).
      expect(current.gate_code).not.toBe(ticket.gate_code)
      expect(current.gate_code).toMatch(GATE_CODE)
      const staleCode = await stationScan(cookies.gateC, ticket.gate_code)
      expect(staleCode.body.outcome).toBe('not_found')

      // El QR viejo ya no existe para la puerta, haya ganado o no la carrera.
      const stale = await stationScan(cookies.gateB, ticket.qr_token)
      expect(stale.body.outcome).toBe('not_found')
      // El QR nuevo entra una sola vez, y sólo si el viejo no había entrado.
      const fresh = await stationScan(cookies.gateC, current.qr_token)
      expect(fresh.body.outcome).toBe(scan.body.outcome === 'checked_in' ? 'already_used' : 'checked_in')
      expect(await checkIns(ticket.id)).toHaveLength(1)
    }
  })
})

describe('tercera vía: búsqueda por DNI completo en el puesto', { retry: 0 }, () => {
  // Misma ruta que el QR (`DNI:<número>`, shared/stationDniCode.js): la base
  // elige la credencial de ESTE evento que sirve en esa puerta y pasa por el
  // mismo control de pago, día, zona y uso único.
  const dniOf = async (ticketId) =>
    must(await admin.from('tickets').select('attendee_dni').eq('id', ticketId).single()).attendee_dni

  it('un DNI sin la marca de tipeado (leído por cámara) no busca a nadie ni registra', async () => {
    const [[ticket]] = await issue(types.general, 1)
    const dni = await dniOf(ticket.id)
    for (const mode of ['preview', undefined]) {
      const result = await stationScan(cookies.gateA, `DNI:${dni}`, { mode, dniEntry: null })
      expect(result.status, JSON.stringify(result.body)).toBe(200)
      expect(result.body.outcome).toBe('invalid')
      expect(result.body).not.toHaveProperty('person')
      expect(JSON.stringify(result.body)).not.toContain(dni)
    }
    expect(await checkIns(ticket.id)).toHaveLength(0)
  })

  it('identifica, registra una vez y la otra puerta ve "ya ingresó"; la respuesta no trae el DNI', async () => {
    const [[ticket]] = await issue(types.general, 1)
    const dni = await dniOf(ticket.id)

    const preview = await stationScan(cookies.gateA, `DNI:${dni}`, { mode: 'preview' })
    expect(preview.status, JSON.stringify(preview.body)).toBe(200)
    expect(preview.body.outcome).toBe('identified')
    expect(await checkIns(ticket.id)).toHaveLength(0)

    const commit = await stationScan(cookies.gateA, `DNI:${dni}`)
    expect(commit.body?.outcome, JSON.stringify(commit)).toBe('checked_in')
    const again = await stationScan(cookies.gateB, `DNI:${dni}`)
    expect(again.body?.outcome, JSON.stringify(again)).toBe('already_used')
    // El QR de la misma persona ya no abre: es el mismo ingreso.
    expect((await stationScan(cookies.gateC, ticket.qr_token)).body?.outcome).toBe('already_used')
    expect(await checkIns(ticket.id)).toHaveLength(1)
    // El nombre de prueba es "Asistente <número>": se mira todo lo demás.
    for (const response of [preview, commit, again]) {
      const { person, ...rest } = response.body
      const { name: _name, ...personRest } = person ?? {}
      expect(JSON.stringify({ ...rest, person: personRest })).not.toContain(dni)
    }
  })

  it('el DNI de alguien de otro evento, uno inexistente o uno parcial no registran nada', async () => {
    const [[foreign]] = await issue(types.other, 1, otherEvent)
    const foreignDni = await dniOf(foreign.id)
    for (const code of [`DNI:${foreignDni}`, 'DNI:39999999', 'DNI:123456']) {
      const result = await stationScan(cookies.gateA, code)
      expect(result.body?.outcome, code).not.toBe('checked_in')
    }
    expect(await checkIns(foreign.id)).toHaveLength(0)
  })

  it('entrenador: en la puerta abre Espectador y en la entrada en calor ENTRENADOR, una vez cada una', async () => {
    const [credentials] = await issue(types.coach, 1)
    const dni = await dniOf(credentials[0].id)
    expect((await stationScan(cookies.gateA, `DNI:${dni}`)).body?.outcome).toBe('checked_in')
    expect((await stationScan(cookies.warmup, `DNI:${dni}`)).body?.outcome).toBe('checked_in')
    expect((await stationScan(cookies.warmup, `DNI:${dni}`)).body?.outcome).toBe('already_used')
    const rows = await checkIns(credentials.map((credential) => credential.id))
    expect(rows).toHaveLength(2)
    expect(new Set(rows.map((row) => row.ticket_id)).size).toBe(2)
  })

  it('una entrada solo del día 2 buscada por DNI hoy no entra', async () => {
    const [[ticket]] = await issue(types.tomorrow, 1)
    const result = await stationScan(cookies.gateA, `DNI:${await dniOf(ticket.id)}`)
    expect(result.body?.outcome, JSON.stringify(result.body)).not.toBe('checked_in')
    expect(await checkIns(ticket.id)).toHaveLength(0)
  })
})

describe('ingreso por fila de la lista offline (sin token del QR)', { retry: 0 }, () => {
  const byTicket = (cookie, ticketId, body = {}) =>
    fetch(`${target.url}/api/tickets/checkin/by-ticket/${ticketId}`, {
      method: 'POST',
      headers: authHeaders(cookie),
      body: JSON.stringify({ eventSlug: event.slug, gate: 'Mesa', ...body }),
    }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }))

  it('admite por id una sola vez, a la par del QR y del código dictado', async () => {
    const [[ticket]] = await issue(types.general, 1)

    const results = await Promise.all([
      byTicket(cookies.admin, ticket.id),
      byTicket(cookies.admin, ticket.id, { offlineScannedAt: new Date().toISOString() }),
      panelScan(cookies.admin, ticket.qr_token),
      stationScan(cookies.gateA, ticket.gate_code),
    ])

    expect(results.filter((result) => result.status >= 500)).toEqual([])
    expect(results.filter(admitted)).toHaveLength(1)
    expect(await checkIns(ticket.id)).toHaveLength(1)

    // Reenviar la cola no crea otro ingreso y dice de quién fue el primero.
    const replay = await byTicket(cookies.admin, ticket.id)
    expect(replay.status).toBe(409)
    expect(replay.body.code).toBe('PLU06')
    expect(await checkIns(ticket.id)).toHaveLength(1)
  })

  it('aplica las mismas reglas que un escaneo: sesión, evento, vigencia, pago y sin ingreso forzado', async () => {
    const [[ticket]] = await issue(types.general, 1)
    const [[tomorrowTicket]] = await issue(types.tomorrow, 1)
    const [[foreign]] = await issue(types.other, 1, otherEvent)
    const [[cancelled]] = await issue(types.general, 1)
    const cancel = await fetch(`${target.url}/api/tickets/guests/${event.slug}/${cancelled.order_id}/cancel`, {
      method: 'POST',
      headers: authHeaders(cookies.admin),
      body: JSON.stringify({ reason: 'auditoría: baja antes de la mesa' }),
    })
    expect(cancel.status).toBe(200)

    const anonymous = await byTicket(null, ticket.id)
    // La cuenta de puesto (Seguridad) no opera el panel.
    const station = await byTicket(cookies.gateA, ticket.id)
    const otherEventTicket = await byTicket(cookies.admin, foreign.id)
    const upcoming = await byTicket(cookies.admin, tomorrowTicket.id)
    const unpaid = await byTicket(cookies.admin, cancelled.id)
    const unknown = await byTicket(cookies.admin, randomUUID())
    const malformed = await byTicket(cookies.admin, 'no-es-un-id')
    const forced = await byTicket(cookies.admin, tomorrowTicket.id, {
      force: 'validity',
      reason: 'auditoría: forzar por fila',
    })

    expect(anonymous.status).toBe(401)
    expect(station.status).toBe(403)
    expect(otherEventTicket.status).toBe(403)
    expect(otherEventTicket.body.code).toBe('event_scope')
    expect(upcoming.status).toBe(409)
    expect(upcoming.body.code).toBe('PLU14')
    expect(unpaid.status).toBe(409)
    expect(unpaid.body.code).toBe('PLU05')
    expect(unknown.status).toBe(404)
    expect(unknown.body.code).toBe('PLU02')
    expect(malformed.status).toBe(400)
    expect(forced.status).toBe(400)
    expect(await checkIns([ticket.id, tomorrowTicket.id, foreign.id, cancelled.id])).toEqual([])
  })
})

describe('reintentos y sincronización repetida', { retry: 0 }, () => {
  it('el mismo ingreso offline reenviado 10 veces a la vez y una más tarde: una fila, y el reenvío sabe que fue suyo', async () => {
    const [[ticket]] = await issue(types.general, 1)
    const payload = {
      qrToken: ticket.qr_token,
      deviceId: 'audit-device-1',
      clientId: randomUUID(),
      offlineScannedAt: new Date().toISOString(),
    }

    const burst = await Promise.all(Array.from({ length: 10 }, () => stationSync(cookies.gateA, payload)))
    const late = await stationSync(cookies.gateA, payload)
    const results = [...burst, late]

    expect(results.filter((result) => result.status >= 500)).toEqual([])
    expect(results.filter((result) => result.status === 200)).toHaveLength(1)
    const conflicts = results.filter((result) => result.status === 409)
    expect(conflicts).toHaveLength(10)
    expect(conflicts.every((result) => result.body.code === 'PLU06')).toBe(true)
    // La cola distingue su propio ingreso de un doble ingreso con este dato.
    expect(conflicts.every((result) => result.body.checkIn?.byCurrentAccount === true)).toBe(true)
    expect(await checkIns(ticket.id)).toHaveLength(1)

    // Otro puesto con la misma entrada sí es un conflicto ajeno.
    const foreign = await stationSync(cookies.gateB, { ...payload, deviceId: 'audit-device-2', clientId: randomUUID() })
    expect(foreign.status).toBe(409)
    expect(foreign.body.checkIn?.byCurrentAccount).toBe(false)
    expect(await checkIns(ticket.id)).toHaveLength(1)
  })

  it('todo ingreso registrado responde con su fila: es lo que la cola sin señal exige para darlo por sincronizado', async () => {
    const [[viaSync], [viaPanel], [viaRow]] = await issue(types.general, 3)

    const responses = [
      [viaSync, await stationSync(cookies.gateA, {
        qrToken: viaSync.qr_token,
        deviceId: 'audit-device-1',
        clientId: randomUUID(),
        offlineScannedAt: new Date().toISOString(),
      })],
      [viaPanel, await panelScan(cookies.admin, viaPanel.qr_token)],
      [viaRow, await fetch(`${target.url}/api/tickets/checkin/by-ticket/${viaRow.id}`, {
        method: 'POST',
        headers: authHeaders(cookies.admin),
        body: JSON.stringify({ eventSlug: event.slug, gate: 'Mesa' }),
      }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }))],
    ]

    for (const [ticket, response] of responses) {
      expect(response.status).toBe(200)
      const rows = await checkIns(ticket.id)
      expect(rows).toHaveLength(1)
      // offlineCheckinSync.confirmsAdmission: sin este id la cola reintenta.
      expect(response.body.checkIn?.id).toBe(rows[0].id)
    }
  })

  it('la sincronización del puesto confirma el ingreso sin devolver datos de la entrada ni de la persona', async () => {
    const [[ticket]] = await issue(types.general, 1)

    const first = await stationSync(cookies.gateA, {
      qrToken: ticket.qr_token,
      deviceId: 'audit-device-1',
      clientId: randomUUID(),
      offlineScannedAt: new Date().toISOString(),
    })

    expect(first.status).toBe(200)
    expect(Object.keys(first.body).sort()).toEqual(['checkIn', 'serverNow'])
    expect(Object.keys(first.body.checkIn).sort()).toEqual(['access_window_key', 'gate', 'id', 'scanned_at'])
    const text = JSON.stringify(first.body)
    for (const secret of [ticket.qr_token, ticket.gate_code, ticket.attendee_dni]) {
      expect(secret).toBeTruthy()
      expect(text).not.toContain(secret)
    }
  })

  it('la vista previa no consume y "No pasa" no registra ingreso', async () => {
    const [[ticket]] = await issue(types.general, 1)

    const previews = await Promise.all(
      Array.from({ length: 5 }, () => stationScan(cookies.gateA, ticket.qr_token, { mode: 'preview' })),
    )
    const denied = await stationScan(cookies.gateA, ticket.qr_token, { mode: 'deny' })

    expect(previews.map((result) => result.body.outcome)).toEqual(Array(5).fill('identified'))
    expect(denied.body.outcome).toBe('denied_by_staff')
    expect(await checkIns(ticket.id)).toEqual([])
    const stored = must(await admin.from('tickets').select('access_activated_at').eq('id', ticket.id).single())
    // Mirar la ficha no traba el día de un pase de 1 día.
    expect(stored.access_activated_at).toBeNull()

    const commit = await stationScan(cookies.gateA, ticket.qr_token, { mode: 'commit' })
    expect(commit.body.outcome).toBe('checked_in')
    const again = await stationScan(cookies.gateA, ticket.qr_token, { mode: 'preview' })
    expect(again.body.outcome).toBe('already_used')
    expect(await checkIns(ticket.id)).toHaveLength(1)
  })
})

describe('la compra de otro no se abre con un mail parecido', { retry: 0 }, () => {
  // Auditoría 09/12 (A-07): el mail se comparaba con ILIKE usando el mail como
  // patrón, y `_` es comodín de un carácter. `ana_perez@…` reclamaba la
  // compra (QR y código de puerta incluidos) de `ana.perez@…`.
  it('el guion bajo del mail no funciona como comodín, ni en la consulta pública ni en la cuenta', async () => {
    const reference = `TORD-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`
    const order = must(
      await admin
        .from('ticket_orders')
        .insert({
          event_id: event.id,
          buyer_name: 'Ana Perez',
          buyer_email: 'ana.perez@plu.test',
          amount: 1000,
          provider: 'manual',
          status: 'aprobado',
          reference,
        })
        .select('id')
        .single(),
    )
    const lookup = (email) =>
      fetch(`${target.url}/api/tickets/orders/lookup?reference=${reference}&email=${encodeURIComponent(email)}`).then(
        (response) => response.status,
      )

    // El mail real sigue abriendo, sin distinguir mayúsculas.
    expect(await lookup('ana.perez@plu.test')).toBe(200)
    expect(await lookup('ANA.Perez@PLU.test')).toBe(200)
    expect(await lookup('ana_perez@plu.test')).toBe(404)
    expect(await lookup('_________@plu.test')).toBe(404)

    const repository = createSupabaseTicketRepository(admin)
    const account = (email) => ({ kind: 'athlete', id: randomUUID(), email, emailVerified: true, documentKeys: [] })
    const owner = await repository.listTicketsForAccount(account('Ana.Perez@plu.test'))
    const lookalike = await repository.listTicketsForAccount(account('ana_perez@plu.test'))
    expect(owner.buyerOrders.map((entry) => entry.order.id)).toEqual([order.id])
    expect(lookalike.buyerOrders).toEqual([])
  })
})
