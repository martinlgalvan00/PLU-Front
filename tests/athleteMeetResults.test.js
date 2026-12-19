import { describe, expect, it } from 'vitest'
import {
  findOwnResultRow,
  listAthleteMeetResults,
} from '../server/services/athleteMeetResults.js'

/** Base falsa: lo justo para los filtros que usa el servicio. */
function fakeClient(tables) {
  return {
    from(table) {
      const filters = []
      let range = null
      let single = false
      const builder = {
        select: () => builder,
        order: () => builder,
        eq(column, value) {
          filters.push((row) => row[column] === value)
          return builder
        },
        in(column, values) {
          filters.push((row) => values.includes(row[column]))
          return builder
        },
        range(from, to) {
          range = [from, to]
          return builder
        },
        maybeSingle() {
          single = true
          return builder
        },
        then(resolve) {
          let rows = (tables[table] ?? []).filter((row) => filters.every((keep) => keep(row)))
          if (range) rows = rows.slice(range[0], range[1] + 1)
          resolve({ data: single ? (rows[0] ?? null) : rows, error: null })
        },
      }
      return builder
    },
  }
}

function sheetRow(eventId, athleteName, extra = {}) {
  return {
    event_id: eventId,
    athlete_name: athleteName,
    division: 'Open',
    category: '-63',
    place: 2,
    best_squat_kg: 140,
    best_bench_kg: 80,
    best_deadlift_kg: 170,
    total_kg: 390,
    ...extra,
  }
}

describe('findOwnResultRow', () => {
  const rows = [
    { athleteName: 'Pérez Juan' },
    { athleteName: 'María Gómez' },
    { athleteName: 'Ana López' },
    { athleteName: 'Ana  Lopez' },
  ]

  it('empareja el mismo nombre en cualquier orden, sin tildes', () => {
    expect(findOwnResultRow(rows, 'Juan Pérez')).toBe(rows[0])
  })

  it('acepta un nombre de planilla contenido en el completo', () => {
    expect(findOwnResultRow(rows, 'María Laura Gómez')).toBe(rows[1])
  })

  it('con dos filas posibles no adivina', () => {
    expect(findOwnResultRow(rows, 'Ana López')).toBeNull()
  })

  it('sin coincidencia, nada; un solo nombre no alcanza para contener', () => {
    expect(findOwnResultRow(rows, 'Pedro Ruiz')).toBeNull()
    expect(findOwnResultRow([{ athleteName: 'Gómez' }], 'María Gómez')).toBeNull()
  })
})

describe('listAthleteMeetResults', () => {
  const NOW = new Date('2026-12-20T12:00:00-03:00')
  const events = {
    pitbull: { id: 'ev-1', slug: 'pitbull-classic-2026', title: 'Pitbull Classic', starts_at: '2026-12-12T09:00:00-03:00', ends_at: '2026-12-13T20:00:00-03:00', published: true },
    hidden: { id: 'ev-2', slug: 'oculto', title: 'Oculto', starts_at: '2026-11-01T09:00:00-03:00', published: false },
    future: { id: 'ev-3', slug: 'futuro', title: 'Futuro', starts_at: '2027-03-01T09:00:00-03:00', published: true },
    other: { id: 'ev-4', slug: 'ajeno', title: 'Torneo ajeno', starts_at: '2026-10-01T09:00:00-03:00', published: true },
  }
  const tables = {
    athletes: [{ id: 'ath-1', full_name: 'Juan Ignacio Pérez' }],
    event_registrations: [
      { athlete_id: 'ath-1', status: 'confirmada', event_id: 'ev-1', event: events.pitbull },
      { athlete_id: 'ath-1', status: 'confirmada', event_id: 'ev-2', event: events.hidden },
      { athlete_id: 'ath-1', status: 'pagada', event_id: 'ev-3', event: events.future },
      { athlete_id: 'ath-1', status: 'cancelada', event_id: 'ev-4', event: events.other },
    ],
    event_meet_results: [
      sheetRow('ev-1', 'Juan Pérez'),
      sheetRow('ev-1', 'Otro Atleta', { place: 1, total_kg: 500 }),
      sheetRow('ev-2', 'Juan Pérez'),
      sheetRow('ev-4', 'Juan Pérez'),
    ],
    event_meet_sheets: [
      { event_id: 'ev-1', status: 'published', row_count: 2 },
      { event_id: 'ev-2', status: 'published', row_count: 1 },
      { event_id: 'ev-4', status: 'published', row_count: 1 },
    ],
  }

  it('sólo torneos publicados y ya hechos donde estuvo inscripto, con su fila', async () => {
    const results = await listAthleteMeetResults(fakeClient(tables), 'ath-1', { now: NOW })
    expect(results).toEqual([
      expect.objectContaining({
        eventSlug: 'pitbull-classic-2026',
        eventTitle: 'Pitbull Classic',
        place: 2,
        division: 'Open',
        category: '-63',
        bestSquatKg: 140,
        bestBenchKg: 80,
        bestDeadliftKg: 170,
        totalKg: 390,
        official: true,
        dots: null,
      }),
    ])
  })

  it('sin ficha del atleta devuelve vacío', async () => {
    expect(await listAthleteMeetResults(fakeClient(tables), 'nadie', { now: NOW })).toEqual([])
  })

  it('no muestra una planilla en borrador', async () => {
    const draft = {
      ...tables,
      event_meet_sheets: [{ event_id: 'ev-1', status: 'draft', row_count: 2 }],
    }
    expect(await listAthleteMeetResults(fakeClient(draft), 'ath-1', { now: NOW })).toEqual([])
  })
})
