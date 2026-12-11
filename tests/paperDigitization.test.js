import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { HttpError } from '../server/lib/errors.js'
import {
  paperClientId,
  paperDayTiming,
  paperMarkTiming,
  parsePaperRef,
} from '../server/modules/checkin/paperDigitization.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const EVENT_SLUG = 'pitbull-classic-2026'
const LIST = 'LST-PITBULL-CLASSIC-AM-v2'

afterEach(() => {
  vi.useRealTimers()
})

describe('parsePaperRef', () => {
  it('reconoce entradas e inscripciones y normaliza mayúsculas y espacios', () => {
    expect(parsePaperRef(' tck-00012 ')).toEqual({ kind: 'ticket', ref: 'TCK-00012', ticketCode: 'TCK-00012' })
    expect(parsePaperRef('ins-1a2b3c4d')).toEqual({
      kind: 'registration',
      ref: 'INS-1A2B3C4D',
      prefix: '1a2b3c4d',
    })
  })

  it('rechaza lo que no es una referencia de planilla', () => {
    expect(parsePaperRef('')).toBeNull()
    expect(parsePaperRef('A')).toBeNull()
    expect(parsePaperRef('TCK 00012; drop')).toBeNull()
  })
})

describe('paperMarkTiming: solo lo marcado hoy (hora argentina) es un ingreso', () => {
  const now = new Date('2026-12-12T23:30:00-03:00')

  it('hoy, otra jornada, futuro e inválido', () => {
    expect(paperMarkTiming('2026-12-12T09:15:00-03:00', now)).toBe('today')
    // 02:00 UTC del 13 sigue siendo el 12 en Argentina.
    expect(paperMarkTiming('2026-12-13T02:00:00Z', now)).toBe('today')
    expect(paperMarkTiming('2026-12-11T20:00:00-03:00', now)).toBe('other_day')
    expect(paperMarkTiming('2026-12-12T23:50:00-03:00', now)).toBe('future')
    expect(paperMarkTiming('no-es-hora', now)).toBe('invalid')
  })
})

describe('paperDayTiming: la X sin hora sólo sabe el día', () => {
  const now = new Date('2026-12-12T23:30:00-03:00')

  it('hoy, otra jornada, futuro e inválido', () => {
    expect(paperDayTiming('2026-12-12', now)).toBe('today')
    expect(paperDayTiming('2026-12-11', now)).toBe('other_day')
    expect(paperDayTiming('2026-12-13', now)).toBe('future')
    expect(paperDayTiming('12/12', now)).toBe('invalid')
  })
})

