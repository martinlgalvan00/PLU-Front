import { describe, expect, it } from 'vitest'
import { assembleDoorRoster, loadDoorRoster } from '../server/modules/events/doorRoster.js'

const days = [
  { id: 'd1', day_index: 0, label: 'Día 1', date: '2026-12-12' },
  { id: 'd2', day_index: 1, label: 'Día 2', date: '2026-12-13' },
]
const sessions = [
  {
    id: 's1b',
    name: 'Ronda 2.A',
    platform: 'Plataforma 1',
    starts_at: '2026-12-12T12:00:00Z',
    sort_order: 2,
  },
  {
    id: 's1a',
    name: 'Ronda 1.A',
    platform: 'Plataforma 1',
    starts_at: '2026-12-12T12:00:00Z',
    sort_order: 1,
  },
  {
    id: 's2',
    name: 'Ronda 1.B',
    platform: 'Plataforma 2',
    starts_at: '2026-12-13T11:00:00Z',
    sort_order: 1,
  },
]
const athletes = [
  { id: 'a1', full_name: 'Zoe Paz', document_id: '40111222', birth_date: '1998-05-10' },
  {
    id: 'a2',
    full_name: 'Ana Ruiz',
    document_id: '30999888',
    birth_date: '1985-01-01',
    coach_self_coached: true,
  },
  { id: 'a3', full_name: 'Bruno Sosa', document_id: '41222333', coach_name: 'Leo Paz' },
  { id: 'a4', full_name: 'Carla Díaz', document_id: '42333444', coach_athlete_id: 'a2' },
]
const registrations = [
  { id: 'r1', athlete_id: 'a1', status: 'confirmada', event_day_id: 'd1', event_session_id: 's1b' },
  { id: 'r2', athlete_id: 'a2', status: 'confirmada', event_day_id: 'd2', event_session_id: 's2' },
  {
    id: 'r3',
    athlete_id: 'a3',
    status: 'pendiente_pago',
    event_day_id: null,
    event_session_id: null,
  },
  { id: 'r4', athlete_id: 'a4', status: 'confirmada', event_day_id: 'd1', event_session_id: 's1a' },
]

describe('assembleDoorRoster', () => {
  it('ordena por día, ronda y nombre, con los sin grilla al final', () => {
    const rows = assembleDoorRoster({ registrations, athletes, days, sessions })
    expect(rows.map((row) => row.fullName)).toEqual([
      'Carla Díaz',
      'Zoe Paz',
      'Ana Ruiz',
      'Bruno Sosa',
    ])
    expect(rows[0]).toMatchObject({
      documentId: '42333444',
      day: { index: 0, label: 'Día 1', date: '2026-12-12' },
      session: { name: 'Ronda 1.A', platform: 'Plataforma 1' },
    })
    expect(rows[3]).toMatchObject({ day: null, session: null, status: 'pendiente_pago' })
  })

  it('entrenador: validado en el pesaje, declarado (persona o texto) o "se entrena solo"', () => {
    const rows = assembleDoorRoster({
      registrations,
      athletes,
      days,
      sessions,
      coachLinks: [
        { registration_id: 'r1', coach_athlete_id: 'a2' },
        { registration_id: 'r1', coach_athlete_id: 'a2' },
      ],
      coachNames: new Map(athletes.map((athlete) => [athlete.id, athlete.full_name])),
    })
    const byName = Object.fromEntries(rows.map((row) => [row.fullName, row.coaches]))
    expect(byName['Zoe Paz']).toEqual({
      validated: ['Ana Ruiz'],
      declared: null,
      selfCoached: false,
    })
    expect(byName['Carla Díaz']).toMatchObject({ validated: [], declared: 'Ana Ruiz' })
    expect(byName['Bruno Sosa']).toMatchObject({ declared: 'Leo Paz' })
    expect(byName['Ana Ruiz']).toMatchObject({ selfCoached: true })
  })
})

