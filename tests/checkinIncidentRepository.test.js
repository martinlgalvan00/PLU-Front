import { describe, expect, it } from 'vitest'
import { createCheckinIncidentRepository } from '../server/modules/checkin/incidents.js'

/**
 * El repositorio de incidentes de puerta contra un doble de Supabase que anota
 * cada filtro: lo que importa el día del torneo es que un parte nunca se cierre
 * en otro evento ni se reabra, y que el listado no traiga de más.
 */
function recordingClient(result) {
  const calls = []
  const query = new Proxy(
    {},
    {
      get(_, method) {
        if (method === 'then') {
          return (resolve) => resolve(result)
        }
        return (...args) => {
          calls.push([method, ...args])
          if (method === 'single' || method === 'maybeSingle') return Promise.resolve(result)
          return query
        }
      },
    },
  )
  return { client: { from: (table) => (calls.push(['from', table]), query) }, calls }
}

const row = {
  id: 'i-1',
  kind: 'wrong_person',
  note: null,
  status: 'resolved',
  gate: 'Puerta 1',
  zone_scope: 'gate_tickets',
  ticket_id: null,
  reported_by: 'usr-1:puerta@plu.test',
  reported_at: '2026-12-12T15:00:00Z',
  resolved_by: 'usr-2:coord@plu.test',
  resolved_at: '2026-12-12T15:05:00Z',
  resolution_note: 'Era el hermano',
}

describe('createCheckinIncidentRepository', () => {
  it('sin Supabase responde 503 en vez de romper la puerta', () => {
    expect(() => createCheckinIncidentRepository(null)).toThrow(/Supabase/)
  })

  it('reportar un parte inválido no escribe nada', async () => {
    const { client, calls } = recordingClient({ data: null, error: null })
    await expect(createCheckinIncidentRepository(client).report({ eventId: 'e-1', kind: 'inventado', reportedBy: 'x' }))
      .rejects.toMatchObject({ status: 400 })
    expect(calls).toEqual([])
  })

  it('cerrar un parte filtra por el evento y por "abierto": no cierra el de otro evento ni reabre', async () => {
    const { client, calls } = recordingClient({ data: row, error: null })
    const incident = await createCheckinIncidentRepository(client).resolve('e-1', 'i-1', {
      resolvedBy: 'usr-2:coord@plu.test',
      resolutionNote: `  ${'x'.repeat(400)}  `,
    })
    expect(calls).toContainEqual(['eq', 'id', 'i-1'])
    expect(calls).toContainEqual(['eq', 'event_id', 'e-1'])
    expect(calls).toContainEqual(['eq', 'status', 'open'])
    const update = calls.find(([method]) => method === 'update')[1]
    expect(update.status).toBe('resolved')
    expect(update.resolution_note).toHaveLength(300)
    expect(incident).toMatchObject({ id: 'i-1', resolvedBy: 'coord@plu.test', reportedBy: 'puerta@plu.test' })
  })

  it('un parte de otro evento o ya cerrado responde 404', async () => {
    const { client } = recordingClient({ data: null, error: null })
    await expect(createCheckinIncidentRepository(client).resolve('e-1', 'i-9', { resolvedBy: 'x' }))
      .rejects.toMatchObject({ status: 404 })
  })

  it('el listado es del evento, con tope de 200 y filtro opcional por estado', async () => {
    const { client, calls } = recordingClient({ data: [row], error: null })
    const list = await createCheckinIncidentRepository(client).listForEvent('e-1', { status: 'open', limit: 5000 })
    expect(calls).toContainEqual(['eq', 'event_id', 'e-1'])
    expect(calls).toContainEqual(['limit', 200])
    expect(calls).toContainEqual(['eq', 'status', 'open'])
    expect(list).toHaveLength(1)
  })

  it('un error de la base se propaga (el panel muestra el fallo, no una lista vacía)', async () => {
    const { client } = recordingClient({ data: null, error: new Error('pooler') })
    await expect(createCheckinIncidentRepository(client).listForEvent('e-1')).rejects.toThrow('pooler')
  })
})
