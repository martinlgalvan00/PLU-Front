import { describe, expect, it } from 'vitest'
import {
  EVENT_FILTERS,
  RESULTS_SORTS,
  readAllowedParam,
  readTextParam,
} from '../src/lib/publicListQuery.js'
import { buildResultsPath, readResultsMeetSlug } from '../src/lib/publicViewPaths.js'

describe('publicListQuery', () => {
  it('lee un filtro permitido y cae al default si no está', () => {
    expect(readAllowedParam('filtro', EVENT_FILTERS, 'all', '?filtro=open')).toBe('open')
    expect(readAllowedParam('filtro', EVENT_FILTERS, 'all', '?filtro=hack')).toBe('all')
    expect(readAllowedParam('filtro', EVENT_FILTERS, 'all', '')).toBe('all')
  })

  it('lee texto de búsqueda con tope de largo', () => {
    expect(readTextParam('q', '?q=pitbull')).toBe('pitbull')
    expect(readTextParam('q', `?q=${'a'.repeat(120)}`).length).toBe(80)
  })

  it('acepta orden de resultados conocido', () => {
    expect(readAllowedParam('orden', RESULTS_SORTS, 'recent', '?orden=name')).toBe('name')
  })

  it('el deep link de meet sigue leyéndose junto a otros params', () => {
    expect(readResultsMeetSlug('?meet=open-2026&filtro=published')).toBe('open-2026')
    expect(buildResultsPath('open-2026')).toBe('/resultados?meet=open-2026')
  })
})
