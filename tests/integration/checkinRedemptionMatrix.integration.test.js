import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import { buildCredentialUrl } from '../../src/lib/credentialQr.js'
import { authHeaders, buildStaffUser, createPrismaDouble, loginStaff } from './helpers/staffSession.js'
import { createSupabaseTestClient, listen } from './helpers/supabaseTestClient.js'

/**
 * Matriz de canje (10/12/2026, antes del Pitbull): cada combinación del puesto
 * con su resultado esperado por escrito, contra Postgres real.
 *
 * Ejes: tipo de entrada × estado × día × puerta × vía (QR, código XXX-XXX,
 * DNI, cola sin señal, planilla), más los competidores. Cada caso verifica
 * tres cosas:
 *   1. el veredicto que ve el puesto (o la planilla / el panel),
 *   2. las filas de `check_ins` de esa credencial, con su `access_window_key`,
 *   3. lo que quedó en `checkin_scan_events` por ese intento (outcome).
 *
 * El reloj de Postgres no se puede mover, así que el "día" se arma con
 * eventos cuyas jornadas caen antes, en y después de hoy (hora argentina):
 *   antes   → jornadas mañana y pasado
 *   día 1   → jornadas hoy y mañana
 *   día 2   → jornadas ayer y hoy
 *   después → jornadas anteayer y ayer (el puesto ya cerró: 410)
 *
 * Lo que ya cubren otros archivos no se repite acá: carreras y concurrencia
 * (doorAdversarial, accreditationEngine, concurrencyGuards), juego de
 * credenciales en la puerta general (doorAdversarial) y el puesto de punta a
 * punta en el navegador (e2e/station-athlete-credential, ensayo #188).
 *
 * Con MATRIX_REPORT=<ruta> deja la tabla observada en Markdown.
 */

const admin = createSupabaseTestClient()
const AR_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
const arDate = (offsetDays = 0) => AR_DAY.format(new Date(Date.now() + offsetDays * 86_400_000))
const TODAY = arDate(0)
const KEY_TODAY = `event_day:${TODAY}`
const WARMUP_KEY_TODAY = `warmup:event_day:${TODAY}`

const GATE = 'gate_tickets'
const WARMUP = 'athletes_coaches'
const ATHLETES_ONLY = 'athletes_only'
const STAFF_ONLY = 'staff_only'

const OUTCOME_BY_CODE = {
  PLU02: 'not_found',
  PLU05: 'not_ready',
  PLU06: 'already_used',
  PLU14: 'not_yet_valid',
  PLU15: 'expired',
  PLU16: 'wrong_zone',
  PLU17: 'otra_jornada',
  event_scope: 'other_event',
}

const createdEventIds = []
const createdAthleteIds = []
const prismaUsers = []
const zones = []
const observed = []
let target
let adminCookie
const fx = {}
let dniSeq = 41_000_000 + Math.floor(Math.random() * 500_000)
let docSeq = 62_000_000 + Math.floor(Math.random() * 500_000)
let listSeq = 0

