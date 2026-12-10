import { describe, expect, it } from 'vitest'
import adminEn from '../src/i18n/locales/admin.en.js'
import adminEs from '../src/i18n/locales/admin.es.js'
import {
  DOOR_SHEET_MARKER,
  chunkEntries,
  normalizeHeader,
  parseDoorSheet,
  readMarkTime,
} from '../src/lib/doorSheetMarks.js'

const DAY = '2026-12-12'
// Sábado 12/12 a las 20:00 en Argentina.
const NOW = new Date('2026-12-12T23:00:00Z')

const HEADER = [
  'Nombre',
  'DNI',
  'Tipo',
  'Días habilitados',
  'Estado',
  'Código de puerta',
  'Código de entrada (Ref.)',
  'Ya ingresó (sistema)',
  'Ingresó (X)',
  'Hora',
  'Iniciales',
  'Nota',
]

function row(name, ref, mark, time, initials = null, note = null) {
  return [name, '1', 'Entrada', 'Todos', 'Pagada', 'ABC-DEF', ref, null, mark, time, initials, note]
}

function sheets(rows, meta = { event: 'pitbull', reference: 'PADRON-PITBULL-202612121400' }) {
  return [
    { sheet: 'Planilla de puerta', data: [HEADER, ...rows] },
    {
      sheet: 'Datos',
      data: [
        [DOOR_SHEET_MARKER, 'v1'],
        ['event', meta.event, 'Evento'],
        ['reference', meta.reference, 'Número'],
        ['generatedAt', '2026-12-12T17:00:00.000Z', 'Bajada'],
      ],
    },
  ]
}

describe('readMarkTime', () => {
  it('hora sola en texto, con el día de las marcas y zona argentina', () => {
    expect(readMarkTime('14:05', DAY)).toEqual({ markedAt: '2026-12-12T14:05:00-03:00' })
    expect(readMarkTime('9.07', DAY)).toEqual({ markedAt: '2026-12-12T09:07:00-03:00' })
    expect(readMarkTime('14h05', DAY)).toEqual({ markedAt: '2026-12-12T14:05:00-03:00' })
    expect(readMarkTime('14:05 hs', DAY)).toEqual({ markedAt: '2026-12-12T14:05:00-03:00' })
  })

  it('fecha y hora escritas pisan el día elegido', () => {
    expect(readMarkTime('13/12 10:02', DAY)).toEqual({ markedAt: '2026-12-13T10:02:00-03:00' })
    expect(readMarkTime('13/12/26 10:02', DAY)).toEqual({ markedAt: '2026-12-13T10:02:00-03:00' })
    expect(readMarkTime('2026-12-13 10:02', DAY)).toEqual({ markedAt: '2026-12-13T10:02:00-03:00' })
  })

  it('celdas de Excel: hora (fracción o Date de 1899) y fecha con hora', () => {
    expect(readMarkTime(14 / 24 + 5 / 1440, DAY)).toEqual({ markedAt: '2026-12-12T14:05:00-03:00' })
    expect(readMarkTime(new Date(Date.UTC(1899, 11, 30, 14, 5, 59, 900)), DAY)).toEqual({
      markedAt: '2026-12-12T14:06:00-03:00',
    })
    expect(readMarkTime(new Date(Date.UTC(2026, 11, 13, 10, 2)), DAY)).toEqual({
      markedAt: '2026-12-13T10:02:00-03:00',
    })
    // 46004 = 13/12/2025 en serie de Excel; + 10:02.
    expect(readMarkTime(46004 + 10 / 24 + 2 / 1440, DAY)).toEqual({
      markedAt: '2025-12-13T10:02:00-03:00',
    })
  })

  it('sin hora o ilegible no inventa nada', () => {
    expect(readMarkTime('', DAY)).toEqual({ error: 'no_time' })
    expect(readMarkTime(null, DAY)).toEqual({ error: 'no_time' })
    expect(readMarkTime('25:00', DAY)).toEqual({ error: 'bad_time' })
    expect(readMarkTime('mediodía', DAY)).toEqual({ error: 'bad_time' })
    expect(readMarkTime('31/02 10:00', DAY)).toEqual({ error: 'bad_time' })
  })
})

