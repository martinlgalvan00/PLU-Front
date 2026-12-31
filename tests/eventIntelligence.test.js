import { describe, expect, it } from 'vitest'
import { evaluateEventIntelligence } from '../shared/eventIntelligence.js'

const BASE_EVENT = {
  id: 'evt-1',
  slug: 'barbell-submission',
  title: 'Barbell Submission',
  status: 'inscripcion_abierta',
  published: true,
  dateISO: '2026-03-06',
  venue: 'Virtus Fitness',
  logoUrl: 'https://cdn.test/logo.png',
  slots: 180,
  registered: 18,
  eventDays: [{ dayIndex: 0, label: 'Día 1' }],
  pricing: { ticketsEnabled: false },
}

describe('evaluateEventIntelligence', () => {
  it('marca estado attention y prioriza validar pagos cuando hay pagos pendientes', () => {
    const result = evaluateEventIntelligence({
      event: BASE_EVENT,
      sale: { state: 'on_sale', blockers: [] },
      registrationCounts: { total: 18, confirmada: 14, pendiente_pago: 4 },
      paymentsAttention: 4,
    })

    expect(result.stage).toBe('attention')
    expect(result.tone).toBe('warning')
    expect(result.nextAction).toMatchObject({
      code: 'validate_payments',
      count: 4,
      section: 'payments',
    })
    expect(result.funnel.fillPercent).toBe(10)
    expect(result.funnel.confirmed).toBe(14)
    expect(result.funnel.pendingPayment).toBe(4)
  })

  it('da 100% y estado on_sale cuando todo está configurado y sin pendientes', () => {
    const result = evaluateEventIntelligence({
      event: BASE_EVENT,
      sale: { state: 'on_sale', blockers: [] },
      registrationCounts: { total: 40, confirmada: 40, pendiente_pago: 0 },
      paymentsAttention: 0,
    })

    expect(result.score).toBe(100)
    expect(result.stage).toBe('on_sale')
    expect(result.tone).toBe('success')
    expect(result.nextAction).toBeNull()
  })

  it('detecta entradas activas sin jornadas cargadas y recomienda ir a Estructura', () => {
    const result = evaluateEventIntelligence({
      event: {
        ...BASE_EVENT,
        eventDays: [],
        pricing: { ticketsEnabled: true },
        ticketTypes: [],
      },
      sale: { state: 'on_sale', blockers: [] },
      paymentsAttention: 0,
    })

    expect(result.stage).toBe('attention')
    expect(result.nextAction).toMatchObject({
      code: 'setup_days',
      section: 'structure',
    })
  })

  it('reconoce eventos finalizados sin proponer acciones pendientes', () => {
    const result = evaluateEventIntelligence({
      event: { ...BASE_EVENT, status: 'finalizado' },
      sale: { state: 'ended', blockers: [] },
    })

    expect(result.stage).toBe('ended')
    expect(result.nextAction).toBeNull()
  })
})
