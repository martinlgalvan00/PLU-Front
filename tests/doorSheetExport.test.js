import { describe, expect, it, vi } from 'vitest'
import adminEs from '../src/i18n/locales/admin.es.js'
import { parseDoorSheet } from '../src/lib/doorSheetMarks.js'
import {
  DOOR_SHEET_COLUMNS,
  buildDoorSheetRows,
  buildDoorSheetWorkbook,
  doorSheetFileName,
  doorSheetReference,
  submitDoorSheetMarks,
} from '../src/services/doorSheetExport.js'

/** `t` con los textos reales del panel en español (sin el resto del árbol). */
function t(key, values = {}) {
  const path = key.split('.')
  let node = path[0] === 'admin' ? adminEs : null
  for (const part of path.slice(1)) node = node?.[part]
  if (typeof node !== 'string') return key
  return node.replaceAll(/\{\{(\w+)\}\}/g, (_, name) => String(values[name] ?? ''))
}

const days = [
  { id: 'd1', index: 0, label: 'Día 1', date: '2026-12-12' },
  { id: 'd2', index: 1, label: 'Día 2', date: '2026-12-13' },
]

const rows = [
  {
    kind: 'ticket',
    ref: 'TCK-00012',
    name: 'Ana Ruiz',
    documentId: '04111222',
    typeName: 'Pase 1 día',
    status: 'pagada',
    gateCode: 'ABC-DEF',
    ticketCode: 'TCK-00012',
    access: { mode: 'one_day', lockedAt: '2026-12-12T15:00:00Z' },
    checkIns: [{ at: '2026-12-12T15:00:00Z', gate: 'Puerta 1' }],
  },
  {
    kind: 'ticket',
    ref: 'TCK-00013',
    name: 'Bruno Sosa',
    documentId: '',
    typeName: 'Sábado y domingo',
    status: 'pendiente_pago',
    gateCode: '',
    access: { mode: 'days', dayIds: ['d2', 'd1'] },
    checkIns: [],
  },
  {
    kind: 'registration',
    ref: 'INS-1A2B3C4D',
    name: 'Carla Díaz',
    documentId: '30111222',
    status: 'confirmada',
    gateCode: 'PQR-STU',
    access: { mode: 'all' },
    competesDay: { index: 1, label: 'Día 2', date: '2026-12-13' },
    checkIns: [],
  },
  {
    kind: 'ticket',
    ref: 'TCK-00014',
    name: 'Dante Paz',
    typeName: 'Pase 1 día',
    status: 'pagada',
    access: { mode: 'one_day', lockedAt: null },
    checkIns: [],
  },
]

describe('buildDoorSheetRows', () => {
  it('arma una fila por persona con tipo, días, estado, códigos e ingresos', () => {
    const [ana, bruno, carla, dante] = buildDoorSheetRows({ rows, days, locale: 'es', t })
    expect(ana).toMatchObject({
      name: 'Ana Ruiz',
      document: '04111222',
      type: 'Pase 1 día',
      status: 'Pagada',
      gateCode: 'ABC-DEF',
      ref: 'TCK-00012',
      mark: '',
      time: '',
      initials: '',
      note: '',
    })
    expect(ana.days).toMatch(/^1 día: Día 1 · /)
    expect(ana.checkIns).toMatch(/^Día 1 · .+ 12:00 · Puerta 1$/)
    expect(bruno.days).toMatch(/^Día 1 · .+, Día 2 · /)
    expect(bruno.status).toBe('Pendiente de pago')
    expect(carla.type).toBe('Competidor')
    expect(carla.days).toMatch(/^Todos los días · compite Día 2/)
    expect(dante.days).toBe('1 día a elección (sin usar)')
  })
})

describe('buildDoorSheetWorkbook', () => {
  const tableRows = buildDoorSheetRows({ rows, days, locale: 'es', t })
  const meta = { eventSlug: 'pitbull', reference: 'PADRON-PITBULL-202612121400', generatedAt: 'x' }
  const [sheet, dataSheet] = buildDoorSheetWorkbook(tableRows, { t, sheetName: 'Planilla', meta })

  it('planilla con encabezado fijo, todo como texto y las columnas de marcar al final', () => {
    expect(sheet.stickyRowsCount).toBe(1)
    expect(sheet.data).toHaveLength(rows.length + 1)
    expect(sheet.data[0].map((cell) => cell.value)).toEqual(DOOR_SHEET_COLUMNS.map((column) => t(column.label)))
    expect(sheet.data[0].slice(-4).map((cell) => cell.value)).toEqual(['Ingresó (X)', 'Hora', 'Iniciales', 'Nota'])
    expect(sheet.data[1].every((cell) => cell.type === String)).toBe(true)
  })

  it('el mismo Excel, marcado, vuelve como entradas de la planilla de papel', () => {
    // Lo que leería read-excel-file: valores sueltos, con la fila de Ana marcada.
    const asRead = [sheet, dataSheet].map((item) => ({
      sheet: item.sheet,
      data: item.data.map((cells) => cells.map((cell) => cell.value)),
    }))
    const markIndex = DOOR_SHEET_COLUMNS.findIndex((column) => column.key === 'mark')
    asRead[0].data[1][markIndex] = 'X'
    asRead[0].data[1][markIndex + 1] = '14:05'
    asRead[0].data[1][markIndex + 2] = 'JP'
    const parsed = parseDoorSheet(asRead, { day: '2026-12-12', now: new Date('2026-12-12T23:00:00Z') })
    expect(parsed.meta).toMatchObject({ eventSlug: 'pitbull', reference: meta.reference })
    expect(parsed.entries).toEqual([
      { ref: 'TCK-00012', markedAt: '2026-12-12T14:05:00-03:00', operator: 'JP' },
    ])
    expect(parsed.unmarked).toBe(rows.length - 1)
  })
})