/** Supabase mínimo: cada tabla responde sus filas; registra los filtros pedidos. */
function fakeClient(tables, { failCoachColumns = false } = {}) {
  const calls = []
  return {
    calls,
    from(table) {
      const state = { table, filters: [], columns: '' }
      const builder = {
        select(columns) {
          state.columns = columns
          return builder
        },
        eq(column, value) {
          state.filters.push(['eq', column, value])
          return builder
        },
        neq(column, value) {
          state.filters.push(['neq', column, value])
          return builder
        },
        order() {
          return builder
        },
        in(column, values) {
          state.filters.push(['in', column, values])
          return resolve()
        },
        range(from, to) {
          state.range = [from, to]
          return resolve()
        },
        then(onFulfilled, onRejected) {
          return resolve().then(onFulfilled, onRejected)
        },
        maybeSingle() {
          return resolve().then((result) => ({ ...result, data: result.data?.[0] ?? null }))
        },
      }
      function resolve() {
        calls.push(state)
        if (failCoachColumns && table === 'athletes' && state.columns.includes('coach_')) {
          return Promise.resolve({
            data: null,
            error: { code: '42703', message: 'column does not exist' },
          })
        }
        let rows = tables[table] ?? []
        // Columnas que no se pidieron no vuelven (como PostgREST).
        if (table === 'athletes' && !state.columns.includes('coach_')) {
          rows = rows.map(({ id, full_name, document_id, birth_date, sex }) => ({
            id,
            full_name,
            document_id,
            birth_date,
            sex,
          }))
        }
        const inFilter = state.filters.find(([kind]) => kind === 'in')
        if (inFilter) rows = rows.filter((row) => inFilter[2].includes(row.id))
        if (state.range) rows = rows.slice(state.range[0], state.range[1] + 1)
        return Promise.resolve({ data: rows, error: null })
      }
      return builder
    },
  }
}

describe('loadDoorRoster', () => {
  const tables = {
    events: [
      { id: 'e1', slug: 'pitbull', title: 'Pitbull Classic', starts_at: '2026-12-12T12:00:00Z' },
    ],
    event_registrations: registrations,
    event_days: days,
    event_sessions: sessions,
    event_registration_coaches: [{ registration_id: 'r2', coach_athlete_id: 'c9' }],
    athletes: [...athletes, { id: 'c9', full_name: 'Coach Externo' }],
  }

  it('arma el padrón con consultas en lote y busca aparte solo a los entrenadores que faltan', async () => {
    const client = fakeClient(tables)
    const result = await loadDoorRoster(client, 'pitbull')
    expect(result.eventId).toBe('e1')
    expect(result.rows).toHaveLength(4)
    expect(result.rows.find((row) => row.fullName === 'Ana Ruiz').coaches.validated).toEqual([
      'Coach Externo',
    ])
    const athleteCalls = client.calls.filter((call) => call.table === 'athletes')
    expect(athleteCalls).toHaveLength(2)
    expect(athleteCalls[1].filters[0][2]).toEqual(['c9'])
    const registrationCall = client.calls.find((call) => call.table === 'event_registrations')
    expect(registrationCall.filters).toContainEqual(['neq', 'status', 'cancelada'])
  })

  it('sin las columnas de entrenador sale igual, sin ese dato', async () => {
    const client = fakeClient(tables, { failCoachColumns: true })
    const result = await loadDoorRoster(client, 'pitbull')
    expect(result.rows).toHaveLength(4)
    expect(result.rows.find((row) => row.fullName === 'Bruno Sosa').coaches.declared).toBeNull()
  })

  it('evento inexistente: 404', async () => {
    await expect(loadDoorRoster(fakeClient({ events: [] }), 'nada')).rejects.toMatchObject({
      status: 404,
    })
  })

  it('pagina las inscripciones de a 1000', async () => {
    const many = Array.from({ length: 1500 }, (_, index) => ({
      id: `r${index}`,
      athlete_id: 'a1',
      status: 'confirmada',
    }))
    const client = fakeClient({ ...tables, event_registrations: many })
    const result = await loadDoorRoster(client, 'pitbull')
    expect(result.rows).toHaveLength(1500)
    const pages = client.calls.filter((call) => call.table === 'event_registrations')
    expect(pages.map((call) => call.range)).toEqual([
      [0, 999],
      [1000, 1999],
    ])
  })
})
