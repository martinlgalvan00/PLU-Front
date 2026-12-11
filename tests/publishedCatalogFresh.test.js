import { afterEach, describe, expect, it, vi } from 'vitest'

const apiGet = vi.hoisted(() => vi.fn(async () => ({ events: [] })))
vi.mock('../src/lib/api.js', async (importOriginal) => ({ ...(await importOriginal()), apiGet }))

const { fetchPublishedEvents } = await import('../src/services/eventAdminService.js')

afterEach(() => apiGet.mockClear())

describe('catálogo público y la copia del CDN', () => {
  it('el sondeo pide la URL que guarda el CDN', async () => {
    await fetchPublishedEvents()
    // Así lo llama resourceCache: `.then(fetcher)` le pasa undefined.
    await fetchPublishedEvents(undefined)
    expect(apiGet.mock.calls.map(([url]) => url)).toEqual(['/api/events/catalog', '/api/events/catalog'])
  })

  it('el aviso en vivo de un cambio la saltea', async () => {
    await fetchPublishedEvents({ fresh: true })
    expect(apiGet.mock.calls[0][0]).toMatch(/^\/api\/events\/catalog\?v=\d+$/)
  })
})
