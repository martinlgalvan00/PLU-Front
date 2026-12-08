import { describe, expect, it } from 'vitest'
import {
  DOOR_ROSTER_COLUMNS,
  buildDoorRosterRows,
  buildDoorRosterWorkbook,
  doorRosterFileName,
} from '../src/services/doorRosterExport.js'
import { createAthleteRosterPdf } from '../src/services/securityPdfExport.js'

const t = (key, values) => (values?.count !== undefined ? `${key}:${values.count}` : key)

const rows = [
  {
    fullName: 'Martina Gómez',
    documentId: '04111222',
    birthDate: '1998-12-13',
    category: '-63 kg',
    division: 'Open',
    status: 'confirmada',
    day: { index: 0, label: 'Día 1', date: '2026-12-12' },
    session: { name: 'Ronda 1.A', platform: 'Plataforma 1', startsAt: '2026-12-12T12:00:00.000Z' },
    coaches: { validated: ['Ana Ruiz'], declared: 'Otro', selfCoached: false },
  },
  {
    fullName: 'Bruno Sosa',
    documentId: '41222333',
    birthDate: null,
    status: 'pendiente_pago',
    day: null,
    session: null,
    coaches: { validated: [], declared: null, selfCoached: true },
  },
]

describe('buildDoorRosterRows', () => {
  it('formatea día, hora de Buenos Aires, edad al inicio del evento y entrenador', () => {
    const [first, second] = buildDoorRosterRows({
      rows,
      event: { startsAt: '2026-12-12T12:00:00Z' },
      locale: 'es',
      t,
    })
    expect(first).toMatchObject({
      session: 'Ronda 1.A',
      platform: 'Plataforma 1',
      starts: '09:00',
      name: 'Martina Gómez',
      document: '04111222',
      // Cumple el 13/12: el primer día del evento todavía tiene 27.
      age: 27,
      category: '-63 kg · Open',
      coach: 'Ana Ruiz',
    })
    expect(first.day).toMatch(/^Día 1 · /)
    expect(second).toMatchObject({
      day: 'admin.checkin.scheduleUnassigned',
      age: null,
      coach: 'admin.checkin.coachSelf',
      starts: '',
    })
  })
})

describe('buildDoorRosterWorkbook', () => {
  it('DNI como texto (conserva el cero), edad como número y encabezado fijo', () => {
    const table = buildDoorRosterRows({ rows, locale: 'es', t })
    const [sheet] = buildDoorRosterWorkbook(table, { t, sheetName: 'Padrón' })
    expect(sheet.stickyRowsCount).toBe(1)
    expect(sheet.data).toHaveLength(3)
    expect(sheet.data[0].map((cell) => cell.value)).toEqual(
      DOOR_ROSTER_COLUMNS.map((column) => column.label),
    )
    const documentIndex = DOOR_ROSTER_COLUMNS.findIndex((column) => column.key === 'document')
    expect(sheet.data[1][documentIndex]).toEqual({ value: '04111222', type: String })
    const ageIndex = DOOR_ROSTER_COLUMNS.findIndex((column) => column.key === 'age')
    expect(sheet.data[1][ageIndex].type).toBe(Number)
    expect(sheet.data[2][ageIndex]).toEqual({ value: '', type: String })
  })
})

describe('PDF del padrón', () => {
  it('entra en A4 apaisado y pagina con muchas filas', () => {
    const widths = DOOR_ROSTER_COLUMNS.reduce((sum, column) => sum + column.pdf, 0)
    expect(widths).toBeLessThanOrEqual(297 - 24)
    const table = buildDoorRosterRows({ rows, locale: 'es', t })
    const many = Array.from({ length: 120 }, () => table[0])
    const pdf = createAthleteRosterPdf({
      columns: DOOR_ROSTER_COLUMNS.map((column) => [column.label, column.pdf]),
      rows: many.map((row) => DOOR_ROSTER_COLUMNS.map((column) => row[column.key] ?? '')),
      eventTitle: 'Pitbull Classic 2026',
      locale: 'es',
      t,
    })
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1)
  })

  it('nombre de archivo con evento y fecha', () => {
    expect(doorRosterFileName('Pitbull Classic!', 'xlsx', new Date('2026-12-05T10:00:00Z'))).toBe(
      'padron-competidores-pitbull-classic-2026-12-05.xlsx',
    )
  })
})
