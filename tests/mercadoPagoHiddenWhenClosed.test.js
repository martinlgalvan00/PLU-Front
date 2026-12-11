import { describe, expect, it } from 'vitest'
import {
  assertEventPaymentChannelEnabled,
  ticketChannelsClosedByDeadline,
} from '../server/modules/payments/eventPaymentProfile.js'
import { assertPaymentChannelEnabled } from '../server/services/platformFeatureToggleService.js'
import { promotionPaymentPresentation } from '../src/services/promotionCodeService.js'
import { bundleChannels } from '../src/components/ui/BundleTicket.jsx'
import * as contentEs from '../src/lib/content/es.js'
import * as contentEn from '../src/lib/content/en.js'
import es from '../src/i18n/locales/es.js'
import en from '../src/i18n/locales/en.js'

/**
 * Mercado Pago sigue en el código pero no se muestra mientras está apagado.
 * Producción hoy: entradas por transferencia y efectivo, Wise abierto en la
 * plataforma pero cerrado 72 h antes del torneo, Mercado Pago apagado.
 */
const PROD_TOGGLES = {
  paymentChannels: {
    ticket: { mercado_pago: false, bank_transfer: true, cash_pitbull: true, wise_transfer: true },
    membership: { mercado_pago: false, bank_transfer: true, cash_pitbull: true, wise_transfer: false },
    registration: { mercado_pago: false, bank_transfer: true, cash_pitbull: true, wise_transfer: true },
  },
}

function rejection(run) {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error('No rechazó')
}

describe('mensajes del servidor: solo sugieren medios que se pueden usar', () => {
  // Pitbull: sábado 12/12 09:00 -03. A las 19 h del 11/12 Wise ya cerró.
  const startsAt = '2026-12-12T12:00:00.000Z'
  const now = new Date('2026-12-11T22:00:00.000Z')

  it('Wise cerrado por la fecha no se sugiere cuando se rechaza Mercado Pago', () => {
    const unavailable = ticketChannelsClosedByDeadline(startsAt, now)
    expect(unavailable).toEqual(['wise_transfer'])
    const error = rejection(() =>
      assertEventPaymentChannelEnabled(PROD_TOGGLES, 'ticket', 'mercado_pago', { unavailable }),
    )
    expect(error.status).toBe(409)
    expect(error.message).toContain('Podés pagar con transferencia bancaria o efectivo en el lugar.')
    expect(error.message).not.toContain('Wise')
  })

  it('con tiempo de sobra Wise sí se sugiere', () => {
    expect(ticketChannelsClosedByDeadline(startsAt, new Date('2026-12-01T12:00:00.000Z'))).toEqual([])
  })

  it('un medio que el evento cerró no se sugiere, y Mercado Pago apagado tampoco', () => {
    const error = rejection(() =>
      assertEventPaymentChannelEnabled(PROD_TOGGLES, 'ticket', 'cash_pitbull', {
        eventOverrides: { ticket: { cash_pitbull: false, wise_transfer: false } },
      }),
    )
    expect(error.message).toMatch(/Podés pagar con transferencia\.$/)
    expect(error.message).not.toMatch(/Mercado Pago|Wise/)
  })

  it('el mensaje de plataforma no repite el medio rechazado ni nombra los cerrados', () => {
    const error = rejection(() =>
      assertPaymentChannelEnabled(PROD_TOGGLES, 'membership', 'mercado_pago', {
        unavailable: ['cash_pitbull'],
      }),
    )
    expect(error.message).toMatch(/Podés pagar con transferencia bancaria\.$/)
  })
})

describe('código de promoción y paquete con Mercado Pago apagado', () => {
  const accepted = {
    accepted: true,
    benefit: { mercadoPagoEnabled: true, manualChannels: ['bank_transfer'] },
  }

  it('el aviso del código no nombra Mercado Pago ni dice que el código lo cerró', () => {
    const payment = promotionPaymentPresentation(accepted, { mercadoPagoOpen: false })
    expect(payment.channels).toEqual(['bank_transfer'])
    expect(payment.gatewayClosed).toBe(false)
    const closedByCode = promotionPaymentPresentation(
      { accepted: true, benefit: { mercadoPagoEnabled: false, manualChannels: ['cash_pitbull'] } },
      { mercadoPagoOpen: false },
    )
    expect(closedByCode.gatewayClosed).toBe(false)
  })

  it('con Mercado Pago abierto sigue igual que antes', () => {
    expect(promotionPaymentPresentation(accepted).channels).toEqual(['mercado_pago', 'bank_transfer'])
  })

  it('el paquete no ofrece Mercado Pago apagado aunque el código lo habilite', () => {
    const offer = { mercadoPagoEnabled: true, manualChannels: ['bank_transfer', 'cash_pitbull'] }
    expect(bundleChannels(offer, { mercadoPagoOpen: false })).toEqual(['bank_transfer', 'cash_pitbull'])
    expect(bundleChannels(offer)).toEqual(['mercado_pago', 'bank_transfer', 'cash_pitbull'])
  })
})

describe('textos públicos sin Mercado Pago', () => {
  it.each([
    ['es', contentEs, es],
    ['en', contentEn, en],
  ])('%s: inicio, afiliación y preguntas frecuentes', (_locale, content, locale) => {
    const texts = [
      ...content.HOME_MEMBERSHIP_BENEFITS.map((item) => item.text),
      ...content.MEMBERSHIP_ANNUAL_STEPS.map((item) => item.text),
      ...content.FAQ_GROUPS.flatMap((group) => group.items.map((item) => `${item.q} ${item.a}`)),
      locale.pages.home.journeyStep1Text,
      locale.pages.tickets.paymentWiseSoon,
    ]
    for (const text of texts) expect(text).not.toMatch(/mercado pago/i)
  })
})
