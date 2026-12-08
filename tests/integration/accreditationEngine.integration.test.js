import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  ACCREDITATION_OUTCOMES as O,
  accredit,
  getAccreditationOperation,
} from '../../server/modules/checkin/accreditationEngine.js'
import { createSupabaseTestClient } from './helpers/supabaseTestClient.js'

/**
 * Motor de acreditación contra Postgres real (fase 03, docs/ACCREDITATION_ENGINE.md).
 * Cada caso verifica filas en la base, no sólo el veredicto: un ACCEPTED de
 * más no alcanza si quedó una segunda fila escrita, y uno de menos tampoco.
 *
 * Los ids I-x en los nombres son los invariantes del documento.
 */

const admin = createSupabaseTestClient()
const created = { events: [], orders: [], types: [] }
let eventId
let otherEventId
let ticketTypeId
let orderId

/**
 * El gateway local de Supabase (Kong) en CI a veces corta con 502 ("An
 * invalid response was received from the upstream server") el primer POST que
 * sigue a una ronda de RPC concurrentes: reusa una conexión que PostgREST ya
 * cerró y Kong no reintenta un POST. Pasó en I-6/J e I-6/K, siempre en el
 * insert que prepara la ronda siguiente, nunca en la carrera.
 *
 * Solo la preparación (inserts de fixtures y conteos) reintenta, y solo ante
 * ese error: las llamadas de la carrera y sus aserciones no pasan por acá.
 * Si el insert fallido sí se escribió, queda una fila suelta del evento de
 * prueba que el afterAll borra con el resto.
 */
const GATEWAY_FLAKE = /invalid response was received from the upstream server/i

async function withGatewayRetry(request) {
  for (let attempt = 1; ; attempt += 1) {
    const result = await request()
    if (!result.error || attempt >= 3 || !GATEWAY_FLAKE.test(result.error.message ?? '')) return result
    await new Promise((resolve) => setTimeout(resolve, 150 * attempt))
  }
}

function key(label = 'k') {
  return `${label}-${randomUUID()}`
}

