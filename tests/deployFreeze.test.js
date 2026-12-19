// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { evaluateFreeze, parseArt, readWindows } from '../scripts/check-deploy-freeze.mjs'

const torneo = {
  windows: [{ from: '2026-12-13T06:00', to: '2026-12-14T02:00', reason: 'Pitbull Classic' }],
}

describe('congelamiento de deploys', () => {
  it('lee las horas como hora argentina (UTC-3)', () => {
    expect(parseArt('2026-12-13T06:00')?.toISOString()).toBe('2026-12-13T09:00:00.000Z')
    expect(parseArt('2026-12-13')).toBeNull()
    expect(parseArt('2026-12-13T06:00Z')).toBeNull()
  })

  it('falla dentro de la ventana y pasa antes y después (to excluido)', () => {
    const at = (iso) => evaluateFreeze({ config: torneo, now: new Date(iso) })
    expect(at('2026-12-13T08:59:00Z').ok).toBe(true)
    const inside = at('2026-12-13T09:00:00Z')
    expect(inside.ok).toBe(false)
    expect(inside.message).toContain('Pitbull Classic')
    expect(at('2026-12-14T04:59:00Z').ok).toBe(false)
    expect(at('2026-12-14T05:00:00Z').ok).toBe(true)
  })

  it('la etiqueta urgente deja pasar (sin importar mayúsculas)', () => {
    const result = evaluateFreeze({
      config: torneo,
      now: new Date('2026-12-13T15:00:00Z'),
      labels: ['bug', 'Urgente'],
    })
    expect(result.ok).toBe(true)
    expect(result.message).toContain('urgente')
  })

  it('un archivo mal formado falla en vez de dejar pasar', () => {
    expect(evaluateFreeze({ config: {} }).ok).toBe(false)
    expect(
      evaluateFreeze({ config: { windows: [{ from: '13/12', to: '2026-12-14T02:00', reason: 'x' }] } })
        .ok,
    ).toBe(false)
    expect(
      evaluateFreeze({
        config: { windows: [{ from: '2026-12-14T02:00', to: '2026-12-13T06:00', reason: 'x' }] },
      }).ok,
    ).toBe(false)
    expect(
      evaluateFreeze({ config: { windows: [{ from: '2026-12-13T06:00', to: '2026-12-14T02:00' }] } })
        .ok,
    ).toBe(false)
  })

  it('el archivo del repo es válido', () => {
    const config = JSON.parse(readFileSync('ops/deploy-freeze.json', 'utf8'))
    expect(() => readWindows(config)).not.toThrow()
  })
})
