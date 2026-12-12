import { describe, expect, it } from 'vitest'
import { PROOF_STALE_MS, staleProofMinutes, waitLabel } from '../src/lib/doorQueueWait.js'

const NOW = Date.parse('2026-12-12T18:00:00Z')
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString()

describe('staleProofMinutes', () => {
  it('solo cuentan las fotos, y la más vieja', () => {
    expect(
      staleProofMinutes(
        [
          { kind: 'proof', proofUploadedAt: ago(12) },
          { kind: 'proof', proofUploadedAt: ago(40) },
          { kind: 'cash', createdAt: ago(300) },
          { kind: 'no_proof', createdAt: ago(300) },
        ],
        NOW,
      ),
    ).toBe(40)
  })

  it('antes del umbral no hay alarma', () => {
    expect(PROOF_STALE_MS).toBe(10 * 60_000)
    expect(staleProofMinutes([{ kind: 'proof', proofUploadedAt: ago(9) }], NOW)).toBeNull()
    expect(staleProofMinutes([{ kind: 'proof', proofUploadedAt: ago(10) }], NOW)).toBe(10)
  })

  it('sin fecha usa la de la compra; sin nada, no inventa', () => {
    expect(staleProofMinutes([{ kind: 'proof', createdAt: ago(25) }], NOW)).toBe(25)
    expect(staleProofMinutes([{ kind: 'proof' }], NOW)).toBeNull()
    expect(staleProofMinutes([], NOW)).toBeNull()
    expect(staleProofMinutes(undefined, NOW)).toBeNull()
  })
})

describe('waitLabel', () => {
  it('corto para el botón', () => {
    expect(waitLabel(12)).toBe('12 min')
    expect(waitLabel(60)).toBe('1 h')
    expect(waitLabel(75)).toBe('1 h 15 min')
    expect(waitLabel(300)).toBe('5 h')
  })
})
