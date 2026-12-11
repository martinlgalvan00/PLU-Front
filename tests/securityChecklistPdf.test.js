import { describe, expect, it } from 'vitest'
import {
  buildCheckinChecklist,
  checklistDigest,
  checklistRowReference,
  createCheckinListPdf,
  createCheckinListPhonePdf,
  downloadCheckinListPdf,
  localListReference,
} from '../src/services/securityPdfExport.js'
import { vi } from 'vitest'

/**
 * La planilla de papel de la puerta: lo que fija es que el papel nunca deje
 * pasar a alguien que la app frenaría ni dos veces a quien ya entró.
 */

const t = (key, params = {}) =>
  Object.entries(params).reduce((text, [name, value]) => text.replace(`{{${name}}}`, value), key)

const NOW = new Date('2026-12-12T18:00:00Z')

const rows = [
  { id: 'reg-1a2b3c4d-0000-4000-8000-000000000001', type: 'atleta', name: 'Zoe Ruiz', document: '40.111.222', status: 'pagada', checkedInAt: null, dayIndexes: 'all' },
  { id: 'tkt-b', ticketCode: 'LOAD-000123', qrToken: 'secreto-qr', type: 'espectador', name: 'Ángel Paz', document: '35999888', status: 'usada', checkedInAt: '2026-12-12T13:05:00Z', dayIndexes: 'all' },
  { id: 'c', type: 'espectador', name: 'Ana Gómez', document: '30111222', status: 'pendiente_pago', checkedInAt: null, dayIndexes: 'all' },
  { id: 'd', type: 'atleta', name: 'Bruno Sosa', document: '41222333', status: 'pagada', checkedInAt: 'offline', dayIndexes: 'all' },
]

