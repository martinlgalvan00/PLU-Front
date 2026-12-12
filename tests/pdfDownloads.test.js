import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import es from '../src/i18n/locales/es.js'
import adminEs from '../src/i18n/locales/admin.es.js'
import { translate } from '../src/i18n/translate.js'
import { pdfSafeText, withPdfSafeText } from '../src/lib/pdfSafeText.js'
import { REVOKE_DELAY_MS, downloadBlob, safeDownloadName } from '../src/services/exportService.js'
import {
  createAthleteRosterPdf,
  createCheckinListPdf,
  createCheckinListPhonePdf,
  createExportTablePdf,
  createSecurityRosterPdf,
} from '../src/services/securityPdfExport.js'
import { buildStationDoorListPdf } from '../src/services/stationDoorListPdf.js'
import { DOOR_ROSTER_COLUMNS, buildDoorRosterRows } from '../src/services/doorRosterExport.js'
import { DOOR_SHEET_COLUMNS } from '../src/services/doorSheetExport.js'
import { buildTicketsPdf } from '../src/services/ticketPdfService.js'
import { blobBytes, inspectPdf } from './helpers/inspectPdf.js'

/**
 * Todos los PDF que la app arma en el navegador, con datos de puerta reales y
 * sus bordes: tildes y ñ, nombres compuestos en NFD (como llegan pegados de
 * algunos teclados), letras sin lugar en Helvetica (Ł, Ş), emoji, nombres
 * larguísimos, campos nulos, cero filas y quinientas. Cada uno tiene que
 * salir como un PDF que un visor abre (cabecera, xref, %%EOF, páginas) y sin
 * renglones en basura.
 */

// Un JPEG blanco de 4×6 px: lo que html2canvas entregaría por hoja.
const JPEG_4X6 =
  '/9j/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAGAAQDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKAAD//Z'

vi.mock('html2canvas', () => ({
  default: vi.fn(async () => ({
    width: 4,
    height: 6,
    toDataURL: () => `data:image/jpeg;base64,${JPEG_4X6}`,
  })),
}))

function merge(target, source) {
  for (const [key, value] of Object.entries(source)) {
    target[key] =
      value && typeof value === 'object' && !Array.isArray(value)
        ? merge({ ...(target[key] ?? {}) }, value)
        : value
  }
  return target
}
const messages = merge(merge({}, es), { admin: adminEs })
const t = (key, vars) => translate(messages, key, vars)

const NOW = new Date('2026-12-12T18:00:00Z')
const LONG_NAME =
  'María de los Ángeles Fernández Peña Ibarzábal de la Santísima Trinidad Güemes Ñancucheo Rodríguez Larreta'
// "Peña" con la tilde de la ñ suelta (NFD), como llega desde algunos teclados.
const NFD_NAME = 'Lucía Peña'
const ODD_NAMES = ['Łukasz Wójcik', 'Şahin Đorđević', 'Ana 💪 Ruiz', 'O’Brien “Tano”']

function pdfBytes(pdf) {
  return new Uint8Array(pdf.output('arraybuffer'))
}

function expectValidPdf(pdf, { minPages = 1 } = {}) {
  const report = inspectPdf(pdfBytes(pdf))
  expect(report.problems).toEqual([])
  expect(report.pages).toBe(pdf.getNumberOfPages())
  expect(report.pages).toBeGreaterThanOrEqual(minPages)
  expect(report.garbled).toEqual([])
  return report
}