async function insertEvent(title) {
  const now = Date.now()
  const { data, error } = await admin
    .from('events')
    .insert({
      slug: `accred-engine-${randomUUID()}`,
      title,
      venue: 'Test',
      location: 'Test',
      starts_at: new Date(now - 2 * 3_600_000).toISOString(),
      ends_at: new Date(now + 86_400_000).toISOString(),
      published: true,
      status: 'cupos_limitados',
      rules: { ticketsEnabled: true },
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  created.events.push(data.id)
  return data.id
}

async function insertTicket({ bundleId = null, primary = true } = {}) {
  const now = Date.now()
  const { data, error } = await withGatewayRetry(() => admin
    .from('tickets')
    .insert({
      ticket_code: `AE-${randomUUID().slice(0, 8)}`,
      order_id: orderId,
      event_id: eventId,
      ticket_type_id: ticketTypeId,
      attendee_name: 'Asistente Motor',
      attendee_dni: '41000000',
      unit_price: 1000,
      bundle_id: bundleId,
      is_primary_credential: primary,
      status: 'pagada',
      valid_from: new Date(now - 3_600_000).toISOString(),
      valid_until: new Date(now + 86_400_000).toISOString(),
      access_override_enabled: true,
      access_override_valid_from: new Date(now - 3_600_000).toISOString(),
      access_override_valid_until: new Date(now + 86_400_000).toISOString(),
    })
    .select('id, qr_token')
    .single())
  if (error) throw new Error(error.message)
  return data
}

async function insertOrderWithTicket() {
  const { data: order, error } = await withGatewayRetry(() => admin
    .from('ticket_orders')
    .insert({ event_id: eventId, amount: 1000, provider: 'manual', status: 'aprobado' })
    .select('id')
    .single())
  if (error) throw new Error(error.message)
  created.orders.push(order.id)
  const previous = orderId
  orderId = order.id
  const ticket = await insertTicket()
  orderId = previous
  return { orderId: order.id, ticket }
}

async function countRows(table, column, value) {
  const { count, error } = await withGatewayRetry(() =>
    admin.from(table).select('id', { count: 'exact', head: true }).eq(column, value),
  )
  if (error) throw new Error(error.message)
  return count
}

function base(ticket, overrides = {}) {
  return {
    eventId,
    actorId: 'staff-motor',
    deviceId: 'dev-motor',
    idempotencyKey: key(),
    kind: 'ticket',
    qrToken: ticket.qr_token,
    gate: 'Puerta Motor',
    actorLabel: 'Motor test',
    ...overrides,
  }
}

function tally(verdicts) {
  return verdicts.reduce((acc, v) => ({ ...acc, [v.outcome]: (acc[v.outcome] ?? 0) + 1 }), {})
}

beforeAll(async () => {
  eventId = await insertEvent('Motor de acreditación')
  otherEventId = await insertEvent('Otro evento')
  const { data: type, error: typeError } = await admin
    .from('ticket_types')
    .insert({ event_id: eventId, name: 'General', price: 1000 })
    .select('id')
    .single()
  if (typeError) throw new Error(typeError.message)
  ticketTypeId = type.id
  created.types.push(type.id)
  const { data: order, error: orderError } = await admin
    .from('ticket_orders')
    .insert({ event_id: eventId, amount: 1000, provider: 'manual', status: 'aprobado' })
    .select('id')
    .single()
  if (orderError) throw new Error(orderError.message)
  orderId = order.id
  created.orders.push(order.id)
})

afterAll(async () => {
  for (const id of created.events) {
    await admin.from('checkin_scan_events').delete().eq('event_id', id)
    await admin.from('check_ins').delete().eq('event_id', id)
    await admin.from('tickets').delete().eq('event_id', id)
  }
  if (created.orders.length) await admin.from('ticket_orders').delete().in('id', created.orders)
  if (created.types.length) await admin.from('ticket_types').delete().in('id', created.types)
  // checkin_operations cae en cascada con el evento.
  if (created.events.length) await admin.from('events').delete().in('id', created.events)
})

describe('motor de acreditación (staff_accredit, Postgres real)', () => {
  it('I-1/A: dos puestos con el mismo QR a la vez dejan un ingreso', async () => {
    const ticket = await insertTicket()
    const verdicts = await Promise.all([
      accredit(admin, base(ticket, { deviceId: 'dev-a' })),
      accredit(admin, base(ticket, { deviceId: 'dev-b' })),
    ])
    expect(tally(verdicts)).toEqual({ [O.ACCEPTED]: 1, [O.ALREADY_CHECKED_IN]: 1 })
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(1)
    expect(await countRows('checkin_operations', 'ticket_id', ticket.id)).toBe(2)
  })

  it('I-1/B: 100 escaneos simultáneos con claves distintas dejan un ingreso', async () => {
    const ticket = await insertTicket()
    const verdicts = await Promise.all(
      Array.from({ length: 100 }, (_, i) => accredit(admin, base(ticket, { deviceId: `dev-${i}` }))),
    )
    expect(tally(verdicts)).toEqual({ [O.ACCEPTED]: 1, [O.ALREADY_CHECKED_IN]: 99 })
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(1)
    const { count: audits } = await admin
      .from('domain_audit_logs')
      .select('id', { count: 'exact', head: true })
      .eq('entity_id', ticket.id)
      .eq('action', 'ticket.checked_in')
    expect(audits).toBe(1)
  })

  it('I-3/F: 100 reintentos con la misma clave devuelven el mismo ingreso', async () => {
    const ticket = await insertTicket()
    const input = base(ticket)
    const verdicts = await Promise.all(Array.from({ length: 100 }, () => accredit(admin, input)))
    const accepted = verdicts.filter((v) => v.outcome === O.ACCEPTED)
    // Todo lo que no es ACCEPTED es OPERATION_PENDING (esperó más que
    // lock_timeout): reintentable, nunca un rechazo.
    expect(verdicts.every((v) => v.outcome === O.ACCEPTED || v.outcome === O.OPERATION_PENDING)).toBe(true)
    expect(accepted.filter((v) => !v.replayed)).toHaveLength(1)
    expect(new Set(accepted.map((v) => v.checkIn.id)).size).toBe(1)
    expect(new Set(accepted.map((v) => v.operationId)).size).toBe(1)
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(1)
    expect(await countRows('checkin_operations', 'ticket_id', ticket.id)).toBe(1)
  })

  it('I-3: el reintento repite el resultado; un escaneo nuevo es ALREADY_CHECKED_IN', async () => {
    const ticket = await insertTicket()
    const input = base(ticket)
    const first = await accredit(admin, input)
    const retry = await accredit(admin, input)
    const fresh = await accredit(admin, { ...input, idempotencyKey: key('new') })
    expect(first).toMatchObject({ outcome: O.ACCEPTED, replayed: false })
    expect(first.result.ticket.id).toBe(ticket.id)
    expect(retry).toMatchObject({ outcome: O.ACCEPTED, replayed: true, operationId: first.operationId })
    expect(retry.checkIn).toEqual(first.checkIn)
    // El replay no trae el resultado completo (titular): no se guarda.
    expect(retry.result).toBeUndefined()
    expect(fresh).toMatchObject({ outcome: O.ALREADY_CHECKED_IN, replayed: false, errorCode: 'PLU06' })
  })

  it('I-5/G: la misma clave con otro cuerpo es IDEMPOTENCY_CONFLICT y no escribe', async () => {
    const ticket = await insertTicket()
    const other = await insertTicket()
    const input = base(ticket)
    await accredit(admin, input)
    const conflict = await accredit(admin, { ...input, qrToken: other.qr_token })
    const otherGate = await accredit(admin, { ...input, gate: 'Otra puerta' })
    const otherDay = await accredit(admin, { ...input, fingerprint: { offlineDay: '2026-01-01' } })
    for (const verdict of [conflict, otherGate, otherDay]) {
      expect(verdict.outcome).toBe(O.IDEMPOTENCY_CONFLICT)
    }
    expect(await countRows('check_ins', 'ticket_id', other.id)).toBe(0)
  })

  it('I-3/H: respuesta perdida después del commit -> UNKNOWN_OUTCOME, y el reintento la recupera', async () => {
    const ticket = await insertTicket()
    // El servidor commitea y la respuesta no llega (corte de red al volver).
    const lossy = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (...args) => {
          const response = await fetch(...args)
          await response.text()
          throw new TypeError('fetch failed')
        },
      },
    })
    const input = base(ticket)
    const lost = await accredit(lossy, input)
    expect(lost).toMatchObject({ outcome: O.UNKNOWN_OUTCOME, retryable: true })
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(1)
    const query = await getAccreditationOperation(admin, input)
    expect(query).toMatchObject({ outcome: O.ACCEPTED, replayed: true })
    const retry = await accredit(admin, input)
    expect(retry).toMatchObject({ outcome: O.ACCEPTED, replayed: true, operationId: query.operationId })
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(1)
  })

  it('I-2/I: corte antes de llegar a la base -> nada escrito; el reintento acredita', async () => {
    const ticket = await insertTicket()
    const dead = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async () => { throw new TypeError('fetch failed') } },
    })
    const input = base(ticket)
    expect((await accredit(dead, input)).outcome).toBe(O.UNKNOWN_OUTCOME)
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(0)
    expect(await getAccreditationOperation(admin, input)).toBeNull()
    expect(await accredit(admin, input)).toMatchObject({ outcome: O.ACCEPTED, replayed: false })
  })

  it('I-4: otro evento es WRONG_EVENT sin revelar si la credencial está usada', async () => {
    const ticket = await insertTicket()
    await accredit(admin, base(ticket))
    const verdict = await accredit(admin, base(ticket, { eventId: otherEventId }))
    expect(verdict).toMatchObject({ outcome: O.WRONG_EVENT, errorCode: 'event_scope', ticketId: null })
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(1)
  })

  it('I-4: zona equivocada es WRONG_GATE y un token inexistente INVALID_TICKET', async () => {
    const ticket = await insertTicket()
    expect(await accredit(admin, base(ticket, { zoneScope: 'athletes_coaches' }))).toMatchObject({
      outcome: O.WRONG_GATE,
      errorCode: 'PLU16',
    })
    expect(await accredit(admin, base({ qr_token: randomUUID() }))).toMatchObject({
      outcome: O.INVALID_TICKET,
      errorCode: 'PLU02',
    })
    const registration = await accredit(admin, {
      ...base(ticket),
      kind: 'registration',
      qrToken: null,
      registrationId: randomUUID(),
    })
    expect(registration).toMatchObject({ outcome: O.INVALID_TICKET, errorCode: 'PLU02' })
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(0)
  })

  it('I-6/J: una reemisión gana: el token viejo no entra, ni en carrera', async () => {
    const ticket = await insertTicket()
    // En serie: rotado el token, el viejo ya no existe.
    const { error } = await admin.rpc('staff_reissue_ticket_credential', {
      p_ticket_id: ticket.id,
      p_actor: 'test',
      p_rotate_legacy: true,
      p_reason: 'captura filtrada',
    })
    expect(error).toBeNull()
    expect((await accredit(admin, base(ticket))).outcome).toBe(O.INVALID_TICKET)

    // Generación esperada vieja (reemisión sin rotar el token): REVOKED.
    const signed = await insertTicket()
    await admin.rpc('staff_reissue_ticket_credential', {
      p_ticket_id: signed.id,
      p_actor: 'test',
      p_rotate_legacy: false,
      p_reason: 'reemisión',
    })
    expect(await accredit(admin, base(signed, { expectedGeneration: 0 }))).toMatchObject({
      outcome: O.REVOKED,
      errorCode: 'credential_reissued',
    })
    expect(await countRows('check_ins', 'ticket_id', signed.id)).toBe(0)

    // En carrera: si el ingreso entró, fue antes de la reemisión.
    for (let round = 0; round < 15; round += 1) {
      const racing = await insertTicket()
      const [verdict] = await Promise.all([
        accredit(admin, base(racing)),
        admin.rpc('staff_reissue_ticket_credential', {
          p_ticket_id: racing.id,
          p_actor: 'test',
          p_rotate_legacy: true,
          p_reason: 'carrera',
        }),
      ])
      expect([O.ACCEPTED, O.INVALID_TICKET, O.REVOKED]).toContain(verdict.outcome)
      expect(await countRows('check_ins', 'ticket_id', racing.id)).toBe(verdict.outcome === O.ACCEPTED ? 1 : 0)
    }
  })

  it('I-6/K: cancelar en carrera con el ingreso: el asiento de la cancelación cuenta el ingreso', async () => {
    for (let round = 0; round < 15; round += 1) {
      const { orderId: raceOrder, ticket } = await insertOrderWithTicket()
      const [verdict, cancel] = await Promise.all([
        accredit(admin, base(ticket)),
        admin.rpc('staff_cancel_ticket_order', { p_order_id: raceOrder, p_reason: 'carrera', p_actor: 'test' }),
      ])
      expect(cancel.error).toBeNull()
      const checkIns = await countRows('check_ins', 'ticket_id', ticket.id)
      expect(checkIns).toBe(verdict.outcome === O.ACCEPTED ? 1 : 0)
      if (verdict.outcome !== O.ACCEPTED) expect(verdict.outcome).toBe(O.CANCELLED)
      expect(cancel.data.checkedInTickets).toBe(checkIns)
    }
  })

  it('I-1/L: excepción manual y QR a la vez: un solo ingreso en la ventana', async () => {
    const ticket = await insertTicket()
    const verdicts = await Promise.all([
      accredit(admin, base(ticket, { force: 'validity', reason: 'excepción autorizada', deviceId: 'panel' })),
      accredit(admin, base(ticket, { deviceId: 'puerta' })),
      accredit(admin, base(ticket, { force: 'zone', reason: 'excepción de zona', deviceId: 'panel-2' })),
    ])
    expect(verdicts.filter((v) => v.outcome === O.ACCEPTED)).toHaveLength(1)
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(1)
  })

  it('I-7/O: dos puestos sincronizan offline el mismo QR: uno entra y el conflicto queda guardado', async () => {
    const ticket = await insertTicket()
    const day = { offlineDay: new Date().toISOString().slice(0, 10) }
    const [a, b] = await Promise.all([
      accredit(admin, base(ticket, { deviceId: 'station:A', idempotencyKey: key('A'), fingerprint: day })),
      accredit(admin, base(ticket, { deviceId: 'station:B', idempotencyKey: key('B'), fingerprint: day })),
    ])
    expect(tally([a, b])).toEqual({ [O.ACCEPTED]: 1, [O.ALREADY_CHECKED_IN]: 1 })
    const { data: ops } = await admin
      .from('checkin_operations')
      .select('device_id, outcome, check_in_id')
      .eq('ticket_id', ticket.id)
    expect(ops).toHaveLength(2)
    expect(ops.filter((op) => op.outcome === 'ALREADY_CHECKED_IN')[0].check_in_id).toBeNull()
  })

  it('I-8: el servidor no puede escribir check_ins ni operaciones por fuera de las funciones', async () => {
    const { error: insertCheckIn } = await admin
      .from('check_ins')
      .insert({ event_id: eventId, attendee_kind: 'spectator' })
    expect(insertCheckIn?.code).toBe('42501')
    const ticket = await insertTicket()
    const verdict = await accredit(admin, base(ticket))
    const { error: updateOp } = await admin
      .from('checkin_operations')
      .update({ outcome: 'REVOKED' })
      .eq('id', verdict.operationId)
    expect(updateOp?.code).toBe('42501')
    const { error: insertOp } = await admin.from('checkin_operations').insert({
      event_id: eventId, actor_id: 'x', idempotency_key: key(), request_hash: 'a'.repeat(64), kind: 'ticket',
    })
    expect(insertOp?.code).toBe('42501')
  })

  it('I-9: la operación guardada no tiene datos del titular ni el token', async () => {
    const ticket = await insertTicket()
    const verdict = await accredit(admin, base(ticket))
    const { data } = await admin.from('checkin_operations').select('*').eq('id', verdict.operationId).single()
    const stored = JSON.stringify(data)
    expect(stored).not.toContain(ticket.qr_token)
    expect(stored).not.toContain('Asistente Motor')
    expect(stored).not.toContain('41000000')
  })

  it('una clave mal formada es 400 y no escribe', async () => {
    const ticket = await insertTicket()
    await expect(accredit(admin, base(ticket, { idempotencyKey: 'mal clave' }))).rejects.toMatchObject({ status: 400 })
    expect(await countRows('check_ins', 'ticket_id', ticket.id)).toBe(0)
  })
})
