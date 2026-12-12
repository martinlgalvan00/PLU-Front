import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildCheckinListExportRows,
  downloadCheckinListExcel,
  formatCheckinAdmittedAt,
} from '../src/services/checkinExport.js'

const t = (key) =>
  ({
    'admin.columns.attendee': 'Asistente',
    'admin.columns.document': 'Documento',
    'admin.checkin.type': 'Tipo',
    'admin.columns.category': 'Categoría',
    'admin.checkin.dayLabel': 'Día',
    'admin.columns.status': 'Estado',
    'admin.checkinApp.admitted': 'Ingresó',
    'admin.checkinApp.doorColumn': 'Puerta',
    'admin.checkinApp.rowState.ready': 'Habilitado',
    'admin.checkinApp.admittedOffline': 'Sin señal, por sincronizar',
    'admin.checkinApp.title': 'Control de ingreso',
    'admin.checkinApp.exportTicketCode': 'N.º de entrada',
    'admin.checkin.athlete': 'Atleta',
    'admin.checkin.spectator': 'Espectador',
    'admin.checkin.bothDays': 'Ambos',
    'admin.checkin.scheduleUnassigned': 'Día a confirmar',
  })[key] ?? key

const eventDays = [
  { dayIndex: 0, label: 'Día 1' },
  { dayIndex: 1, label: 'Día 2' },
]

describe('checkinExport', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('arma filas de Excel con nombre, DNI y estado legible', () => {
    const rows = buildCheckinListExportRows(
      [
        {
          name: 'Martina Rivas',
          document: '40111222',
          ticketCode: 'TCK-00000412',
          type: 'atleta',
          meta: 'Raw · Open',
          dayIndexes: [0],
          status: 'pagada',
          checkedInAt: '',
        },
      ],
      { eventDays, t },
    )

    expect(rows).toEqual([
      {
        Asistente: 'Martina Rivas',
        Documento: '40111222',
        'N.º de entrada': 'TCK-00000412',
        Tipo: 'Atleta',
        Categoría: 'Raw · Open',
        Día: 'Ambos',
        Estado: 'Pagada',
        Puerta: 'Habilitado',
        Ingresó: '',
      },
    ])
  })

  it('sale ordenada por nombre, para encontrar a alguien sin señal (12/12)', () => {
    const rows = buildCheckinListExportRows(
      [
        { name: 'Zoe Ruiz', type: 'espectador', dayIndexes: 'all', status: 'pagada' },
        { name: 'Ángela Paz', type: 'espectador', dayIndexes: 'all', status: 'usada' },
        { name: 'Bruno Díaz', type: 'espectador', dayIndexes: 'all', status: 'pendiente_pago' },
      ],
      { eventDays, t },
    )
    expect(rows.map((row) => row.Asistente)).toEqual(['Ángela Paz', 'Bruno Díaz', 'Zoe Ruiz'])
  })

  it('la columna Puerta dice desde qué día vale una entrada paga de otro día', () => {
    const [row] = buildCheckinListExportRows(
      [
        {
          name: 'Ana',
          type: 'espectador',
          dayIndexes: [1],
          status: 'pagada',
          validFrom: '2026-12-13T03:00:00.000Z',
          validUntil: '2026-12-14T03:00:00.000Z',
        },
      ],
      {
        eventDays,
        t: (key, params) => (key === 'admin.checkinApp.rowStateFrom' ? `Desde ${params.date}` : t(key)),
        now: new Date('2026-12-11T20:00:00Z'),
      },
    )
    expect(row.Estado).toBe('Pagada')
    expect(row.Puerta).toBe('Desde dom 13/12')
  })

  it('la hora de ingreso sale en hora argentina, no en el ISO UTC del servidor', () => {
    expect(formatCheckinAdmittedAt('2026-12-12T13:05:00.000Z', t)).toBe('12/12/2026, 10:05')
    expect(formatCheckinAdmittedAt('offline', t)).toBe('Sin señal, por sincronizar')
    expect(formatCheckinAdmittedAt(null, t)).toBe('')
    expect(formatCheckinAdmittedAt('no es fecha', t)).toBe('')
    const [row] = buildCheckinListExportRows(
      [{ name: 'Ana', type: 'espectador', dayIndexes: 'all', status: 'usada', checkedInAt: '2026-12-13T21:59:00Z' }],
      { eventDays, t },
    )
    expect(row['Ingresó']).toBe('13/12/2026, 18:59')
  })

  it('descarga un .xlsx de verdad y no dispara archivo vacío', async () => {
    const downloads = []
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:checkin'),
      revokeObjectURL: vi.fn(),
    })
    const originalClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function click() {
      downloads.push(this.download)
    }

    try {
      await expect(downloadCheckinListExcel({ rows: [], eventDays, eventSlug: 'pitbull', t })).resolves.toBe(false)
      expect(downloads).toEqual([])

      await expect(
        downloadCheckinListExcel({
          rows: [
            {
              name: 'Ana',
              document: '1',
              type: 'espectador',
              dayIndexes: 'all',
              status: 'pagada',
            },
          ],
          eventDays,
          eventSlug: 'Pitbull Classic 2026',
          eventTitle: 'Pitbull Classic 2026',
          t,
        }),
      ).resolves.toBe(true)
      expect(downloads).toEqual(['lista-ingreso-pitbull-classic-2026.xlsx'])
    } finally {
      HTMLAnchorElement.prototype.click = originalClick
    }
  })
})