describe('texto apto para las fuentes estándar de jsPDF', () => {
  it('deja igual lo que Helvetica ya sabe escribir', () => {
    const latin = 'Ñandú Peña · Güemes — “Pitbull” … 1/2 €'
    expect(pdfSafeText(latin)).toBe(latin)
    expect(pdfSafeText(pdfSafeText(latin))).toBe(latin)
  })

  it('compone la ñ descompuesta y aproxima lo que no entra', () => {
    expect(pdfSafeText(NFD_NAME)).toBe('Lucía Peña')
    expect(pdfSafeText('Łukasz Wójcik')).toBe('Lukasz Wójcik')
    expect(pdfSafeText('Şahin Đorđević')).toBe('Sahin Dordevic')
    expect(pdfSafeText('Ana 💪 Ruiz')).toBe('Ana  Ruiz')
    expect(pdfSafeText('Ingreso → puerta ✓')).toBe('Ingreso -> puerta v')
    expect(pdfSafeText('李')).toBe('?')
    expect(pdfSafeText(null)).toBe('')
  })

  it('un documento envuelto no escribe ningún renglón en UTF-16', async () => {
    const { jsPDF } = await import('jspdf')
    const raw = new jsPDF({ compress: false })
    raw.text('Łukasz', 10, 10)
    expect(inspectPdf(pdfBytes(raw)).garbled).toHaveLength(1)

    const safe = withPdfSafeText(new jsPDF({ compress: false }))
    safe.text(['Łukasz', NFD_NAME], 10, 10)
    safe.text(safe.splitTextToSize(`${LONG_NAME} ${ODD_NAMES.join(' ')}`, 60), 10, 30)
    expect(safe.getTextWidth('Ł')).toBe(safe.getTextWidth('L'))
    const report = inspectPdf(pdfBytes(safe))
    expect(report.garbled).toEqual([])
    expect(report.text).toContain('Lukasz')
    expect(report.text).toContain('Lucía Peña')
  })
})

describe('lista de respaldo del puesto (A4)', () => {
  const days = [
    { id: 'd1', label: 'Día 1', date: '2026-12-12', index: 0 },
    { id: 'd2', label: 'Día 2', date: '2026-12-13', index: 1 },
  ]
  const person = (index, overrides = {}) => ({
    kind: index % 3 === 0 ? 'registration' : 'ticket',
    name: `Persona ${String(index).padStart(3, '0')} Gómez`,
    typeName: 'Público General (1 día)',
    gateCode: 'K4M-7QP',
    documentLast4: String(1000 + index),
    access: { mode: 'all' },
    competesDay: index % 3 === 0 ? days[0] : null,
    entered: index % 4 === 0 ? { at: '2026-12-12T13:05:00Z', gate: 'Puerta general' } : null,
    ...overrides,
  })
  const data = (rows) => ({
    event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026 — Edición Ñandú' },
    zoneName: 'Puerta general',
    generatedAt: NOW.toISOString(),
    days,
    rows,
  })

  it('con nombres reales, raros, larguísimos y campos nulos', () => {
    const rows = [
      person(1, { name: NFD_NAME }),
      ...ODD_NAMES.map((name, index) => person(index + 2, { name })),
      person(9, { name: LONG_NAME }),
      person(10, {
        name: null,
        typeName: null,
        gateCode: null,
        documentLast4: null,
        access: null,
        competesDay: null,
        entered: { at: null, gate: null },
      }),
    ]
    const report = expectValidPdf(buildStationDoorListPdf(data(rows), { locale: 'es', t }))
    expect(report.text).toContain('Lucía Peña')
    expect(report.text).toContain('Lukasz Wójcik')
  })

  it('sin nadie habilitado sale una hoja que lo dice', () => {
    const report = expectValidPdf(buildStationDoorListPdf(data([]), { locale: 'es', t }))
    expect(report.pages).toBe(1)
    expect(report.text).toContain(t('securityGate.station.list.empty'))
  })

  it('sin respuesta del servidor no revienta', () => {
    expectValidPdf(buildStationDoorListPdf(null, { locale: 'es', t }))
  })

  it('500 personas: varias hojas numeradas', () => {
    const rows = Array.from({ length: 500 }, (_, index) => person(index + 1))
    const report = expectValidPdf(buildStationDoorListPdf(data(rows), { locale: 'es', t }), {
      minPages: 5,
    })
    expect(report.text).toContain(`${report.pages}/${report.pages}`)
  })
})

