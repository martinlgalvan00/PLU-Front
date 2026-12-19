import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'
import {
  documentKey,
  legacyEmailClaim,
  serializeAccountTickets,
} from '../server/modules/ticketing/accountTickets.js'

function scriptedClient(dataFor) {
  const calls = []
  function builder(table) {
    const record = { table, ops: [] }
    calls.push(record)
    const api = {
      select(columns) {
        record.ops.push(['select', columns])
        return api
      },
      eq(column, value) {
        record.ops.push(['eq', column, value])
        return api
      },
      is(column, value) {
        record.ops.push(['is', column, value])
        return api
      },
      ilike(column, value) {
        record.ops.push(['ilike', column, value])
        return api
      },
      in(column, value) {
        record.ops.push(['in', column, value])
        return api
      },
      not(column, operator, value) {
        record.ops.push(['not', column, operator, value])
        return api
      },
      neq(column, value) {
        record.ops.push(['neq', column, value])
        return api
      },
      order() {
        return api
      },
      limit() {
        return api
      },
      update(patch) {
        record.ops.push(['update', patch])
        return api
      },
      then(resolve, reject) {
        return Promise.resolve({ data: dataFor(record) ?? [], error: null }).then(resolve, reject)
      },
    }
    return api
  }
  return { calls, from: (table) => builder(table) }
}

const athlete = {
  kind: 'athlete',
  id: '11111111-1111-4111-8111-111111111111',
  email: 'camila@example.com',
  emailVerified: false,
  documentKeys: ['30111222'],
}

describe('entradas de la cuenta', () => {
  it('normaliza el documento igual que la columna generada', () => {
    expect(documentKey('12.345.678')).toBe('12345678')
    expect(documentKey('  ab-12 ')).toBe('AB12')
    expect(documentKey('')).toBeNull()
  })

  it('el mail sin verificar no reclama compras viejas', () => {
    expect(legacyEmailClaim(athlete)).toBeNull()
    expect(legacyEmailClaim({ ...athlete, emailVerified: true })).toBe('camila@example.com')
    expect(legacyEmailClaim({ ...athlete, kind: 'staff', emailVerified: true })).toBeNull()
  })

  it('no consulta el mail si la cuenta no está verificada', async () => {
    const client = scriptedClient(() => [])
    const repo = createSupabaseTicketRepository(client)
    await repo.listTicketsForAccount(athlete)
    const orderReads = client.calls.filter((call) => call.table === 'ticket_orders')
    // Una lectura de las vigentes y otra de las cerradas, las dos por la cuenta.
    expect(orderReads).toHaveLength(2)
    for (const read of orderReads) {
      expect(read.ops).toContainEqual(['eq', 'buyer_athlete_id', athlete.id])
    }
    expect(orderReads.some((call) => call.ops.some((op) => op[0] === 'ilike'))).toBe(false)
    expect(
      client.calls.some((call) =>
        call.ops.some((op) => op[0] === 'in' && op[1] === 'attendee_document_key'),
      ),
    ).toBe(true)
  })

  it('reclama por mail sólo las órdenes huérfanas de un atleta verificado', async () => {
    const client = scriptedClient(() => [])
    const repo = createSupabaseTicketRepository(client)
    await repo.listTicketsForAccount({ ...athlete, emailVerified: true })
    const claim = client.calls.find((call) => call.ops.some((op) => op[0] === 'ilike'))
    expect(claim.ops).toContainEqual(['is', 'buyer_athlete_id', null])
    expect(claim.ops).toContainEqual(['is', 'buyer_staff_user_id', null])
    expect(claim.ops).toContainEqual(['ilike', 'buyer_email', 'camila@example.com'])
  })

  // Auditoría 09/12 (A-07): `_` y `%` son comodines de ILIKE.
  it('el mail del reclamo viaja literal: sus guiones bajos no son comodines', async () => {
    const client = scriptedClient(() => [])
    const repo = createSupabaseTicketRepository(client)
    await repo.listTicketsForAccount({ ...athlete, email: 'cami_la%@example.com', emailVerified: true })
    const claims = client.calls.filter((call) => call.ops.some((op) => op[0] === 'ilike'))
    expect(claims.length).toBeGreaterThan(0)
    for (const claim of claims) {
      expect(claim.ops).toContainEqual(['ilike', 'buyer_email', 'cami\\_la\\%@example.com'])
    }
  })

  it('no duplica la entrada que ya está en una orden del comprador', async () => {
    const client = scriptedClient((record) => {
      if (record.table === 'ticket_orders') {
        return [{ id: 'order-1', status: 'aprobado', reference: 'TORD-1' }]
      }
      if (record.ops.some((op) => op[1] === 'order_id')) {
        return [{ id: 't1', order_id: 'order-1', attendee_name: 'Camila' }]
      }
      return [
        {
          id: 't1',
          order_id: 'order-1',
          attendee_name: 'Camila',
          order: { id: 'order-1', status: 'aprobado', reference: 'TORD-1' },
        },
        {
          id: 't2',
          order_id: 'order-2',
          attendee_name: 'Otra persona',
          order: { id: 'order-2', status: 'aprobado', reference: 'TORD-2' },
        },
      ]
    })
    const repo = createSupabaseTicketRepository(client)
    const found = await repo.listTicketsForAccount(athlete)
    expect(found.buyerOrders).toHaveLength(1)
    expect(found.buyerOrders[0].tickets.map((ticket) => ticket.id)).toEqual(['t1'])
    expect(found.attendeeTickets.map((item) => item.ticket.id)).toEqual(['t2'])
  })

  it('no pisa un dueño y se degrada si la columna todavía no existe', async () => {
    const client = scriptedClient(() => [])
    const repo = createSupabaseTicketRepository(client)
    await repo.attachBuyerAccount('order-1', athlete)
    const update = client.calls.find((call) => call.ops.some((op) => op[0] === 'update'))
    expect(update.ops).toContainEqual(['update', { buyer_athlete_id: athlete.id }])
    expect(update.ops).toContainEqual(['is', 'buyer_athlete_id', null])
    expect(update.ops).toContainEqual(['is', 'buyer_staff_user_id', null])

    const missing = {
      from: () => ({
        update: () => {
          const api = {
            eq() {
              return api
            },
            is() {
              return api
            },
            then(resolve, reject) {
              return Promise.resolve({
                data: null,
                error: { code: '42703', message: 'column buyer_athlete_id does not exist' },
              }).then(resolve, reject)
            },
          }
          return api
        },
      }),
    }
    const degraded = createSupabaseTicketRepository(missing)
    await expect(degraded.attachBuyerAccount('order-1', athlete)).resolves.toBeNull()
  })

  it('una orden pendiente no lleva el QR', () => {
    const body = serializeAccountTickets({
      buyerOrders: [
        {
          order: {
            status: 'pendiente',
            reference: 'TORD-1',
            buyer_email: 'secret-buyer@example.com',
            event: { title: 'Pitbull', slug: 'pitbull', starts_at: null, venue: null },
          },
          tickets: [
            {
              id: 't1',
              order_id: 'order-1',
              qr_token: 'secret-qr',
              gate_code: 'AAA-BBB',
              ticket_code: 'TCK-1',
              attendee_name: 'Camila',
              status: 'pendiente_pago',
            },
          ],
        },
      ],
      attendeeTickets: [],
    })
    expect(body.orders[0].tickets[0].qr_token).toBeNull()
    expect(body.orders[0].tickets[0].gate_code).toBeNull()
    expect(body.orders[0].tickets[0].ticket_code).toBeNull()
    expect(JSON.stringify(body)).not.toContain('secret-buyer@example.com')
    expect(JSON.stringify(body)).not.toContain('secret-qr')
  })
})