describe('paperClientId', () => {
  it('es estable por planilla y fila, y distinto entre filas', () => {
    const id = paperClientId(LIST, 'TCK-00012')
    expect(id).toBe(paperClientId(LIST, 'TCK-00012'))
    expect(id).not.toBe(paperClientId(LIST, 'TCK-00013'))
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

/** Supabase de mentira: responde por tabla y junta lo que se quiso escribir. */
function fakeSupabase({ tickets = [], checkIns = [] } = {}) {
  const upserts = []
  function query(table) {
    const rows = table === 'tickets' ? tickets : table === 'check_ins' ? checkIns : []
    const filters = []
    const chain = {
      select: () => chain,
      eq: (column, value) => {
        filters.push([column, value])
        return chain
      },
      gte: () => chain,
      lte: () => chain,
      not: () => chain,
      like: () => chain,
      order: () => chain,
      limit: async () => ({
        data: rows.filter((row) => filters.every(([column, value]) => !(column in row) || row[column] === value)),
        error: null,
      }),
      upsert: (values) => {
        upserts.push({ table, values })
        return { select: async () => ({ data: values, error: null }) }
      },
    }
    return chain
  }
  return { client: { from: query }, upserts }
}

function coordinator() {
  return {
    user: {
      id: 'coord-1',
      email: 'coord@plu.test',
      name: 'Coordinación',
      eventScoped: true,
      eventAccess: [{ eventId: EVENT_ID, eventSlug: EVENT_SLUG }],
      permissions: ['admin.checkin.execute', 'admin.checkin.audit'],
    },
  }
}

function buildApp({ supabaseAdmin, ticketRepository } = {}) {
  return createApp({
    prisma: {},
    supabaseAdmin,
    ticketRepository: {
      resolveEventIdBySlug: async (slug) => (slug === EVENT_SLUG ? EVENT_ID : null),
      ...ticketRepository,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

function post(server, body) {
  return fetch(`${server.url}/api/tickets/checkin/paper`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5173',
      'X-PLU-Request': 'browser',
    },
    body: JSON.stringify(body),
  })
}

describe('POST /api/tickets/checkin/paper', () => {
  const today = () => new Date(Date.now() - 60_000).toISOString()

  it('registra con la misma RPC de ingreso y deja rastro de papel sin datos personales', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client, upserts } = fakeSupabase({
      tickets: [{ id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00012' }],
    })
    const checkIn = vi.fn(async () => ({ ticket: { id: 't-1' }, checkIn: { id: 'in-1' } }))
    const setPaperCheckInTime = vi.fn(async () => true)
    const server = listen(
      buildApp({ supabaseAdmin: client, ticketRepository: { checkIn, setPaperCheckInTime } }),
    )
    try {
      const markedAt = today()
      const response = await post(server, {
        eventSlug: EVENT_SLUG,
        listReference: LIST,
        entries: [{ ref: 'tck-00012', markedAt, operator: 'JP' }],
      })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.results).toEqual([{ ref: 'TCK-00012', outcome: 'checked_in' }])
      expect(checkIn).toHaveBeenCalledWith('qr-1', `Planilla ${LIST}`, 'coord-1:coord@plu.test', null)
      // El ingreso queda con la hora anotada en el papel, no con la de la carga.
      expect(setPaperCheckInTime).toHaveBeenCalledWith('in-1', markedAt)
      const row = upserts.find((u) => u.table === 'checkin_scan_events').values[0]
      expect(row).toMatchObject({ offline: true, evidence: 'operator', device_id: `paper:${LIST}` })
      expect(row.metadata.paper).toMatchObject({ listReference: LIST, ref: 'TCK-00012', operator: 'JP' })
      expect(JSON.stringify(row)).not.toContain('qr-1')
    } finally {
      server.close()
    }
  })

  it('la X sin hora registra con la hora de la carga y la auditoría dice que no se anotó', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client, upserts } = fakeSupabase({
      tickets: [{ id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00012' }],
    })
    const checkIn = vi.fn(async () => ({ ticket: { id: 't-1' }, checkIn: { id: 'in-1' } }))
    const setPaperCheckInTime = vi.fn(async () => true)
    const server = listen(
      buildApp({ supabaseAdmin: client, ticketRepository: { checkIn, setPaperCheckInTime } }),
    )
    try {
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
      const response = await post(server, {
        eventSlug: EVENT_SLUG,
        listReference: LIST,
        entries: [{ ref: 'TCK-00012', markedDay: day }],
      })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.results).toEqual([{ ref: 'TCK-00012', outcome: 'checked_in', timeUnknown: true }])
      expect(checkIn).toHaveBeenCalledTimes(1)
      // No se inventa una hora para el ingreso.
      expect(setPaperCheckInTime).not.toHaveBeenCalled()
      const row = upserts.find((u) => u.table === 'checkin_scan_events').values[0]
      expect(row.metadata.paper).toMatchObject({ markedAt: null, timeUnknown: true, markedDay: day })
    } finally {
      server.close()
    }
  })

  it('cada fila lleva hora o sólo día, no las dos ni ninguna', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client } = fakeSupabase()
    const checkIn = vi.fn()
    const server = listen(buildApp({ supabaseAdmin: client, ticketRepository: { checkIn } }))
    try {
      for (const entry of [
        { ref: 'TCK-00012' },
        { ref: 'TCK-00012', markedAt: today(), markedDay: '2026-12-12' },
        { ref: 'TCK-00012', markedDay: '12/12' },
      ]) {
        const response = await post(server, { eventSlug: EVENT_SLUG, listReference: LIST, entries: [entry] })
        expect(response.status).toBe(400)
      }
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      server.close()
    }
  })

  it('si no se puede pasar la hora del papel, el ingreso igual queda registrado', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client } = fakeSupabase({
      tickets: [{ id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00012' }],
    })
    const checkIn = vi.fn(async () => ({ checkIn: { id: 'in-1' } }))
    const setPaperCheckInTime = vi.fn(async () => {
      throw new HttpError(503, 'Falta la función.')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const server = listen(
      buildApp({ supabaseAdmin: client, ticketRepository: { checkIn, setPaperCheckInTime } }),
    )
    try {
      const response = await post(server, {
        eventSlug: EVENT_SLUG,
        listReference: LIST,
        entries: [{ ref: 'TCK-00012', markedAt: today() }],
      })
      expect(response.status).toBe(200)
      expect((await response.json()).results[0].outcome).toBe('checked_in')
      expect(warn).toHaveBeenCalled()
    } finally {
      warn.mockRestore()
      server.close()
    }
  })

  it('un ingreso previo con el QR sale como conflicto con hora y puerta, sin pisarlo', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client } = fakeSupabase({
      tickets: [{ id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00012' }],
      checkIns: [{ scanned_at: '2026-12-12T10:00:00-03:00', gate: 'Puerta 2', scanned_by_label: 'x' }],
    })
    const checkIn = vi.fn(async () => {
      throw new HttpError(409, 'Esta entrada ya fue utilizada para esta jornada.', { code: 'PLU06' })
    })
    const server = listen(buildApp({ supabaseAdmin: client, ticketRepository: { checkIn } }))
    try {
      const body = await (
        await post(server, {
          eventSlug: EVENT_SLUG,
          listReference: LIST,
          entries: [{ ref: 'TCK-00012', markedAt: today() }],
        })
      ).json()
      expect(body.results[0]).toEqual({
        ref: 'TCK-00012',
        outcome: 'already_used',
        previous: { at: '2026-12-12T10:00:00-03:00', gate: 'Puerta 2', sameList: false },
      })
    } finally {
      server.close()
    }
  })

  it('otra jornada, referencia inválida o inexistente no tocan la RPC de ingreso', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client } = fakeSupabase()
    const checkIn = vi.fn()
    const server = listen(buildApp({ supabaseAdmin: client, ticketRepository: { checkIn } }))
    try {
      const body = await (
        await post(server, {
          eventSlug: EVENT_SLUG,
          listReference: LIST,
          entries: [
            { ref: 'TCK-00012', markedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() },
            { ref: 'no válida!', markedAt: today() },
            { ref: 'TCK-99999', markedAt: today() },
          ],
        })
      ).json()
      expect(body.results.map((r) => r.outcome)).toEqual(['other_day', 'invalid_ref', 'not_found'])
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      server.close()
    }
  })

  it('otra jornada en un pase de 1 día: no registra ingreso pero fija el día del papel', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client, upserts } = fakeSupabase({
      tickets: [
        { id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00012' },
        { id: 't-2', qr_token: 'qr-2', event_id: EVENT_ID, ticket_code: 'TCK-00013' },
      ],
    })
    const checkIn = vi.fn()
    // t-1 es un pase de 1 día que abría ese día; t-2 es de 2 días (no cambia).
    const lockTicketDayFromPaper = vi.fn(async (ticketId) =>
      ticketId === 't-1' ? { locked: 2, activatedAt: 'x' } : { locked: 0, reason: 'not_single_day' },
    )
    const server = listen(
      buildApp({ supabaseAdmin: client, ticketRepository: { checkIn, lockTicketDayFromPaper } }),
    )
    try {
      const yesterday = new Date(Date.now() - 86_400_000).toISOString()
      const body = await (
        await post(server, {
          eventSlug: EVENT_SLUG,
          listReference: LIST,
          entries: [
            { ref: 'TCK-00012', markedAt: yesterday },
            { ref: 'TCK-00013', markedAt: yesterday },
            { ref: 'INS-ABCDEF12', markedAt: yesterday },
          ],
        })
      ).json()
      expect(body.results).toEqual([
        { ref: 'TCK-00012', outcome: 'other_day', dayLocked: true },
        { ref: 'TCK-00013', outcome: 'other_day' },
        { ref: 'INS-ABCDEF12', outcome: 'other_day' },
      ])
      expect(checkIn).not.toHaveBeenCalled()
      // Con la hora del papel, no la de la carga; las inscripciones no se tocan.
      expect(lockTicketDayFromPaper).toHaveBeenCalledTimes(2)
      expect(lockTicketDayFromPaper).toHaveBeenCalledWith('t-1', yesterday, 'coord-1:coord@plu.test', LIST)
      const rows = upserts.find((u) => u.table === 'checkin_scan_events').values
      expect(rows[0]).toMatchObject({ ticket_id: 't-1' })
      expect(rows[0].metadata.paper).toMatchObject({ dayLocked: true })
    } finally {
      server.close()
    }
  })

  it('la X sin hora de otra jornada va al rastro de ese día, no a la hora de la carga', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client, upserts } = fakeSupabase({
      tickets: [{ id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00012' }],
    })
    const lockTicketDayFromPaper = vi.fn(async () => ({ locked: 0, reason: 'not_single_day' }))
    const server = listen(
      buildApp({ supabaseAdmin: client, ticketRepository: { checkIn: vi.fn(), lockTicketDayFromPaper } }),
    )
    try {
      const day = new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA', {
        timeZone: 'America/Argentina/Buenos_Aires',
      })
      const body = await (
        await post(server, { eventSlug: EVENT_SLUG, listReference: LIST, entries: [{ ref: 'TCK-00012', markedDay: day }] })
      ).json()
      expect(body.results[0]).toMatchObject({ outcome: 'other_day', timeUnknown: true })
      const row = upserts.find((u) => u.table === 'checkin_scan_events').values[0]
      expect(row.scanned_at).toBe(new Date(`${day}T12:00:00-03:00`).toISOString())
    } finally {
      server.close()
    }
  })

  it('si no se puede fijar el día del papel, la fila lo avisa y el lote sigue', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client } = fakeSupabase({
      tickets: [{ id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00012' }],
    })
    const lockTicketDayFromPaper = vi.fn(async () => {
      throw new HttpError(503, 'Falta la función.')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const server = listen(
      buildApp({ supabaseAdmin: client, ticketRepository: { checkIn: vi.fn(), lockTicketDayFromPaper } }),
    )
    try {
      const response = await post(server, {
        eventSlug: EVENT_SLUG,
        listReference: LIST,
        entries: [{ ref: 'TCK-00012', markedAt: new Date(Date.now() - 86_400_000).toISOString() }],
      })
      expect(response.status).toBe(200)
      expect((await response.json()).results).toEqual([
        { ref: 'TCK-00012', outcome: 'other_day', dayLockFailed: true },
      ])
    } finally {
      warn.mockRestore()
      server.close()
    }
  })

  it('si el pase ya tenía fijado OTRO día, la fila avisa que se usó dos días', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client } = fakeSupabase({
      tickets: [{ id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00012' }],
    })
    const markedAt = new Date(Date.now() - 86_400_000).toISOString()
    const otherDay = new Date(Date.now() - 2 * 86_400_000).toISOString()
    const lockTicketDayFromPaper = vi.fn(async () => ({
      locked: 0,
      reason: 'already_locked',
      activatedAt: otherDay,
    }))
    const server = listen(
      buildApp({ supabaseAdmin: client, ticketRepository: { checkIn: vi.fn(), lockTicketDayFromPaper } }),
    )
    try {
      const response = await post(server, {
        eventSlug: EVENT_SLUG,
        listReference: LIST,
        entries: [{ ref: 'TCK-00012', markedAt }],
      })
      expect(response.status).toBe(200)
      const [row] = (await response.json()).results
      expect(row).toMatchObject({ ref: 'TCK-00012', outcome: 'other_day', dayConflict: true })
      expect(row.lockedDay).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    } finally {
      server.close()
    }
  })

  it('si ya tenía fijado el MISMO día del papel, queda como fijado', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const { client } = fakeSupabase({
      tickets: [{ id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00012' }],
    })
    const markedAt = new Date(Date.now() - 86_400_000).toISOString()
    const lockTicketDayFromPaper = vi.fn(async () => ({
      locked: 0,
      reason: 'already_locked',
      activatedAt: markedAt,
    }))
    const server = listen(
      buildApp({ supabaseAdmin: client, ticketRepository: { checkIn: vi.fn(), lockTicketDayFromPaper } }),
    )
    try {
      const response = await post(server, {
        eventSlug: EVENT_SLUG,
        listReference: LIST,
        entries: [{ ref: 'TCK-00012', markedAt }],
      })
      expect((await response.json()).results).toEqual([
        { ref: 'TCK-00012', outcome: 'other_day', dayLocked: true },
      ])
    } finally {
      server.close()
    }
  })

  it('el operador de puerta no digitaliza y la coordinación no toca eventos ajenos', async () => {
    const { client } = fakeSupabase()
    const server = listen(buildApp({ supabaseAdmin: client }))
    const body = { eventSlug: EVENT_SLUG, listReference: LIST, entries: [{ ref: 'TCK-1', markedAt: today() }] }
    try {
      readSessionFromRequest.mockResolvedValue({
        user: { id: 'op', email: 'op@plu.test', permissions: ['admin.checkin.execute'] },
      })
      expect((await post(server, body)).status).toBe(403)
      readSessionFromRequest.mockResolvedValue(coordinator())
      expect((await post(server, { ...body, eventSlug: 'otro-evento' })).status).toBe(403)
    } finally {
      server.close()
    }
  })
})

describe('POST /api/tickets/checkin/paper: lote cortado a mitad', () => {
  const today = () => new Date(Date.now() - 60_000).toISOString()
  const tickets = [
    { id: 't-1', qr_token: 'qr-1', event_id: EVENT_ID, ticket_code: 'TCK-00001' },
    { id: 't-2', qr_token: 'qr-2', event_id: EVENT_ID, ticket_code: 'TCK-00002' },
  ]

  it('si la base se cae en la segunda fila, el lote falla y el reintento no duplica la primera', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const admitted = new Map()
    let down = true
    const checkIn = vi.fn(async (qrToken, gate) => {
      if (qrToken === 'qr-2' && down) throw new HttpError(503, 'Base caída.')
      if (admitted.has(qrToken)) {
        throw new HttpError(409, 'Esta entrada ya fue utilizada para esta jornada.', { code: 'PLU06' })
      }
      admitted.set(qrToken, gate)
      return { checkIn: { id: `in-${qrToken}` } }
    })
    const { client, upserts } = fakeSupabase({
      tickets,
      checkIns: [{ scanned_at: '2026-12-12T10:00:00-03:00', gate: `Planilla ${LIST}`, scanned_by_label: 'coord' }],
    })
    const server = listen(
      buildApp({ supabaseAdmin: client, ticketRepository: { checkIn, setPaperCheckInTime: async () => true } }),
    )
    const batch = {
      eventSlug: EVENT_SLUG,
      listReference: LIST,
      entries: [
        { ref: 'TCK-00001', markedAt: today() },
        { ref: 'TCK-00002', markedAt: today() },
      ],
    }
    try {
      const failed = await post(server, batch)
      expect(failed.status).toBe(503)
      // Lo que entró antes del corte queda en el rastro (auditoría 10/12):
      // antes no dejaba huella y el reenvío lo anotaba como "ya usada".
      const scanRows = () => upserts.filter((u) => u.table === 'checkin_scan_events').flatMap((u) => u.values)
      expect(scanRows()).toEqual([expect.objectContaining({ ticket_id: 't-1', outcome: 'checked_in' })])
      const firstClientId = scanRows()[0].client_id

      down = false
      const body = await (await post(server, batch)).json()
      expect(body.results).toEqual([
        {
          ref: 'TCK-00001',
          outcome: 'already_used',
          // La misma planilla: la pantalla lo muestra como ya cargado, no como conflicto.
          previous: { at: '2026-12-12T10:00:00-03:00', gate: `Planilla ${LIST}`, sameList: true },
        },
        { ref: 'TCK-00002', outcome: 'checked_in' },
      ])
      expect([...admitted.keys()]).toEqual(['qr-1', 'qr-2'])
      // En el reenvío, el "ya usada" de esta misma planilla es su propio
      // ingreso: en el rastro va como ingreso, con el mismo client_id (el
      // índice único lo deduplica), nunca como "QR copiado".
      const resent = scanRows().slice(1)
      expect(resent).toEqual([
        expect.objectContaining({ ticket_id: 't-1', outcome: 'checked_in', client_id: firstClientId, error_code: null }),
        expect.objectContaining({ ticket_id: 't-2', outcome: 'checked_in' }),
      ])
    } finally {
      server.close()
    }
  })

  it('un 429 del motor corta el lote en vez de marcar la fila como inválida', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const checkIn = vi.fn(async () => {
      throw new HttpError(429, 'Demasiados ingresos seguidos.')
    })
    const { client, upserts } = fakeSupabase({ tickets })
    const server = listen(buildApp({ supabaseAdmin: client, ticketRepository: { checkIn } }))
    try {
      const response = await post(server, {
        eventSlug: EVENT_SLUG,
        listReference: LIST,
        entries: [{ ref: 'TCK-00001', markedAt: today() }],
      })
      expect(response.status).toBe(429)
      expect(upserts.filter((u) => u.table === 'checkin_scan_events')).toEqual([])
    } finally {
      server.close()
    }
  })
})
