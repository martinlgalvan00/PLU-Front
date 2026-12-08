import { describe, expect, it } from 'vitest'
import {
  MATCH_STATUS,
  buildScheduleImportPlan,
  matchScheduleAthletes,
  nameMatchLevel,
  parseScheduleSheet,
  parseTimeRange,
} from '../src/services/scheduleSheetImport.js'
import { sessionsPayloadFromBoard } from '../src/services/eventBoardPlanner.js'

const TITLES = ['N.°', 'Atleta', 'Edad', 'Modalidad', 'Peso']

/** Misma forma que el cronograma del Pitbull: bloques de 5 columnas y, debajo, los días. */
function sheet() {
  const blank = (count = 10) => Array(count).fill(null)
  return [
    ['Ronda 1.A ', null, null, null, null, 'Ronda 2.A', null, null, null, null],
    [...TITLES, ...TITLES],
    [1, 'Lucía Sarmiento', 'Open', 'Raw', 60, 1, 'QUIROGA AGOSTINA', 'Open', 'Raw', 56],
    [2, 'Martin De La Vega', 'Open', 'Raw', 82.5, 2, 'Nahuel', 'Open', 'Raw', 75],
    [null, null, null, null, null, 3, 'Paula Andrea Castelano', 'Open', 'Raw', 60],
    blank(),
    ['DÍA 1', null, 'RONDAS', 'HORARIOS ESTIMATIVOS', null, null, null, null, null, null],
    ['PLATAFORMA 1: 1.A', ...blank(9)],
    ['PLATAFORMA 2: 2.A', ...blank(9)],
    [null, null, '1.A', '9 - 13:30HS', ...blank(6)],
    [null, null, '2.A', '14 - 18:30HS', ...blank(6)],
    ['Ronda 1.B', ...blank(9)],
    [...TITLES, ...blank(5)],
    [1, 'Juan Pérez', 'Junior', 'Raw', 75, ...blank(5)],
    ['DÍA 2', ...blank(9)],
    ['PLATAFORMA 1: 1.B', ...blank(9)],
    [null, null, '1.B', '8 - 12:30HS', ...blank(6)],
    ['* Se recomienda concurrir 2 horas antes del inicio de su tanda. ', ...blank(9)],
  ]
}

describe('parseScheduleSheet', () => {
  it('lee rondas, día, plataforma, horario y atletas de cada bloque', () => {
    const { rounds, note, warnings } = parseScheduleSheet(sheet())

    expect(rounds.map((round) => round.code)).toEqual(['1.A', '2.A', '1.B'])
    expect(rounds[0]).toMatchObject({
      name: 'Ronda 1.A',
      dayNumber: 1,
      platformName: 'Plataforma 1',
      start: '09:00',
      end: '13:30',
    })
    expect(rounds[0].athletes.map((athlete) => athlete.name)).toEqual([
      'Lucía Sarmiento',
      'Martin De La Vega',
    ])
    expect(rounds[1]).toMatchObject({ dayNumber: 1, platformName: 'Plataforma 2', start: '14:00' })
    expect(rounds[1].athletes).toHaveLength(3)
    expect(rounds[1].athletes[0]).toMatchObject({
      ageGroup: 'Open',
      modality: 'Raw',
      weightClass: 56,
    })
    expect(rounds[2]).toMatchObject({ dayNumber: 2, start: '08:00', end: '12:30' })
    expect(note).toMatch(/2 horas antes/)
    expect(warnings).toEqual([])
  })

  it('sin líneas de día deduce el día por la letra y lo avisa', () => {
    const rows = [
      ['Ronda 1.A', null, null, null, null],
      TITLES,
      [1, 'Ana Gómez', 'Open', 'Raw', 52],
      [null, null, null, null, null],
      ['Ronda 1.B', null, null, null, null],
      TITLES,
      [1, 'Juan Pérez', 'Open', 'Raw', 75],
    ]
    const { rounds, warnings } = parseScheduleSheet(rows)
    expect(rounds.map((round) => round.dayNumber)).toEqual([1, 2])
    expect(rounds[0].start).toBeNull()
    expect(warnings).toEqual([
      { type: 'day_from_letter', code: '1.A' },
      { type: 'day_from_letter', code: '1.B' },
    ])
  })

  it('una hoja sin bloques de ronda no inventa nada', () => {
    expect(
      parseScheduleSheet([
        ['Nombre', 'DNI'],
        ['Ana', 1],
      ]).rounds,
    ).toEqual([])
    expect(parseScheduleSheet(null).rounds).toEqual([])
  })
})

describe('parseTimeRange', () => {
  it('entiende los horarios como se escriben en el cronograma', () => {
    expect(parseTimeRange('9 - 13:30HS')).toEqual({ start: '09:00', end: '13:30' })
    expect(parseTimeRange('17:15 - 20HS')).toEqual({ start: '17:15', end: '20:00' })
    expect(parseTimeRange('a confirmar')).toBeNull()
  })
})

describe('nameMatchLevel', () => {
  it('ignora tildes, mayúsculas y el orden de nombre y apellido', () => {
    expect(nameMatchLevel('QUIROGA AGOSTINA', 'Agostina Quiroga')).toBe(3)
    expect(nameMatchLevel('Lucía Sarmiento', 'lucia sarmiento')).toBe(3)
  })

  it('un nombre contenido en otro es parcial, un typo es dudoso, otro apellido no coincide', () => {
    expect(nameMatchLevel('Martin De La Vega', 'Martín De La Vega Ríos')).toBe(2)
    expect(nameMatchLevel('Paula Andrea Castelano', 'Paula Andrea Castellano')).toBe(1)
    expect(nameMatchLevel('Nahuel', 'Nahuel Ibarra')).toBe(1)
    expect(nameMatchLevel('Juan Pérez', 'Juan Gómez')).toBe(0)
  })
})