describe('compra pendiente: lo que la cuenta necesita para la puerta', () => {
  const pending = (extra = {}) => ({
    status: 'pendiente',
    reference: 'TORD-2d32bc7e3c09e1ee',
    buyer_email: 'secret-buyer@example.com',
    amount: 25000,
    currency: 'ARS',
    manual_payment_channel: 'cash_pitbull',
    payment_proof_uploaded_at: null,
    payment_proof_path: 'private/proof.jpg',
    event: { title: 'Pitbull', slug: 'pitbull', starts_at: null, venue: null },
    ...extra,
  })

  it('quien compró ve el medio de pago, si subió la foto y el importe', () => {
    const body = serializeAccountTickets({
      buyerOrders: [{ order: pending({ payment_proof_uploaded_at: '2026-12-12T13:00:00Z' }), tickets: [] }],
    })
    expect(body.orders[0].order).toMatchObject({
      reference: 'TORD-2d32bc7e3c09e1ee',
      manualPaymentChannel: 'cash_pitbull',
      paymentProofUploadedAt: '2026-12-12T13:00:00Z',
      amount: 25000,
      currency: 'ARS',
    })
    expect(JSON.stringify(body)).not.toContain('private/proof.jpg')
  })

  it('a quien sólo figura como asistente no le viajan ni la referencia ni el cobro', () => {
    const body = serializeAccountTickets({
      attendeeTickets: [{ order: pending(), ticket: { id: 't1', status: 'pendiente_pago' } }],
    })
    const order = body.attendeeTickets[0].order
    expect(order.reference).toBeNull()
    expect(order.manualPaymentChannel).toBeUndefined()
    expect(order.amount).toBeUndefined()
  })

  it('la lectura de la cuenta pide esas columnas', async () => {
    const client = scriptedClient(() => [])
    await createSupabaseTicketRepository(client).listTicketsForAccount({ ...athlete, emailVerified: true })
    // La lectura de las vigentes (la que excluye las cerradas), no la de las cerradas.
    const openRead = client.calls.find(
      (call) => call.table === 'ticket_orders' && call.ops.some((op) => op[0] === 'not'),
    )
    const select = openRead.ops.find((op) => op[0] === 'select')
    expect(select?.[1]).toMatch(/manual_payment_channel/)
    expect(select?.[1]).toMatch(/payment_proof_uploaded_at/)
  })
})

