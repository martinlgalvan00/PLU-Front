import { afterEach, describe, expect, it, vi } from 'vitest'

const downloads = []
vi.mock('../src/services/exportService.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    downloadBlob: vi.fn((blob, name) => {
      downloads.push({ blob, name })
      return true
    }),
  }
})

const {
  buildExportTable,
  exportColumns,
  exportSorts,
  exportFileName,
  exportFilterOptions,
  initialOf,
  matchesPreset,
  printExportTable,
  runExport,
  selectExportRows,
} = await import('../src/services/participantsExport.js')
const { createExportTablePdf } = await import('../src/services/securityPdfExport.js')

const t = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key)

const athlete = (over = {}) => ({
  kind: 'athlete',
  ref: 'INS-AAAA0001',
  name: 'Martina Gómez',
  docSuffix: '1222',
  status: 'confirmada',
  category: 'Raw -63',
  firstCheckInAt: null,
  ...over,
})
const spectator = (over = {}) => ({
  kind: 'spectator',
  ref: 'TCK-0001',
  name: 'Juan Pérez',
  docSuffix: '0001',
  status: 'pagada',
  ticketType: 'General',
  firstCheckInAt: null,
  ...over,
})

const ROWS = [
  athlete(),
  athlete({
    ref: 'INS-AAAA0002',
    name: 'Ángel Ruiz',
    status: 'pendiente_pago',
    category: 'Raw -83',
  }),
  athlete({
    ref: 'INS-AAAA0003',
    name: 'Zoe Díaz',
    firstCheckInAt: '2026-12-12T12:10:00Z',
    category: 'Raw -63',
  }),
  spectator(),
  spectator({ ref: 'TCK-0002', name: 'Lucía Paz', status: 'cancelada' }),
  spectator({
    ref: 'TCK-0003',
    name: 'Bruno Sosa',
    firstCheckInAt: '2026-12-12T11:00:00Z',
    ticketType: 'VIP',
  }),
  spectator({ ref: 'TCK-0004', name: '3 Hermanos', status: 'pendiente_pago' }),
]

afterEach(() => {
  downloads.length = 0
})

describe('recortes de participantes', () => {
  const pick = (preset) => ROWS.filter((row) => matchesPreset(row, preset)).map((row) => row.ref)

  it('separa competidores habilitados, pendientes y entradas por estado', () => {
    expect(pick('competitors_enabled')).toEqual(['INS-AAAA0001', 'INS-AAAA0003'])
    expect(pick('competitors_pending')).toEqual(['INS-AAAA0002'])
    expect(pick('tickets_issued')).toEqual(['TCK-0001', 'TCK-0002', 'TCK-0003', 'TCK-0004'])
    expect(pick('tickets_valid')).toEqual(['TCK-0001', 'TCK-0003'])
    expect(pick('tickets_cancelled')).toEqual(['TCK-0002'])
  })

  it('acreditado = tiene ingreso; no acreditado = habilitado y sin ingreso', () => {
    expect(pick('accredited')).toEqual(['INS-AAAA0003', 'TCK-0003'])
    // Ni la pendiente ni la cancelada ni la impaga cuentan como "faltan entrar".
    expect(pick('not_accredited')).toEqual(['INS-AAAA0001', 'TCK-0001'])
  })
})