function must({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

async function createEvent(label, offsets) {
  const created = must(
    await admin
      .from('events')
      .insert({
        slug: `matriz-${label}-${randomUUID()}`,
        title: `Matriz ${label}`,
        venue: 'Test',
        location: 'Test',
        starts_at: new Date(Date.now() + offsets[0] * 86_400_000 - 3_600_000).toISOString(),
        ends_at: new Date(Date.now() + offsets.at(-1) * 86_400_000 + 3_600_000).toISOString(),
        published: true,
        status: 'cupos_limitados',
        requires_membership: false,
        rules: { ticketsEnabled: true },
      })
      .select('id, slug')
      .single(),
  )
  createdEventIds.push(created.id)
  const days = must(
    await admin
      .from('event_days')
      .insert(
        offsets.map((offset, index) => ({
          event_id: created.id,
          day_index: index,
          label: `Día ${index + 1}`,
          date: arDate(offset),
        })),
      )
      .select('id, day_index, date'),
  )
  const byOffset = Object.fromEntries(offsets.map((offset, index) => [offset, days.find((d) => d.day_index === index)]))
  return { ...created, offsets, byOffset, cookies: {} }
}

async function createType(eventRow, { name, mode, usage, offsets, credentials = null }) {
  const type = must(
    await admin
      .from('ticket_types')
      .insert({ event_id: eventRow.id, name, price: 0, qr_validity_mode: mode, access_usage_mode: usage })
      .select('id')
      .single(),
  )
  must(
    await admin
      .from('ticket_type_days')
      .insert(offsets.map((offset) => ({ ticket_type_id: type.id, event_day_id: eventRow.byOffset[offset].id })))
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

/** Tipos de entrada de cada evento: los mismos en los cuatro, para comparar por día. */
async function createTypes(eventRow) {
  const [first, second] = eventRow.offsets
  return {
    genDia: await createType(eventRow, { name: 'General por jornada', mode: 'event_days', usage: 'once_per_event_day', offsets: [first, second] }),
    genTotal: await createType(eventRow, { name: 'General un ingreso', mode: 'event_days', usage: 'once_total', offsets: [first, second] }),
    pase1: await createType(eventRow, { name: 'Pase 1 día', mode: 'first_entry_day', usage: 'once_total', offsets: [first, second] }),
    soloPrimero: await createType(eventRow, { name: 'Sólo jornada 1', mode: 'event_days', usage: 'once_total', offsets: [first] }),
    soloSegundo: await createType(eventRow, { name: 'Sólo jornada 2', mode: 'event_days', usage: 'once_total', offsets: [second] }),
    coach: await createType(eventRow, {
      name: 'Entrenador',
      mode: 'first_entry_day',
      usage: 'once_total',
      offsets: [first, second],
      credentials: [
        { label: 'Espectador', scopes: [GATE] },
        { label: 'ENTRENADOR', scopes: [WARMUP] },
      ],
    }),
  }
}

/** Cuenta de Seguridad del evento, una por (zona, uso): los frenos son por cuenta. */
async function station(eventRow, key, zone = GATE) {
  const cacheKey = `${key}:${zone ?? 'none'}`
  if (eventRow.cookies[cacheKey]) return eventRow.cookies[cacheKey]
  const user = await buildStaffUser({
    role: 'seguridad_plu_arg',
    email: `matriz-${key}-${randomUUID().slice(0, 8)}@pluarg.test`.toLowerCase(),
    eventId: eventRow.id,
    eventSlug: eventRow.slug,
  })
  if (zone) {
    const zoneRow = {
      id: `zone-${zones.length + 1}`,
      eventId: eventRow.id,
      name: `${zone} ${key}`,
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
  const { cookie } = await loginStaff(target.url, { email: user.email, eventSlug: eventRow.slug })
  eventRow.cookies[cacheKey] = cookie
  return cookie
}

async function post(path, cookie, body) {
  const response = await fetch(`${target.url}${path}`, {
    method: 'POST',
    headers: authHeaders(cookie),
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

/** Una persona con su juego de entradas (una o dos credenciales), por la ruta real de cortesías. */
async function issue(eventRow, typeId) {
  dniSeq += 1
  const guest = { fullName: `Asistente ${dniSeq}`, dni: String(dniSeq), email: '' }
  const response = await post(`/api/tickets/guests/${eventRow.slug}`, adminCookie, {
    ticketTypeId: typeId,
    sendEmail: false,
    guests: [guest],
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  const rows = must(
    await admin
      .from('tickets')
      .select('id, order_id, bundle_id, qr_token, gate_code, ticket_code, attendee_dni, credential_label, credential_scopes, status')
      .eq('event_id', eventRow.id)
      .eq('attendee_dni', guest.dni),
  )
  // Espectador (puerta general) primero, como lo imprime el juego.
  rows.sort((a, b) => Number((b.credential_scopes ?? [GATE]).includes(GATE)) - Number((a.credential_scopes ?? [GATE]).includes(GATE)))
  return { kind: 'ticket', event: eventRow, ticket: rows[0], tickets: rows, ids: rows.map((row) => row.id) }
}

async function updateTickets(subject, patch) {
  must(await admin.from('tickets').update(patch).in('id', subject.ids).select('id'))
}

async function cancelOrder(subject, reason = 'matriz: baja antes de la puerta') {
  const response = await post(`/api/tickets/guests/${subject.event.slug}/${subject.ticket.order_id}/cancel`, adminCookie, { reason })
  expect(response.status, JSON.stringify(response.body)).toBe(200)
}

/** Pasa la orden de cortesía a Mercado Pago para poder recorrer reembolsos por la función real. */
async function asMercadoPagoOrder(subject, amount = 1000) {
  must(
    await admin
      .from('ticket_orders')
      .update({ provider: 'mercado_pago', amount, currency: 'ARS' })
      .eq('id', subject.ticket.order_id)
      .select('id'),
  )
}

function applyPayment(subject, externalId, status, amount = 1000) {
  return admin.rpc('apply_ticket_mercado_pago_payment', {
    p_order_id: subject.ticket.order_id,
    p_external_payment_id: externalId,
    p_status: status,
    p_amount: amount,
    p_currency: 'ARS',
  })
}

async function setOverride(subject, fromOffsetMs, untilOffsetMs) {
  const response = await fetch(`${target.url}/api/tickets/${subject.ticket.id}/access-override`, {
    method: 'PUT',
    headers: authHeaders(adminCookie),
    body: JSON.stringify({
      enabled: true,
      validFrom: new Date(Date.now() + fromOffsetMs).toISOString(),
      validUntil: new Date(Date.now() + untilOffsetMs).toISOString(),
    }),
  })
  expect(response.status, await response.text()).toBe(200)
}

async function athlete(eventRow, { status = 'confirmada', dayOffset }) {
  docSeq += 1
  const row = must(
    await admin
      .from('athletes')
      .insert({
        full_name: `Competidor ${docSeq}`,
        document_id: String(docSeq),
        email: `matriz-atleta-${docSeq}@pluarg.test`,
        status: 'registrado',
      })
      .select('id, credential_token, document_id')
      .single(),
  )
  createdAthleteIds.push(row.id)
  const registration = must(
    await admin
      .from('event_registrations')
      .insert({
        event_id: eventRow.id,
        athlete_id: row.id,
        division: 'Open',
        category: 'Raw',
        status,
        event_day_id: eventRow.byOffset[dayOffset].id,
      })
      .select('id')
      .single(),
  )
  const code = must(await admin.from('athlete_gate_codes').select('gate_code').eq('athlete_id', row.id).single())
  return {
    kind: 'registration',
    event: eventRow,
    registrationId: registration.id,
    qr: buildCredentialUrl({ code: row.credential_token }),
    gateCode: code.gate_code,
    dni: row.document_id,
  }
}

// ---------------------------------------------------------------------------
// Vías: todas devuelven { verdict, raw }.
// ---------------------------------------------------------------------------

function stationVerdict(response) {
  if (response.status === 410) return 'puesto_cerrado'
  if (response.status === 200) return response.body?.outcome ?? 'sin_outcome'
  return OUTCOME_BY_CODE[response.body?.code] ?? `http_${response.status}`
}

function routeVerdict(response) {
  if (response.status === 200 || response.status === 201) return 'checked_in'
  if (response.status === 410) return 'puesto_cerrado'
  return OUTCOME_BY_CODE[response.body?.code] ?? `http_${response.status}`
}

const VIAS = {
  qr: (subject, cookie) =>
    post('/api/tickets/checkin/station', cookie, {
      eventSlug: subject.event.slug,
      code: subject.kind === 'ticket' ? subject.ticket.qr_token : subject.qr,
    }).then((raw) => ({ verdict: stationVerdict(raw), raw })),
  codigo: (subject, cookie) =>
    post('/api/tickets/checkin/station', cookie, {
      eventSlug: subject.event.slug,
      code: subject.kind === 'ticket' ? subject.ticket.gate_code : subject.gateCode,
    }).then((raw) => ({ verdict: stationVerdict(raw), raw })),
  dni: (subject, cookie) =>
    post('/api/tickets/checkin/station', cookie, {
      eventSlug: subject.event.slug,
      code: `DNI:${subject.kind === 'ticket' ? subject.ticket.attendee_dni : subject.dni}`,
    }).then((raw) => ({ verdict: stationVerdict(raw), raw })),
  sinSenal: (subject, cookie, { scannedAt = new Date() } = {}) =>
    post('/api/tickets/checkin/station/sync', cookie, {
      eventSlug: subject.event.slug,
      kind: subject.kind,
      ...(subject.kind === 'ticket' ? { qrToken: subject.ticket.qr_token } : { registrationId: subject.registrationId }),
      offlineScannedAt: scannedAt.toISOString(),
      deviceId: 'matriz-puesto',
      clientId: randomUUID(),
    }).then((raw) => ({ verdict: routeVerdict(raw), raw })),
  planilla: (subject, _cookie, { markedAt = new Date() } = {}) => {
    listSeq += 1
    const ref = subject.kind === 'ticket'
      ? subject.ticket.ticket_code
      : `INS-${subject.registrationId.slice(0, 8).toUpperCase()}`
    return post('/api/tickets/checkin/paper', adminCookie, {
      eventSlug: subject.event.slug,
      listReference: `MATRIZ-${listSeq}`,
      entries: [{ ref, markedAt: markedAt.toISOString() }],
    }).then((raw) => ({ verdict: raw.body?.results?.[0]?.outcome ?? `http_${raw.status}`, raw }))
  },
  panel: (subject) =>
    (subject.kind === 'ticket'
      ? post(`/api/tickets/checkin/${encodeURIComponent(subject.ticket.qr_token)}`, adminCookie, {
          eventSlug: subject.event.slug,
          gate: 'Panel',
        })
      : post(`/api/tickets/registrations/${subject.registrationId}/checkin`, adminCookie, {
          eventSlug: subject.event.slug,
          gate: 'Panel',
        })
    ).then((raw) => ({ verdict: routeVerdict(raw), raw })),
}

async function rowsOf(subject) {
  const query = admin.from('check_ins').select('id, access_window_key')
  const rows = must(
    await (subject.kind === 'ticket' ? query.in('ticket_id', subject.ids) : query.eq('registration_id', subject.registrationId)),
  )
  return rows
}

async function scanEventsOf(subject, { orphan = false } = {}) {
  const query = admin.from('checkin_scan_events').select('id, outcome, recorded_at').eq('event_id', subject.event.id)
  if (orphan) return must(await query.is('ticket_id', null).is('registration_id', null))
  return must(
    await (subject.kind === 'ticket' ? query.in('ticket_id', subject.ids) : query.eq('registration_id', subject.registrationId)),
  )
}

/**
 * Corre un caso y verifica las tres cosas. `expected`:
 *   verdict: lo que ve quien escanea
 *   keys:    todas las `access_window_key` de la credencial DESPUÉS del intento
 *   scan:    outcome que tiene que quedar en checkin_scan_events por este
 *            intento, o null si esta vía no deja rastro
 *   orphanScan: el rastro no lleva credencial (no encontrada)
 */
async function check(row, { subject, via, cookie, options, expected }) {
  const orphan = Boolean(expected.orphanScan)
  const before = await scanEventsOf(subject, { orphan })
  const { verdict, raw } = await VIAS[via](subject, cookie, options)
  const after = await rowsOf(subject)
  const events = await scanEventsOf(subject, { orphan })
  const fresh = events.filter((event) => !before.some((old) => old.id === event.id))
  const keys = after.map((r) => r.access_window_key).sort()
  const scan = fresh.map((event) => event.outcome).join(',') || null
  observed.push({ ...row, via, verdict, keys: keys.join(' + ') || '—', scan: scan ?? '—', expected })

  const context = `${row.caso} · ${via} · ${JSON.stringify(raw.body)?.slice(0, 300)}`
  expect(verdict, context).toBe(expected.verdict)
  expect(keys, context).toEqual([...expected.keys].sort())
  if (expected.scan === null) expect(fresh, context).toEqual([])
  else expect(scan, context).toBe(expected.scan)
}

const admitted = (keys) => ({ verdict: 'checked_in', keys, scan: 'checked_in' })
const rejected = (verdict, keys = []) => ({ verdict, keys, scan: verdict })

beforeAll(async () => {
  target = listen(createApp({ supabaseAdmin: admin, prisma: createPrismaDouble(prismaUsers, { zones }) }))
  const adminUser = await buildStaffUser({ role: 'admin_plu_arg', email: `matriz-admin-${randomUUID().slice(0, 8)}@pluarg.test` })
  prismaUsers.push(adminUser)
  adminCookie = (await loginStaff(target.url, { email: adminUser.email })).cookie

  fx.antes = await createEvent('antes', [1, 2])
  fx.dia1 = await createEvent('dia1', [0, 1])
  fx.dia2 = await createEvent('dia2', [-1, 0])
  fx.despues = await createEvent('despues', [-2, -1])
  for (const eventRow of [fx.antes, fx.dia1, fx.dia2, fx.despues]) eventRow.types = await createTypes(eventRow)
}, 120_000)

afterAll(async () => {
  for (const eventId of createdEventIds) {
    await admin.from('checkin_scan_events').delete().eq('event_id', eventId)
    await admin.from('check_ins').delete().eq('event_id', eventId)
    await admin.from('event_registrations').delete().eq('event_id', eventId)
    await admin.from('tickets').delete().eq('event_id', eventId)
    // Los reembolsos del grupo C dejan pagos de Mercado Pago colgando de la orden.
    const orders = must(await admin.from('ticket_orders').select('id').eq('event_id', eventId))
    if (orders.length) await admin.from('ticket_payments').delete().in('order_id', orders.map((order) => order.id))
    await admin.from('ticket_orders').delete().eq('event_id', eventId)
    await admin.from('ticket_types').delete().eq('event_id', eventId)
    await admin.from('event_days').delete().eq('event_id', eventId)
    await admin.from('events').delete().eq('id', eventId)
  }
  if (createdAthleteIds.length) await admin.from('athletes').delete().in('id', createdAthleteIds)
  await target?.close()
  if (process.env.MATRIX_REPORT) writeFileSync(process.env.MATRIX_REPORT, renderReport())
})

function renderReport() {
  const lines = [
    '| Grupo | Caso | Vía | Puerta | Veredicto | check_ins (access_window_key) | checkin_scan_events | ¿Coincide? |',
    '|---|---|---|---|---|---|---|---|',
  ]
  for (const row of observed) {
    const ok = row.verdict === row.expected.verdict
    lines.push(`| ${row.grupo} | ${row.caso} | ${row.via} | ${row.puerta} | ${row.verdict} | ${row.keys} | ${row.scan} | ${ok ? 'sí' : `NO (esperado ${row.expected.verdict})`} |`)
  }
  return `${lines.join('\n')}\n`
}

// ---------------------------------------------------------------------------
// A. Tipo de entrada × día (pagada, puerta general, QR)
// ---------------------------------------------------------------------------

describe('A. tipo × día: entrada pagada por la puerta general, con el QR', { retry: 0 }, () => {
  const cases = [
    ['antes', 'general por jornada', 'genDia', null, rejected('not_yet_valid')],
    ['antes', 'general un ingreso', 'genTotal', null, rejected('not_yet_valid')],
    ['antes', 'pase 1 día sin elegir', 'pase1', null, rejected('not_yet_valid')],
    ['antes', 'pase 1 día con jornada elegida', 'pase1', { chosen: 1 }, rejected('not_yet_valid')],
    ['dia1', 'general por jornada', 'genDia', null, admitted([KEY_TODAY])],
    ['dia1', 'general un ingreso', 'genTotal', null, admitted(['once_total'])],
    ['dia1', 'pase 1 día sin elegir (traba hoy)', 'pase1', null, admitted([KEY_TODAY])],
    ['dia1', 'pase 1 día elegido para hoy', 'pase1', { chosen: 0 }, admitted([KEY_TODAY])],
    ['dia1', 'pase 1 día elegido para mañana', 'pase1', { chosen: 1 }, rejected('not_yet_valid')],
    ['dia1', 'sólo jornada 2 (mañana)', 'soloSegundo', null, rejected('not_yet_valid')],
    ['dia2', 'general por jornada', 'genDia', null, admitted([KEY_TODAY])],
    ['dia2', 'general un ingreso', 'genTotal', null, admitted(['once_total'])],
    ['dia2', 'pase 1 día sin elegir (traba hoy)', 'pase1', null, admitted([KEY_TODAY])],
    ['dia2', 'pase 1 día elegido para hoy', 'pase1', { chosen: 0 }, admitted([KEY_TODAY])],
    ['dia2', 'pase 1 día elegido para ayer', 'pase1', { chosen: -1 }, rejected('expired')],
    ['dia2', 'pase 1 día trabado ayer (ya lo usó)', 'pase1', { activatedDaysAgo: 1 }, rejected('expired')],
    ['dia2', 'sólo jornada 1 (ayer)', 'soloPrimero', null, rejected('expired')],
  ]
  for (const [day, label, type, setup, expected] of cases) {
    it(`${day} · ${label} → ${expected.verdict}`, async () => {
      const eventRow = fx[day]
      const subject = await issue(eventRow, eventRow.types[type])
      if (setup?.chosen !== undefined) {
        await updateTickets(subject, { chosen_event_day_id: eventRow.byOffset[setup.chosen].id })
      }
      if (setup?.activatedDaysAgo) {
        await updateTickets(subject, {
          access_activated_at: new Date(Date.now() - setup.activatedDaysAgo * 86_400_000).toISOString(),
        })
      }
      await check({ grupo: 'A tipo×día', caso: `${day} · ${label}`, puerta: 'general' }, {
        subject,
        via: 'qr',
        cookie: await station(eventRow, 'a'),
        expected,
      })
    })
  }

  it('después · el puesto ya cerró: la cuenta de Seguridad ni siquiera inicia sesión (410)', async () => {
    await expect(station(fx.despues, 'a')).rejects.toThrow(/410.*security_event_closed/)
    observed.push({
      grupo: 'A tipo×día',
      caso: 'despues · cualquier entrada',
      via: 'login del puesto',
      puerta: 'general',
      verdict: 'puesto_cerrado',
      keys: '—',
      scan: '—',
      expected: { verdict: 'puesto_cerrado' },
    })
  })

  for (const [label, type] of [['general por jornada', 'genDia'], ['pase 1 día', 'pase1']]) {
    it(`después · ${label}: el panel dice vencida y no registra ingreso`, async () => {
      const subject = await issue(fx.despues, fx.despues.types[type])
      await check({ grupo: 'A tipo×día', caso: `despues · ${label}`, puerta: 'panel' }, {
        subject,
        via: 'panel',
        expected: rejected('expired'),
      })
    })
  }
})

// ---------------------------------------------------------------------------
// B. Segundo escaneo el mismo día
// ---------------------------------------------------------------------------

describe('B. segundo escaneo el mismo día', { retry: 0 }, () => {
  const cases = [
    ['general por jornada', 'genDia', [KEY_TODAY]],
    ['general un ingreso', 'genTotal', ['once_total']],
    ['pase 1 día', 'pase1', [KEY_TODAY]],
  ]
  for (const [label, type, keys] of cases) {
    it(`día 1 · ${label}: el segundo QR es "ya ingresó" y no suma fila`, async () => {
      const subject = await issue(fx.dia1, fx.dia1.types[type])
      const cookie = await station(fx.dia1, 'b')
      expect((await VIAS.qr(subject, cookie)).verdict).toBe('checked_in')
      await check({ grupo: 'B repetido', caso: `dia1 · ${label} (2.º escaneo)`, puerta: 'general' }, {
        subject,
        via: 'qr',
        cookie: await station(fx.dia1, 'b2'),
        expected: rejected('already_used', keys),
      })
    })
  }
})

// ---------------------------------------------------------------------------
// C. Estado de la entrada / de la orden (día 1, general por jornada, QR)
// ---------------------------------------------------------------------------

describe('C. estado de la entrada y de la orden', { retry: 0 }, () => {
  const run = (caso, prepare, expected, { knownGap = false } = {}) =>
    (knownGap ? it.fails : it)(`${caso} → ${expected.verdict}${knownGap ? ' [HUECO CONOCIDO: hoy entra]' : ''}`, async () => {
      const subject = await issue(fx.dia1, fx.dia1.types.genDia)
      const ticketStatus = await prepare(subject)
      if (ticketStatus) {
        const current = must(await admin.from('tickets').select('status').eq('id', subject.ticket.id).single())
        expect(current.status, `${caso}: estado de la entrada`).toBe(ticketStatus)
      }
      await check({ grupo: 'C estado', caso, puerta: 'general' }, {
        subject,
        via: 'qr',
        cookie: await station(fx.dia1, 'c'),
        expected,
      })
    })

  run('pagada', async () => 'pagada', admitted([KEY_TODAY]))
  run('pendiente de pago', async (subject) => {
    await updateTickets(subject, { status: 'pendiente_pago' })
    return 'pendiente_pago'
  }, rejected('not_ready'))
  run('cancelada por el staff', async (subject) => {
    await cancelOrder(subject)
    return 'cancelada'
  }, rejected('not_ready'))
  run('orden reembolsada por Mercado Pago', async (subject) => {
    await asMercadoPagoOrder(subject)
    const paymentId = `mp-${randomUUID()}`
    must(await applyPayment(subject, paymentId, 'aprobado'))
    must(await applyPayment(subject, paymentId, 'reembolsado'))
    return 'cancelada'
  }, rejected('not_ready'))
  run('reembolso con otro pago todavía pendiente (A-03)', async (subject) => {
    await asMercadoPagoOrder(subject)
    const approved = `mp-${randomUUID()}`
    must(await applyPayment(subject, approved, 'aprobado'))
    must(await applyPayment(subject, `mp-${randomUUID()}`, 'pendiente'))
    must(await applyPayment(subject, approved, 'reembolsado'))
    return 'pendiente_pago'
  }, rejected('not_ready'))
  run('cancelada y marcada para devolver (needs_refund) con pago tardío', async (subject) => {
    await cancelOrder(subject)
    await asMercadoPagoOrder(subject)
    must(
      await admin
        .from('ticket_orders')
        .update({ needs_refund: true, refund_flagged_at: new Date().toISOString() })
        .eq('id', subject.ticket.order_id)
        .select('id'),
    )
    must(await applyPayment(subject, `mp-${randomUUID()}`, 'aprobado'))
    return 'cancelada'
  }, rejected('not_ready'))
  // Hallazgo de la matriz (10/12): `apply_ticket_mercado_pago_payment` no mira
  // `ticket_orders.cancelled_at`. Un pago aprobado tarde sobre una orden que el
  // staff dio de baja a propósito la reabre y la entrada vuelve a "pagada"
  // (20280113 cerró esa puerta sólo en `staff_reopen_cancelled_ticket_order`).
  // `it.fails` mientras siga así: cuando se arregle, este caso se pone rojo y
  // hay que pasarlo a `it`.
  run('cancelada por el staff y después aprobada tarde por Mercado Pago', async (subject) => {
    await cancelOrder(subject, 'matriz: baja a propósito del staff')
    await asMercadoPagoOrder(subject)
    must(await applyPayment(subject, `mp-${randomUUID()}`, 'aprobado'))
    return null
  }, rejected('not_ready'), { knownGap: true })
  run('vigencia individual ya vencida', async (subject) => {
    await setOverride(subject, -3 * 3_600_000, -3_600_000)
    return 'pagada'
  }, rejected('expired'))
})

// ---------------------------------------------------------------------------
// D. Vigencia individual (override)
// ---------------------------------------------------------------------------

describe('D. vigencia individual', { retry: 0 }, () => {
  const now = [-3_600_000, 3_600_000]
  const cases = [
    ['antes', 'abierta ahora en un evento que no empezó', 'genDia', now, null, admitted(['once_total'])],
    ['dia1', 'que empieza en una hora', 'genDia', [3_600_000, 7_200_000], null, rejected('not_yet_valid')],
    ['dia2', 'abierta ahora sobre un pase trabado ayer', 'pase1', now, { activatedDaysAgo: 1 }, admitted(['once_total'])],
  ]
  for (const [day, label, type, window, setup, expected] of cases) {
    it(`${day} · ${label} → ${expected.verdict}`, async () => {
      const eventRow = fx[day]
      const subject = await issue(eventRow, eventRow.types[type])
      if (setup?.activatedDaysAgo) {
        await updateTickets(subject, {
          access_activated_at: new Date(Date.now() - setup.activatedDaysAgo * 86_400_000).toISOString(),
        })
      }
      await setOverride(subject, window[0], window[1])
      await check({ grupo: 'D vigencia individual', caso: `${day} · ${label}`, puerta: 'general' }, {
        subject,
        via: 'qr',
        cookie: await station(eventRow, 'd'),
        expected,
      })
    })
  }

  it('después · abierta ahora, por el panel: entra (el panel no depende del cierre del puesto)', async () => {
    const subject = await issue(fx.despues, fx.despues.types.genDia)
    await setOverride(subject, ...now)
    await check({ grupo: 'D vigencia individual', caso: 'despues · abierta ahora', puerta: 'panel' }, {
      subject,
      via: 'panel',
      expected: admitted(['once_total']),
    })
  })
})

// ---------------------------------------------------------------------------
// E. Puerta (zona del puesto)
// ---------------------------------------------------------------------------

describe('E. puerta: zona del puesto', { retry: 0 }, () => {
  const cases = [
    ['general', GATE, 'genDia', 0, admitted([KEY_TODAY])],
    ['entrada en calor', WARMUP, 'genDia', 0, rejected('wrong_zone')],
    ['sólo atletas', ATHLETES_ONLY, 'genDia', 0, rejected('wrong_zone')],
    ['sólo staff', STAFF_ONLY, 'genDia', 0, rejected('wrong_zone')],
    ['cuenta sin zona', null, 'genDia', 0, admitted([KEY_TODAY])],
    ['entrenador: Espectador en la entrada en calor', WARMUP, 'coach', 0, rejected('wrong_zone')],
    ['entrenador: ENTRENADOR en la entrada en calor', WARMUP, 'coach', 1, admitted([KEY_TODAY])],
    ['entrenador: ENTRENADOR en la puerta general', GATE, 'coach', 1, rejected('wrong_zone')],
  ]
  for (const [label, zone, type, credentialIndex, expected] of cases) {
    it(`día 1 · ${label} → ${expected.verdict}`, async () => {
      const issued = await issue(fx.dia1, fx.dia1.types[type])
      const credential = issued.tickets[credentialIndex]
      expect(credential, `${label}: el juego no tiene la credencial ${credentialIndex}`).toBeTruthy()
      const subject = { ...issued, ticket: credential, ids: [credential.id] }
      await check({ grupo: 'E puerta', caso: `dia1 · ${label}`, puerta: zone ?? 'sin zona' }, {
        subject,
        via: 'qr',
        cookie: await station(fx.dia1, 'e', zone),
        expected,
      })
    })
  }
})

// ---------------------------------------------------------------------------
// F. Vía × resultado (día 1, general por jornada)
// ---------------------------------------------------------------------------

describe('F. vía × resultado: el mismo veredicto entre por donde entre', { retry: 0 }, () => {
  const VIA_NAMES = ['qr', 'codigo', 'dni', 'sinSenal', 'planilla']
  for (const via of VIA_NAMES) {
    it(`${via} · válida → entra`, async () => {
      const subject = await issue(fx.dia1, fx.dia1.types.genDia)
      await check({ grupo: 'F vía', caso: 'válida', puerta: 'general' }, {
        subject, via, cookie: await station(fx.dia1, `f-${via}`), expected: admitted([KEY_TODAY]),
      })
    })

    it(`${via} · ya ingresó hoy por QR → ya usada`, async () => {
      const subject = await issue(fx.dia1, fx.dia1.types.genDia)
      expect((await VIAS.qr(subject, await station(fx.dia1, 'f-previo'))).verdict).toBe('checked_in')
      await check({ grupo: 'F vía', caso: 'ya ingresó hoy', puerta: 'general' }, {
        subject, via, cookie: await station(fx.dia1, `f-${via}`), expected: rejected('already_used', [KEY_TODAY]),
      })
    })

    it(`${via} · pendiente de pago → no habilitada`, async () => {
      const subject = await issue(fx.dia1, fx.dia1.types.genDia)
      await updateTickets(subject, { status: 'pendiente_pago' })
      await check({ grupo: 'F vía', caso: 'pendiente de pago', puerta: 'general' }, {
        subject, via, cookie: await station(fx.dia1, `f-${via}`), expected: rejected('not_ready'),
      })
    })

    it(`${via} · cancelada → ${via === 'dni' ? 'no encontrada (el DNI no ofrece canceladas)' : 'no habilitada'}`, async () => {
      const subject = await issue(fx.dia1, fx.dia1.types.genDia)
      await cancelOrder(subject)
      await check({ grupo: 'F vía', caso: 'cancelada', puerta: 'general' }, {
        subject,
        via,
        cookie: await station(fx.dia1, `f-${via}`),
        expected: via === 'dni' ? { verdict: 'not_found', keys: [], scan: 'not_found', orphanScan: true } : rejected('not_ready'),
      })
    })

    it(`${via} · todavía no habilitada (sólo mañana) → todavía no`, async () => {
      const subject = await issue(fx.dia1, fx.dia1.types.soloSegundo)
      await check({ grupo: 'F vía', caso: 'sólo mañana', puerta: 'general' }, {
        subject, via, cookie: await station(fx.dia1, `f-${via}`), expected: rejected('not_yet_valid'),
      })
    })

    if (via !== 'planilla') {
      it(`${via} · en la entrada en calor → otra zona`, async () => {
        const subject = await issue(fx.dia1, fx.dia1.types.genDia)
        await check({ grupo: 'F vía', caso: 'zona equivocada', puerta: 'entrada en calor' }, {
          subject, via, cookie: await station(fx.dia1, `f-${via}`, WARMUP), expected: rejected('wrong_zone'),
        })
      })
    }
  }

  it('sin señal · escaneado ayer y sincronizado hoy (por jornada) → no se registra', async () => {
    const subject = await issue(fx.dia1, fx.dia1.types.genDia)
    await check({ grupo: 'F vía', caso: 'cola de otro día', puerta: 'general' }, {
      subject,
      via: 'sinSenal',
      cookie: await station(fx.dia1, 'f-ayer'),
      options: { scannedAt: new Date(Date.now() - 86_400_000) },
      // PLU17: la cola de otra jornada queda a revisión; el rastro la anota como inválida.
      expected: { verdict: 'otra_jornada', keys: [], scan: 'invalid' },
    })
  })

  it('planilla · marcada ayer → queda a revisión, sin ingreso', async () => {
    const subject = await issue(fx.dia1, fx.dia1.types.genDia)
    await check({ grupo: 'F vía', caso: 'planilla de otro día', puerta: 'general' }, {
      subject,
      via: 'planilla',
      options: { markedAt: new Date(Date.now() - 86_400_000) },
      expected: { verdict: 'other_day', keys: [], scan: 'invalid' },
    })
  })
})

// ---------------------------------------------------------------------------
// G. Competidores
// ---------------------------------------------------------------------------

describe('G. competidores', { retry: 0 }, () => {
  const cases = [
    // [día, caso, estado, compite (offset), zona, vía, esperado]
    ['dia1', 'confirmada, compite hoy', 'confirmada', 0, GATE, 'qr', admitted([KEY_TODAY])],
    ['dia1', 'confirmada, compite hoy', 'confirmada', 0, WARMUP, 'qr', admitted([WARMUP_KEY_TODAY])],
    ['dia1', 'confirmada, compite hoy', 'confirmada', 0, ATHLETES_ONLY, 'qr', admitted([KEY_TODAY])],
    ['dia1', 'confirmada, compite hoy', 'confirmada', 0, STAFF_ONLY, 'qr', rejected('wrong_zone')],
    ['dia1', 'confirmada, compite hoy', 'confirmada', 0, GATE, 'codigo', admitted([KEY_TODAY])],
    ['dia1', 'confirmada, compite hoy', 'confirmada', 0, GATE, 'dni', admitted([KEY_TODAY])],
    ['dia1', 'confirmada, compite hoy', 'confirmada', 0, GATE, 'sinSenal', admitted([KEY_TODAY])],
    ['dia1', 'confirmada, compite hoy', 'confirmada', 0, GATE, 'planilla', admitted([KEY_TODAY])],
    ['dia1', 'confirmada, compite mañana', 'confirmada', 1, GATE, 'qr', admitted([KEY_TODAY])],
    ['dia1', 'confirmada, compite mañana', 'confirmada', 1, WARMUP, 'qr', rejected('wrong_zone')],
    ['dia1', 'confirmada, compite mañana', 'confirmada', 1, WARMUP, 'codigo', rejected('wrong_zone')],
    ['dia1', 'confirmada, compite mañana', 'confirmada', 1, WARMUP, 'sinSenal', rejected('wrong_zone')],
    ['dia1', 'observada', 'observada', 0, GATE, 'qr', rejected('not_ready')],
    ['dia1', 'observada', 'observada', 0, GATE, 'codigo', rejected('not_ready')],
    ['dia1', 'observada', 'observada', 0, GATE, 'dni', rejected('not_ready')],
    ['dia1', 'observada', 'observada', 0, GATE, 'sinSenal', rejected('not_ready')],
    ['dia1', 'observada', 'observada', 0, GATE, 'planilla', rejected('not_ready')],
    ['dia1', 'observada', 'observada', 0, WARMUP, 'qr', rejected('not_ready')],
    ['dia1', 'pendiente de pago', 'pendiente_pago', 0, GATE, 'qr', rejected('not_ready')],
    ['dia1', 'pagada sin confirmar', 'pagada', 0, GATE, 'qr', rejected('not_ready')],
    // La inscripción cancelada no se ubica en el puesto: "no encontrada" (la
    // entrada cancelada, en cambio, dice "no habilitada"). La planilla la
    // ubica por número y dice "no habilitada".
    ['dia1', 'cancelada', 'cancelada', 0, GATE, 'qr', { verdict: 'not_found', keys: [], scan: 'not_found', orphanScan: true }],
    ['dia1', 'cancelada', 'cancelada', 0, GATE, 'codigo', { verdict: 'not_found', keys: [], scan: 'not_found', orphanScan: true }],
    ['dia1', 'cancelada', 'cancelada', 0, GATE, 'dni', { verdict: 'not_found', keys: [], scan: 'not_found', orphanScan: true }],
    ['dia1', 'cancelada', 'cancelada', 0, GATE, 'planilla', rejected('not_ready')],
    ['antes', 'confirmada, el torneo no empezó', 'confirmada', 1, GATE, 'qr', rejected('not_yet_valid')],
    ['antes', 'confirmada, el torneo no empezó', 'confirmada', 1, WARMUP, 'qr', rejected('not_yet_valid')],
    ['dia2', 'confirmada, compitió ayer', 'confirmada', -1, GATE, 'qr', admitted([KEY_TODAY])],
    ['dia2', 'confirmada, compitió ayer', 'confirmada', -1, WARMUP, 'qr', rejected('wrong_zone')],
    ['dia2', 'confirmada, compite hoy', 'confirmada', 0, WARMUP, 'qr', admitted([WARMUP_KEY_TODAY])],
    ['despues', 'confirmada, el torneo terminó', 'confirmada', -1, null, 'panel', rejected('expired')],
  ]
  for (const [day, label, status, dayOffset, zone, via, expected] of cases) {
    it(`${day} · ${label} · ${zone ?? 'panel'} · ${via} → ${expected.verdict}`, async () => {
      const eventRow = fx[day]
      const subject = await athlete(eventRow, { status, dayOffset })
      await check({ grupo: 'G competidor', caso: `${day} · ${label}`, puerta: zone ?? 'panel' }, {
        subject,
        via,
        cookie: via === 'panel' || via === 'planilla' ? null : await station(eventRow, `g-${via}`, zone),
        expected,
      })
    })
  }

  it('día 1 · confirmada, compite hoy: puerta y después entrada en calor, una fila en cada una; repetir calor es "ya ingresó"', async () => {
    const subject = await athlete(fx.dia1, { status: 'confirmada', dayOffset: 0 })
    expect((await VIAS.qr(subject, await station(fx.dia1, 'g-qr', GATE))).verdict).toBe('checked_in')
    await check({ grupo: 'G competidor', caso: 'dia1 · puerta y después calor', puerta: WARMUP }, {
      subject, via: 'qr', cookie: await station(fx.dia1, 'g-qr', WARMUP), expected: admitted([KEY_TODAY, WARMUP_KEY_TODAY]),
    })
    await check({ grupo: 'G competidor', caso: 'dia1 · calor repetido', puerta: WARMUP }, {
      subject, via: 'qr', cookie: await station(fx.dia1, 'g-qr2', WARMUP), expected: rejected('already_used', [KEY_TODAY, WARMUP_KEY_TODAY]),
    })
    await check({ grupo: 'G competidor', caso: 'dia1 · puerta repetida', puerta: GATE }, {
      subject, via: 'qr', cookie: await station(fx.dia1, 'g-qr2', GATE), expected: rejected('already_used', [KEY_TODAY, WARMUP_KEY_TODAY]),
    })
  })
})
