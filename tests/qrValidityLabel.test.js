import { describe, expect, it } from 'vitest'
import adminEs from '../src/i18n/locales/admin.es.js'
import { translate } from '../src/i18n/translate.js'
import { exportColumns, qrValidityLabel } from '../src/services/participantsExport.js'

// Con los textos reales: la frase es lo que lee quien abre el Excel.
const t = (key, vars) => translate({ admin: adminEs }, key, vars)
const label = (validity) => qrValidityLabel(validity, { t, locale: 'es' })

const SAT = { date: '2026-12-12', label: 'DÍA 1' }
const SUN = { date: '2026-12-13', label: 'DÍA 2' }

describe('vigencia del QR en la exportación', () => {
  it('un QR de un día vale solo ese día', () => {
    expect(label({ mode: 'event_days', usage: 'once_total', days: [SAT] })).toBe('Solo sáb 12/12')
  })

  it('un pase de dos días dice si es un ingreso por jornada o uno en total', () => {
    expect(label({ mode: 'event_days', usage: 'once_per_event_day', days: [SAT, SUN] })).toBe(
      'sáb 12/12 y dom 13/12 · un ingreso por jornada',
    )
    expect(label({ mode: 'event_days', usage: 'once_total', days: [SAT, SUN] })).toBe(
      'sáb 12/12 y dom 13/12 · un solo ingreso en total',
    )
    // Sin modo guardado, la misma regla que la puerta: dos días = uno por jornada.
    expect(label({ mode: 'event_days', usage: null, days: [SAT, SUN] })).toBe(
      'sáb 12/12 y dom 13/12 · un ingreso por jornada',
    )
  })

  it('"el día del primer ingreso": a elección hasta que entra, después ese día', () => {
    expect(label({ mode: 'first_entry_day', days: [SAT, SUN] })).toBe(
      'Un solo día a elección: sáb 12/12 o dom 13/12',
    )
    expect(label({ mode: 'first_entry_day', days: [SAT, SUN], chosenDate: '2026-12-13' })).toBe(
      'dom 13/12 (el día en que entró)',
    )
  })

  it('duraciones, ventana fija, excepción de staff y regla sin definir', () => {
    expect(label({ mode: 'from_payment', durationMinutes: 720 })).toBe('12 h desde el pago')
    expect(label({ mode: 'from_first_scan', durationMinutes: 1440 })).toBe('1 día desde el primer ingreso')
    expect(label({ mode: 'from_first_scan', durationMinutes: 2880 })).toBe('2 días desde el primer ingreso')
    expect(
      label({ mode: 'fixed_window', from: '2026-12-12T11:00:00Z', until: '2026-12-12T23:00:00Z' }),
    ).toBe('Del 12/12/2026, 08:00 al 12/12/2026, 20:00')
    expect(
      label({
        mode: 'event_days',
        days: [SAT],
        override: { from: '2026-12-13T11:00:00Z', until: '2026-12-13T23:00:00Z' },
      }),
    ).toBe('Excepción de acceso: del 13/12/2026, 08:00 al 13/12/2026, 20:00')
    expect(label({ mode: 'event_days', days: [] })).toBe('Sin definir')
    expect(label(null)).toBe('')
  })

  it('la columna sale marcada, con peso para el PDF, y vacía para competidores', () => {
    const column = exportColumns('participants').find((c) => c.key === 'qrValidity')
    expect(column).toMatchObject({ defaultOn: true, weight: expect.any(Number) })
    expect(column.value({ kind: 'athlete', validity: null }, { t, locale: 'es' })).toBe('')
    expect(
      column.value({ kind: 'spectator', validity: { mode: 'event_days', days: [SAT] } }, { t, locale: 'es' }),
    ).toBe('Solo sáb 12/12')
  })
})
