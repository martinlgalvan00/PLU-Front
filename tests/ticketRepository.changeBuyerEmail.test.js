import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

const ORDER_ID = '22222222-2222-4222-8222-222222222222'
const MARTIN = '5744a178-1c65-4612-bece-b4f1d9e6d5de'

/**
 * Cliente guionado: cada `from(tabla)` resuelve con lo que devuelva `reply`
 * según la tabla y las operaciones encadenadas. Registra todo para afirmar
 * qué se escribió.
 */
function scriptedClient(reply) {
  const calls = []
  function builder(table) {
    const record = { table, ops: [] }
    calls.push(record)
    const chain = (name) => (...args) => {
      record.ops.push([name, ...args])
      return api
    }
    const api = {
      select: chain('select'),
      eq: chain('eq'),
      is: chain('is'),
      ilike: chain('ilike'),
      not: chain('not'),
      limit: chain('limit'),
      update: chain('update'),
      insert: chain('insert'),
      maybeSingle: chain('maybeSingle'),
      then(resolve, reject) {
        return Promise.resolve({ data: reply(record), error: null }).then(resolve, reject)
      },
    }
    return api
  }
  return { calls, from: (table) => builder(table) }
}

const op = (record, name) => record.ops.find(([kind]) => kind === name)

function client({ order, athletes = [] }) {
  return scriptedClient((record) => {
    if (record.table === 'athletes') return athletes
    if (record.table === 'domain_audit_logs') return null
    if (op(record, 'update')) {
      const patch = op(record, 'update')[1]
      return [{ ...order, ...patch }]
    }
    return order
  })
}

describe('changeBuyerEmail', () => {
  it('orden sin dueño + una cuenta con ese mail verificado: se la asocia y queda en la auditoría', async () => {
    const fake = client({
      order: { id: ORDER_ID, status: 'pendiente', buyer_email: 'm.lucas78@gmail.com', buyer_athlete_id: null, buyer_staff_user_id: null },
      athletes: [{ id: MARTIN }],
    })
    const result = await createSupabaseTicketRepository(fake).changeBuyerEmail(
      ORDER_ID,
      'M.Lucas78@Hotmail.com',
      'staff-1:finanzas@plu.test',
    )

    expect(result).toMatchObject({ linkedAccount: true, keptOwner: false, previousEmail: 'm.lucas78@gmail.com' })
    const update = fake.calls.find((call) => call.table === 'ticket_orders' && op(call, 'update'))
    expect(op(update, 'update')[1]).toEqual({ buyer_email: 'm.lucas78@hotmail.com', buyer_athlete_id: MARTIN })
    // Sólo si sigue sin dueño al escribir: no le pisa la compra a nadie.
    expect(update.ops).toContainEqual(['is', 'buyer_athlete_id', null])
    expect(update.ops).toContainEqual(['is', 'buyer_staff_user_id', null])
    // La cuenta tiene que tener el mail verificado.
    const lookup = fake.calls.find((call) => call.table === 'athletes')
    expect(lookup.ops).toContainEqual(['not', 'email_verified_at', 'is', null])

    const audit = fake.calls.find((call) => call.table === 'domain_audit_logs')
    expect(op(audit, 'insert')[1]).toMatchObject({
      action: 'ticket_order.buyer_email_changed',
      entity_id: ORDER_ID,
      actor_id: 'staff-1:finanzas@plu.test',
      metadata: { previousEmail: 'm.lucas78@gmail.com', email: 'm.lucas78@hotmail.com', linkedAthleteId: MARTIN, keptOwner: false },
    })
  })

  it('orden que ya tiene dueño: lo conserva y sólo cambia el mail', async () => {
    const fake = client({
      order: { id: ORDER_ID, status: 'aprobado', buyer_email: 'a@x.com', buyer_athlete_id: 'otra-cuenta', buyer_staff_user_id: null },
      athletes: [{ id: MARTIN }],
    })
    const result = await createSupabaseTicketRepository(fake).changeBuyerEmail(ORDER_ID, 'b@x.com', 'staff-1')
    expect(result).toMatchObject({ linkedAccount: false, keptOwner: true })
    const update = fake.calls.find((call) => call.table === 'ticket_orders' && op(call, 'update'))
    expect(op(update, 'update')[1]).toEqual({ buyer_email: 'b@x.com' })
    expect(fake.calls.some((call) => call.table === 'athletes')).toBe(false)
  })

  it('dos cuentas con el mismo mail: no adivina, sólo corrige el mail', async () => {
    const fake = client({
      order: { id: ORDER_ID, status: 'pendiente', buyer_email: 'a@x.com', buyer_athlete_id: null, buyer_staff_user_id: null },
      athletes: [{ id: 'uno' }, { id: 'dos' }],
    })
    const result = await createSupabaseTicketRepository(fake).changeBuyerEmail(ORDER_ID, 'b@x.com', 'staff-1')
    expect(result.linkedAccount).toBe(false)
    const update = fake.calls.find((call) => call.table === 'ticket_orders' && op(call, 'update'))
    expect(op(update, 'update')[1]).toEqual({ buyer_email: 'b@x.com' })
  })

  it('una orden cerrada no se toca', async () => {
    const fake = client({
      order: { id: ORDER_ID, status: 'cancelado', buyer_email: 'a@x.com', buyer_athlete_id: null, buyer_staff_user_id: null },
    })
    await expect(
      createSupabaseTicketRepository(fake).changeBuyerEmail(ORDER_ID, 'b@x.com', 'staff-1'),
    ).rejects.toMatchObject({ status: 409 })
    expect(fake.calls.some((call) => op(call, 'update'))).toBe(false)
  })
})
