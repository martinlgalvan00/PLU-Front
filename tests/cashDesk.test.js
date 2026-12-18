import { describe, expect, it } from 'vitest'
import { buildCashDeskPath, matchCashDeskRoute } from '../src/lib/cashDeskRoute.js'
import { isCanonicalPathname } from '../src/lib/canonicalPaths.js'
import {
  canUseCashDesk,
  cashDeskActions,
  cashDeskFilters,
  replaceCashDeskOrder,
} from '../src/services/cashDesk.js'

describe('ruta de la caja', () => {
  it('reconoce /evento/:slug/caja y arma el mismo link', () => {
    expect(matchCashDeskRoute('/evento/pitbull-classic-2026/caja')).toEqual({
      eventSlug: 'pitbull-classic-2026',
    })
    expect(matchCashDeskRoute('/evento/pitbull-classic-2026/caja/')).toEqual({
      eventSlug: 'pitbull-classic-2026',
    })
    expect(matchCashDeskRoute('/evento/pitbull-classic-2026/seguridad')).toBeNull()
    expect(matchCashDeskRoute('/evento/%E0%A4%A/caja')).toBeNull()
    expect(buildCashDeskPath('pitbull-classic-2026')).toBe('/evento/pitbull-classic-2026/caja')
    expect(isCanonicalPathname('/evento/pitbull-classic-2026/caja')).toBe(true)
  })
})

describe('permiso de la caja', () => {
  it('pide leer y aprobar cobros', () => {
    expect(
      canUseCashDesk({
        role: 'finanzas_plu_arg',
        permissions: ['admin.payments.read', 'admin.payments.approve'],
      }),
    ).toBe(true)
    expect(canUseCashDesk({ role: 'x', permissions: ['admin.payments.read'] })).toBe(false)
    expect(
      canUseCashDesk({ role: 'seguridad_plu_arg', permissions: ['admin.checkin.execute'] }),
    ).toBe(false)
    expect(canUseCashDesk(null)).toBe(false)
  })
})

describe('filtros de la caja', () => {
  it('sin texto muestra el efectivo por cobrar del evento, lo más viejo primero', () => {
    expect(cashDeskFilters('pitbull', '  ')).toEqual({
      eventSlug: 'pitbull',
      statuses: ['pendiente'],
      channel: 'cash_pitbull',
      sort: 'aging',
      limit: 100,
    })
  })

  it('con texto busca cualquier compra del evento', () => {
    expect(cashDeskFilters('pitbull', ' ana  perez ')).toEqual({
      eventSlug: 'pitbull',
      query: 'ana perez',
      sort: 'recent',
      limit: 30,
    })
  })

  it('no busca con menos de 3 caracteres', () => {
    expect(cashDeskFilters('pitbull', 'an')).toBeNull()
  })
})

describe('acciones por compra', () => {
  const base = {
    provider: 'manual',
    manualPaymentChannel: 'cash_pitbull',
    status: 'pendiente',
    buyerEmail: 'a@b.com',
  }

  it('efectivo pendiente: se cobra y acredita, sin motivo', () => {
    expect(cashDeskActions(base)).toMatchObject({
      channel: 'cash_pitbull',
      approve: true,
      needsReason: false,
      resend: false,
    })
  })

  it('transferencia sin comprobante: pide motivo', () => {
    const order = { ...base, manualPaymentChannel: 'bank_transfer', paymentProofPath: null }
    expect(cashDeskActions(order)).toMatchObject({
      approve: true,
      needsReason: true,
      hasProof: false,
    })
    expect(cashDeskActions({ ...order, paymentProofPath: 'p/1.jpg' })).toMatchObject({
      needsReason: false,
      hasProof: true,
    })
  })

  it('Mercado Pago no se acredita desde la caja', () => {
    expect(cashDeskActions({ ...base, provider: 'mercado_pago' }).approve).toBe(false)
  })

  it('acreditada: reenviar (si hay mail) y corregir mail', () => {
    expect(cashDeskActions({ ...base, status: 'aprobado' })).toMatchObject({
      approve: false,
      resend: true,
      changeEmail: true,
    })
    expect(cashDeskActions({ ...base, status: 'aprobado', buyerEmail: '' }).resend).toBe(false)
  })

  it('cancelada: nada', () => {
    expect(cashDeskActions({ ...base, status: 'cancelado' })).toMatchObject({
      approve: false,
      resend: false,
      changeEmail: false,
    })
  })

  it('reemplaza la compra en su lugar', () => {
    const list = [
      { orderId: '1', status: 'pendiente' },
      { orderId: '2', status: 'pendiente' },
    ]
    expect(replaceCashDeskOrder(list, '2', { status: 'aprobado' })).toEqual([
      { orderId: '1', status: 'pendiente' },
      { orderId: '2', status: 'aprobado' },
    ])
  })
})
