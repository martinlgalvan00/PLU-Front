import { describe, expect, it } from 'vitest'
import {
  ageOn,
  formatDoorDay,
  formatTournamentDays,
  normalizeCredentialCoaches,
  normalizeDoorWindow,
  staffPortraitUrl,
} from '../src/lib/athleteDoorProfile.js'

describe('ageOn', () => {
  it('cuenta años cumplidos en hora de Buenos Aires', () => {
    // 12/12 a las 01:00 UTC todavía es 11/12 en Buenos Aires: no cumplió.
    expect(ageOn('2000-12-12', new Date('2026-12-12T01:00:00Z'))).toBe(25)
    expect(ageOn('2000-12-12', new Date('2026-12-12T15:00:00Z'))).toBe(26)
    expect(ageOn('', new Date())).toBeNull()
    expect(ageOn('no-es-fecha', new Date())).toBeNull()
  })
})

describe('normalizeCredentialCoaches', () => {
  it('manda lo validado en el pesaje sobre lo declarado', () => {
    expect(
      normalizeCredentialCoaches({
        validated: ['Ana Ruiz', 'Ana Ruiz'],
        declared: 'Otro',
        self_coached: false,
      }),
    ).toEqual({ names: ['Ana Ruiz'], source: 'validated', selfCoached: false })
  })

  it('sin validados usa lo declarado; sin nada distingue "se entrena solo" de "no dijo"', () => {
    expect(normalizeCredentialCoaches({ validated: [], declared: 'Leo Paz' })).toEqual({
      names: ['Leo Paz'],
      source: 'declared',
      selfCoached: false,
    })
    expect(
      normalizeCredentialCoaches({ validated: [], declared: null, self_coached: true }),
    ).toEqual({
      names: [],
      source: null,
      selfCoached: true,
    })
    expect(normalizeCredentialCoaches(undefined)).toBeNull()
  })
})

describe('staffPortraitUrl', () => {
  it('sin evento del puesto no arma URL', () => {
    expect(staffPortraitUrl('abc', null)).toBeNull()
    expect(staffPortraitUrl('a b', 'pitbull')).toMatch(
      /\/api\/tickets\/credentials\/a%20b\/portrait\?eventSlug=pitbull$/,
    )
  })
})

describe('fechas en que la credencial del competidor abre la puerta', () => {
  it('normaliza la ventana del servidor y descarta lo que no sirve', () => {
    expect(
      normalizeDoorWindow({
        valid_from: '2026-12-12T03:00:00Z',
        valid_until: '2026-12-14T03:00:00Z',
        first_day: '2026-12-12',
        last_day: '2026-12-13',
      }),
    ).toEqual({
      validFrom: '2026-12-12T03:00:00Z',
      validUntil: '2026-12-14T03:00:00Z',
      firstDay: '2026-12-12',
      lastDay: '2026-12-13',
    })
    // Torneo sin fechas: el servidor manda nulls y no hay nada que avisar.
    expect(normalizeDoorWindow({ valid_from: null, valid_until: null })).toBeNull()
    expect(normalizeDoorWindow(null)).toBeNull()
    // Ventana invertida: no se inventa una restricción.
    expect(
      normalizeDoorWindow({ valid_from: '2026-12-14T03:00:00Z', valid_until: '2026-12-12T03:00:00Z' }),
    ).toBeNull()
  })

  it('formatea los días del torneo sin correrse por zona horaria', () => {
    expect(formatDoorDay('2026-12-12', 'es')).toBe('12 dic')
    expect(formatDoorDay('', 'es')).toBe('')
    expect(formatTournamentDays({ firstDay: '2026-12-12', lastDay: '2026-12-13' }, 'es')).toBe(
      '12 dic – 13 dic',
    )
    expect(formatTournamentDays({ firstDay: '2026-12-12', lastDay: '2026-12-12' }, 'es')).toBe(
      '12 dic',
    )
  })
})