describe('compras cerradas: aparte y sin entradas', () => {
  const event = { title: 'Pitbull', slug: 'pitbull', starts_at: '2027-03-14T12:00:00.000Z', venue: null }
  const ticket = (id, status, extra = {}) => ({
    id,
    order_id: `order-${id}`,
    qr_token: `qr-${id}`,
    gate_code: 'AAA-BBB',
    ticket_code: `TCK-${id}`,
    attendee_name: 'Camila',
    status,
    ...extra,
  })

  it('las cerradas no ocupan el tope de las vigentes: se leen aparte', async () => {
    const verified = { ...athlete, emailVerified: true }
    const client = scriptedClient((record) =>
      record.table === 'ticket_orders' ? [{ id: 'order-1', status: 'aprobado' }] : [],
    )
    await createSupabaseTicketRepository(client).listTicketsForAccount(verified)

    const orderReads = client.calls.filter((call) => call.table === 'ticket_orders')
    const openReads = orderReads.filter((read) => read.ops.some((op) => op[0] === 'not'))
    const closedReads = orderReads.filter((read) =>
      read.ops.some((op) => op[0] === 'in' && op[1] === 'status'),
    )
    // Dueño por cuenta + mail verificado, para cada una de las dos lecturas.
    expect(openReads).toHaveLength(2)
    expect(closedReads).toHaveLength(2)
    for (const read of openReads) {
      expect(read.ops).toContainEqual(['not', 'status', 'in', '(cancelado,reembolsado,rechazado)'])
    }
    for (const read of closedReads) {
      expect(read.ops).toContainEqual(['in', 'status', ['cancelado', 'reembolsado', 'rechazado']])
    }
  })

  it('closedOrders lleva lo justo para avisar: sin entradas, QR ni comprador', () => {
    const body = serializeAccountTickets({
      buyerOrders: [
        {
          order: { status: 'aprobado', reference: 'TORD-A', event },
          tickets: [ticket('ok', 'pagada')],
        },
      ],
      closedOrders: [
        {
          id: 'order-c',
          status: 'cancelado',
          reference: 'TORD-C',
          buyer_email: 'secret-buyer@example.com',
          cancelled_at: '2026-12-01T10:00:00.000Z',
          updated_at: '2026-12-01T10:05:00.000Z',
          event,
        },
        {
          id: 'order-v',
          status: 'cancelado',
          reference: 'TORD-V',
          cancelled_at: null,
          updated_at: '2026-11-30T09:00:00.000Z',
          event,
        },
      ],
    })
    expect(body.orders.map((item) => item.order.reference)).toEqual(['TORD-A'])
    expect(body.closedOrders).toEqual([
      {
        reference: 'TORD-C',
        status: 'cancelado',
        eventTitle: 'Pitbull',
        eventSlug: 'pitbull',
        eventStartsAt: '2027-03-14T12:00:00.000Z',
        closedAt: '2026-12-01T10:00:00.000Z',
      },
      // Lo que venció el cron no deja cancelled_at: cuenta la última actualización.
      {
        reference: 'TORD-V',
        status: 'cancelado',
        eventTitle: 'Pitbull',
        eventSlug: 'pitbull',
        eventStartsAt: '2027-03-14T12:00:00.000Z',
        closedAt: '2026-11-30T09:00:00.000Z',
      },
    ])
    expect(JSON.stringify(body.closedOrders)).not.toContain('secret-buyer@example.com')
  })

  it('una orden que se cerró entre lecturas pasa a closedOrders sin sus entradas', () => {
    const body = serializeAccountTickets({
      buyerOrders: [
        {
          order: { id: 'order-r', status: 'reembolsado', reference: 'TORD-R', event },
          tickets: [ticket('r', 'cancelada')],
        },
      ],
      closedOrders: [{ id: 'order-r', status: 'reembolsado', reference: 'TORD-R', event }],
    })
    expect(body.orders).toEqual([])
    expect(body.closedOrders.map((item) => item.reference)).toEqual(['TORD-R'])
    expect(JSON.stringify(body)).not.toContain('qr-r')
  })

  it('en una orden acreditada sólo la entrada pagada lleva QR y código', () => {
    const body = serializeAccountTickets({
      buyerOrders: [
        {
          order: { status: 'aprobado', reference: 'TORD-A', event },
          tickets: [ticket('ok', 'pagada'), ticket('gone', 'cancelada'), ticket('z', 'pendiente_pago')],
        },
      ],
    })
    const [ok, gone, pending] = body.orders[0].tickets
    expect(ok.qr_token).toBe('qr-ok')
    expect(ok.gate_code).toBe('AAA-BBB')
    for (const locked of [gone, pending]) {
      expect(locked.qr_token).toBeNull()
      expect(locked.gate_code).toBeNull()
    }
  })

  it('el titular por DNI de una compra pagada ve su entrada, pero sin QR, código ni referencia', () => {
    const body = serializeAccountTickets({
      attendeeTickets: [
        { order: { status: 'aprobado', reference: 'TORD-AP', event }, ticket: ticket('ap', 'pagada') },
      ],
    })
    const [held] = body.attendeeTickets
    expect(held.role).toBe('attendee')
    expect(held.ticket).toMatchObject({ id: 'ap', attendee_name: 'Camila', status: 'pagada', qr_locked: true })
    expect(held.ticket.qr_token).toBeNull()
    expect(held.ticket.gate_code).toBeNull()
    expect(held.ticket.signed_credential).toBeUndefined()
    // La referencia + el mail abren la compra entera en /orders/lookup.
    expect(held.order.reference).toBeNull()
    expect(held.order.eventSlug).toBe('pitbull')
    expect(JSON.stringify(body)).not.toContain('qr-ap')
  })

  it('la misma entrada, vista por la cuenta compradora, sí lleva su QR', () => {
    const body = serializeAccountTickets({
      buyerOrders: [{ order: { status: 'aprobado', reference: 'TORD-AP', event }, tickets: [ticket('ap', 'pagada')] }],
    })
    expect(body.orders[0].order.reference).toBe('TORD-AP')
    expect(body.orders[0].tickets[0].qr_token).toBe('qr-ap')
  })

  it('al asistente de una orden cancelada no le viaja QR', () => {
    const body = serializeAccountTickets({
      attendeeTickets: [
        { order: { status: 'cancelado', reference: 'TORD-AC', event }, ticket: ticket('ac', 'cancelada') },
      ],
    })
    expect(body.attendeeTickets[0].ticket.qr_token).toBeNull()
    expect(body.attendeeTickets[0].ticket.gate_code).toBeNull()
  })
})

