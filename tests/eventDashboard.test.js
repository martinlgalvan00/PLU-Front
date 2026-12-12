import { describe, expect, it } from 'vitest'

import {
  ALL_DAYS,
  BOTH_DAYS,
  buildEventDashboardRows,
  operatorLabel,
  shortTicketTypeName,
  toLocalParts,
} from '../shared/eventDashboard.js'
import { RAW, UUID } from './support/eventDashboardRaw.js'

const NOW = new Date('2026-12-12T16:30:00Z')

describe('buildEventDashboardRows', () => {
  const data = buildEventDashboardRows(RAW, { now: NOW })

  it('arma los días con fecha, en orden', () => {
    expect(data.days).toEqual(['Sáb 12/12 · Día 1', 'Dom 13/12 · Día 2'])
    expect(data.event).toMatchObject({
      title: 'Pitbull Classic',
      slug: 'pitbull-classic-2026',
      startsOn: '2026-12-12',
      cutoffLabel: '12/12/2026 13:30',
    })
  })

  it('cuenta un juego de 2 QR como una persona y suma sus ingresos', () => {
    expect(data.tickets.map((t) => t.code)).toEqual(['PIT-0001', 'PIT-0002', 'PIT-0003', 'PIT-0004'])
    const ana = data.tickets[0]
    expect(ana).toMatchObject({
      type: 'Entrenador 2 días',
      day: BOTH_DAYS,
      channel: 'Transferencia',
      status: 'Válida',
      price: 25000,
      entered: true,
      firstEntryAt: '2026-12-12 10:05',
      gate: 'Principal',
      scans: 2,
      enteredDays: ['Sáb 12/12 · Día 1', 'Dom 13/12 · Día 2'],
      boughtOn: '2026-12-01',
      paidOn: '2026-12-02',
    })
  })

  it('descarta los escaneos anteriores al primer día y los de la zona de calor', () => {
    expect(data.discardedScans).toBe(1)
    expect(data.warmupScans).toBe(1)
    expect(data.scans.some((s) => s.gate === 'Calor')).toBe(false)
    expect(data.scans).toHaveLength(3)
    expect(data.scans.every((s) => s.date >= '2026-12-12')).toBe(true)
  })

  it('usa el día elegido, el nombre del comprador si falta el del asistente y la fecha local', () => {
    expect(data.tickets[1]).toMatchObject({ attendee: 'Ana Compradora', day: 'Dom 13/12 · Día 2', type: 'Público general 1 día' })
    expect(data.tickets[2]).toMatchObject({ status: 'Cancelada', channel: 'Mercado Pago', boughtOn: '2026-12-04' })
    expect(data.tickets[3]).toMatchObject({ status: 'Pendiente de pago', channel: 'Efectivo en sede', day: ALL_DAYS, type: 'Menor' })
  })

  it('traduce estados de órdenes y normaliza la moneda', () => {
    expect(data.orders.map((o) => [o.status, o.tickets, o.currency])).toEqual([
      ['Pagada', 2, 'ARS'],
      ['Reembolsada', 1, 'ARS'],
      ['Pendiente de pago', 1, 'ARS'],
    ])
  })

  it('ordena competidores por día y tanda (orden natural) y separa modalidad de categoría', () => {
    expect(data.competitors.map((c) => c.name)).toEqual(['Martina Gómez', 'Raúl Pérez', 'Sin Datos'])
    expect(data.competitors[0]).toMatchObject({
      sex: 'Femenino',
      modality: 'Raw With Wraps',
      weightClass: '-63',
      day: 'Sáb 12/12 · Día 1',
      session: 'Ronda 2.A',
      firstMeet: true,
      bodyweight: 62.4,
      entered: true,
      firstEntryAt: '2026-12-12 07:15',
    })
    // r2 solo pasó por la zona de calor: no está acreditado.
    expect(data.competitors[1]).toMatchObject({ sex: 'Masculino', weightClass: '-74', gym: 'Sin dato', entered: false, bodyweight: null })
    expect(data.competitors[2]).toMatchObject({ day: 'Sin día', session: 'Sin tanda', division: 'Sin dato', status: 'Observada', sex: 'Sin dato' })
  })

  it('no deja datos de contacto ni ids internos en los ingresos', () => {
    expect(data.scans.map((s) => s.operator)).toEqual(['Sin dato', 'sofi', 'Nico'])
    expect(JSON.stringify(data)).not.toMatch(/@example\.com|660583de/)
    expect(data.scans[0]).toMatchObject({ kind: 'Competidor', ticketType: 'Competidor', hour: 7, day: 'Sáb 12/12 · Día 1' })
  })

  it('sin fecha, el rótulo del día no puede leerse como fecha', () => {
    const noDates = buildEventDashboardRows(
      {
        ...RAW,
        days: [
          { id: 'd1', day_index: 0, label: 'Domingo 13/12' },
          { id: 'd2', day_index: 1, label: 'Día 2' },
          { id: 'd3', day_index: 2, label: '' },
        ],
      },
      { now: NOW },
    )
    expect(noDates.days).toEqual(['Domingo 13/12 · Día 1', 'Día 2', 'Día 3'])
  })

  it('tolera un evento sin días ni datos', () => {
    const empty = buildEventDashboardRows({ event: { slug: 'x', title: 'X' } }, { now: NOW })
    expect(empty).toMatchObject({ days: [], tickets: [], orders: [], competitors: [], scans: [], discardedScans: 0 })
  })
})

describe('ayudas', () => {
  it('acorta nombres de tipos en mayúsculas y sin el paréntesis', () => {
    expect(shortTicketTypeName('PÚBLICO GENERAL 1 DÍA (Incluye … d��a 2)')).toBe('Público general 1 día')
    expect(shortTicketTypeName('Abono VIP')).toBe('Abono VIP')
    expect(shortTicketTypeName('')).toBe('Sin tipo')
  })

  it('limpia el operador', () => {
    expect(operatorLabel(`${UUID}:ema@plu.ar`)).toBe('ema')
    expect(operatorLabel('Puesto 3')).toBe('Puesto 3')
    expect(operatorLabel(null)).toBe('Sin dato')
  })

  it('pasa a hora argentina', () => {
    expect(toLocalParts('2026-12-13T02:59:00Z')).toEqual({ date: '2026-12-12', time: '23:59', hour: 23 })
    expect(toLocalParts('no')).toBeNull()
  })
})
