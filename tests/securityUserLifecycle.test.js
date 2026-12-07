import { describe, expect, it } from 'vitest'
import { classifySecurityUsers } from '../server/jobs/securityUserLifecycleJob.js'

const GRACE_MS = 24 * 60 * 60 * 1000
const NOW = new Date('2026-07-19T12:00:00.000Z')

function eventsMap(entries) {
  return new Map(entries.map(([id, endsAt]) => [id, { endsAt }]))
}

describe('classifySecurityUsers', () => {
  it('no toca cuentas de un evento en curso', () => {
    const users = [{ eventId: 'evt-live', status: 'active' }]
    const eventsById = eventsMap([['evt-live', '2026-07-20T00:00:00.000Z']]) // termina mañana
    const result = classifySecurityUsers({ users, eventsById, now: NOW, graceMs: GRACE_MS })
    expect(result).toEqual({ disableEventIds: [], purgeEventIds: [] })
  })

  it('desactiva pero no purga dentro de la gracia', () => {
    const users = [{ eventId: 'evt-just-ended', status: 'active' }]
    // La última jornada terminó a las 00:00 de Argentina.
    const eventsById = eventsMap([['evt-just-ended', '2026-07-18T23:00:00.000Z']])
    const result = classifySecurityUsers({ users, eventsById, now: NOW, graceMs: GRACE_MS })
    expect(result.disableEventIds).toEqual(['evt-just-ended'])
    expect(result.purgeEventIds).toEqual([])
  })

  it('usa la última jornada a medianoche de Argentina aunque ends_at sea anterior', () => {
    const users = [{ eventId: 'evt-last-day', status: 'active' }]
    const eventsById = new Map([['evt-last-day', {
      endsAt: '2026-07-18T23:00:00Z',
      eventDays: [{ date: '2026-07-19' }, { date: '2026-07-18' }, { date: null }],
    }]])
    const classifyAt = (time) => classifySecurityUsers({
      users, eventsById, graceMs: GRACE_MS, now: new Date(time),
    })
    expect(classifyAt('2026-07-20T02:59:59.999Z').disableEventIds).toEqual([])
    expect(classifyAt('2026-07-20T03:00:00.000Z').disableEventIds).toEqual(['evt-last-day'])
    expect(classifyAt('2026-07-21T03:00:00.000Z').purgeEventIds).toEqual(['evt-last-day'])
  })

  it('purga (y desactiva) pasada la gracia', () => {
    const users = [{ eventId: 'evt-old', status: 'disabled' }]
    // terminó hace 2 días -> gracia de 24 h cumplida
    const eventsById = eventsMap([['evt-old', '2026-07-17T12:00:00.000Z']])
    const result = classifySecurityUsers({ users, eventsById, now: NOW, graceMs: GRACE_MS })
    expect(result.disableEventIds).toEqual(['evt-old'])
    expect(result.purgeEventIds).toEqual(['evt-old'])
  })

  it('trata como huérfano al evento ausente del Map (borrado de Supabase)', () => {
    const users = [{ eventId: 'evt-gone', status: 'active' }]
    const result = classifySecurityUsers({
      users,
      eventsById: new Map(),
      now: NOW,
      graceMs: GRACE_MS,
    })
    expect(result.disableEventIds).toEqual(['evt-gone'])
    expect(result.purgeEventIds).toEqual(['evt-gone'])
  })

  it('ignora cuentas sin eventId', () => {
    const users = [{ eventId: null, status: 'active' }]
    const result = classifySecurityUsers({
      users,
      eventsById: new Map(),
      now: NOW,
      graceMs: GRACE_MS,
    })
    expect(result).toEqual({ disableEventIds: [], purgeEventIds: [] })
  })

  it('deduplica: varias cuentas del mismo evento producen un solo eventId', () => {
    const users = [
      { eventId: 'evt-old', status: 'active' },
      { eventId: 'evt-old', status: 'disabled' },
    ]
    const eventsById = eventsMap([['evt-old', '2026-07-17T12:00:00.000Z']])
    const result = classifySecurityUsers({ users, eventsById, now: NOW, graceMs: GRACE_MS })
    expect(result.disableEventIds).toEqual(['evt-old'])
    expect(result.purgeEventIds).toEqual(['evt-old'])
  })

  it('no clasifica eventos sin ends_at (fin desconocido)', () => {
    const users = [{ eventId: 'evt-nofin', status: 'active' }]
    const eventsById = eventsMap([['evt-nofin', null]])
    const result = classifySecurityUsers({ users, eventsById, now: NOW, graceMs: GRACE_MS })
    expect(result).toEqual({ disableEventIds: [], purgeEventIds: [] })
  })

  it('un evento con inicio pero sin fin ni jornadas tampoco se cierra tras el primer día', () => {
    const users = [{ eventId: 'evt-inicio', status: 'active' }]
    const eventsById = new Map([
      ['evt-inicio', { endsAt: null, startsAt: '2026-07-10T13:00:00.000Z', eventDays: [] }],
    ])
    const result = classifySecurityUsers({ users, eventsById, now: NOW, graceMs: GRACE_MS })
    expect(result).toEqual({ disableEventIds: [], purgeEventIds: [] })
  })
})