describe('Mis entradas en dos tandas', () => {
  // Cliente cuyas lecturas quedan colgadas hasta liberarlas: deja ver qué
  // consultas salen antes de que vuelvan las órdenes.
  function gatedClient({ failAll = false } = {}) {
    const issued = []
    const gates = []
    function builder(table) {
      const record = { table, ops: [] }
      issued.push(record)
      const api = {}
      for (const name of ['select', 'eq', 'is', 'ilike', 'in', 'not', 'neq', 'order', 'limit']) {
        api[name] = (...args) => {
          record.ops.push([name, ...args])
          return api
        }
      }
      api.then = (resolve, reject) =>
        new Promise((release) => gates.push(release)).then(() =>
          failAll
            ? { data: null, error: { message: 'caída', code: '500' } }
            : { data: [], error: null },
        ).then(resolve, reject)
      return api
    }
    return {
      issued,
      releaseAll: () => gates.splice(0).forEach((release) => release()),
      from: (table) => builder(table),
    }
  }
  const verified = { ...athlete, emailVerified: true }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('órdenes propias, por mail, cerradas y titular por DNI salen juntas antes de la primera respuesta', async () => {
    const client = gatedClient()
    const pending = createSupabaseTicketRepository(client).listTicketsForAccount(verified)
    await flush()
    const tables = client.issued.map((call) => call.table)
    // 2 de compras vigentes + 2 de cerradas + 1 del titular por DNI.
    expect(tables.filter((table) => table === 'ticket_orders')).toHaveLength(4)
    expect(tables.filter((table) => table === 'tickets')).toHaveLength(1)
    for (let round = 0; round < 5; round += 1) {
      client.releaseAll()
      await flush()
    }
    // Sin compras no hay segunda tanda de entradas.
    expect(client.issued.filter((call) => call.table === 'tickets')).toHaveLength(1)
    await expect(pending).resolves.toEqual({ buyerOrders: [], attendeeTickets: [], closedOrders: [] })
  })

  it('con la base caída el error llega una vez y ninguna lectura queda sin manejar', async () => {
    const client = gatedClient({ failAll: true })
    const pending = createSupabaseTicketRepository(client).listTicketsForAccount(verified)
    const settled = pending.then(
      () => 'ok',
      (error) => error,
    )
    for (let round = 0; round < 5; round += 1) {
      client.releaseAll()
      await flush()
    }
    const result = await settled
    expect(result).toBeInstanceOf(Error)
  })
})