describe('selectExportRows', () => {
  it('rango alfabético con la misma regla del listado: sin tildes, lo que no es letra va con la A', () => {
    expect(initialOf('Ángel')).toBe('A')
    expect(initialOf('3 Hermanos')).toBe('#')
    const aToL = selectExportRows(
      ROWS,
      { dataset: 'participants', partition: { from: 'A', to: 'L' } },
      { t },
    )
    expect(aToL.map((row) => row.name)).toEqual([
      '3 Hermanos',
      'Ángel Ruiz',
      'Bruno Sosa',
      'Juan Pérez',
      'Lucía Paz',
    ])
    const mToZ = selectExportRows(
      ROWS,
      { dataset: 'participants', partition: { from: 'M', to: 'Z' } },
      { t },
    )
    expect(mToZ.map((row) => row.name)).toEqual(['Martina Gómez', 'Zoe Díaz'])
  })

  it('busca sin tildes por nombre, referencia o últimos dígitos', () => {
    const find = (search) =>
      selectExportRows(ROWS, { dataset: 'participants', search }, { t }).map((row) => row.ref)
    expect(find('lucia')).toEqual(['TCK-0002'])
    expect(find('tck-0003')).toEqual(['TCK-0003'])
    expect(find('1222')).toContain('INS-AAAA0001')
  })

  it('filtra por categoría y por acceso, y ordena por categoría o por ingreso', () => {
    const byCategory = selectExportRows(
      ROWS,
      { dataset: 'participants', category: 'Raw -63' },
      { t },
    )
    expect(byCategory.map((row) => row.ref)).toEqual(['INS-AAAA0001', 'INS-AAAA0003'])
    const vip = selectExportRows(ROWS, { dataset: 'participants', access: 'VIP' }, { t })
    expect(vip.map((row) => row.ref)).toEqual(['TCK-0003'])
    const checkin = selectExportRows(ROWS, { dataset: 'participants', sort: 'checkin' }, { t })
    expect(checkin.slice(0, 2).map((row) => row.ref)).toEqual(['TCK-0003', 'INS-AAAA0003'])
  })

  it('ordenar por categoría deja a quien no tiene categoría al final', () => {
    const sorted = selectExportRows(ROWS, { dataset: 'participants', sort: 'category' }, { t })
    expect(sorted.slice(0, 3).map((row) => row.category)).toEqual(['Raw -63', 'Raw -63', 'Raw -83'])
    expect(sorted.slice(3).every((row) => !row.category)).toBe(true)
  })

  it('no muta la foto', () => {
    const copy = structuredClone(ROWS)
    selectExportRows(ROWS, { dataset: 'participants', sort: 'category' }, { t })
    expect(ROWS).toEqual(copy)
  })

  it('opciones de filtro salen de los datos', () => {
    const options = exportFilterOptions(ROWS, { t })
    expect(options.categories).toEqual(['Raw -63', 'Raw -83'])
    expect(options.accesses).toEqual(['admin.exports.access.competitor', 'General', 'VIP'])
  })
})

describe('rechazos de planilla en papel', () => {
  it('usan las columnas de conflictos: la planilla se identifica por el dispositivo', () => {
    const keys = exportColumns('paper_rejections').map((column) => column.key)
    expect(keys).toEqual(exportColumns('sync_conflicts').map((column) => column.key))
    expect(keys).toContain('device')
    // Iniciales y observación del papel: marcadas en rechazos de planilla, no en conflictos.
    const on = (dataset) =>
      exportColumns(dataset)
        .filter((column) => column.defaultOn)
        .map((column) => column.key)
    expect(on('paper_rejections')).toEqual(expect.arrayContaining(['paperInitials', 'paperNote']))
    expect(on('sync_conflicts')).not.toContain('paperInitials')
    expect(exportSorts('paper_rejections')).toEqual(['time', 'name'])
  })
})

describe('buildExportTable', () => {
  it('respeta columnas elegidas, numera y enmascara el documento', () => {
    const table = buildExportTable(ROWS.slice(0, 2), ['order', 'name', 'docSuffix'], {
      dataset: 'participants',
      t,
    })
    expect(table.header).toEqual([
      'admin.exports.columns.order',
      'admin.exports.columns.name',
      'admin.exports.columns.docSuffix',
    ])
    expect(table.body).toEqual([
      ['1', 'Martina Gómez', '***1222'],
      ['2', 'Ángel Ruiz', '***1222'],
    ])
  })

  it('agrupa por categoría con separadores', () => {
    const rows = selectExportRows(
      ROWS.slice(0, 3),
      { dataset: 'participants', sort: 'category' },
      { t },
    )
    const table = buildExportTable(rows, ['name'], {
      dataset: 'participants',
      t,
      groupBy: 'category',
    })
    expect(table.body).toEqual([
      { divider: 'Raw -63' },
      ['Martina Gómez'],
      ['Zoe Díaz'],
      { divider: 'Raw -83' },
      ['Ángel Ruiz'],
    ])
  })
})

