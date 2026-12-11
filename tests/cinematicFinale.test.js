import { describe, expect, it } from 'vitest'
import {
  finaleActTimes,
  finaleDateLines,
  finaleDates,
} from '../src/services/storyDesigns/cinematicFinale.js'
import { cinematicTimeline } from '../src/services/storyDesigns/cinematicTimeline.js'

// Tolerancia de punto flotante para los bordes (golpe y tramo quieto).
const EPS = 1e-9
// Lo que tiene que quedar quieto antes del último cuadro (s).
const STILL = 0.6

// Los tramos reales del cierre: cada duración, con y sin atleta y cuenta.
const VARIANTS = [
  ['completo', {}],
  ['sin atleta', { athlete: false }],
  ['sin cuenta', { count: false }],
  ['sin atleta ni cuenta', { athlete: false, count: false }],
]
// Con el guion ninguno es compacto: solo un marcador que adelanta mucho el
// golpe del cierre de 15 s deja su anticipación por debajo de 1,4 s (en 20 s
// el cierre no puede estirarse tanto y el marcador no llega).
const SPANS = [
  ...[15, 20].flatMap((duration) =>
    VARIANTS.map(([label, options]) => ({
      name: `${duration} s, ${label}`,
      squeezed: false,
      span: cinematicTimeline(duration, options).acts.finale,
    })),
  ),
  {
    name: '15 s, golpe marcado temprano',
    squeezed: true,
    span: cinematicTimeline(15, { markers: { finale: 6 } }).acts.finale,
  },
]

/** Lo que pasa antes del golpe: [canal, comienzo, fin]. */
function beforeImpact(times) {
  const { word1, word2, dots, shine, travel, line, first, ghost, dust } = times
  const windows = [
    ['word1', word1.start, word1.start + word1.duration],
    ['word2', word2.start, word2.start + word2.duration],
    // Los tres puntos, uno detrás del otro.
    ['dots', dots.start, dots.start + 2 * dots.step + dots.duration],
    ['travel', travel.start, travel.start + travel.duration],
    ['line (se abre)', line.start, line.open],
    ['first', first.start, first.start + first.duration],
    ['dust (entra)', dust.start, dust.start],
  ]
  if (shine) windows.push(['shine', shine.start, shine.start + shine.duration])
  if (ghost) windows.push(['ghost (entra)', ghost.start, ghost.start])
  return windows
}

/** Lo que pasa después del golpe: [canal, comienzo, fin]. */
function afterImpact(times) {
  // CLASSIC (`last`) es el golpe primario: se revela desde el golpe.
  const physics = ['last', 'punch', 'shock', 'chroma', 'pulse', 'flare']
  const choreography = ['rule', 'day1', 'dash', 'day2', 'month']
  const windows = [...physics, ...choreography].map((name) => [
    name,
    times[name].start,
    times[name].start + times[name].duration,
  ])
  const { logos, sweep, line, dust, ghost } = times
  // Con dos escudos, el segundo entra un escalón después.
  windows.push(['logos', logos.start, logos.start + logos.stagger + logos.duration])
  if (sweep) windows.push(['sweep', sweep.start, sweep.start + sweep.duration])
  windows.push(['line (se va)', line.out, line.out])
  // El polvo puede quedar suspendido hasta el final (sin `end`): es ambiente,
  // como las motas del motor. Si tiene salida, va antes del tramo quieto.
  if (Number.isFinite(dust.end)) windows.push(['dust (sale)', dust.end, dust.end])
  if (ghost) windows.push(['ghost (sale)', ghost.end, ghost.end])
  return windows
}

