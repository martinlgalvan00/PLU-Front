import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSupabaseTestClient } from './helpers/supabaseTestClient.js'
import { buildTeamLive } from '../../src/services/securityTeamLive.js'

// Contra la base real: el tablero cuenta personas (no intentos, un juego de
// credenciales es una persona), deja las planillas de papel fuera de los
// conflictos y de la lista de puestos, y la hora de una fila de planilla
// sólo se corrige dentro de la regla de la función.

const AR_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
const arDay = (value) => AR_DAY.format(new Date(value))

describe('Command Center y hora de planilla (RPC reales)', () => {
  const supabase = createSupabaseTestClient()
  const slug = `command-center-${randomUUID()}`
  const list = 'LST-CC-TEST-v1'
  const paperGate = `Planilla ${list}`
  let eventId
  let ticketTypeId
  let orderId
  const tickets = {}

  async function rpc(name, args) {
    const { data, error } = await supabase.rpc(name, args)
    if (error) throw Object.assign(new Error(error.message), { code: error.code })
    return data
  }

  beforeAll(async () => {
    const now = Date.now()
    const { data: event, error: eventError } = await supabase
      .from('events')
      .insert({
        slug,
        title: 'Command Center Test',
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
    if (eventError) throw eventError
    eventId = event.id

    const { data: type, error: typeError } = await supabase
      .from('ticket_types')
      .insert({ event_id: eventId, name: 'General', price: 1000 })
      .select('id')
      .single()
    if (typeError) throw typeError
    ticketTypeId = type.id

    const { data: order, error: orderError } = await supabase
      .from('ticket_orders')
      .insert({ event_id: eventId, amount: 4000, provider: 'manual', status: 'aprobado' })
      .select('id')
      .single()
    if (orderError) throw orderError
    orderId = order.id

    const bundleId = randomUUID()
    const window = {
      status: 'pagada',
      valid_from: new Date(now - 3_600_000).toISOString(),
      valid_until: new Date(now + 86_400_000).toISOString(),
      access_override_enabled: true,
      access_override_valid_from: new Date(now - 3_600_000).toISOString(),
      access_override_valid_until: new Date(now + 86_400_000).toISOString(),
    }
    const rows = [
      // Un juego de dos credenciales (una sola persona) y dos entradas sueltas.
      { key: 'bundleMain', bundle_id: bundleId, is_primary_credential: true },
      {
        key: 'bundleExtra',
        bundle_id: bundleId,
        is_primary_credential: false,
        credential_label: 'ENTRENADOR',
        credential_scopes: ['athletes_coaches'],
      },
      { key: 'gate', bundle_id: null, is_primary_credential: true },
      { key: 'paper', bundle_id: null, is_primary_credential: true },
    ]
    for (const [index, row] of rows.entries()) {
      const { data, error } = await supabase
        .from('tickets')
        .insert({
          ticket_code: `CC-${randomUUID().slice(0, 8)}-${index}`,
          order_id: orderId,
          event_id: eventId,
          ticket_type_id: ticketTypeId,
          attendee_name: `Asistente ${index}`,
          attendee_dni: String(40_000_000 + index),
          unit_price: 1000,
          bundle_id: row.bundle_id,
          is_primary_credential: row.is_primary_credential,
          ...(row.credential_label
            ? { credential_label: row.credential_label, credential_scopes: row.credential_scopes }
            : {}),
          ...window,
        })
        .select('id, qr_token')
        .single()
      if (error) throw error
      tickets[row.key] = data
    }
  })

  afterAll(async () => {
    if (!eventId) return
    await supabase.from('checkin_scan_events').delete().eq('event_id', eventId)
    await supabase.from('check_ins').delete().eq('event_id', eventId)
    await supabase.from('tickets').delete().eq('event_id', eventId)
    if (orderId) await supabase.from('ticket_orders').delete().eq('id', orderId)
    if (ticketTypeId) await supabase.from('ticket_types').delete().eq('id', ticketTypeId)
    await supabase.from('events').delete().eq('id', eventId)
  })

  it('la hora del papel se corrige sólo en una fila de planilla, hacia atrás y en la jornada', async () => {
    const gateIn = await rpc('staff_check_in_ticket', {
      p_qr_token: tickets.gate.qr_token,
      p_gate: 'Puerta Norte',
      p_actor: 'test',
      p_zone_scope: null,
    })
    const paperIn = await rpc('staff_check_in_ticket', {
      p_qr_token: tickets.paper.qr_token,
      p_gate: paperGate,
      p_actor: 'test',
      p_zone_scope: null,
    })
    const digitizedAt = paperIn.checkIn.scanned_at
    const markedAt = new Date(new Date(digitizedAt).getTime() - 90_000).toISOString()

    // Una fila de puerta no se toca, aunque la hora sea válida.
    expect(await rpc('staff_set_paper_check_in_time', {
      p_check_in_id: gateIn.checkIn.id,
      p_marked_at: markedAt,
    })).toBe(false)
    // Una hora posterior a la carga tampoco.
    expect(await rpc('staff_set_paper_check_in_time', {
      p_check_in_id: paperIn.checkIn.id,
      p_marked_at: new Date(new Date(digitizedAt).getTime() + 60_000).toISOString(),
    })).toBe(false)
    // Ni una de otra jornada.
    expect(await rpc('staff_set_paper_check_in_time', {
      p_check_in_id: paperIn.checkIn.id,
      p_marked_at: new Date(new Date(digitizedAt).getTime() - 2 * 86_400_000).toISOString(),
    })).toBe(false)

    const sameDay = arDay(markedAt) === arDay(digitizedAt)
    expect(await rpc('staff_set_paper_check_in_time', {
      p_check_in_id: paperIn.checkIn.id,
      p_marked_at: markedAt,
    })).toBe(sameDay)

    const { data: stored } = await supabase
      .from('check_ins')
      .select('scanned_at')
      .eq('id', paperIn.checkIn.id)
      .single()
    expect(new Date(stored.scanned_at).getTime()).toBe(
      new Date(sameDay ? markedAt : digitizedAt).getTime(),
    )
  })

  it('cuenta personas, separa el papel de los conflictos y no lo lista como puesto', async () => {
    // Las dos credenciales del juego entran, cada una en su zona: es UNA
    // persona. En la puerta general el juego deja pasar a una sola
    // (20280115100000), así que la segunda es la de la entrada en calor.
    await rpc('staff_check_in_ticket', {
      p_qr_token: tickets.bundleMain.qr_token,
      p_gate: 'Puerta Norte',
      p_actor: 'test',
      p_zone_scope: 'gate_tickets',
    })
    await rpc('staff_check_in_ticket', {
      p_qr_token: tickets.bundleExtra.qr_token,
      p_gate: 'Puerta Norte',
      p_actor: 'test',
      p_zone_scope: 'athletes_coaches',
    })
    // Un segundo escaneo de la misma entrada no suma una persona.
    await expect(
      rpc('staff_check_in_ticket', {
        p_qr_token: tickets.gate.qr_token,
        p_gate: 'Puerta Norte',
        p_actor: 'test',
        p_zone_scope: null,
      }),
    ).rejects.toMatchObject({ code: 'PLU06' })

    const now = new Date().toISOString()
    // Lo que sube la cola de un puesto lo graba el servidor (evidence
    // 'server'): solo eso cuenta como sin señal o conflicto (20280121100000).
    const telemetry = [
      { outcome: 'checked_in', device_id: 'dev-1', offline: false, actor_label: 'Puesto 1' },
      { outcome: 'checked_in', device_id: 'dev-1', offline: true, actor_label: 'Puesto 1', evidence: 'server' },
      { outcome: 'already_used', device_id: 'dev-1', offline: true, actor_label: 'Puesto 1', evidence: 'server' },
      { outcome: 'checked_in', device_id: `paper:${list}`, offline: true, actor_label: 'Coord' },
      // Sin error_code: tiene que contar como inválido igual.
      { outcome: 'invalid', device_id: `paper:${list}`, offline: true, actor_label: 'Coord' },
    ].map((row) => ({
      evidence: 'operator',
      ...row,
      event_id: eventId,
      kind: 'ticket',
      gate: 'Puerta Norte',
      client_id: randomUUID(),
      scanned_at: now,
    }))
    const { error: telemetryError } = await supabase.from('checkin_scan_events').insert(telemetry)
    expect(telemetryError).toBeNull()

    const snapshot = await rpc('staff_get_event_command_center', {
      p_event_slug: slug,
      p_rate_minutes: 30,
    })

    expect(snapshot.event).toEqual({ slug, title: 'Command Center Test' })
    // Emitidas cuenta credenciales principales: 3 de 4.
    expect(snapshot.people.ticketsIssued).toBe(3)
    // gate + paper + el juego (una persona) = 3 personas, con 4 filas de ingreso.
    expect(snapshot.people.spectatorsInTotal).toBe(3)
    expect(snapshot.attempts).toMatchObject({
      total: 5,
      admitted: 3,
      alreadyUsed: 1,
      invalid: 1,
      offline: 1,
      rejectedOffline: 1,
      paperAdmitted: 1,
      paperRejected: 1,
    })
    // Los puestos se agrupan por cuenta (20280121100000): el mismo teléfono en
    // vivo y desde su cola es un solo puesto, con la etiqueta de la cuenta.
    const stations = snapshot.stations.map((station) => station.station)
    expect(stations).toEqual(['Puesto 1'])
    // "Sin señal" del puesto = ingresos que su cola subió y el servidor admitió
    // (20280128150000): el rechazo al sincronizar es un conflicto, no un ingreso.
    expect(snapshot.stations[0]).toMatchObject({ scansToday: 3, admittedToday: 2, offlineToday: 1 })

    const gates = Object.fromEntries(snapshot.byGate.map((row) => [row.gate, row.count]))
    expect(gates['Puerta Norte']).toBe(3)
    expect(gates[paperGate]).toBe(1)
    expect(snapshot.rate.series).toHaveLength(30)
    expect(JSON.stringify(snapshot)).not.toContain(tickets.gate.qr_token)
    expect(JSON.stringify(snapshot)).not.toContain('40000000')
  })

  it('el equipo en vivo une cada puesto con su persona por el mail de la etiqueta real', async () => {
    // Las dos formas que arma `scanActor` en routes/tickets.js: con nombre
    // ("Nombre · mail") y sin nombre distinto del mail ("<uuid>:mail"). El puesto
    // del servidor se agrupa por dispositivo si lo hay y, si no, por la etiqueta.
    const now = new Date().toISOString()
    const nameless = `${randomUUID()}:lucia@pluarg.test`
    const rows = [
      { device_id: 'station:dev-a', actor_label: 'Santi Gómez · SANTI@pluarg.test', outcome: 'checked_in', offline: false },
      { device_id: 'station:dev-a', actor_label: 'Santi Gómez · SANTI@pluarg.test', outcome: 'checked_in', offline: true },
      { device_id: null, actor_label: nameless, outcome: 'checked_in', offline: false },
      { device_id: null, actor_label: 'Mesa sin mail', outcome: 'checked_in', offline: false },
    ].map((row) => ({
      ...row,
      event_id: eventId,
      kind: 'ticket',
      evidence: 'server',
      gate: 'Puerta Norte',
      client_id: randomUUID(),
      scanned_at: now,
    }))
    const { error } = await supabase.from('checkin_scan_events').insert(rows)
    expect(error).toBeNull()

    const snapshot = await rpc('staff_get_event_command_center', {
      p_event_slug: slug,
      p_rate_minutes: 30,
    })
    const live = buildTeamLive({
      users: [
        { id: 'u-santi', name: 'Santi Gómez', email: 'santi@pluarg.test', status: 'active', securityZoneId: 'z-gate' },
        { id: 'u-lucia', name: 'lucia@pluarg.test', email: 'lucia@pluarg.test', status: 'active', securityZoneId: null },
        { id: 'u-beto', name: 'Beto', email: 'beto@pluarg.test', status: 'active', securityZoneId: null },
      ],
      zones: [{ id: 'z-gate', name: 'Puerta', scope: 'gate_tickets' }],
      stations: snapshot.stations,
      serverNow: Date.parse(snapshot.serverNow),
    })

    const byId = Object.fromEntries(live.people.map((person) => [person.user.id, person]))
    expect(byId['u-santi']).toMatchObject({ state: 'active', scansToday: 2, admittedToday: 2, offlineToday: 1 })
    expect(byId['u-lucia']).toMatchObject({ state: 'active', scansToday: 1, admittedToday: 1 })
    expect(byId['u-beto'].state).toBe('none')
    expect(live.unlinked.map((station) => station.label)).toContain('Mesa sin mail')
    expect(live.zones[0].admittedToday).toBe(2)
  })

  it('un evento inexistente responde PLU02', async () => {
    await expect(
      rpc('staff_get_event_command_center', { p_event_slug: `no-existe-${randomUUID()}` }),
    ).rejects.toMatchObject({ code: 'PLU02' })
  })
})
