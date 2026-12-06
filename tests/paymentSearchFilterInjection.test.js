import { describe, expect, it } from 'vitest'
import { createSupabasePaymentRepository } from '../server/modules/payments/supabasePaymentRepository.js'

/**
 * El término de búsqueda de Finanzas entra en un `or(...ilike...)` de
 * PostgREST. Con una coma se le podía sumar una condición propia
 * (`zz,access_token_hash.like.ab*`) y usar la respuesta como oráculo sobre
 * columnas que el panel no muestra.
 */
function capturingClient() {
  const filters = []
  const builder = () => {
    const api = {
      select: () => api,
      eq: () => api,
      in: () => api,
      ilike: () => api,
      or: (filter) => {
        filters.push(filter)
        return api
      },
      order: () => api,
      limit: async () => ({ data: [], error: null }),
    }
    return api
  }
  return { client: { from: builder, rpc: async () => ({ data: null, error: null }) }, filters }
}

describe('búsqueda de cobros: el término no inyecta filtros', () => {
  it('quita la sintaxis de filtro de PostgREST antes de armar el or()', async () => {
    const { client, filters } = capturingClient()
    const repository = createSupabasePaymentRepository(client)

    await repository.searchOrders('zz,access_token_hash.like.ab*')

    expect(filters.length).toBeGreaterThan(0)
    for (const filter of filters) {
      // Cada condición separada por coma es un ilike propio de la búsqueda:
      // ninguna la escribió quien buscó (el texto queda como literal del patrón).
      expect(filter.split(',').every((part) => /\.ilike\.%|\.in\.\(/.test(part))).toBe(true)
      expect(filter.split(',')).toHaveLength(3)
    }
  })

  it('un término que queda vacío no consulta nada', async () => {
    const { client, filters } = capturingClient()
    const repository = createSupabasePaymentRepository(client)

    expect(await repository.searchOrders('(,)*')).toEqual({ athleteOrders: [], ticketOrders: [] })
    expect(filters).toHaveLength(0)
  })
})
