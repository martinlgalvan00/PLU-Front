import { afterEach, describe, expect, it } from 'vitest'
import {
  fetchOpenPowerliftingEntries,
  isOpenPowerliftingMeetId,
  listArgentinaPluMeets,
  parseOpenPowerliftingMeetCsv,
  resetOpenPowerliftingMeetCache,
  suggestOpenPowerliftingMeet,
} from '../server/services/openPowerliftingMeets.js'

afterEach(() => {
  resetOpenPowerliftingMeetCache()
})

describe('meets PLU de OpenPowerlifting', () => {
  it('acepta solo el id numérico del meet', () => {
    expect(isOpenPowerliftingMeetId('2452')).toBe(true)
    expect(isOpenPowerliftingMeetId('../secret')).toBe(false)
    expect(isOpenPowerliftingMeetId('2025-04-13/ghost')).toBe(false)
  })

  it('se queda con los meets PLU hechos en Argentina', () => {
    expect(
      parseOpenPowerliftingMeetCsv(
        'Federation,Date,MeetCountry,MeetState,MeetTown,MeetName\nPLU,2025-04-13,Argentina,,CABA,Ghost Clash 4\n',
        '2508',
      ),
    ).toEqual({
      meetId: '2508',
      date: '2025-04-13',
      name: 'Ghost Clash 4',
      town: 'CABA',
      country: 'Argentina',
    })
    expect(
      parseOpenPowerliftingMeetCsv(
        'Federation,Date,MeetCountry,MeetState,MeetTown,MeetName\nPLU,2024-12-07,USA,SC,North Charleston,A Very Merry Liftmas 5\n',
        '2452',
      ),
    ).toBeNull()
  })

  it('sugiere el meet solo cuando la fecha del evento coincide con uno solo', () => {
    const meets = [
      { meetId: '2508', date: '2025-04-13' },
      { meetId: '2509', date: '2025-04-13' },
      { meetId: '2510', date: '2025-06-01' },
    ]
    expect(suggestOpenPowerliftingMeet(meets, '2025-06-01T12:00:00.000Z')).toBe('2510')
    expect(suggestOpenPowerliftingMeet(meets, '2025-04-13T12:00:00.000Z')).toBeNull()
  })

  it('arma el índice una vez y no vuelve a pedir el listado', async () => {
    const calls = []
    const fetchImpl = async (url) => {
      const href = String(url)
      calls.push(href)
      if (href.includes('/repository/tree')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify([{ type: 'tree', name: '2508' }, { type: 'tree', name: '2452' }]),
        }
      }
      if (href.endsWith('/2508/meet.csv')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            'Federation,Date,MeetCountry,MeetState,MeetTown,MeetName\nPLU,2025-04-13,Argentina,,CABA,Ghost Clash 4\n',
        }
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          'Federation,Date,MeetCountry,MeetState,MeetTown,MeetName\nPLU,2024-12-07,USA,SC,North Charleston,Liftmas\n',
      }
    }

    const first = await listArgentinaPluMeets({ fetchImpl, now: 1 })
    const second = await listArgentinaPluMeets({ fetchImpl, now: 2 })
    expect(first).toHaveLength(1)
    expect(first[0].meetId).toBe('2508')
    expect(second).toBe(first)
    expect(calls.filter((href) => href.includes('/repository/tree'))).toHaveLength(1)
  })

  it('rechaza un id que no es de meet antes de salir a la red', async () => {
    await expect(fetchOpenPowerliftingEntries('../etc/passwd')).rejects.toMatchObject({ status: 400 })
  })
})