describe('parseDoorSheet', () => {
  it('toma las filas marcadas con referencia y hora; las demás no se tocan', () => {
    const result = parseDoorSheet(
      sheets([
        row('Ana Ruiz', 'tck-00012', 'X', '14:05', 'JP', 'sin pulsera'),
        row('Bruno Sosa', 'INS-1A2B3C4D', 'x', '14:06'),
        row('Carla Díaz', 'TCK-00013', null, null),
        row('Dante Paz', 'TCK-00014', 'no', null),
        [null, null, null],
      ]),
      { day: DAY, now: NOW },
    )
    expect(result.ok).toBe(true)
    expect(result.meta).toEqual({
      eventSlug: 'pitbull',
      reference: 'PADRON-PITBULL-202612121400',
      generatedAt: '2026-12-12T17:00:00.000Z',
    })
    expect(result.entries).toEqual([
      { ref: 'TCK-00012', markedAt: '2026-12-12T14:05:00-03:00', operator: 'JP', note: 'sin pulsera' },
      { ref: 'INS-1A2B3C4D', markedAt: '2026-12-12T14:06:00-03:00' },
    ])
    expect(result.marks[0]).toMatchObject({ line: 2, name: 'Ana Ruiz', otherDay: false })
    expect(result.total).toBe(4)
    expect(result.unmarked).toBe(2)
    expect(result.issues).toEqual([])
  })

  it('una hora sin X cuenta como marca; lo que no se entiende sale con fila y motivo', () => {
    const result = parseDoorSheet(
      sheets([
        row('Ana Ruiz', 'TCK-00012', null, '14:05'),
        row('Bruno Sosa', 'TCK-00013', 'X', null),
        row('Carla Díaz', '', 'X', '14:07'),
        row('Ana Ruiz bis', 'TCK-00012', 'X', '14:08'),
        row('Dante Paz', 'TCK-00015', 'X', 'después'),
        row('Eva Luna', 'TCK-00016', 'X', '23:30'),
        row('Fede', 'T!', 'X', '14:00'),
      ]),
      { day: DAY, now: NOW },
    )
    expect(result.entries.map((entry) => entry.ref)).toEqual(['TCK-00012', 'TCK-00013'])
    expect(result.issues).toEqual([
      { line: 4, name: 'Carla Díaz', ref: '', reason: 'no_ref' },
      { line: 5, name: 'Ana Ruiz bis', ref: 'TCK-00012', reason: 'duplicate' },
      { line: 6, name: 'Dante Paz', ref: 'TCK-00015', reason: 'bad_time' },
      { line: 7, name: 'Eva Luna', ref: 'TCK-00016', reason: 'future' },
      { line: 8, name: 'Fede', ref: 'T!', reason: 'bad_ref' },
    ])
  })

  it('la X sin hora entra con el día de las marcas y sin inventar la hora', () => {
    const result = parseDoorSheet(sheets([row('Bruno Sosa', 'TCK-00013', 'X', null, 'MG')]), {
      day: DAY,
      now: NOW,
    })
    expect(result.issues).toEqual([])
    expect(result.entries).toEqual([{ ref: 'TCK-00013', markedDay: DAY, operator: 'MG' }])
    expect(result.entries[0]).not.toHaveProperty('markedAt')
    expect(result.marks[0]).toMatchObject({ ref: 'TCK-00013', markedAt: null, timeUnknown: true })
  })

  it('la X sin hora de un día que no llegó no se acepta', () => {
    const result = parseDoorSheet(sheets([row('Bruno Sosa', 'TCK-00013', 'X', null)]), {
      day: '2099-01-01',
      now: NOW,
    })
    expect(result.entries).toEqual([])
    expect(result.issues).toEqual([{ line: 2, name: 'Bruno Sosa', ref: 'TCK-00013', reason: 'future' }])
  })

  it('marca las filas de otro día para avisarlo antes de enviar', () => {
    const result = parseDoorSheet(sheets([row('Ana', 'TCK-1A', 'X', '11/12 18:00')]), {
      day: DAY,
      now: NOW,
    })
    expect(result.marks[0].otherDay).toBe(true)
  })

  it('reconoce los encabezados en inglés y sin hoja de datos', () => {
    const header = [
      'Name',
      'ID',
      'Type',
      'Valid days',
      'Status',
      'Door code',
      'Entry code (Ref.)',
      'Already in (system)',
      'Entered (X)',
      'Time',
      'Initials',
      'Note',
    ]
    const result = parseDoorSheet([{ sheet: 'Door sheet', data: [header, row('Ana', 'TCK-1', 'X', '10:00')] }], {
      day: DAY,
      now: NOW,
    })
    expect(result.meta).toBeNull()
    expect(result.entries).toHaveLength(1)
  })

  it('sin las columnas de la planilla no adivina', () => {
    expect(parseDoorSheet([{ sheet: 'Hoja1', data: [['a', 'b'], [1, 2]] }], { day: DAY })).toMatchObject({
      ok: false,
      error: 'NO_HEADER',
    })
  })

  it('los rótulos del panel (es y en) son los que la vuelta reconoce', () => {
    for (const locale of [adminEs, adminEn]) {
      const col = locale.doorSheet.col
      const result = parseDoorSheet(
        [
          {
            sheet: 'x',
            data: [
              [col.name, col.ref, col.checkIns, col.mark, col.time, col.initials, col.note],
              ['Ana', 'TCK-1', '', 'X', '10:00', 'JP', 'ok'],
            ],
          },
        ],
        { day: DAY, now: NOW },
      )
      expect(result.entries).toEqual([
        { ref: 'TCK-1', markedAt: '2026-12-12T10:00:00-03:00', operator: 'JP', note: 'ok' },
      ])
      expect(result.marks[0].name).toBe('Ana')
    }
    // "Ya ingresó (sistema)" no se confunde con la columna para marcar.
    expect(normalizeHeader(adminEs.doorSheet.col.checkIns)).not.toBe(normalizeHeader(adminEs.doorSheet.col.mark))
  })
})

describe('chunkEntries', () => {
  it('parte en tandas de 50, en orden', () => {
    const entries = Array.from({ length: 120 }, (_, index) => ({ ref: `TCK-${index}` }))
    const chunks = chunkEntries(entries)
    expect(chunks.map((chunk) => chunk.length)).toEqual([50, 50, 20])
    expect(chunks[2][0].ref).toBe('TCK-100')
  })
})
