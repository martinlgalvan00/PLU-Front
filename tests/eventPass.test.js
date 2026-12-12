import { describe, expect, it } from 'vitest'
import { describeEventPass, listEventPasses, resolveNextMeet } from '../src/lib/eventPass.js'

const NOW = new Date('2026-11-20T12:00:00Z')
const base = {
  id: 'r1',
  event: 'Pitbull Classic',
  eventSlug: 'pitbull-classic-2026',
  eventStartsAt: '2026-12-11T12:00:00Z',
  requiresMembership: false,
}

describe('describeEventPass', () => {
  it('confirmada sin exigir afiliación: lista para ingresar', () => {
    expect(describeEventPass({ ...base, status: 'confirmada' }, { now: NOW }).state).toBe('ready')
  })

  it('el evento pide afiliación y no está vigente: lo dice antes de llegar a la puerta', () => {
    const pass = describeEventPass(
      { ...base, status: 'confirmada', requiresMembership: true },
      { now: NOW, membershipCurrent: false },
    )
    expect(pass.state).toBe('needs_membership')
  })

  it('pago pendiente y observado tienen su propio estado', () => {
    expect(describeEventPass({ ...base, status: 'pendiente_pago' }, { now: NOW }).state).toBe(
      'payment_pending',
    )
    expect(describeEventPass({ ...base, status: 'observada' }, { now: NOW }).state).toBe('observed')
  })

  it('con ingreso registrado manda "ya ingresaste", aunque el evento haya pasado', () => {
    const pass = describeEventPass(
      { ...base, status: 'confirmada', checkedInAt: '2026-12-11T13:00:00Z' },
      { now: new Date('2027-01-10T00:00:00Z') },
    )
    expect(pass.state).toBe('checked_in')
  })

  it('una inscripción cancelada después de ingresar tampoco muestra "ya ingresaste"', () => {
    const cancelled = { ...base, status: 'cancelada', checkedInAt: '2026-12-11T13:00:00Z' }
    expect(describeEventPass(cancelled, { now: NOW })).toBeNull()
    expect(describeEventPass({ ...cancelled, status: 'reembolsada' }, { now: NOW })).toBeNull()
  })

  it('canceladas y eventos terminados no generan pase', () => {
    expect(describeEventPass({ ...base, status: 'cancelada' }, { now: NOW })).toBeNull()
    expect(
      describeEventPass(
        { ...base, status: 'confirmada' },
        { now: new Date('2027-01-10T00:00:00Z') },
      ),
    ).toBeNull()
  })
})

describe('listEventPasses', () => {
  it('ordena por fecha del evento y deja los ya usados al final', () => {
    const passes = listEventPasses(
      [
        { ...base, id: 'b', eventStartsAt: '2027-03-06T12:00:00Z', status: 'pendiente_pago' },
        { ...base, id: 'a', status: 'confirmada' },
        { ...base, id: 'c', status: 'cancelada' },
        {
          ...base,
          id: 'u',
          eventStartsAt: '2026-09-01T12:00:00Z',
          status: 'confirmada',
          checkedInAt: '2026-09-01T13:00:00Z',
        },
      ],
      { now: NOW },
    )
    expect(passes.map((pass) => pass.registration.id)).toEqual(['a', 'b', 'u'])
  })
})

describe('resolveNextMeet', () => {
  it('el pase vigente más cercano, con los días que faltan', () => {
    const meet = resolveNextMeet(
      [
        { ...base, id: 'r2', event: 'Copa Sur', eventSlug: 'copa-sur', eventStartsAt: '2027-02-10T12:00:00Z', status: 'confirmada' },
        { ...base, status: 'pendiente_pago' },
      ],
      { now: NOW },
    )
    expect(meet).toMatchObject({ title: 'Pitbull Classic', days: 21, state: 'payment_pending' })
  })

  it('sin fecha en la inscripción usa la del evento del catálogo', () => {
    const meet = resolveNextMeet([{ ...base, eventStartsAt: null, status: 'confirmada' }], {
      events: [{ slug: 'pitbull-classic-2026', title: 'Pitbull Classic', dateISO: '2026-11-22' }],
      now: NOW,
    })
    expect(meet?.days).toBe(2)
  })

  it('con cronograma cuenta hasta SU día, no el primer día del evento', () => {
    // Pitbull: arranca el sábado 12 y termina el domingo 13; compite el domingo.
    const sunday = {
      ...base,
      eventStartsAt: '2026-12-12T12:00:00Z',
      eventEndsAt: '2026-12-13T23:00:00Z',
      status: 'confirmada',
      schedule: { dayDate: '2026-12-13', startsAt: '2026-12-13T16:00:00Z' },
    }
    const meet = resolveNextMeet([sunday], { now: new Date('2026-12-11T23:00:00-03:00') })
    expect(meet).toMatchObject({ startsAt: '2026-12-13T16:00:00Z', days: 2 })
    // El sábado (primer día del evento) todavía le falta uno, no es «hoy».
    expect(resolveNextMeet([sunday], { now: new Date('2026-12-12T10:00:00-03:00') })?.days).toBe(1)
    // Sólo el día, sin hora de la tanda: también.
    const dayOnly = { ...sunday, schedule: { dayDate: '2026-12-13', startsAt: null } }
    expect(resolveNextMeet([dayOnly], { now: new Date('2026-12-12T10:00:00-03:00') })?.days).toBe(1)
  })

  it('sin fecha confirmada no inventa una cuenta regresiva', () => {
    expect(resolveNextMeet([{ ...base, eventStartsAt: null, status: 'confirmada' }], { now: NOW })).toBeNull()
  })

  it('torneo en curso: es hoy; ya usado o cancelado: no cuenta', () => {
    const live = resolveNextMeet([{ ...base, status: 'confirmada' }], {
      now: new Date('2026-12-11T18:00:00Z'),
    })
    expect(live?.days).toBe(0)
    expect(
      resolveNextMeet(
        [
          { ...base, status: 'confirmada', checkedInAt: '2026-12-11T13:00:00Z' },
          { ...base, id: 'r3', status: 'cancelada' },
        ],
        { now: NOW },
      ),
    ).toBeNull()
  })
})
