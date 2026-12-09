import { describe, expect, it } from 'vitest'
import {
  defaultManualPaymentChoice,
  manualMembershipPlans,
  manualPaymentFor,
  manualPlanPrice,
  manualRegistrationAmount,
  manualRegistrationEvents,
  newManualEntryKey,
} from '../src/services/manualEntryService.js'

const NOW = Date.parse('2026-12-08T12:00:00-03:00')

describe('altas manuales: cobro', () => {
  it('cada opción se traduce en canal y si ya se cobró', () => {
    expect(manualPaymentFor('cash')).toMatchObject({ channel: 'cash_pitbull', collected: true })
    expect(manualPaymentFor('transferIn')).toMatchObject({ channel: 'bank_transfer', collected: true })
    expect(manualPaymentFor('transferPending')).toMatchObject({
      channel: 'bank_transfer',
      collected: false,
    })
    expect(manualPaymentFor('otra')).toBeNull()
  })

  it('sin permiso para acreditar arranca en "a validar"', () => {
    expect(defaultManualPaymentChoice(true)).toBe('cash')
    expect(defaultManualPaymentChoice(false)).toBe('transferPending')
  })
})

describe('altas manuales: planes', () => {
  it('deja afuera las suscripciones y usa el precio manual', () => {
    const plans = manualMembershipPlans([
      { code: 'anual', collectionMode: 'one_time', price: 45000, manualPrice: 40000 },
      { code: 'mensual', collectionMode: 'recurring', price: 6000 },
      { collectionMode: 'one_time', price: 1 },
    ])
    expect(plans.map((plan) => plan.code)).toEqual(['anual'])
    expect(manualPlanPrice(plans[0])).toBe(40000)
    expect(manualPlanPrice({ price: 45000, manualPrice: null })).toBe(45000)
  })
})

describe('altas manuales: torneos', () => {
  const base = { startsAt: '2027-03-20T12:00:00-03:00', status: 'publicado', price: 60000 }

  it('lista los que todavía admiten anotar, ordenados por fecha', () => {
    const events = manualRegistrationEvents(
      [
        { ...base, slug: 'despues', startsAt: '2027-05-01T12:00:00-03:00' },
        { ...base, slug: 'antes' },
        { ...base, slug: 'terminado', status: 'finalizado' },
        { ...base, slug: 'congelado', rosterFrozenAt: '2026-12-01T10:00:00Z' },
        { ...base, slug: 'anuncio', salesIntent: 'announce' },
        { ...base, slug: 'pasado', startsAt: '2026-11-01T12:00:00-03:00', endsAt: '2026-11-02T20:00:00-03:00' },
        // Inscripción pública cerrada: igual se puede anotar a mano.
        { ...base, slug: 'cerrado', status: 'cerrado', startsAt: '2027-04-01T12:00:00-03:00' },
      ],
      NOW,
    )
    expect(events.map((event) => event.slug)).toEqual(['antes', 'cerrado', 'despues'])
  })

  it('cobra el precio manual con los recargos del checkout', () => {
    const event = { price: 60000, manualPrice: 54000 }
    expect(manualRegistrationAmount(event, { category: 'Raw', modalities: ['full_power'] })).toBe(54000)
    // Sumar Open cobra 50% más sobre la base.
    expect(
      manualRegistrationAmount(event, { secondaryDivision: 'Open', category: 'Raw', modalities: ['full_power'] }),
    ).toBe(81000)
    expect(manualRegistrationAmount({ price: 60000 }, { category: 'Raw' })).toBe(60000)
    expect(manualRegistrationAmount({}, {})).toBeNull()
  })
})

describe('altas manuales: idempotencia', () => {
  it('genera una clave uuid v4 por alta', () => {
    const key = newManualEntryKey()
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(newManualEntryKey()).not.toBe(key)
  })
})
