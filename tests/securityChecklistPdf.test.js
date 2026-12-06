import { describe, expect, it } from 'vitest'
import { buildCheckinChecklist, createCheckinListPdf } from '../src/services/securityPdfExport.js'

/**
 * La planilla de papel de la puerta: lo que fija es que el papel nunca deje
 * pasar a alguien que la app frenaría ni dos veces a quien ya entró.
 */

const t = (key, params = {}) =>
  Object.entries(params).reduce((text, [name, value]) => text.replace(`{{${name}}}`, value), key)

const NOW = new Date('2026-12-12T18:00:00Z')

const rows = [
  { id: 'a', type: 'atleta', name: 'Zoe Ruiz', document: '40.111.222', status: 'pagada', checkedInAt: null, dayIndexes: 'all' },
  { id: 'b', type: 'espectador', name: 'Ángel Paz', document: '35999888', status: 'usada', checkedInAt: '2026-12-12T13:05:00Z', dayIndexes: 'all' },
  { id: 'c', type: 'espectador', name: 'Ana Gómez', document: '30111222', status: 'pendiente_pago', checkedInAt: null, dayIndexes: 'all' },
  { id: 'd', type: 'atleta', name: 'Bruno Sosa', document: '41222333', status: 'pagada', checkedInAt: 'offline', dayIndexes: 'all' },
]

describe('planilla de control en PDF', () => {
  const { tableRows, counts } = buildCheckinChecklist({ rows, eventDays: [], locale: 'es', t, now: NOW })
  const people = tableRows.filter((row) => !row.divider)
  const byName = (name) => people.find((row) => row.cells[1] === name)

  it('va de la A a la Z, con tildes ordenadas como su letra y un separador por letra', () => {
    expect(people.map((row) => row.cells[1])).toEqual(['Ana Gómez', 'Ángel Paz', 'Bruno Sosa', 'Zoe Ruiz'])
    expect(tableRows.filter((row) => row.divider).map((row) => row.divider)).toEqual(['A', 'B', 'Z'])
  })

  it('quien ya entró sale tildado con la hora argentina; quien no puede entrar, tachado', () => {
    expect(byName('Ángel Paz').mark).toBe('done')
    expect(byName('Ángel Paz').cells[7]).toBe('10:05')
    expect(byName('Ana Gómez').mark).toBe('blocked')
    expect(byName('Ana Gómez').cells[6]).toBe('admin.checkinApp.rowState.unpaid')
    expect(byName('Zoe Ruiz').mark).toBeNull()
    expect(byName('Zoe Ruiz').cells[7]).toBe('')
  })

  it('un ingreso hecho sin señal cuenta como adentro aunque no haya vuelto del servidor', () => {
    expect(byName('Bruno Sosa').mark).toBe('done')
    expect(byName('Bruno Sosa').cells[6]).toBe('admin.securityPdf.localAdmission')
    expect(counts).toEqual({ done: 2, ready: 1, unpaid: 1, blocked: 0 })
  })

  it('lleva solo los 4 últimos del documento', () => {
    expect(byName('Zoe Ruiz').cells[2]).toBe('1222')
  })

  it('genera el PDF con varias páginas sin cortar filas', () => {
    const many = Array.from({ length: 120 }, (_, index) => ({
      ...rows[0],
      id: `p${index}`,
      name: `Persona ${String(index).padStart(3, '0')}`,
    }))
    const pdf = createCheckinListPdf({ rows: many, eventDays: [], eventTitle: 'Evento', locale: 'es', t, now: NOW })
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1)
  })
})