describe('listado oficial de Seguridad (teléfono y A4)', () => {
  const eventDays = [
    { index: 0, label: 'Día 1', date: '2026-12-12' },
    { index: 1, label: 'Día 2', date: '2026-12-13' },
  ]
  const row = (index, overrides = {}) => ({
    id: `tkt-${index}`,
    ticketCode: `TCK-${String(index).padStart(5, '0')}`,
    type: index % 3 === 0 ? 'atleta' : 'espectador',
    name: `Persona ${String(index).padStart(3, '0')} Gómez`,
    document: `30${String(index).padStart(6, '0')}`,
    status: index % 7 === 0 ? 'pendiente_pago' : 'pagada',
    checkedInAt: index % 5 === 0 ? '2026-12-12T13:05:00Z' : null,
    dayIndexes: 'all',
    meta: index % 3 === 0 ? '-83 kg · Open' : '',
    ...overrides,
  })
  const edgeRows = [
    row(1, { name: NFD_NAME }),
    ...ODD_NAMES.map((name, index) => row(index + 2, { name })),
    row(9, { name: LONG_NAME, meta: `${LONG_NAME} ${LONG_NAME}` }),
    row(10, {
      name: null,
      document: null,
      ticketCode: null,
      meta: null,
      status: null,
      dayIndexes: [],
    }),
    row(11, { checkedInAt: 'offline' }),
  ]
  const base = {
    eventDays,
    eventTitle: 'Pitbull Classic 2026',
    eventSlug: 'pitbull-classic-2026',
    locale: 'es',
    snapshot: NOW,
    offline: false,
    pendingCount: 0,
    t,
    now: NOW,
  }
  const listMeta = {
    reference: 'LST-0042',
    registered: true,
    version: 2,
    verificationCode: 'ABCD-1234',
    // Un QR que no se puede decodificar: el listado sale igual, sin la imagen.
    qrDataUrl: 'data:image/png;base64,no-es-un-png',
  }

  for (const [label, create] of [
    ['teléfono', createCheckinListPhonePdf],
    ['A4', createCheckinListPdf],
  ]) {
    it(`${label}: nombres raros, nulos y QR roto`, () => {
      const report = expectValidPdf(create({ ...base, rows: edgeRows, listMeta }))
      expect(report.text).toContain('Lucía Peña')
      expect(report.text).toContain('Lukasz Wójcik')
    })

    it(`${label}: sin filas`, () => {
      expectValidPdf(create({ ...base, rows: [], listMeta: null }))
    })

    it(`${label}: 500 filas, sin señal y con pendientes`, () => {
      const rows = Array.from({ length: 500 }, (_, index) => row(index + 1))
      expectValidPdf(create({ ...base, rows, offline: true, pendingCount: 12, listMeta: null }), {
        minPages: 5,
      })
    })
  }
})

