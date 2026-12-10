import { describe, expect, it, vi } from 'vitest'

// Sin señal, una entrada que el servidor rechazaría por vigencia (PLU14) no
// se aprueba: la vigencia que no se resuelve y la jornada que su tipo no
// habilita piden señal. Antes el juez del teléfono las dejaba pasar.

const NOW = new Date('2026-12-13T15:00:00.000Z') // 13/12, 12:00 en Argentina
vi.mock('../src/lib/doorClock.js', async (original) => ({
  ...(await original()),
  doorDate: () => NOW,
}))

const { buildOfflineScanResult } = await import('../src/services/offlineScanVerdict.js')

const ticket = (extra = {}) => ({
  kind: 'ticket',
  entry: {
    ticketId: 't1',
    qrToken: '6a1f8c2e-7b3d-4e5f-9a0b-1c2d3e4f5a6b',
    ticketCode: 'TCK-1',
    status: 'pagada',
    validityMode: 'event_days',
    validFrom: '2026-12-12T03:00:00Z',
    validUntil: '2026-12-15T03:00:00Z',
    credentialScopes: [],
    ...extra,
  },
})
const outcome = (found) => buildOfflineScanResult(found, null).outcome

describe('vigencia sin señal', () => {
  it('con vigencia y día habilitado, pasa', () => {
    expect(outcome(ticket())).toBe('ready')
  })

  it('sin vigencia resoluble pide señal (el servidor dice PLU14)', () => {
    expect(outcome(ticket({ validFrom: null, validUntil: null }))).toBe('needs_online')
    expect(outcome(ticket({ validUntil: null }))).toBe('needs_online')
  })

  it('"desde el primer escaneo" todavía sin escanear pasa: el servidor arranca la vigencia', () => {
    expect(
      outcome(ticket({ validityMode: 'from_first_scan', validFrom: null, validUntil: null })),
    ).toBe('ready')
  })

  it('una jornada que su tipo no habilita, marcada en la lista de hoy, pide señal', () => {
    const offToday = {
      validityStatus: 'not_available_today',
      accessWindowKey: 'event_day:2026-12-13',
    }
    expect(outcome(ticket(offToday))).toBe('needs_online')
    // Sin saber de qué día es la marca, tampoco se aprueba.
    expect(
      outcome(ticket({ validityStatus: 'not_available_today', accessWindowKey: 'once_total' })),
    ).toBe('needs_online')
  })

  it('la marca de otro día no aplica hoy', () => {
    const offYesterday = {
      validityStatus: 'not_available_today',
      accessWindowKey: 'event_day:2026-12-12',
    }
    expect(outcome(ticket(offYesterday))).toBe('ready')
  })

  it('los rechazos de siempre no cambian', () => {
    expect(outcome(ticket({ status: 'pendiente' }))).toBe('not_ready')
    expect(outcome(ticket({ validFrom: '2026-12-14T03:00:00Z' }))).toBe('not_yet_valid')
    expect(outcome(ticket({ validUntil: '2026-12-13T03:00:00Z' }))).toBe('expired')
  })
})
