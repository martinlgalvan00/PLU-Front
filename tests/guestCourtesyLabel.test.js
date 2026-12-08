import { describe, expect, it, vi } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

// El rótulo de la cortesía ("Invitado especial") es lo que la puerta muestra
// al escanear: la emisión lo copia a la credencial, salvo en un juego de
// varias credenciales, donde cada QR conserva el rótulo de su tipo.

function clientWith(issued) {
  const updates = []
  const client = {
    rpc: vi.fn(async () => ({ data: { issued, skipped: [] }, error: null })),
    from: vi.fn((table) => ({
      update: (values) => ({
        eq: (column, value) => ({
          select: async () => {
            updates.push({ table, values, [column]: value })
            return { data: [{ id: value }], error: null }
          },
        }),
      }),
    })),
  }
  return { client, updates }
}

const args = { eventSlug: 'evento-de-ejemplo', ticketTypeId: 'type-1', guests: [] }

describe('issueGuestTickets — rótulo de la cortesía', () => {
  it('lo copia a la credencial y lo devuelve en la respuesta', async () => {
    const issued = [{ order: { id: 'o1' }, tickets: [{ id: 't1', credential_label: 'Público general' }] }]
    const { client, updates } = clientWith(issued)
    const result = await createSupabaseTicketRepository(client).issueGuestTickets(
      { ...args, label: '  Invitado especial ' },
      'staff',
    )
    expect(updates).toEqual([{ table: 'tickets', values: { credential_label: 'Invitado especial' }, id: 't1' }])
    expect(result.issued[0].tickets[0].credential_label).toBe('Invitado especial')
  })

  it('sin rótulo no toca la credencial', async () => {
    const { client, updates } = clientWith([{ order: { id: 'o1' }, tickets: [{ id: 't1' }] }])
    await createSupabaseTicketRepository(client).issueGuestTickets({ ...args, label: null }, 'staff')
    expect(updates).toEqual([])
  })

  it('un juego de varias credenciales conserva el rótulo de cada QR', async () => {
    const issued = [
      {
        order: { id: 'o1' },
        tickets: [
          { id: 't1', credential_label: 'Espectador' },
          { id: 't2', credential_label: 'ENTRENADOR' },
        ],
      },
    ]
    const { client, updates } = clientWith(issued)
    await createSupabaseTicketRepository(client).issueGuestTickets({ ...args, label: 'Prensa' }, 'staff')
    expect(updates).toEqual([])
    expect(issued[0].tickets.map((ticket) => ticket.credential_label)).toEqual(['Espectador', 'ENTRENADOR'])
  })
})