describe('tablas del panel (equipo, padrón, planilla, exportaciones)', () => {
  it('equipo de Seguridad con datos faltantes y sin nadie', () => {
    const users = [
      {
        name: NFD_NAME,
        email: 'lucia@example.com',
        securityZone: { name: 'Puerta general' },
        status: 'active',
      },
      { name: 'Łukasz Wójcik', email: null, securityZone: null, status: 'suspended' },
      { name: null, email: null, securityZone: null, status: null },
    ]
    const report = expectValidPdf(
      createSecurityRosterPdf({
        users,
        eventTitle: 'Pitbull Classic 2026',
        eventSlug: 'pitbull',
        locale: 'es',
        t,
      }),
    )
    expect(report.text).toContain('Lucía Peña')
    expectValidPdf(
      createSecurityRosterPdf({ users: [], eventTitle: '', eventSlug: '', locale: 'es', t }),
    )
  })

  it('padrón de competidores con 500 atletas', () => {
    const rows = Array.from({ length: 500 }, (_, index) => ({
      fullName: index === 0 ? NFD_NAME : index === 1 ? LONG_NAME : `Atleta ${index} Núñez`,
      documentId: index === 2 ? null : `3${String(index).padStart(7, '0')}`,
      birthDate: index % 9 === 0 ? null : '1998-12-13',
      category: '-63 kg',
      division: 'Open',
      status: 'confirmada',
      day: index % 2 ? { index: 0, label: 'Día 1', date: '2026-12-12' } : null,
      session:
        index % 2
          ? { name: 'Ronda 1.A', platform: 'Plataforma 1', startsAt: '2026-12-12T12:00:00.000Z' }
          : null,
      coaches: {
        validated: index % 3 ? ['Ana Ruiz'] : [],
        declared: null,
        selfCoached: index % 3 === 0,
      },
    }))
    const tableRows = buildDoorRosterRows({
      rows,
      event: { startsAt: '2026-12-12T12:00:00Z' },
      locale: 'es',
      t,
    })
    const pdf = createAthleteRosterPdf({
      columns: DOOR_ROSTER_COLUMNS.map((column) => [t(column.label), column.pdf]),
      rows: tableRows.map((row) => DOOR_ROSTER_COLUMNS.map((column) => row[column.key] ?? '')),
      eventTitle: 'Pitbull Classic 2026',
      locale: 'es',
      t,
    })
    const report = expectValidPdf(pdf, { minPages: 5 })
    expect(report.text).toContain('Lucía Peña')
  })

  it('planilla de puerta en PDF, vacía y con celdas nulas', () => {
    const columns = DOOR_SHEET_COLUMNS.map((column) => [t(column.label), column.pdf])
    const cells = (name) =>
      DOOR_SHEET_COLUMNS.map((column, index) => (index === 1 ? name : index % 2 ? null : ''))
    expectValidPdf(
      createExportTablePdf({
        title: `${t('admin.doorSheet.pdfTitle')} · PLN-20261212`,
        eventTitle: 'Pitbull Classic 2026',
        columns,
        rows: [cells(NFD_NAME), cells(LONG_NAME), ...ODD_NAMES.map(cells)],
        locale: 'es',
        t,
      }),
    )
    expectValidPdf(
      createExportTablePdf({
        title: 'Planilla',
        eventTitle: '',
        columns,
        rows: [],
        locale: 'es',
        t,
      }),
    )
  })

  it('exportación con todas las columnas y notas largas no corta el archivo', () => {
    // Incidencias con todas las columnas prendidas: la nota llega a 300
    // caracteres (el máximo del servidor) en una columna angosta.
    const weights = [5, 14, 15, 9, 10, 9, 12, 24, 13, 13, 14, 20, 14, 14, 20]
    const columns = weights.map((weight, index) => [`Columna ${index + 1}`, weight])
    const note = 'Se presentó sin DNI; mostró foto en el teléfono — se llamó a coordinación. '
      .repeat(5)
      .slice(0, 300)
    const rows = Array.from({ length: 120 }, (_, index) =>
      weights.map((_, column) =>
        column === 7 || column === 11 ? note : column === 1 ? LONG_NAME : `Dato ${index}`,
      ),
    )
    expectValidPdf(
      createExportTablePdf({
        title: 'Incidencias',
        eventTitle: 'Pitbull Classic 2026',
        columns,
        rows,
        summary: 'Corte 12/12 15:00 · 120 filas',
        notes: ['Listado recortado: 120 de 340.'],
        locale: 'es',
        t,
      }),
      { minPages: 2 },
    )
  })

  it('una celda imposible de imprimir entera se recorta en vez de romper la descarga', () => {
    const columns = [
      ['N.º', 6],
      ['Nota', 6],
      ['Nombre', 40],
    ]
    const huge = 'palabra '.repeat(400)
    const report = expectValidPdf(
      createExportTablePdf({
        title: 'Exportación',
        eventTitle: 'Evento',
        columns,
        rows: [['1', huge, 'Ana']],
        locale: 'es',
        t,
      }),
    )
    expect(report.text).toContain('Ana')
  })
})

