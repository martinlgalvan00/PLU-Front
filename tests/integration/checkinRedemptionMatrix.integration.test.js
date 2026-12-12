import { randomBytes, randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import { buildCredentialUrl } from '../../src/lib/credentialQr.js'
import { athleteSessionCookie, createTestAthlete } from './helpers/athleteSession.js'
import { manualChannelsOpen } from './helpers/platformToggles.js'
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
      // La pestaña DNI lo manda: un DNI sin la marca (leído por cámara) no busca a nadie.
      dniEntry: 'typed',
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
  target = listen(
    createApp({
      supabaseAdmin: admin,
      prisma: createPrismaDouble(prismaUsers, { zones }),
      platformSettingsRepository: manualChannelsOpen(),
    }),
  )
  const adminUser = await buildStaffUser({ role: 'admin_plu_arg', email: `matriz-admin-${randomUUID().slice(0, 8)}@pluarg.test` })
  prismaUsers.push(adminUser)
  adminCookie = (await loginStaff(target.url, { email: adminUser.email })).cookie

  fx.antes = await createEvent('antes', [1, 2])
  fx.dia1 = await createEvent('dia1', [0, 1])
  fx.dia2 = await createEvent('dia2', [-1, 0])
  fx.despues = await createEvent('despues', [-2, -1])
  for (const eventRow of [fx.antes, fx.dia1, fx.dia2, fx.despues]) eventRow.types = await createTypes(eventRow)
  // Entradas que se COMPRAN (grupo H): con precio, sin la ruta de cortesías.
  fx.dia1.types.compra = must(
    await admin
      .from('ticket_types')
      .insert({ event_id: fx.dia1.id, name: 'Compra general', price: 12000, qr_validity_mode: 'event_days', access_usage_mode: 'once_per_event_day' })
      .select('id')
      .single(),
  ).id
  must(
    await admin
      .from('ticket_type_days')
      .insert([0, 1].map((offset) => ({ ticket_type_id: fx.dia1.types.compra, event_day_id: fx.dia1.byOffset[offset].id })))
      .select('ticket_type_id'),
  )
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
  if (createdAthleteIds.length) {
    // Las inscripciones pagas (grupo I) dejan órdenes, sesiones y documentos del atleta.
    const athleteOrders = must(await admin.from('athlete_payment_orders').select('id').in('athlete_id', createdAthleteIds))
    if (athleteOrders.length) {
      await admin.from('athlete_payments').delete().in('order_id', athleteOrders.map((order) => order.id))
    }
    await admin.from('athlete_payment_orders').delete().in('athlete_id', createdAthleteIds)
    await admin.from('athlete_sessions').delete().in('athlete_id', createdAthleteIds)
    await admin.from('athlete_documents').delete().in('athlete_id', createdAthleteIds)
    await admin.from('athletes').delete().in('id', createdAthleteIds)
  }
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
    // 12/12: la credencial mostrada no abre la zona pero la otra de su juego
    // sí; el puesto escanea esa (preferZoneSibling). El ingreso queda en ella.
    ['entrenador: Espectador en la entrada en calor (entra con su ENTRENADOR)', WARMUP, 'coach', 0, admitted([KEY_TODAY]), 1],
    ['entrenador: ENTRENADOR en la entrada en calor', WARMUP, 'coach', 1, admitted([KEY_TODAY])],
    ['entrenador: ENTRENADOR en la puerta general (entra con su Espectador)', GATE, 'coach', 1, admitted([KEY_TODAY]), 0],
  ]
  for (const [label, zone, type, credentialIndex, expected, landsOn = credentialIndex] of cases) {
    it(`día 1 · ${label} → ${expected.verdict}`, async () => {
      const issued = await issue(fx.dia1, fx.dia1.types[type])
      const credential = issued.tickets[credentialIndex]
      expect(credential, `${label}: el juego no tiene la credencial ${credentialIndex}`).toBeTruthy()
      const subject = { ...issued, ticket: credential, ids: [issued.tickets[landsOn].id] }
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

// ---------------------------------------------------------------------------
// H. Entradas COMPRADAS por los medios reales del Pitbull, hasta la puerta
// ---------------------------------------------------------------------------

async function buy(eventRow, typeId, { channel = 'bank_transfer' } = {}) {
  dniSeq += 1
  const accessToken = randomBytes(32).toString('base64url')
  const response = await post('/api/tickets/orders', null, {
    eventSlug: eventRow.slug,
    provider: 'manual',
    manualPaymentChannel: channel,
    idempotencyKey: randomUUID(),
    accessToken,
    buyer: { name: `Comprador ${dniSeq}`, email: `matriz-compra-${dniSeq}@pluarg.test` },
    attendees: [{ fullName: `Comprador ${dniSeq}`, dni: String(dniSeq), ticketTypeId: typeId, addonIds: [] }],
  })
  return { response, accessToken }
}

async function counterSale(eventRow, typeId, { idempotencyKey = randomUUID(), dni = null } = {}) {
  if (!dni) {
    dniSeq += 1
    dni = String(dniSeq)
  }
  const response = await post('/api/tickets/orders/manual', adminCookie, {
    eventSlug: eventRow.slug,
    manualPaymentChannel: 'cash_pitbull',
    idempotencyKey,
    buyer: { name: `Mostrador ${dni}`, email: `matriz-mostrador-${dni}@pluarg.test` },
    attendees: [{ fullName: `Mostrador ${dni}`, dni, ticketTypeId: typeId, addonIds: [] }],
  })
  return { response, idempotencyKey, dni }
}

async function orderSubject(eventRow, orderId, accessToken = null) {
  const rows = must(
    await admin
      .from('tickets')
      .select('id, order_id, bundle_id, qr_token, gate_code, ticket_code, attendee_dni, credential_label, credential_scopes, status')
      .eq('order_id', orderId),
  )
  expect(rows.length, `la orden ${orderId} no tiene entradas`).toBeGreaterThan(0)
  return { kind: 'ticket', event: eventRow, ticket: rows[0], tickets: rows, ids: rows.map((row) => row.id), orderId, accessToken }
}

async function orderState(subject) {
  const order = must(
    await admin
      .from('ticket_orders')
      .select('status, reservation_expires_at, created_at, payment_proof_path, cancelled_at, rejected_at')
      .eq('id', subject.orderId)
      .single(),
  )
  const tickets = must(await admin.from('tickets').select('status').in('id', subject.ids))
  return { ...order, ticketStatuses: [...new Set(tickets.map((t) => t.status))].join(',') }
}

async function uploadProof(subject) {
  const prepared = await post(`/api/tickets/orders/${subject.orderId}/proof-upload`, null, {
    accessToken: subject.accessToken,
    fileName: 'comprobante.pdf',
    contentType: 'application/pdf',
    size: 2048,
  })
  expect(prepared.status, JSON.stringify(prepared.body)).toBe(200)
  const registered = await post(`/api/tickets/orders/${subject.orderId}/proof`, null, {
    accessToken: subject.accessToken,
    proofPath: prepared.body.path,
  })
  expect(registered.status, JSON.stringify(registered.body)).toBe(200)
}

const staffAction = (subject, action, body = {}) =>
  post(`/api/tickets/orders/${subject.orderId}/${action}`, adminCookie, body)

/** Lo que hace el cron con ESTA orden: se le vence la reserva y corre la limpieza. */
async function expireReservation(subject) {
  must(
    await admin
      .from('ticket_orders')
      .update({ reservation_expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('id', subject.orderId)
      .select('id'),
  )
  must(await admin.rpc('expire_ticket_reservations', { p_now: new Date().toISOString() }))
}

const gateQr = async (subject, row, expected) =>
  check({ grupo: 'H compra', puerta: 'general', ...row }, {
    subject,
    via: 'qr',
    cookie: await station(fx.dia1, 'h'),
    expected,
  })

describe('H. entradas compradas: transferencia y efectivo, hasta la puerta', { retry: 0 }, () => {
  it('transferencia: pendiente no entra; con comprobante tampoco; aprobada entra una vez', async () => {
    const { response, accessToken } = await buy(fx.dia1, fx.dia1.types.compra)
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    const subject = await orderSubject(fx.dia1, response.body.order.id, accessToken)
    const created = await orderState(subject)
    expect(created.ticketStatuses).toBe('pendiente_pago')
    expect(created.reservation_expires_at, 'la transferencia reserva con vencimiento').toBeTruthy()

    await gateQr(subject, { caso: 'transferencia recién comprada' }, rejected('not_ready'))
    await uploadProof(subject)
    expect((await orderState(subject)).status).toBe('pendiente')
    await gateQr(subject, { caso: 'transferencia con comprobante, sin aprobar' }, rejected('not_ready'))

    const approved = await staffAction(subject, 'approve')
    expect(approved.status, JSON.stringify(approved.body)).toBe(200)
    expect((await orderState(subject)).ticketStatuses).toBe('pagada')
    await gateQr(subject, { caso: 'transferencia aprobada' }, admitted([KEY_TODAY]))
    await gateQr(subject, { caso: 'transferencia aprobada, 2.º escaneo' }, rejected('already_used', [KEY_TODAY]))
  })

  it('transferencia rechazada no entra; "reabrir" no la revive (la rechazó Finanzas); "Rehabilitar" sí y entra', async () => {
    const { response, accessToken } = await buy(fx.dia1, fx.dia1.types.compra)
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    const subject = await orderSubject(fx.dia1, response.body.order.id, accessToken)
    await uploadProof(subject)

    const rejectedOrder = await staffAction(subject, 'reject', { reason: 'matriz: el comprobante no coincide' })
    expect(rejectedOrder.status, JSON.stringify(rejectedOrder.body)).toBe(200)
    const afterReject = await orderState(subject)
    expect([afterReject.status, afterReject.ticketStatuses]).toEqual(['rechazado', 'cancelada'])
    await gateQr(subject, { caso: 'transferencia rechazada' }, rejected('not_ready'))

    const reopened = await staffAction(subject, 'reopen', { reason: 'matriz: reabrir la rechazada' })
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(409)
    expect((await orderState(subject)).ticketStatuses).toBe('cancelada')
    await gateQr(subject, { caso: 'transferencia rechazada, intento de reabrir' }, rejected('not_ready'))

    const reinstated = await staffAction(subject, 'reinstate')
    expect(reinstated.status, JSON.stringify(reinstated.body)).toBe(200)
    expect((await orderState(subject)).ticketStatuses).toBe('pagada')
    await gateQr(subject, { caso: 'transferencia rechazada y rehabilitada' }, admitted([KEY_TODAY]))
  })

  it('transferencia sin comprobante al vencer la reserva: cancelada, no entra y no se acredita sin comprobante', async () => {
    const { response, accessToken } = await buy(fx.dia1, fx.dia1.types.compra)
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    const subject = await orderSubject(fx.dia1, response.body.order.id, accessToken)
    await expireReservation(subject)
    const expired = await orderState(subject)
    expect([expired.status, expired.ticketStatuses]).toEqual(['cancelado', 'cancelada'])
    await gateQr(subject, { caso: 'transferencia vencida sin comprobante' }, rejected('not_ready'))

    // Sin comprobante no hay "Acreditar" que la reviva: se carga de nuevo como venta.
    const settled = await staffAction(subject, 'settle', { reason: 'matriz: acreditar la vencida' })
    expect(settled.status, JSON.stringify(settled.body)).toBe(409)
    await gateQr(subject, { caso: 'transferencia vencida, intento de acreditar' }, rejected('not_ready'))
  })

  it('transferencia con comprobante cargado: la reserva vencida no la cancela y se aprueba igual', async () => {
    const { response, accessToken } = await buy(fx.dia1, fx.dia1.types.compra)
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    const subject = await orderSubject(fx.dia1, response.body.order.id, accessToken)
    await uploadProof(subject)
    await expireReservation(subject)
    expect((await orderState(subject)).status).toBe('pendiente')
    expect((await staffAction(subject, 'approve')).status).toBe(200)
    await gateQr(subject, { caso: 'transferencia con comprobante después del vencimiento' }, admitted([KEY_TODAY]))
  })

  it('efectivo en el mostrador: entra al instante y el reintento no duplica entradas', async () => {
    const first = await counterSale(fx.dia1, fx.dia1.types.compra)
    expect(first.response.status, JSON.stringify(first.response.body)).toBe(201)
    expect(first.response.body.approved).toBe(true)
    const subject = await orderSubject(fx.dia1, first.response.body.order.id)
    expect((await orderState(subject)).ticketStatuses).toBe('pagada')

    // Doble toque en "Cobrar" (o reintento por señal): misma clave, la misma orden.
    const retries = await Promise.all([
      counterSale(fx.dia1, fx.dia1.types.compra, { idempotencyKey: first.idempotencyKey, dni: first.dni }),
      counterSale(fx.dia1, fx.dia1.types.compra, { idempotencyKey: first.idempotencyKey, dni: first.dni }),
    ])
    for (const retry of retries) {
      expect(retry.response.status, JSON.stringify(retry.response.body)).toBeLessThan(300)
      expect(retry.response.body.order.id).toBe(first.response.body.order.id)
    }
    const tickets = must(await admin.from('tickets').select('id').eq('event_id', fx.dia1.id).eq('attendee_dni', first.dni))
    expect(tickets).toHaveLength(subject.ids.length)

    await gateQr(subject, { caso: 'efectivo en el mostrador' }, admitted([KEY_TODAY]))
  })

  it('efectivo online sin pagar: hasta pagar no entra; pagado en la sede, entra', async () => {
    const { response, accessToken } = await buy(fx.dia1, fx.dia1.types.compra, { channel: 'cash_pitbull' })
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    const subject = await orderSubject(fx.dia1, response.body.order.id, accessToken)
    await gateQr(subject, { caso: 'efectivo online sin pagar' }, rejected('not_ready'))
    const approved = await staffAction(subject, 'approve')
    expect(approved.status, JSON.stringify(approved.body)).toBe(200)
    await gateQr(subject, { caso: 'efectivo online pagado en la sede (en término)' }, admitted([KEY_TODAY]))
  })

  // La reserva en efectivo vencía a las 24 h y en la sede no había cómo
  // acreditarla. Desde 20280118100000 (aplicada en la base real el 10/12) la
  // reserva dura hasta el día después del evento y, si igual vence, "Acreditar"
  // la cobra sin comprobante. El caso exige que entre por cualquiera de los dos.
  it('efectivo online vencido: en la sede se cobra y entra', async () => {
    const { response, accessToken } = await buy(fx.dia1, fx.dia1.types.compra, { channel: 'cash_pitbull' })
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    const subject = await orderSubject(fx.dia1, response.body.order.id, accessToken)
    await expireReservation(subject)

    let accredited = await staffAction(subject, 'approve')
    if (accredited.status !== 200) {
      accredited = await staffAction(subject, 'settle', { reason: 'matriz: cobrado en la sede' })
    }
    expect(accredited.status, JSON.stringify(accredited.body)).toBe(200)
    await gateQr(subject, { caso: 'efectivo online vencido, cobrado en la sede' }, admitted([KEY_TODAY]))
  })

  it('última entrada de un tipo: mostrador y compra online a la vez, una sola gana y sólo esa entra', async () => {
    const lastType = must(
      await admin
        .from('ticket_types')
        .insert({ event_id: fx.dia1.id, name: 'Última', price: 12000, quota: 1, qr_validity_mode: 'event_days', access_usage_mode: 'once_per_event_day' })
        .select('id')
        .single(),
    ).id
    must(
      await admin
        .from('ticket_type_days')
        .insert([0, 1].map((offset) => ({ ticket_type_id: lastType, event_day_id: fx.dia1.byOffset[offset].id })))
        .select('ticket_type_id'),
    )

    const [counter, online] = await Promise.all([
      counterSale(fx.dia1, lastType),
      buy(fx.dia1, lastType, { channel: 'bank_transfer' }),
    ])
    const statuses = [counter.response.status, online.response.status].sort()
    expect(statuses, JSON.stringify([counter.response.body, online.response.body])).toEqual([201, 409])
    const loser = counter.response.status === 409 ? counter.response : online.response
    expect(loser.body.code).toBe('PLU04')
    const live = must(await admin.from('tickets').select('id').eq('ticket_type_id', lastType).neq('status', 'cancelada'))
    expect(live).toHaveLength(1)

    const winnerOrderId = (counter.response.status === 201 ? counter.response : online.response).body.order.id
    const subject = await orderSubject(fx.dia1, winnerOrderId, counter.response.status === 201 ? null : online.accessToken)
    if (counter.response.status !== 201) {
      await uploadProof(subject)
      expect((await staffAction(subject, 'approve')).status).toBe(200)
    }
    await gateQr(subject, { caso: 'última entrada, la que ganó' }, admitted([KEY_TODAY]))
  })
})

// ---------------------------------------------------------------------------
// I. Inscripciones de atletas pagadas por los medios reales, hasta la puerta
// ---------------------------------------------------------------------------

async function registrationEvent() {
  if (fx.insc) return fx.insc
  const eventRow = await createEvent('inscripciones', [0, 1])
  must(
    await admin
      .from('events')
      .update({ status: 'inscripcion_abierta', price: 15000 })
      .eq('id', eventRow.id)
      .select('id'),
  )
  fx.insc = eventRow
  return eventRow
}

/** El atleta se inscribe con su sesión, como en la web. La inscripción se hace días antes del torneo. */
async function enroll(paymentMethod) {
  const eventRow = await registrationEvent()
  const athleteId = await createTestAthlete(admin, { email: `matriz-insc-${randomUUID().slice(0, 8)}@pluarg.test` })
  createdAthleteIds.push(athleteId)
  const cookie = await athleteSessionCookie(admin, athleteId)
  must(
    await admin
      .from('events')
      .update({
        starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        ends_at: new Date(Date.now() + 4 * 86_400_000).toISOString(),
      })
      .eq('id', eventRow.id)
      .select('id'),
  )
  let response
  try {
    response = await post('/api/athletes/me/registrations', cookie, {
      eventSlug: eventRow.slug,
      division: 'Open',
      modalities: ['full_power'],
      category: 'Raw',
      bodyweightKg: 90,
      declaredWeightClass: '90',
      competitionBestTotalKg: 500,
      paymentMethod,
      idempotencyKey: randomUUID(),
    })
  } finally {
    // Llega el día: el torneo empieza hoy.
    must(
      await admin
        .from('events')
        .update({
          starts_at: new Date(Date.now() - 3_600_000).toISOString(),
          ends_at: new Date(Date.now() + 86_400_000 + 3_600_000).toISOString(),
        })
        .eq('id', eventRow.id)
        .select('id'),
    )
  }
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  const registration = must(
    await admin
      .from('event_registrations')
      .select('id, status, payment_order_id')
      .eq('event_id', eventRow.id)
      .eq('athlete_id', athleteId)
      .single(),
  )
  // El cronograma lo pone a competir hoy (lo que hace la importación del panel).
  must(
    await admin
      .from('event_registrations')
      .update({ event_day_id: eventRow.byOffset[0].id })
      .eq('id', registration.id)
      .select('id'),
  )
  const athleteRow = must(await admin.from('athletes').select('credential_token, document_id').eq('id', athleteId).single())
  const code = must(await admin.from('athlete_gate_codes').select('gate_code').eq('athlete_id', athleteId).single())
  return {
    kind: 'registration',
    event: eventRow,
    registrationId: registration.id,
    orderId: registration.payment_order_id,
    athleteCookie: cookie,
    qr: buildCredentialUrl({ code: athleteRow.credential_token }),
    gateCode: code.gate_code,
    dni: athleteRow.document_id,
  }
}

async function registrationState(subject) {
  const registration = must(await admin.from('event_registrations').select('status').eq('id', subject.registrationId).single())
  const order = must(
    await admin.from('athlete_payment_orders').select('status, expires_at, manual_payment_channel').eq('id', subject.orderId).single(),
  )
  return { registration: registration.status, order: order.status, channel: order.manual_payment_channel, expiresAt: order.expires_at }
}

const athleteProof = (subject) =>
  post(`/api/athletes/me/payment-orders/${subject.orderId}/proof`, subject.athleteCookie, {
    proofPath: `${subject.orderId}/comprobante.pdf`,
  })

const financeAction = (subject, action, body = {}) =>
  post(`/api/athletes/admin/payment-orders/${subject.orderId}/${action}`, adminCookie, body)

const competitorScan = async (subject, row, { via = 'qr', zone = GATE, expected }) =>
  check({ grupo: 'I inscripción', puerta: zone, ...row }, {
    subject,
    via,
    cookie: await station(subject.event, `i-${via}`, zone),
    expected,
  })

const notFoundCompetitor = { verdict: 'not_found', keys: [], scan: 'not_found', orphanScan: true }

describe('I. inscripciones pagas: transferencia y efectivo, hasta la puerta y el calor', { retry: 0 }, () => {
  it('transferencia: pendiente no entra; con comprobante tampoco; aprobada queda CONFIRMADA (no "pagada") y entra por QR, XXX-XXX y DNI', async () => {
    const subject = await enroll('manual_link')
    expect(await registrationState(subject)).toMatchObject({ registration: 'pendiente_pago', channel: 'bank_transfer' })
    await competitorScan(subject, { caso: 'transferencia sin pagar' }, { expected: rejected('not_ready') })

    const proof = await athleteProof(subject)
    expect(proof.status, JSON.stringify(proof.body)).toBe(200)
    expect(await registrationState(subject)).toMatchObject({ registration: 'pendiente_pago', order: 'validacion_manual' })
    await competitorScan(subject, { caso: 'transferencia con comprobante, sin aprobar' }, { via: 'codigo', expected: rejected('not_ready') })

    const approved = await financeAction(subject, 'approve')
    expect(approved.status, JSON.stringify(approved.body)).toBe(200)
    // El rojo "no habilitado" de la matriz (inscripción 'pagada' sin confirmar) no puede salir de una aprobación.
    expect(await registrationState(subject)).toMatchObject({ registration: 'confirmada', order: 'aprobado' })

    await competitorScan(subject, { caso: 'transferencia aprobada · puerta' }, { expected: admitted([KEY_TODAY]) })
    await competitorScan(subject, { caso: 'transferencia aprobada · calor por XXX-XXX' }, {
      via: 'codigo',
      zone: WARMUP,
      expected: admitted([KEY_TODAY, WARMUP_KEY_TODAY]),
    })
    await competitorScan(subject, { caso: 'transferencia aprobada · puerta otra vez por DNI' }, {
      via: 'dni',
      expected: rejected('already_used', [KEY_TODAY, WARMUP_KEY_TODAY]),
    })
  })

  it('transferencia rechazada: no entra; con el comprobante, el cobro forzado de Finanzas la confirma y entra', async () => {
    const subject = await enroll('manual_link')
    expect((await athleteProof(subject)).status).toBe(200)
    const rejectedOrder = await financeAction(subject, 'reject', { reason: 'matriz: el comprobante no coincide' })
    expect(rejectedOrder.status, JSON.stringify(rejectedOrder.body)).toBe(200)
    const afterReject = await registrationState(subject)
    expect(afterReject.order).toBe('rechazado')
    expect(afterReject.registration).not.toBe('confirmada')
    await competitorScan(subject, { caso: `transferencia rechazada (inscripción ${afterReject.registration})` }, {
      expected: afterReject.registration === 'cancelada' ? notFoundCompetitor : rejected('not_ready'),
    })

    const settled = await financeAction(subject, 'force-settle', { reason: 'matriz: el pago sí llegó', reference: 'MATRIZ-1' })
    expect(settled.status, JSON.stringify(settled.body)).toBe(200)
    expect(await registrationState(subject)).toMatchObject({ registration: 'confirmada', order: 'aprobado' })
    await competitorScan(subject, { caso: 'transferencia rechazada y acreditada por Finanzas' }, { expected: admitted([KEY_TODAY]) })
  })

  it('transferencia sin comprobante al vencer: cancelada, no se ubica en la puerta y no se acredita sin comprobante', async () => {
    const subject = await enroll('manual_link')
    expect((await registrationState(subject)).expiresAt, 'la transferencia reserva con vencimiento').toBeTruthy()
    must(
      await admin
        .from('athlete_payment_orders')
        .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
        .eq('id', subject.orderId)
        .select('id'),
    )
    must(await admin.rpc('expire_domain_orders', { p_now: new Date().toISOString() }))
    expect(await registrationState(subject)).toMatchObject({ registration: 'cancelada', order: 'cancelado' })
    await competitorScan(subject, { caso: 'transferencia vencida sin comprobante' }, { expected: notFoundCompetitor })

    const settled = await financeAction(subject, 'force-settle', { reason: 'matriz: acreditar la vencida' })
    expect(settled.status, JSON.stringify(settled.body)).not.toBe(200)
    await competitorScan(subject, { caso: 'transferencia vencida, intento de acreditar' }, { expected: notFoundCompetitor })
  })

  it('efectivo en la sede: no vence antes del torneo; cobrado sin comprobante queda CONFIRMADA y entra a la puerta y al calor', async () => {
    const subject = await enroll('cash_pitbull')
    expect(await registrationState(subject)).toMatchObject({ registration: 'pendiente_pago', channel: 'cash_pitbull' })
    must(await admin.rpc('expire_domain_orders', { p_now: new Date().toISOString() }))
    expect((await registrationState(subject)).registration).toBe('pendiente_pago')
    await competitorScan(subject, { caso: 'efectivo sin cobrar' }, { expected: rejected('not_ready') })

    const approved = await financeAction(subject, 'approve')
    expect(approved.status, JSON.stringify(approved.body)).toBe(200)
    expect(await registrationState(subject)).toMatchObject({ registration: 'confirmada', order: 'aprobado' })
    await competitorScan(subject, { caso: 'efectivo cobrado en la sede · puerta' }, { expected: admitted([KEY_TODAY]) })
    await competitorScan(subject, { caso: 'efectivo cobrado en la sede · calor' }, {
      zone: WARMUP,
      expected: admitted([KEY_TODAY, WARMUP_KEY_TODAY]),
    })
  })

  // 20280120100000: el pago se acredita, pero la observación del staff no se pisa.
  it('pago aprobado de una inscripción observada: la orden se aprueba y la inscripción sigue observada, sin entrar', async () => {
    const subject = await enroll('cash_pitbull')
    must(
      await admin.from('event_registrations').update({ status: 'observada' }).eq('id', subject.registrationId).select('id'),
    )
    const approved = await financeAction(subject, 'approve')
    expect(approved.status, JSON.stringify(approved.body)).toBe(200)
    expect(await registrationState(subject)).toMatchObject({ registration: 'observada', order: 'aprobado' })
    await competitorScan(subject, { caso: 'observada con el pago aprobado' }, { expected: rejected('not_ready') })
  })
})
