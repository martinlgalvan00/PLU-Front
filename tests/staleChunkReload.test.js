import { describe, expect, it } from 'vitest'
import { shouldReloadForStaleChunk } from '../src/lib/staleChunkReload.js'

function memoryStorage() {
  const map = new Map()
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) }
}

describe('recarga ante chunks de un deploy anterior', () => {
  it('recarga la primera vez y no vuelve a recargar dentro del enfriamiento', () => {
    const storage = memoryStorage()
    expect(shouldReloadForStaleChunk({ storage, now: 1_000_000 })).toBe(true)
    expect(shouldReloadForStaleChunk({ storage, now: 1_010_000 })).toBe(false)
    expect(shouldReloadForStaleChunk({ storage, now: 1_040_000 })).toBe(true)
  })

  it('sin señal no recarga: el chunk falló por la red, no por el deploy', () => {
    expect(shouldReloadForStaleChunk({ storage: memoryStorage(), online: false })).toBe(false)
  })

  it('si el almacenamiento no está disponible no recarga (evita un bucle)', () => {
    const storage = { getItem: () => { throw new Error('bloqueado') }, setItem: () => {} }
    expect(shouldReloadForStaleChunk({ storage })).toBe(false)
  })
})