describe('PDF de entradas', () => {
  function sheet({ holder, withQr = true }) {
    const node = document.createElement('article')
    node.setAttribute('data-ticket-sheet', '')
    const rect = (left, top, width, height) => () => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
    })
    node.getBoundingClientRect = rect(0, 0, 794, 1123)
    Object.defineProperty(node, 'offsetWidth', { value: 794 })
    Object.defineProperty(node, 'offsetHeight', { value: 1123 })
    const name = document.createElement('p')
    name.className = 'ticket-pdf__holder-name'
    name.textContent = holder
    name.getBoundingClientRect = rect(40, 300, 420, 32)
    node.append(name)
    if (withQr) {
      const slot = document.createElement('div')
      slot.setAttribute('data-ticket-qr', '')
      slot.getBoundingClientRect = rect(480, 640, 240, 240)
      node.append(slot)
    }
    document.body.append(node)
    return node
  }

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('una hoja por entrada, QR vectorial y titulares con cualquier nombre', async () => {
    const holders = [NFD_NAME, LONG_NAME, ...ODD_NAMES]
    const entries = holders.map((holder, index) => ({
      node: sheet({ holder, withQr: index !== 1 }),
      qrText: `https://powerliftingunited.ar/verificar?t=tok-${index}`,
    }))
    const blob = await buildTicketsPdf(entries, { title: 'Entradas · Pitbull Classic 2026' })
    expect(blob.type).toBe('application/pdf')
    const report = inspectPdf(await blobBytes(blob))
    expect(report.problems).toEqual([])
    expect(report.pages).toBe(holders.length)
    expect(report.garbled).toEqual([])
    expect(report.text).toContain('Lucía Peña')
    expect(report.text).toContain('Lukasz Wójcik')
  })

  it('sin entradas o sin QR avisa con un error (la pantalla lo muestra)', async () => {
    await expect(buildTicketsPdf([])).rejects.toThrow()
    await expect(
      buildTicketsPdf([{ node: sheet({ holder: 'Ana' }), qrText: '' }]),
    ).rejects.toThrow()
  })
})

describe('descarga del archivo', () => {
  let created
  let revoked
  beforeEach(() => {
    vi.useFakeTimers()
    created = []
    revoked = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:test/${created.length}`
      created.push(url)
      return url
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => revoked.push(url))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('el enlace está en el documento al hacer clic y la URL vive hasta que el navegador la leyó', () => {
    const clicks = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
      clicks.push({
        inDocument: document.body.contains(this),
        download: this.download,
        href: this.href,
      })
      // Safari lee el blob después del clic: revocar acá ya sería tarde.
      expect(revoked).toEqual([])
    })
    expect(
      downloadBlob(new Blob(['%PDF-1.3'], { type: 'application/pdf' }), 'lista-puerta-pitbull.pdf'),
    ).toBe(true)
    expect(clicks).toEqual([
      { inDocument: true, download: 'lista-puerta-pitbull.pdf', href: 'blob:test/0' },
    ])
    expect(document.querySelector('a[download]')).toBeNull()
    expect(revoked).toEqual([])
    vi.advanceTimersByTime(REVOKE_DELAY_MS)
    expect(revoked).toEqual(['blob:test/0'])
  })

  it('si el clic falla, igual se limpia el enlace y la URL', () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('bloqueado')
    })
    expect(() => downloadBlob(new Blob(['x']), 'a.pdf')).toThrow('bloqueado')
    expect(document.querySelector('a[download]')).toBeNull()
    vi.advanceTimersByTime(REVOKE_DELAY_MS)
    expect(revoked).toEqual(['blob:test/0'])
  })

  it('sin archivo no dispara nada', () => {
    expect(downloadBlob(null, 'a.pdf')).toBe(false)
    expect(created).toEqual([])
  })

  it('el nombre no lleva barras ni reservados; conserva tildes y la extensión', () => {
    expect(safeDownloadName('entrada-pitbull-ana-ruiz.pdf')).toBe('entrada-pitbull-ana-ruiz.pdf')
    expect(safeDownloadName('Peña / Núñez: "lista"?.pdf')).toBe('Peña - Núñez- -lista-.pdf')
    expect(safeDownloadName('../../etc/passwd')).toBe('etc-passwd')
    expect(safeDownloadName('  ')).toBe('descarga')
    expect(safeDownloadName(null, 'entrada.pdf')).toBe('entrada.pdf')
    const long = safeDownloadName(`${'a'.repeat(400)}.pdf`)
    expect(long).toHaveLength(180)
    expect(long.endsWith('.pdf')).toBe(true)
  })
})
