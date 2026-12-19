import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import { buildCredentialUrl } from '../../src/lib/credentialQr.js'
import { authHeaders, buildStaffUser, createPrismaDouble, loginStaff } from './helpers/staffSession.js'
import { createSupabaseTestClient, listen } from './helpers/supabaseTestClient.js'

/**
 * Reingreso del día (20280201100000), contra Postgres real y por las rutas del
 * puesto que corren en producción.
 *
 * Quien ya entró HOY por la puerta vuelve a pasar con «Dejar reingresar»: la
 * RPC no escribe otro check_in (los conteos y la unicidad quedan igual) y deja
 * `ticket.reentered` en la auditoría. Un ingreso de otro día no habilita nada.
 * Dos confirmaciones a la vez quedan en un solo registro.
 */

const admin = createSupabaseTestClient()
const AR_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
const arDate = (offsetDays = 0) => AR_DAY.format(new Date(Date.now() + offsetDays * 86_400_000))

const GATE = 'gate_tickets'
const WARMUP = 'athletes_coaches'

const createdEventIds = []
const createdAthleteIds = []
const prismaUsers = []
const zones = []
let target
let event
let types
let cookies
let dniSeq = 34_000_000 + Math.floor(Math.random() * 500_000)

function must({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

async function createEvent() {
  const created = must(
    await admin
      .from('events')
      .insert({
        slug: `reingreso-${randomUUID()}`,
        title: 'Reingreso del día',
        venue: 'Test',
        location: 'Test',
        starts_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        ends_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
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
      .insert([
        { event_id: created.id, day_index: 0, label: 'Día 1', date: arDate(-1) },
        { event_id: created.id, day_index: 1, label: 'Día 2', date: arDate(0) },
      ])
      .select('id, day_index'),
  )
  const byIndex = Object.fromEntries(days.map((day) => [day.day_index, day.id]))
  return { ...created, yesterday: byIndex[0], today: byIndex[1] }
}

async function createType({ name, mode, usage, scopes = [GATE], credentials = null }) {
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
      .insert([event.yesterday, event.today].map((dayId) => ({ ticket_type_id: type.id, event_day_id: dayId })))
      .select('ticket_type_id'),
  )
  must(
    await admin
      .from('ticket_type_credentials')
      .insert(
        (credentials ?? [{ label: 'Entrada', zoneScopes: scopes }]).map((credential, index) => ({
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
    email: `reingreso-${key}-${randomUUID().slice(0, 8)}@pluarg.test`,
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

/** Una persona por la ruta real de cortesías; devuelve su credencial. */
async function issue(typeId) {
  dniSeq += 1
  const guest = { fullName: `Persona ${dniSeq}`, dni: String(dniSeq), email: '' }
  const response = await fetch(`${target.url}/api/tickets/guests/${event.slug}`, {
    method: 'POST',
    headers: authHeaders(cookies.admin),
    body: JSON.stringify({ ticketTypeId: typeId, sendEmail: false, guests: [guest] }),
  })
  const body = await response.json()
  expect(response.status, JSON.stringify(body)).toBe(201)
  const [row] = must(
    await admin
      .from('tickets')
      .select('id, qr_token, gate_code, bundle_id')
      .eq('event_id', event.id)
      .eq('attendee_dni', guest.dni),
  )
  return row
}

/** Un juego de dos credenciales (Espectador y ENTRENADOR) a nombre de una persona. */
async function issuePair(typeId) {
  dniSeq += 1
  const guest = { fullName: `Entrenador ${dniSeq}`, dni: String(dniSeq), email: '' }
  const response = await fetch(`${target.url}/api/tickets/guests/${event.slug}`, {
    method: 'POST',
    headers: authHeaders(cookies.admin),
    body: JSON.stringify({ ticketTypeId: typeId, sendEmail: false, guests: [guest] }),
  })
  expect(response.status).toBe(201)
  const rows = must(
    await admin
      .from('tickets')
      .select('id, qr_token, credential_label')
      .eq('event_id', event.id)
      .eq('attendee_dni', guest.dni),
  )
  return Object.fromEntries(rows.map((row) => [row.credential_label, row]))
}

function stationScan(cookie, code, mode) {
  return fetch(`${target.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers: authHeaders(cookie),
    body: JSON.stringify({ eventSlug: event.slug, code, ...(mode ? { mode } : {}) }),
  }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }))
}

/**
 * Corre el ingreso de hoy a ayer, en la base local de la prueba. service_role
 * no escribe check_ins (sólo las RPC de la puerta), así que va por Postgres
 * directo; sólo contra 127.0.0.1.
 */
async function moveEntryToYesterday(ticketId, key) {
  const url = process.env.SUPABASE_DATABASE_URL ?? ''
  if (!/@127\.0\.0\.1:\d+\//.test(url)) throw new Error('moveEntryToYesterday sólo corre contra la base local')
  const db = new PrismaClient({ datasourceUrl: url })
  try {
    await db.$executeRawUnsafe(
      `update public.check_ins set scanned_at = scanned_at - interval '1 day', access_window_key = $2 where ticket_id = $1::uuid`,
      ticketId,
      key,
    )
  } finally {
    await db.$disconnect()
  }
}

/** Competidor confirmado que compite hoy; devuelve su QR y su inscripción. */
async function competitor() {
  dniSeq += 1
  const row = must(
    await admin
      .from('athletes')
      .insert({
        full_name: `Competidor ${dniSeq}`,
        document_id: String(dniSeq),
        email: `reingreso-atleta-${dniSeq}@pluarg.test`,
        status: 'registrado',
      })
      .select('id, credential_token')
      .single(),
  )
  createdAthleteIds.push(row.id)
  const registration = must(
    await admin
      .from('event_registrations')
      .insert({
        event_id: event.id,
        athlete_id: row.id,
        division: 'Open',
        category: 'Raw',
        status: 'confirmada',
        event_day_id: event.today,
      })
      .select('id')
      .single(),
  )
  return { registrationId: registration.id, qr: buildCredentialUrl({ code: row.credential_token }) }
}

async function checkInCount(ticketId) {
  const rows = must(await admin.from('check_ins').select('id').eq('ticket_id', ticketId))
  return rows.length
}

async function reentries(ticketId) {
  return must(
    await admin
      .from('domain_audit_logs')
      .select('actor_id, metadata, created_at')
      .eq('entity_type', 'ticket')
      .eq('entity_id', ticketId)
      .eq('action', 'ticket.reentered'),
  )
}

async function commandCenter() {
  return must(await admin.rpc('staff_get_event_command_center', { p_event_slug: event.slug, p_rate_minutes: null }))
}

beforeAll(async () => {
  target = listen(createApp({ supabaseAdmin: admin, prisma: createPrismaDouble(prismaUsers, { zones }) }))
  event = await createEvent()
  types = {
    twoDays: await createType({ name: 'General 2 días', mode: 'event_days', usage: 'once_per_event_day' }),
    oneDay: await createType({ name: 'General 1 día', mode: 'first_entry_day', usage: 'once_total' }),
    // Producción del 13/12: las dos credenciales del pase abren puerta y calor.
    coachPair: await createType({
      name: 'Entrenador dos QRs',
      mode: 'event_days',
      usage: 'once_per_event_day',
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
    await admin.from('event_registrations').delete().eq('event_id', eventId)
    await admin.from('events').delete().eq('id', eventId)
  }
  if (createdAthleteIds.length) await admin.from('athletes').delete().in('id', createdAthleteIds)
  await target?.close()
})

describe('reingreso del día', { retry: 0 }, () => {
  it('quien entró hoy reingresa: se ofrece en la ficha y no suma otro ingreso', async () => {
    const ticket = await issue(types.twoDays)
    expect((await stationScan(cookies.gateA, ticket.qr_token)).body?.outcome).toBe('checked_in')
    const before = await commandCenter()

    const preview = await stationScan(cookies.gateB, ticket.qr_token, 'preview')
    expect(preview.body, JSON.stringify(preview.body)).toMatchObject({ outcome: 'already_used', reentry: true })
    expect(preview.body.previous?.at).toBeTruthy()

    const reentered = await stationScan(cookies.gateB, ticket.qr_token, 'reenter')
    expect(reentered.body, JSON.stringify(reentered.body)).toMatchObject({ outcome: 'reentered' })
    expect(reentered.body.reentry).toMatchObject({ replayed: false })

    expect(await checkInCount(ticket.id)).toBe(1)
    const audit = await reentries(ticket.id)
    expect(audit).toHaveLength(1)
    expect(audit[0].metadata).toMatchObject({ gate: 'Puerta gate-b', zoneScope: GATE })

    // El tablero no cambia: ni personas adentro ni ingresos admitidos.
    const after = await commandCenter()
    expect(after.people).toEqual(before.people)
    expect(after.attempts?.admitted).toBe(before.attempts?.admitted)
  })

  it('dos «Dejar reingresar» a la vez quedan en un solo reingreso', async () => {
    const ticket = await issue(types.twoDays)
    expect((await stationScan(cookies.gateA, ticket.qr_token)).body?.outcome).toBe('checked_in')

    const both = await Promise.all([
      stationScan(cookies.gateA, ticket.qr_token, 'reenter'),
      stationScan(cookies.gateB, ticket.gate_code, 'reenter'),
    ])
    expect(both.map((result) => result.body?.outcome), JSON.stringify(both)).toEqual(['reentered', 'reentered'])
    expect(both.map((result) => result.body?.reentry?.replayed).sort()).toEqual([false, true])
    expect(await reentries(ticket.id)).toHaveLength(1)
    expect(await checkInCount(ticket.id)).toBe(1)
  })

  it('un ingreso de otro día no habilita el reingreso', async () => {
    const ticket = await issue(types.twoDays)
    expect((await stationScan(cookies.gateA, ticket.qr_token)).body?.outcome).toBe('checked_in')
    await moveEntryToYesterday(ticket.id, `event_day:${arDate(-1)}`)

    const preview = await stationScan(cookies.gateA, ticket.qr_token, 'preview')
    expect(preview.body?.reentry, JSON.stringify(preview.body)).toBeUndefined()
    const reenter = await stationScan(cookies.gateA, ticket.qr_token, 'reenter')
    expect(reenter.body?.outcome, JSON.stringify(reenter.body)).toBe('already_used')
    expect(reenter.body?.reentry).toBeUndefined()
    expect(await reentries(ticket.id)).toHaveLength(0)
    expect(await checkInCount(ticket.id)).toBe(1)

    // Y hoy sigue entrando una vez, normalmente.
    expect((await stationScan(cookies.gateA, ticket.qr_token)).body?.outcome).toBe('checked_in')
    expect(await checkInCount(ticket.id)).toBe(2)
  })

  it('un pase de 1 día usado ayer sigue rechazado', async () => {
    const ticket = await issue(types.oneDay)
    expect((await stationScan(cookies.gateA, ticket.qr_token)).body?.outcome).toBe('checked_in')
    await moveEntryToYesterday(ticket.id, 'once_total')
    const yesterday = new Date(Date.now() - 86_400_000).toISOString()
    must(await admin.from('tickets').update({ access_activated_at: yesterday }).eq('id', ticket.id).select('id'))

    const reenter = await stationScan(cookies.gateA, ticket.qr_token, 'reenter')
    expect(reenter.body?.outcome, JSON.stringify(reenter.body)).toBe('expired')
    expect(reenter.body?.reentry).toBeUndefined()
    expect(await reentries(ticket.id)).toHaveLength(0)
    expect(await checkInCount(ticket.id)).toBe(1)
  })

  it('quien todavía no entró no reingresa (tiene que registrar el ingreso)', async () => {
    const ticket = await issue(types.twoDays)
    const reenter = await stationScan(cookies.gateA, ticket.qr_token, 'reenter')
    expect(reenter.body?.outcome, JSON.stringify(reenter.body)).toBe('already_used')
    expect(await reentries(ticket.id)).toHaveLength(0)
    expect(await checkInCount(ticket.id)).toBe(0)
  })

  it('en la entrada en calor no hay reingreso', async () => {
    const ticket = await issue(types.twoDays)
    expect((await stationScan(cookies.gateA, ticket.qr_token)).body?.outcome).toBe('checked_in')
    const warmup = await stationScan(cookies.warmup, ticket.qr_token, 'reenter')
    expect(warmup.body?.outcome, JSON.stringify(warmup.body)).toBe('wrong_zone')
    expect(await reentries(ticket.id)).toHaveLength(0)
  })

  it('el competidor reingresa por su inscripción, una sola vez aunque se toque dos veces', async () => {
    const athlete = await competitor()
    expect((await stationScan(cookies.gateA, athlete.qr)).body?.outcome).toBe('checked_in')

    const preview = await stationScan(cookies.gateB, athlete.qr, 'preview')
    expect(preview.body, JSON.stringify(preview.body)).toMatchObject({ outcome: 'already_used', reentry: true })

    const both = await Promise.all([
      stationScan(cookies.gateA, athlete.qr, 'reenter'),
      stationScan(cookies.gateB, athlete.qr, 'reenter'),
    ])
    expect(both.map((result) => result.body?.outcome), JSON.stringify(both)).toEqual(['reentered', 'reentered'])
    const audit = must(
      await admin
        .from('domain_audit_logs')
        .select('id')
        .eq('entity_type', 'event_registration')
        .eq('entity_id', athlete.registrationId)
        .eq('action', 'registration.reentered'),
    )
    expect(audit).toHaveLength(1)
    const rows = must(await admin.from('check_ins').select('id').eq('registration_id', athlete.registrationId))
    expect(rows).toHaveLength(1)
  })

  it('el otro QR del juego no reingresa: la persona entró con el ENTRENADOR, el Espectador no pasa', async () => {
    const pair = await issuePair(types.coachPair)
    expect((await stationScan(cookies.gateA, pair.ENTRENADOR.qr_token)).body?.outcome).toBe('checked_in')

    const preview = await stationScan(cookies.gateB, pair.Espectador.qr_token, 'preview')
    expect(preview.body?.outcome, JSON.stringify(preview.body)).toBe('already_used')
    expect(preview.body?.reentry).toBeUndefined()
    const reenter = await stationScan(cookies.gateB, pair.Espectador.qr_token, 'reenter')
    expect(reenter.body?.outcome, JSON.stringify(reenter.body)).toBe('already_used')
    expect(await reentries(pair.Espectador.id)).toHaveLength(0)

    // La misma credencial sí: es la persona que salió y vuelve.
    const own = await stationScan(cookies.gateB, pair.ENTRENADOR.qr_token, 'reenter')
    expect(own.body?.outcome, JSON.stringify(own.body)).toBe('reentered')
    expect(await checkInCount(pair.ENTRENADOR.id)).toBe(1)
    expect(await checkInCount(pair.Espectador.id)).toBe(0)
  })

  it('entró a la entrada en calor con el ENTRENADOR: el Espectador tampoco reingresa por la puerta', async () => {
    const pair = await issuePair(types.coachPair)
    expect((await stationScan(cookies.warmup, pair.ENTRENADOR.qr_token)).body?.outcome).toBe('checked_in')

    const reenter = await stationScan(cookies.gateA, pair.Espectador.qr_token, 'reenter')
    expect(reenter.body?.outcome, JSON.stringify(reenter.body)).toBe('already_used')
    expect(reenter.body?.reentry).toBeUndefined()
    // Y el ENTRENADOR no tiene ingreso de puerta hoy: no hay reingreso, tiene que entrar.
    const coach = await stationScan(cookies.gateA, pair.ENTRENADOR.qr_token, 'reenter')
    expect(coach.body?.outcome, JSON.stringify(coach.body)).toBe('already_used')
    expect(await reentries(pair.ENTRENADOR.id)).toHaveLength(0)
    expect(await reentries(pair.Espectador.id)).toHaveLength(0)
  })

  it('las funciones del reingreso no las ejecuta anon', async () => {
    const anonKey = process.env.VITE_SUPABASE_ANON_KEY
    if (!anonKey) return
    const anon = createClient(process.env.SUPABASE_URL, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    for (const [fn, args] of [
      ['staff_reenter_ticket', { p_qr_token: randomUUID(), p_gate: 'x', p_actor: 'x', p_zone_scope: null }],
      ['staff_reenter_registration', { p_registration_id: randomUUID(), p_gate: 'x', p_actor: 'x', p_zone_scope: null }],
    ]) {
      const result = await anon.rpc(fn, args)
      expect(result.error, fn).toBeTruthy()
    }
  })
})
