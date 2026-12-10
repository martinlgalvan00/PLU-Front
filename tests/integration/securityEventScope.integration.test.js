import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { createApp } from '../../server/app.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './helpers/staffSession.js'
import {
  createSupabaseTestClient,
  listen,
  markTicketReadyForCheckin,
} from './helpers/supabaseTestClient.js'
import { stationEmail } from '../../src/services/securityTeamLive.js'

const scopeAdmin = createSupabaseTestClient()
const createdEventIds = []

// El login de una cuenta de puerta valida contra la base que su evento exista
// y siga abierto (requireOpenSecurityEvent): un id inventado ya no alcanza.
async function createOpenEvent(prefix) {
  const { data, error } = await scopeAdmin
    .from('events')
    .insert({
      slug: `${prefix}-${randomUUID()}`,
      title: 'Security Scope Event',
      venue: 'Test',
      location: 'Test',
      starts_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      ends_at: new Date(Date.now() + 8 * 86400000).toISOString(),
      published: true,
      status: 'cupos_limitados',
      rules: { ticketsEnabled: true },
    })
    .select('id, slug')
    .single()
  if (error) throw new Error(error.message)
  createdEventIds.push(data.id)
  return data
}

afterAll(async () => {
  if (createdEventIds.length > 0) {
    await scopeAdmin.from('events').delete().in('id', createdEventIds)
  }
})

describe('login de una cuenta seguridad_plu_arg atada a un evento', () => {
  it('acepta el eventSlug asignado y rechaza cualquier otro', async () => {
    const event = await createOpenEvent('scope-login')
    const staffUser = await buildStaffUser({
      role: 'seguridad_plu_arg',
      eventId: event.id,
      eventSlug: event.slug,
    })
    const prisma = createPrismaDouble([staffUser])
    const target = listen(createApp({ supabaseAdmin: scopeAdmin, prisma }))

    try {
      const ok = await loginStaff(target.url, { email: staffUser.email, eventSlug: event.slug })
      expect(ok.cookie).toMatch(/^plu_session=/)

      await expect(
        loginStaff(target.url, { email: staffUser.email, eventSlug: 'otro-evento-2027' }),
      ).rejects.toThrow(/401/)
    } finally {
      await target.close()
    }
  })

  // Antes una cuenta de puerta sin evento entraba "por compatibilidad" y
  // quedaba con alcance global. Ahora el alcance es deny-by-default.
  it('una cuenta seguridad_plu_arg sin evento asignado no entra', async () => {
    const staffUser = await buildStaffUser({ role: 'seguridad_plu_arg' })
    const prisma = createPrismaDouble([staffUser])
    const target = listen(createApp({ supabaseAdmin: scopeAdmin, prisma }))

    try {
      await expect(loginStaff(target.url, { email: staffUser.email })).rejects.toThrow(
        /403.*event_scope/,
      )
    } finally {
      await target.close()
    }
  })
})