describe('Acto IV: tiempos del cierre', () => {
  for (const { name, squeezed, span } of SPANS) {
    it(`${name}: lo de antes del golpe cae entre el comienzo del acto y el golpe`, () => {
      const times = finaleActTimes(span)
      expect(times).toMatchObject({ start: span.start, impact: span.impact, end: span.end })
      // Todos los que se salen, con su segundo, no solo el primero.
      const outside = beforeImpact(times)
        .filter(([, start, end]) => start < span.start - EPS || end > span.impact + EPS)
        .map(([channel, start, end]) => `${channel}: ${start.toFixed(3)}–${end.toFixed(3)}`)
      expect(outside).toEqual([])
    })

    it(`${name}: CLASSIC se revela en el golpe primario (100–180 ms desde el golpe)`, () => {
      const { last } = finaleActTimes(span)
      expect(last.start).toBeCloseTo(span.impact, 10)
      expect(last.duration).toBeGreaterThanOrEqual(0.1)
      expect(last.duration).toBeLessThanOrEqual(0.18)
    })

    it(`${name}: el secundario no arranca en el mismo cuadro que el golpe`, () => {
      const times = finaleActTimes(span)
      for (const name of ['chroma', 'shock', 'pulse']) {
        expect(times[name].start - span.impact, name).toBeGreaterThanOrEqual(0.09)
      }
    })

    it(`${name}: lo de después del golpe termina 0,6 s antes del último cuadro`, () => {
      const times = finaleActTimes(span)
      const outside = afterImpact(times)
        .filter(([, start, end]) => start < span.impact - EPS || end > span.end - STILL + EPS)
        .map(([channel, start, end]) => `${channel}: ${start.toFixed(3)}–${end.toFixed(3)}`)
      expect(outside, `tramo quieto desde ${(span.end - STILL).toFixed(3)}`).toEqual([])
    })

    it(`${name}: compacto solo con menos de 1,4 s antes del golpe`, () => {
      const times = finaleActTimes(span)
      expect(times.compact).toBe(span.impact - span.start < 1.4)
      // Con el guion, solo el golpe marcado temprano es compacto.
      expect(times.compact).toBe(squeezed)
      // En compacto no hay luz sobre COMPITO ni título fantasma.
      if (times.compact) {
        expect(times.shine).toBeNull()
        expect(times.ghost).toBeNull()
      } else {
        expect(times.shine).not.toBeNull()
        expect(times.ghost).not.toBeNull()
      }
    })
  }
})