describe('planilla de control en PDF', () => {
  const { tableRows, counts } = buildCheckinChecklist({ rows, eventDays: [], locale: 'es', t, now: NOW })
  const people = tableRows.filter((row) => !row.divider)
  const byName = (name) => people.find((row) => row.cells[2] === name)

  it('va de la A a la Z, con tildes ordenadas como su letra y un separador por letra', () => {
    expect(people.map((row) => row.cells[2])).toEqual(['Ana Gómez', 'Ángel Paz', 'Bruno Sosa', 'Zoe Ruiz'])
    expect(tableRows.filter((row) => row.divider).map((row) => row.divider)).toEqual(['A', 'B', 'Z'])
  })

  it('quien ya entró sale tildado con la hora argentina; quien no puede entrar, tachado', () => {
    expect(byName('Ángel Paz').mark).toBe('done')
    expect(byName('Ángel Paz').cells[9]).toBe('10:05')
    expect(byName('Ana Gómez').mark).toBe('blocked')
    expect(byName('Ana Gómez').cells[8]).toBe('admin.checkinApp.rowState.unpaid')
    expect(byName('Zoe Ruiz').mark).toBeNull()
    expect(byName('Zoe Ruiz').cells[9]).toBe('')
  })

  it('un ingreso hecho sin señal cuenta como adentro aunque no haya vuelto del servidor', () => {
    expect(byName('Bruno Sosa').mark).toBe('done')
    expect(byName('Bruno Sosa').cells[8]).toBe('admin.securityPdf.localAdmission')
    expect(counts).toEqual({ done: 2, ready: 1, unpaid: 1, cancelled: 0, blocked: 0 })
  })

  it('bajada la víspera, la entrada paga de mañana sale habilitada con su fecha, no tachada', () => {
    // 11/12 a la noche: las entradas del Pitbull valen desde el 12/12 00:00.
    const eve = new Date('2026-12-11T22:00:00-03:00')
    const tomorrow = {
      id: 'tkt-m',
      type: 'espectador',
      name: 'Mara Díaz',
      status: 'pagada',
      validFrom: '2026-12-12T03:00:00Z',
      validUntil: '2026-12-14T03:00:00Z',
      dayIndexes: 'all',
    }
    const cancelled = { ...tomorrow, id: 'tkt-c', name: 'Carla Vera', status: 'cancelada' }
    const sheet = buildCheckinChecklist({ rows: [tomorrow, cancelled], eventDays: [], locale: 'es', t, now: eve })
    const [carla, mara] = sheet.tableRows.filter((row) => !row.divider)
    expect(mara.mark).toBeNull()
    expect(mara.cells[8]).toMatch(/^admin\.checkinApp\.rowState\.readyFrom/)
    expect(carla.mark).toBe('blocked')
    expect(carla.cells[8]).toBe('admin.checkinApp.rowState.cancelled')
    expect(sheet.counts).toMatchObject({ cancelled: 1, blocked: 0, ready: 1 })
    // El sábado a la mañana dice "Habilitado" a secas.
    const saturday = buildCheckinChecklist({
      rows: [tomorrow],
      eventDays: [],
      locale: 'es',
      t,
      now: new Date('2026-12-12T08:00:00-03:00'),
    })
    expect(saturday.counts.ready).toBe(1)
    expect(saturday.tableRows.find((row) => !row.divider).cells[8]).toBe('admin.checkinApp.rowState.ready')
  })

  it('lleva solo los 4 últimos del documento', () => {
    expect(byName('Zoe Ruiz').cells[4]).toBe('···1222')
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

  it('la versión para teléfono es vertical, del ancho de una pantalla y no corta filas', () => {
    const many = Array.from({ length: 120 }, (_, index) => ({
      ...rows[0],
      id: `p${index}`,
      name: `Persona con un nombre bastante largo ${String(index).padStart(3, '0')}`,
    }))
    const pdf = createCheckinListPhonePdf({ rows: many, eventDays: [], eventTitle: 'Evento', locale: 'es', t, now: NOW })
    const size = pdf.internal.pageSize
    expect(Math.round(size.getWidth())).toBe(90)
    expect(size.getHeight()).toBeGreaterThan(size.getWidth())
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1)
  })

  it('baja la versión para teléfono por defecto y la A4 si se pide para imprimir', async () => {
    const names = []
    globalThis.URL.createObjectURL ??= () => 'blob:x'
    globalThis.URL.revokeObjectURL ??= () => {}
    const original = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const element = original(tag)
      if (tag === 'a') element.click = () => names.push(element.download)
      return element
    })
    try {
      const base = { rows, eventDays: [], eventSlug: 'pitbull-classic', eventTitle: 'Evento', locale: 'es', t, now: NOW, offline: true }
      await downloadCheckinListPdf(base)
      await downloadCheckinListPdf({ ...base, format: 'print' })
      expect(names).toEqual([
        'listado-oficial-telefono-pitbull-classic.pdf',
        'listado-oficial-a4-pitbull-classic.pdf',
      ])
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('numera las filas y lleva una referencia que no abre la puerta', () => {
    expect(people.map((row) => row.cells[1])).toEqual(['1', '2', '3', '4'])
    expect(byName('Ángel Paz').cells[3]).toBe('LOAD-000123')
    expect(byName('Zoe Ruiz').cells[3]).toBe('INS-1A2B3C4D')
    const text = JSON.stringify(tableRows)
    expect(text).not.toContain('secreto-qr')
    expect(text).not.toContain('40.111.222')
    expect(checklistRowReference({ type: 'atleta', id: 'reg-zz' })).toBe('')
  })

  it('parte por rango de iniciales; lo que no empieza con letra va con la A', () => {
    const extra = [...rows, { id: 'tkt-x', type: 'espectador', name: '123 Club', status: 'pagada', dayIndexes: 'all' }]
    const names = (partition) =>
      buildCheckinChecklist({ rows: extra, eventDays: [], locale: 'es', t, now: NOW, partition })
        .tableRows.filter((row) => !row.divider)
        .map((row) => row.cells[2])
    expect(names({ from: 'A', to: 'M' })).toEqual(['123 Club', 'Ana Gómez', 'Ángel Paz', 'Bruno Sosa'])
    expect(names({ from: 'N', to: 'Z' })).toEqual(['Zoe Ruiz'])
  })

  it('la huella cambia si cambia una fila impresa', async () => {
    const base = buildCheckinChecklist({ rows, eventDays: [], locale: 'es', t, now: NOW })
    const edited = buildCheckinChecklist({
      rows: rows.map((row) => (row.name === 'Zoe Ruiz' ? { ...row, name: 'Zoe Ruiz B' } : row)),
      eventDays: [],
      locale: 'es',
      t,
      now: NOW,
    })
    const a = await checklistDigest(base.digestRows)
    expect(a).toMatch(/^[a-f0-9]{64}$/)
    expect(await checklistDigest(base.digestRows)).toBe(a)
    expect(await checklistDigest(edited.digestRows)).not.toBe(a)
  })

  it('referencia local con hora argentina cuando no se puede registrar', () => {
    expect(localListReference({ eventSlug: 'pitbull-classic', partition: { from: 'A', to: 'M' }, now: NOW })).toBe(
      'LOCAL-PITBULL-CLASSIC-AM-202612121500',
    )
  })

  it('el listado oficial agrega la hoja de incidencias', () => {
    const plain = createCheckinListPdf({ rows, eventDays: [], eventTitle: 'Evento', locale: 'es', t, now: NOW })
    const official = createCheckinListPdf({
      rows,
      eventDays: [],
      eventTitle: 'Evento',
      locale: 'es',
      t,
      now: NOW,
      listMeta: { reference: 'LST-EVENTO-AZ-v1', registered: true, version: 1, verificationCode: 'ABCD-EFGH-JKMN-PQRS' },
    })
    expect(official.getNumberOfPages()).toBe(plain.getNumberOfPages() + 1)
  })

  it('sin señal no intenta registrar y descarga igual como LOCAL', async () => {
    const registerList = vi.fn()
    const created = []
    globalThis.URL.createObjectURL ??= () => 'blob:x'
    globalThis.URL.revokeObjectURL ??= () => {}
    const original = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const element = original(tag)
      if (tag === 'a') {
        element.click = () => created.push(element.download)
      }
      return element
    })
    try {
      const meta = await downloadCheckinListPdf({
        rows,
        eventDays: [],
        eventSlug: 'pitbull-classic',
        eventTitle: 'Evento',
        locale: 'es',
        t,
        now: NOW,
        offline: true,
        registerList,
      })
      expect(registerList).not.toHaveBeenCalled()
      expect(meta).toMatchObject({ registered: false, reference: 'LOCAL-PITBULL-CLASSIC-AZ-202612121500' })
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('con señal registra la huella y usa el número que devuelve el servidor', async () => {
    const registerList = vi.fn().mockResolvedValue({
      reference: 'LST-PITBULL-CLASSIC-AZ-v2',
      version: 2,
      document: { verificationCode: 'ABCD-EFGH-JKMN-PQRS', verifyUrl: 'https://plu.test/verificar/X' },
    })
    globalThis.URL.createObjectURL ??= () => 'blob:x'
    globalThis.URL.revokeObjectURL ??= () => {}
    const original = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const element = original(tag)
      if (tag === 'a') element.click = () => {}
      return element
    })
    const meta = await downloadCheckinListPdf({
      rows,
      eventDays: [],
      eventSlug: 'pitbull-classic',
      eventTitle: 'Evento',
      locale: 'es',
      t,
      now: NOW,
      offline: false,
      registerList,
      makeQr: () => Promise.reject(new Error('sin canvas')),
    })
    expect(registerList).toHaveBeenCalledWith(
      'pitbull-classic',
      expect.objectContaining({ rowCount: 4, digest: expect.stringMatching(/^[a-f0-9]{64}$/) }),
    )
    expect(meta).toMatchObject({ registered: true, reference: 'LST-PITBULL-CLASSIC-AZ-v2', qrDataUrl: null })
    vi.restoreAllMocks()
  })
})