describe('check-in respeta el evento asignado a una cuenta seguridad_plu_arg', () => {
  const supabaseAdmin = createSupabaseTestClient()
  const createdOrderIds = []
  const createdTicketIds = []

  afterAll(async () => {
    if (createdOrderIds.length === 0) return
    if (createdTicketIds.length > 0) {
      await supabaseAdmin.from('check_ins').delete().in('ticket_id', createdTicketIds)
    }
    await supabaseAdmin.from('tickets').delete().in('order_id', createdOrderIds)
    await supabaseAdmin.from('ticket_orders').delete().in('id', createdOrderIds)
  })

  it('rechaza (403) el check-in de un ticket que no pertenece al evento asignado, y lo acepta (200) para el propio', async () => {
    const otherEvent = await createOpenEvent('scope-otro-evento')
    const wrongEventStaff = await buildStaffUser({
      role: 'seguridad_plu_arg',
      email: 'seguridad-otro-evento@pluarg.test',
      eventId: otherEvent.id,
      eventSlug: otherEvent.slug,
    })
    // Array mutable: agregamos la cuenta del evento correcto más abajo, una
    // vez que conocemos el eventId real del ticket creado.
    const users = [wrongEventStaff]
    const prisma = createPrismaDouble(users)
    const target = listen(createApp({ supabaseAdmin, prisma }))

    try {
      const { cookie: wrongEventCookie } = await loginStaff(target.url, {
        email: wrongEventStaff.email,
        eventSlug: otherEvent.slug,
      })

      // Evento propio con fecha relativa: el sembrado (Pitbull Classic) cierra la
      // transferencia 72 h antes de su fecha y el POST de la orden pasa a 409.
      const ownEvent = await createOpenEvent('scope-propio')
      const { data: ticketType, error: ticketTypeError } = await supabaseAdmin
        .from('ticket_types')
        .insert({ event_id: ownEvent.id, name: 'General', price: 12000 })
        .select('id')
        .single()
      expect(ticketTypeError).toBeNull()

      const order = await fetch(`${target.url}/api/tickets/orders`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          eventSlug: ownEvent.slug,
          provider: 'manual',
          idempotencyKey: randomUUID(),
          accessToken: randomBytes(32).toString('base64url'),
          attendees: [
            {
              fullName: 'Test Scope Evento',
              dni: '30999777',
              ticketTypeId: ticketType.id,
              addonIds: [],
            },
          ],
        }),
      })
      const orderBody = await order.json()
      expect(order.status).toBe(201)
      createdOrderIds.push(orderBody.order.id)
      createdTicketIds.push(orderBody.tickets[0].id)
      // La orden recién creada no expone el QR (sale por el pase, que respeta
      // el revelado): el test lo lee de la base, como lo haría el pase.
      const { data: issued, error: issuedError } = await supabaseAdmin
        .from('tickets')
        .select('qr_token')
        .eq('id', orderBody.tickets[0].id)
        .single()
      expect(issuedError).toBeNull()
      const qrToken = issued.qr_token
      const ticketEventId = orderBody.tickets[0].event_id

      // Sin reabrir la vigencia el check-in del evento propio cae en 409/PLU14
      // antes de ejercitar el alcance.
      const updateError = await markTicketReadyForCheckin(supabaseAdmin, orderBody.tickets[0].id)
      expect(updateError).toBeNull()

      const stationScan = (cookie, eventSlug) =>
        fetch(`${target.url}/api/tickets/checkin/station`, {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ eventSlug, code: qrToken }),
        })

      // Una cuenta de Seguridad opera solo el Puesto: el escáner del panel
      // (POST /checkin/:qrToken) le responde 403 sea cual sea el evento.
      const legacyScanner = await fetch(`${target.url}/api/tickets/checkin/${qrToken}`, {
        method: 'POST',
        headers: authHeaders(wrongEventCookie),
        body: JSON.stringify({ gate: 'principal' }),
      })
      expect(legacyScanner.status).toBe(403)

      // La cuenta de seguridad de OTRO evento no puede abrir el puesto ajeno...
      const forbidden = await stationScan(wrongEventCookie, ownEvent.slug)
      expect(forbidden.status, await forbidden.clone().text()).toBe(403)

      // ...y desde su propio puesto la entrada ajena no la deja pasar.
      const foreign = await stationScan(wrongEventCookie, otherEvent.slug)
      const foreignBody = await foreign.json()
      expect(foreign.status, JSON.stringify(foreignBody)).toBe(200)
      expect(foreignBody.outcome).not.toBe('checked_in')

      // La cuenta de seguridad del evento correcto SÍ puede.
      const rightEventStaff = await buildStaffUser({
        role: 'seguridad_plu_arg',
        email: 'seguridad-evento-correcto@pluarg.test',
        eventId: ticketEventId,
        eventSlug: ownEvent.slug,
      })
      users.push(rightEventStaff)

      const { cookie: rightEventCookie } = await loginStaff(target.url, {
        email: rightEventStaff.email,
        eventSlug: ownEvent.slug,
      })

      const allowed = await stationScan(rightEventCookie, ownEvent.slug)
      const allowedBody = await allowed.json()
      expect(allowed.status, JSON.stringify(allowedBody)).toBe(200)
      expect(allowedBody.outcome).toBe('checked_in')

      // El tablero de Equipo en vivo une el puesto con la persona por el mail de
      // la etiqueta que queda guardada: tiene que poder leerse de un escaneo real.
      const { data: stored, error: storedError } = await supabaseAdmin
        .from('checkin_scan_events')
        .select('actor_label')
        .eq('event_id', ticketEventId)
        .ilike('actor_label', `%${rightEventStaff.email}%`)
        .limit(1)
      expect(storedError).toBeNull()
      expect(stored).toHaveLength(1)
      expect(stationEmail({ label: stored[0].actor_label })).toBe(rightEventStaff.email)
    } finally {
      await target.close()
    }
  })
})

describe('GET /credentials/:code respeta el evento asignado aunque no se mande eventSlug', () => {
  const supabaseAdmin = createSupabaseTestClient()

  it('rechaza (403) a una cuenta acotada a un evento que omite eventSlug', async () => {
    const event = await createOpenEvent('scope-credencial')
    const scopedStaff = await buildStaffUser({
      role: 'seguridad_plu_arg',
      email: 'seguridad-scope-credencial@pluarg.test',
      eventId: event.id,
      eventSlug: event.slug,
    })
    const prisma = createPrismaDouble([scopedStaff])
    const target = listen(createApp({ supabaseAdmin, prisma }))

    try {
      const { cookie } = await loginStaff(target.url, {
        email: scopedStaff.email,
        eventSlug: event.slug,
      })

      // Antes del fix, omitir eventSlug saltaba el chequeo de alcance por
      // completo y la cuenta de puerta podia leer la credencial de
      // cualquier socio de cualquier evento.
      const response = await fetch(`${target.url}/api/tickets/credentials/UN-CODIGO-CUALQUIERA`, {
        headers: authHeaders(cookie),
      })

      expect(response.status).toBe(403)
    } finally {
      await target.close()
    }
  })

  it('no bloquea por alcance a una cuenta global sin evento asignado', async () => {
    const globalStaff = await buildStaffUser({ role: 'admin_maximal' })
    const prisma = createPrismaDouble([globalStaff])
    const target = listen(createApp({ supabaseAdmin, prisma }))

    try {
      const { cookie } = await loginStaff(target.url, { email: globalStaff.email })

      const response = await fetch(`${target.url}/api/tickets/credentials/UN-CODIGO-CUALQUIERA`, {
        headers: authHeaders(cookie),
      })

      // El codigo no existe, asi que no es 200 -- pero el rechazo, si lo hay,
      // no puede ser un 403 de alcance de evento (esta cuenta es global).
      expect(response.status).not.toBe(403)
    } finally {
      await target.close()
    }
  })
})