const registrations = [
  { registrationId: 'r-lucia', fullName: 'Lucia Sarmiento', category: '60' },
  { registrationId: 'r-agus', fullName: 'Martín De La Vega Ríos', category: '82.5' },
  { registrationId: 'r-agos', fullName: 'Agostina Quiroga', category: '56' },
  { registrationId: 'r-nahuel-1', fullName: 'Nahuel Ibarra', category: '90' },
  { registrationId: 'r-nahuel-2', fullName: 'Nahuel Sosa', category: '82.5' },
  { registrationId: 'r-otro', fullName: 'Persona Sin Ronda', category: '75' },
]

describe('matchScheduleAthletes', () => {
  it('sólo da por seguro lo exacto; lo parcial y lo ambiguo van a revisión', () => {
    const { rounds } = parseScheduleSheet(sheet())
    const entries = matchScheduleAthletes(rounds, registrations)
    const byName = Object.fromEntries(entries.map((entry) => [entry.athlete.name, entry]))

    expect(byName['Lucía Sarmiento']).toMatchObject({
      status: MATCH_STATUS.SURE,
      registrationId: 'r-lucia',
    })
    expect(byName['QUIROGA AGOSTINA']).toMatchObject({ status: MATCH_STATUS.SURE })
    expect(byName['Martin De La Vega']).toMatchObject({
      status: MATCH_STATUS.REVIEW,
      registrationId: 'r-agus',
    })
    expect(byName.Nahuel).toMatchObject({ status: MATCH_STATUS.AMBIGUOUS, registrationId: null })
    expect(byName.Nahuel.candidates).toEqual(['r-nahuel-1', 'r-nahuel-2'])
    expect(byName['Juan Pérez']).toMatchObject({ status: MATCH_STATUS.UNMATCHED })
  })

  it('la misma inscripción elegida por dos filas deja de ser segura en las dos', () => {
    const rounds = [
      { code: '1.A', athletes: [{ key: 'a', name: 'Lucía Sarmiento' }] },
      { code: '2.A', athletes: [{ key: 'b', name: 'Lucia Sarmiento' }] },
    ]
    const entries = matchScheduleAthletes(rounds, registrations)
    expect(entries.map((entry) => entry.status)).toEqual([
      MATCH_STATUS.AMBIGUOUS,
      MATCH_STATUS.AMBIGUOUS,
    ])
    expect(entries.every((entry) => entry.registrationId === null)).toBe(true)
  })
})

describe('buildScheduleImportPlan', () => {
  const board = {
    platforms: [{ id: 'p1', name: 'Plataforma 1' }],
    days: [
      {
        dayIndex: 0,
        date: '2026-12-12',
        sessions: [{ id: 's-1a', name: 'Ronda 1.A', platform: '', startsAt: null, athletes: [] }],
      },
    ],
  }

  it('crea lo que falta, actualiza la ronda existente y ubica a cada atleta confirmado', () => {
    const { rounds } = parseScheduleSheet(sheet())
    const keyOf = (name) =>
      rounds.flatMap((round) => round.athletes).find((athlete) => athlete.name === name).key
    const assignments = new Map([
      [keyOf('Lucía Sarmiento'), 'r-lucia'],
      [keyOf('QUIROGA AGOSTINA'), 'r-agos'],
      [keyOf('Juan Pérez'), 'r-otro'],
    ])

    const plan = buildScheduleImportPlan({ rounds, assignments, board })

    // 09:00 en Buenos Aires (-03:00) es 12:00 UTC.
    expect(plan.sessionUpdates).toEqual([
      {
        dayIndex: 0,
        name: 'Ronda 1.A',
        platform: 'Plataforma 1',
        startsAt: '2026-12-12T12:00:00.000Z',
      },
    ])
    expect(plan.newSessions).toEqual([
      {
        dayIndex: 0,
        name: 'Ronda 2.A',
        platform: 'Plataforma 2',
        startsAt: '2026-12-12T17:00:00.000Z',
      },
    ])
    expect(plan.platformDraft).toEqual([
      { id: 'p1', name: 'Plataforma 1' },
      { name: 'Plataforma 2' },
    ])
    expect(plan.placements).toEqual([
      { registrationId: 'r-lucia', dayIndex: 0, sessionName: 'Ronda 1.A' },
      { registrationId: 'r-agos', dayIndex: 0, sessionName: 'Ronda 2.A' },
    ])
    // El evento no tiene día 2: esa ronda (y Juan) no se tocan, y se avisa.
    expect(plan.missingDays).toEqual([2])
  })

  it('el payload de tandas aplica el horario nuevo a la ronda existente sin perder su id', () => {
    const payload = sessionsPayloadFromBoard(board.days, {
      updates: [
        {
          dayIndex: 0,
          name: 'ronda 1.a',
          platform: 'Plataforma 1',
          platformId: 'p1',
          startsAt: 'X',
        },
      ],
    })
    expect(payload).toEqual([
      expect.objectContaining({
        id: 's-1a',
        name: 'Ronda 1.A',
        platform: 'Plataforma 1',
        platformId: 'p1',
        startsAt: 'X',
      }),
    ])
  })
})
