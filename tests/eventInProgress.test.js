import { describe, expect, it } from 'vitest'
import { isEventInProgress } from '../src/lib/eventInProgress.js'

const event = {
  status: 'cerrado',
  startsAt: '2030-03-09T09:00:00-03:00',
  endsAt: '2030-03-10T20:00:00-03:00',
}

describe('isEventInProgress', () => {
  it('es true entre el inicio y el fin', () => {
    expect(isEventInProgress(event, new Date('2030-03-09T09:00:00-03:00'))).toBe(true)
    expect(isEventInProgress(event, new Date('2030-03-10T12:30:00-03:00'))).toBe(true)
  })

  it('es false antes del inicio y desde el fin', () => {
    expect(isEventInProgress(event, new Date('2030-03-09T08:59:00-03:00'))).toBe(false)
    expect(isEventInProgress(event, new Date('2030-03-10T20:00:00-03:00'))).toBe(false)
  })

  it('un evento finalizado no está en vivo, aunque la fecha diga que sí', () => {
    const now = new Date('2030-03-10T12:00:00-03:00')
    expect(isEventInProgress({ ...event, status: 'finalizado' }, now)).toBe(false)
    expect(
      isEventInProgress({ ...event, status: 'cerrado', storedStatus: 'finalizado' }, now),
    ).toBe(false)
  })

  it('lee también las columnas de la base', () => {
    const row = { status: 'cerrado', starts_at: event.startsAt, ends_at: event.endsAt }
    expect(isEventInProgress(row, new Date('2030-03-10T12:00:00-03:00'))).toBe(true)
  })

  it('sin las dos fechas no adivina', () => {
    const now = new Date('2030-03-09T12:00:00-03:00')
    expect(isEventInProgress({ ...event, endsAt: null }, now)).toBe(false)
    expect(isEventInProgress({ ...event, startsAt: 'no-es-fecha' }, now)).toBe(false)
    expect(isEventInProgress({ ...event, endsAt: event.startsAt }, now)).toBe(false)
    expect(isEventInProgress(null, now)).toBe(false)
  })
})