describe('Acto IV: la fecha del afiche', () => {
  it('mismo mes: los dos días y el mes con su conector', () => {
    expect(
      finaleDateLines(
        { startsAt: '2026-12-12T12:00:00Z', endsAt: '2026-12-13T22:00:00Z' },
        'es-AR',
      ),
    ).toEqual({ days: ['12', '13'], month: 'DE DICIEMBRE' })
  })

  it('un solo día: sin fin, o con fin el mismo día', () => {
    expect(finaleDateLines({ startsAt: '2026-12-12' }, 'es-AR')).toEqual({
      days: ['12'],
      month: 'DE DICIEMBRE',
    })
    expect(
      finaleDateLines(
        { startsAt: '2026-12-12T12:00:00Z', endsAt: '2026-12-12T22:00:00Z' },
        'es-AR',
      ),
    ).toEqual({ days: ['12'], month: 'DE DICIEMBRE' })
  })

  it('meses distintos: cada día con su mes abreviado y sin línea de mes', () => {
    expect(finaleDateLines({ startsAt: '2026-11-28', endsAt: '2026-12-02' }, 'es-AR')).toEqual({
      days: ['28 NOV', '2 DIC'],
      month: '',
    })
  })

  it('meses distintos en inglés', () => {
    expect(finaleDateLines({ startsAt: '2026-11-28', endsAt: '2026-12-02' }, 'en-US')).toEqual({
      days: ['28 NOV', '2 DEC'],
      month: '',
    })
  })

  it('años distintos: también es un cambio de mes', () => {
    expect(finaleDateLines({ startsAt: '2026-12-30', endsAt: '2027-01-02' }, 'es-AR')).toEqual({
      days: ['30 DIC', '2 ENE'],
      month: '',
    })
  })

  it('años distintos en inglés', () => {
    expect(finaleDateLines({ startsAt: '2026-12-30', endsAt: '2027-01-02' }, 'en-US')).toEqual({
      days: ['30 DEC', '2 JAN'],
      month: '',
    })
  })

  it('en inglés el mes va solo, y con año al final', () => {
    const dates = { startsAt: '2026-12-12T12:00:00Z', endsAt: '2026-12-13T22:00:00Z' }
    expect(finaleDateLines(dates, 'en-US')).toEqual({ days: ['12', '13'], month: 'DECEMBER' })
    expect(finaleDateLines(dates, 'en-US', { year: true })).toEqual({
      days: ['12', '13'],
      month: 'DECEMBER 2026',
    })
  })

  it('con año en castellano: el conector del idioma también antes del año', () => {
    expect(
      finaleDateLines(
        { startsAt: '2026-12-12T12:00:00Z', endsAt: '2026-12-13T22:00:00Z' },
        'es-AR',
        { year: true },
      ),
    ).toEqual({ days: ['12', '13'], month: 'DE DICIEMBRE DE 2026' })
  })

  it('sin fechas cargadas cae al texto del evento', () => {
    // El mes pegado al último día sale a su línea, como con fechas cargadas.
    expect(finaleDateLines({ dateLine: '12–13 dic 2026' }, 'es-AR')).toEqual({
      days: ['12', '13'],
      month: 'DE DICIEMBRE',
    })
    expect(finaleDateLines({ dateLine: '12–13 dic 2026' }, 'es-AR', { year: true })).toEqual({
      days: ['12', '13'],
      month: 'DE DICIEMBRE DE 2026',
    })
    expect(finaleDateLines({ dateLine: '12 Dec 2026' }, 'en-US')).toEqual({
      days: ['12'],
      month: 'DECEMBER',
    })
    expect(finaleDateLines({ dateLine: '28 nov – 2 dic 2026' }, 'es-AR')).toEqual({
      days: ['28 NOV', '2 DIC'],
      month: '',
    })
  })

  it('sin nada no inventa: null', () => {
    expect(finaleDateLines()).toBeNull()
    expect(finaleDateLines({ startsAt: null, endsAt: null, dateLine: '' }, 'es-AR')).toBeNull()
  })

  it('el día es el de Buenos Aires aunque en UTC ya sea el siguiente', () => {
    // 02:00 UTC del 13 son las 23:00 del 12 en Buenos Aires.
    expect(finaleDateLines({ startsAt: '2026-12-13T02:00:00Z' }, 'es-AR')).toEqual({
      days: ['12'],
      month: 'DE DICIEMBRE',
    })
    expect(
      finaleDateLines(
        { startsAt: '2026-12-13T02:00:00Z', endsAt: '2026-12-14T02:00:00Z' },
        'es-AR',
      ),
    ).toEqual({ days: ['12', '13'], month: 'DE DICIEMBRE' })
  })
})

describe('Acto IV: con día asignado, el afiche dice SU día', () => {
  const texts = {
    dateLine: '12–13 dic 2026',
    dates: {
      startsAt: '2026-12-12T09:00:00-03:00',
      endsAt: '2026-12-13T20:00:00-03:00',
      day: null,
    },
  }

  it('sin día asignado: los dos días del torneo', () => {
    expect(finaleDateLines(finaleDates(texts), 'es-AR')).toEqual({
      days: ['12', '13'],
      month: 'DE DICIEMBRE',
    })
  })

  it('el que compite el domingo ve solo el 13', () => {
    const domingo = { ...texts, dates: { ...texts.dates, day: '2026-12-13' } }
    expect(finaleDateLines(finaleDates(domingo), 'es-AR')).toEqual({
      days: ['13'],
      month: 'DE DICIEMBRE',
    })
  })

  it('el que compite el sábado ve solo el 12', () => {
    const sabado = { ...texts, dates: { ...texts.dates, day: '2026-12-12' } }
    expect(finaleDateLines(finaleDates(sabado), 'es-AR')?.days).toEqual(['12'])
  })
})