describe('archivos', () => {
  it('nombre con evento, recorte y hora de Buenos Aires', () => {
    expect(
      exportFileName({
        eventSlug: 'Pitbull Classic',
        dataset: 'participants',
        preset: 'not_accredited',
        extension: 'csv',
        now: new Date('2026-12-12T15:04:00Z'),
      }),
    ).toBe('participants-not-accredited-pitbull-classic-202612121204.csv')
    expect(
      exportFileName({
        eventSlug: 'x',
        dataset: 'sync_conflicts',
        extension: 'pdf',
        now: new Date(0),
      }),
    ).toMatch(/^sync-conflicts-x-\d{12}\.pdf$/)
  })

  it('CSV neutraliza fórmulas y lleva solo las columnas elegidas', async () => {
    const snapshot = {
      event: { slug: 'pitbull', title: 'Pitbull' },
      cutoff: '2026-12-12T12:00:00Z',
      total: 1,
    }
    const rows = [athlete({ name: '=HYPERLINK("http://x")' })]
    const count = await runExport({
      snapshot,
      rows,
      columnKeys: ['name', 'ref'],
      filters: { dataset: 'participants', preset: 'all' },
      format: 'csv',
      t,
    })
    expect(count).toBe(1)
    const text = await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.readAsText(downloads[0].blob)
    })
    expect(text).toContain(`"'=HYPERLINK(""http://x"")"`)
    expect(text).not.toContain('1222')
    expect(downloads[0].name).toMatch(/^participants-pitbull-\d{12}\.csv$/)
  })

  it('sin filas no baja nada', async () => {
    const count = await runExport({
      snapshot: { event: { slug: 'x' } },
      rows: [],
      columnKeys: ['name'],
      filters: { dataset: 'records' },
      format: 'csv',
      t,
    })
    expect(count).toBe(0)
    expect(downloads).toEqual([])
  })

  it('PDF de miles de filas: encabezado repetido por hoja y tiempo razonable', () => {
    const many = Array.from({ length: 5000 }, (_, index) => [
      String(index + 1),
      `Asistente ${index + 1}`,
      `LOAD-${String(index + 1).padStart(6, '0')}`,
      '…0001',
      'Público',
      'Pagada',
    ])
    const started = performance.now()
    const pdf = createExportTablePdf({
      title: 'Participantes',
      eventTitle: 'Load door',
      columns: [
        ['N.º', 5],
        ['Nombre', 24],
        ['Ref.', 13],
        ['Doc.', 9],
        ['Tipo', 11],
        ['Estado', 13],
      ],
      rows: many,
      summary: '5000 registros',
      locale: 'es',
      t,
    })
    const elapsed = performance.now() - started
    console.info(`PDF 5000 filas: ${Math.round(elapsed)} ms, ${pdf.getNumberOfPages()} páginas`)
    expect(pdf.getNumberOfPages()).toBeGreaterThan(100)
    expect(elapsed).toBeLessThan(20000)
  })

  it('vista de impresión: tabla armada como texto, encabezado repetible y aviso de uso restringido', () => {
    const table = buildExportTable(
      [
        athlete({ name: '<img src=x onerror=alert(1)>' }),
        athlete({ name: 'Zoe', category: 'Raw -83' }),
      ],
      ['order', 'name', 'category'],
      { dataset: 'participants', t, groupBy: 'category' },
    )
    // jsdom no implementa print/focus ni entiende `@page` anidado: lo avisa por consola.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      printExportTable(table, {
        title: 'Participantes',
        eventTitle: 'Pitbull',
        summary: '2 registros',
        t,
      })
      const frames = document.querySelectorAll('iframe')
      const doc = frames[frames.length - 1].contentDocument
      expect(doc.querySelector('thead th').textContent).toBe('admin.exports.columns.order')
      expect(doc.querySelector('img')).toBeNull()
      expect(doc.body.textContent).toContain('<img src=x onerror=alert(1)>')
      expect([...doc.querySelectorAll('tr.divider')].map((row) => row.textContent)).toEqual([
        'Raw -63',
        'Raw -83',
      ])
      expect(doc.body.textContent).toContain('admin.exports.restricted')
      expect(doc.querySelector('style').textContent).toContain('table-header-group')
    } finally {
      quiet.mockRestore()
    }
  })
})
