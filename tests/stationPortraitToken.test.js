import { describe, expect, it } from 'vitest'
import {
  createStationPortraitToken,
  verifyStationPortraitToken,
} from '../server/services/stationPortraitToken.js'
import { createStaffEmailChangeToken } from '../server/services/staffEmailChangeToken.js'
import { normalizeStationScan, stationPortraitUrl } from '../src/services/securityStation.js'

const secret = 'secreto-de-prueba'
const claim = { userId: 'puerta-1', eventSlug: 'torneo-a', registrationId: 'reg-1' }

describe('enlace firmado de la foto del puesto', () => {
  it('vale dos minutos para la cuenta y el evento que lo pidieron', () => {
    const now = Date.parse('2026-12-05T12:00:00Z')
    const token = createStationPortraitToken({ ...claim, now, secret })
    expect(verifyStationPortraitToken(token, { secret, now: now + 60_000 })).toEqual({
      uid: 'puerta-1',
      evt: 'torneo-a',
      rid: 'reg-1',
    })
    expect(verifyStationPortraitToken(token, { secret, now: now + 121_000 })).toBeNull()
    expect(verifyStationPortraitToken(token, { secret: 'otro', now })).toBeNull()
  })

  it('no acepta un token firmado para otra cosa con el mismo secreto', () => {
    const other = createStaffEmailChangeToken({
      userId: 'puerta-1',
      previousEmail: 'a@plu.test',
      email: 'b@plu.test',
      secret,
    })
    expect(verifyStationPortraitToken(other, { secret })).toBeNull()
  })
})

describe('normalizeStationScan', () => {
  it('arma la persona y la URL de la foto, y descarta motivos desconocidos', () => {
    expect(
      normalizeStationScan({
        outcome: 'checked_in',
        person: {
          kind: 'athlete',
          name: ' Atleta ',
          detail: 'Raw · Open',
          warmup: { allowed: true, reason: 'inventado' },
          portrait: 'abc.def',
        },
      }),
    ).toEqual({
      outcome: 'checked_in',
      person: {
        kind: 'athlete',
        name: 'Atleta',
        credential: null,
        detail: 'Raw · Open',
        warmup: null,
        schedule: null,
        coaching: [],
        coachingMore: 0,
        portraitUrl: stationPortraitUrl('abc.def'),
      },
      previous: null,
    })
  })

  it('cuándo compite: día, tanda y horarios; sin día no se inventa nada', () => {
    const schedule = {
      day: 'Día 1',
      date: '2026-12-12',
      session: 'Ronda 4.A',
      platform: 'Plataforma 1',
      startsAt: '2026-12-12T14:00:00-03:00',
      weighInAt: null,
    }
    expect(
      normalizeStationScan({ outcome: 'checked_in', person: { kind: 'athlete', schedule } }).person
        .schedule,
    ).toEqual(schedule)
    expect(
      normalizeStationScan({
        outcome: 'checked_in',
        person: { kind: 'athlete', schedule: { session: 'Ronda 4.A', date: '12/12' } },
      }).person.schedule,
    ).toBeNull()
  })

  it('un servidor viejo responde sólo el veredicto', () => {
    expect(normalizeStationScan({ outcome: 'not_found' })).toEqual({
      outcome: 'not_found',
      person: null,
      previous: null,
    })
  })
})