describe('ida y vuelta con las librerías reales', () => {
  it('el .xlsx escrito por write-excel-file, leído por read-excel-file, vuelve con su número y sus marcas', async () => {
    const { default: writeXlsxFile } = await import('write-excel-file/node')
    const { default: readXlsxFile } = await import('read-excel-file/node')
    const tableRows = buildDoorSheetRows({ rows, days, locale: 'es', t })
    tableRows[0] = { ...tableRows[0], mark: 'X', time: '14:05', initials: 'JP' }
    const meta = { eventSlug: 'pitbull', reference: 'PADRON-PITBULL-202612121400', generatedAt: 'x' }
    const buffer = await writeXlsxFile(
      buildDoorSheetWorkbook(tableRows, { t, sheetName: 'Planilla de puerta', meta }),
    ).toBuffer()
    const parsed = parseDoorSheet(await readXlsxFile(buffer), {
      day: '2026-12-12',
      now: new Date('2026-12-12T23:00:00Z'),
    })
    expect(parsed.ok).toBe(true)
    expect(parsed.meta).toMatchObject({ eventSlug: 'pitbull', reference: meta.reference })
    expect(parsed.entries).toEqual([
      { ref: 'TCK-00012', markedAt: '2026-12-12T14:05:00-03:00', operator: 'JP' },
    ])
    expect(parsed.total).toBe(rows.length)
  })
})

describe('referencia y nombre de archivo', () => {
  const now = new Date('2026-12-12T17:04:00Z')
  it('llevan el evento y la hora argentina; la referencia entra en el límite del servidor', () => {
    expect(doorSheetReference('pitbull-classic-2026', now)).toBe('PADRON-PITBULL-CLASSIC-2026-202612121404')
    expect(doorSheetFileName('pitbull-classic-2026', 'xlsx', now)).toBe(
      'planilla-puerta-pitbull-classic-2026-2026-12-12-1404.xlsx',
    )
    expect(doorSheetReference('x'.repeat(200), now).length).toBeLessThanOrEqual(80)
  })
})

describe('submitDoorSheetMarks', () => {
  const entries = Array.from({ length: 120 }, (_, index) => ({
    ref: `TCK-${String(index).padStart(5, '0')}`,
    markedAt: '2026-12-12T14:05:00-03:00',
  }))

  it('manda tandas de 50 en serie con el mismo número de planilla y junta los resultados', async () => {
    const submit = vi.fn(async ({ entries: chunk }) => ({
      listStatus: 'unregistered',
      results: chunk.map((entry) => ({ ref: entry.ref, outcome: 'checked_in' })),
    }))
    const onProgress = vi.fn()
    const result = await submitDoorSheetMarks({
      eventSlug: 'pitbull',
      listReference: 'PADRON-PITBULL-1',
      entries,
      submit,
      onProgress,
    })
    expect(submit.mock.calls.map(([body]) => body.entries.length)).toEqual([50, 50, 20])
    expect(submit.mock.calls.every(([body]) => body.listReference === 'PADRON-PITBULL-1')).toBe(true)
    expect(result).toMatchObject({ sent: 120, error: null, listStatus: 'unregistered' })
    expect(result.results).toHaveLength(120)
    expect(onProgress).toHaveBeenLastCalledWith({ sent: 120, total: 120 })
  })

  it('si una tanda falla, se corta ahí y devuelve lo ya registrado', async () => {
    const submit = vi
      .fn()
      .mockResolvedValueOnce({ results: [{ ref: 'TCK-00000', outcome: 'checked_in' }] })
      .mockRejectedValueOnce(new Error('Sin conexión'))
    const result = await submitDoorSheetMarks({ eventSlug: 'pitbull', listReference: 'P-1', entries, submit })
    expect(submit).toHaveBeenCalledTimes(2)
    expect(result.sent).toBe(50)
    expect(result.error.message).toBe('Sin conexión')
    expect(result.results).toHaveLength(1)
  })
})
