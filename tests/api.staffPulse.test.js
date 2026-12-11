import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  buildPulseRow,
  clampAnsweredAt,
  createStaffPulseRepository,
  pulseDisplayName,
  pulsePersonState,
  summarizePulses,
} from '../server/modules/checkin/staffPulse.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const PULSE_ID = 'd4444444-4444-4444-8444-444444444444'
const NOW = Date.parse('2026-12-12T15:00:00.000Z')
const minutesAgo = (minutes) => new Date(NOW - minutes * 60_000).toISOString()

function row(overrides = {}) {
  return {
    id: overrides.id ?? `p-${Math.random()}`,
    account_id: 'u1',
    account_label: 'Ana Pérez · ana@plu.test',
    role: 'Seguridad',
    gate: 'Puerta',
    ok: true,
    note: null,
    topics: [],
    pending_offline: 0,
    online: true,
    app_release: 'abc',
    answered_at: minutesAgo(5),
    status: 'ok',
    resolved_by: null,
    resolved_at: null,
    resolution_note: null,
    ...overrides,
  }
}

describe('buildPulseRow', () => {
  const base = {
    id: PULSE_ID,
    eventId: EVENT_ID,
    accountId: 'u1',
    accountLabel: 'Ana · ana@plu.test',
    now: NOW,
  }

  it('un Sí no guarda nota ni temas, y queda en estado ok', () => {
    const built = buildPulseRow({ ...base, ok: true, note: 'nada', topics: ['camera'] })
    expect(built).toMatchObject({ ok: true, note: null, topics: [], status: 'ok' })
  })

  it('un No sin explicación no se guarda', () => {
    expect(buildPulseRow({ ...base, ok: false })).toBeNull()
    expect(buildPulseRow({ ...base, ok: false, note: '  a ' })).toBeNull()
  })

  it('un No con explicación queda abierto y filtra temas desconocidos', () => {
    const built = buildPulseRow({
      ...base,
      ok: false,
      note: '  La cámara   no enfoca ',
      topics: ['camera', 'camera', 'hack'],
    })
    expect(built).toMatchObject({
      ok: false,
      note: 'La cámara no enfoca',
      topics: ['camera'],
      status: 'open',
    })
  })

  it('sin cuenta o sin evento no hay fila', () => {
    expect(buildPulseRow({ ...base, accountId: '', ok: true })).toBeNull()
    expect(buildPulseRow({ ...base, eventId: null, ok: true })).toBeNull()
  })
})

describe('clampAnsweredAt', () => {
  it('conserva la hora del teléfono si es creíble', () => {
    expect(clampAnsweredAt(minutesAgo(30), NOW)).toBe(minutesAgo(30))
  })

  it('una hora en el futuro o de hace días toma la del servidor', () => {
    expect(clampAnsweredAt(new Date(NOW + 10 * 60_000).toISOString(), NOW)).toBe(minutesAgo(0))
    expect(clampAnsweredAt(minutesAgo(60 * 24), NOW)).toBe(minutesAgo(0))
    expect(clampAnsweredAt('cualquier cosa', NOW)).toBe(minutesAgo(0))
  })
})

describe('pulseDisplayName', () => {
  it('muestra el nombre, o el mail si no hay nombre', () => {
    expect(pulseDisplayName('Ana Pérez · ana@plu.test')).toBe('Ana Pérez')
    expect(pulseDisplayName('cmx123:ana@plu.test')).toBe('ana@plu.test')
  })
})

describe('pulsePersonState', () => {
  it('ok dentro de los 50 min, atrasado después, fuera de turno a las 2 h', () => {
    expect(pulsePersonState(minutesAgo(10), 'ok', NOW)).toBe('ok')
    expect(pulsePersonState(minutesAgo(55), 'ok', NOW)).toBe('late')
    expect(pulsePersonState(minutesAgo(130), 'ok', NOW)).toBe('gone')
  })

  it('un No abierto manda sobre la demora', () => {
    expect(pulsePersonState(minutesAgo(70), 'open', NOW)).toBe('issue')
  })
})

describe('summarizePulses', () => {
  it('cuenta la última hora, agrupa por persona y arma la serie', () => {
    const issue = row({
      id: 'x',
      account_id: 'u2',
      account_label: 'Beto · beto@plu.test',
      ok: false,
      note: 'Sin señal en calor',
      topics: ['signal'],
      status: 'open',
      pending_offline: 4,
      answered_at: minutesAgo(15),
    })
    const summary = summarizePulses(
      [
        row({ answered_at: minutesAgo(5) }),
        row({ answered_at: minutesAgo(45) }),
        row({ answered_at: minutesAgo(90) }),
        issue,
        row({ account_id: 'u3', account_label: 'Caro · caro@plu.test', answered_at: minutesAgo(70) }),
      ],
      [issue],
      { now: NOW, windowHours: 4 },
    )
    expect(summary.totals).toMatchObject({
      answersLastHour: 3,
      okLastHour: 2,
      issuesLastHour: 1,
      okRateLastHour: 67,
      openIssues: 1,
      activePeople: 3,
      okPeople: 1,
      latePeople: 1,
      issuePeople: 1,
      pendingOffline: 4,
    })
    expect(summary.people.map((person) => [person.name, person.state])).toEqual([
      ['Beto', 'issue'],
      ['Caro', 'late'],
      ['Ana Pérez', 'ok'],
    ])
    expect(summary.people.find((person) => person.accountId === 'u1').answers).toBe(3)
    expect(summary.series).toHaveLength(12)
    expect(summary.series.reduce((sum, point) => sum + point.ok + point.issues, 0)).toBe(5)
    // 15:00 en punto abre un tramo vacío; 14:55 y 14:45 caen en el anterior.
    expect(summary.series.at(-1)).toMatchObject({ ok: 0, issues: 0 })
    expect(summary.series.at(-2)).toMatchObject({ ok: 1, issues: 1 })
    expect(summary.openIssues[0]).toMatchObject({ name: 'Beto', note: 'Sin señal en calor' })
  })

  it('sin respuestas no inventa un porcentaje', () => {
    const summary = summarizePulses([], [], { now: NOW })
    expect(summary.totals.okRateLastHour).toBeNull()
    expect(summary.people).toEqual([])
    expect(summary.series.every((point) => point.ok === 0 && point.issues === 0)).toBe(true)
  })
})

describe('createStaffPulseRepository.record', () => {
  function client({ insertError = null, existing = null } = {}) {
    const inserted = []
    return {
      inserted,
      from: () => ({
        insert: async (value) => {
          inserted.push(value)
          return { error: insertError }
        },
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: existing, error: null }) }),
        }),
      }),
    }
  }
  const input = {
    id: PULSE_ID,
    eventId: EVENT_ID,
    accountId: 'u1',
    accountLabel: 'Ana · ana@plu.test',
    ok: true,
  }

  it('un reintento del mismo teléfono se confirma sin duplicar', async () => {
    const fake = client({
      insertError: { code: '23505' },
      existing: { id: PULSE_ID, event_id: EVENT_ID, account_id: 'u1' },
    })
    await expect(createStaffPulseRepository(fake).record(input)).resolves.toEqual({
      id: PULSE_ID,
      duplicate: true,
    })
  })

  it('el mismo id de otra cuenta no se toma como propio', async () => {
    const fake = client({
      insertError: { code: '23505' },
      existing: { id: PULSE_ID, event_id: EVENT_ID, account_id: 'otra' },
    })
    await expect(createStaffPulseRepository(fake).record(input)).rejects.toMatchObject({ status: 409 })
  })

  it('sin la tabla responde 503 con código propio', async () => {
    const fake = client({ insertError: { code: '42P01', message: 'relation does not exist' } })
    await expect(createStaffPulseRepository(fake).record(input)).rejects.toMatchObject({
      status: 503,
      details: { code: 'pulse_unavailable' },
    })
  })
})

// --- Rutas -----------------------------------------------------------------

function session(user) {
  return { user: { id: 'staff-1', email: 'staff@plu.test', name: 'Staff Uno', ...user } }
}

function buildApp(staffPulseRepository) {
  return createApp({
    prisma: {},
    staffPulseRepository,
    ticketRepository: { resolveEventIdBySlug: async () => EVENT_ID },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

async function request(server, method, path, body) {
  return fetch(`${server.url}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5173',
      'X-PLU-Request': 'browser',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('rutas del pulso', () => {
  it('el puesto contesta: autor y puesto salen de la sesión, no del cuerpo', async () => {
    readSessionFromRequest.mockResolvedValue(
      session({
        role: 'seguridad_plu_arg',
        permissions: ['admin.checkin.execute'],
        eventSlug: 'torneo',
        eventId: EVENT_ID,
        securityZone: { name: 'Puerta 1' },
      }),
    )
    const record = vi.fn(async () => ({ id: PULSE_ID, duplicate: false }))
    const server = await listen(buildApp({ record }))
    try {
      const response = await request(server, 'POST', '/api/tickets/checkin/pulse', {
        id: PULSE_ID,
        eventSlug: 'torneo',
        ok: true,
        accountId: 'otra-persona',
      })
      expect(response.status).toBe(400)

      const ok = await request(server, 'POST', '/api/tickets/checkin/pulse', {
        id: PULSE_ID,
        eventSlug: 'torneo',
        ok: true,
        pendingOffline: 2,
      })
      expect(ok.status).toBe(201)
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          eventId: EVENT_ID,
          accountId: 'staff-1',
          accountLabel: 'Staff Uno · staff@plu.test',
          gate: 'Puerta 1',
          pendingOffline: 2,
        }),
      )
    } finally {
      await server.close()
    }
  })

  it('un No sin explicación se rechaza antes de tocar la base', async () => {
    readSessionFromRequest.mockResolvedValue(
      session({ role: 'admin_plu_arg', permissions: ['admin.checkin.execute', 'admin.checkin.audit'] }),
    )
    const record = vi.fn()
    const server = await listen(buildApp({ record }))
    try {
      const response = await request(server, 'POST', '/api/tickets/checkin/pulse', {
        id: PULSE_ID,
        eventSlug: 'torneo',
        ok: false,
      })
      expect(response.status).toBe(400)
      expect(record).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('el puesto de otro evento no puede contestar acá', async () => {
    readSessionFromRequest.mockResolvedValue(
      session({
        role: 'seguridad_plu_arg',
        permissions: ['admin.checkin.execute'],
        eventSlug: 'otro',
        eventId: 'b2222222-2222-4222-8222-222222222222',
      }),
    )
    const record = vi.fn()
    const server = await listen(buildApp({ record }))
    try {
      const response = await request(server, 'POST', '/api/tickets/checkin/pulse', {
        id: PULSE_ID,
        eventSlug: 'torneo',
        ok: true,
      })
      expect(response.status).toBe(403)
      expect(record).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('el puesto no ve el tablero; el Administrador sí', async () => {
    const summary = vi.fn(async () => ({ totals: { openIssues: 0 } }))
    const server = await listen(buildApp({ summary }))
    try {
      readSessionFromRequest.mockResolvedValue(
        session({
          role: 'seguridad_plu_arg',
          permissions: ['admin.checkin.execute'],
          eventSlug: 'torneo',
          eventId: EVENT_ID,
        }),
      )
      expect((await request(server, 'GET', '/api/tickets/checkin/pulse/torneo')).status).toBe(403)

      readSessionFromRequest.mockResolvedValue(
        session({
          role: 'admin_plu_arg',
          permissions: ['admin.checkin.execute', 'admin.checkin.audit', 'admin.audit.read'],
        }),
      )
      const response = await request(server, 'GET', '/api/tickets/checkin/pulse/torneo?hours=6')
      expect(response.status).toBe(200)
      expect(summary).toHaveBeenCalledWith(EVENT_ID, { windowHours: 6 })
      expect((await request(server, 'GET', '/api/tickets/checkin/pulse/torneo?hours=99')).status).toBe(400)
    } finally {
      await server.close()
    }
  })

  it('cerrar un problema guarda quién lo cerró', async () => {
    readSessionFromRequest.mockResolvedValue(
      session({ role: 'admin_plu_arg', permissions: ['admin.checkin.execute', 'admin.checkin.audit'] }),
    )
    const resolve = vi.fn(async () => ({ id: PULSE_ID, status: 'resolved' }))
    const server = await listen(buildApp({ resolve }))
    try {
      const response = await request(
        server,
        'POST',
        `/api/tickets/checkin/pulse/torneo/${PULSE_ID}/resolve`,
        { resolutionNote: 'Cambiamos el teléfono' },
      )
      expect(response.status).toBe(200)
      expect(resolve).toHaveBeenCalledWith(EVENT_ID, PULSE_ID, {
        resolvedBy: 'Staff Uno · staff@plu.test',
        resolutionNote: 'Cambiamos el teléfono',
      })
      const bad = await request(server, 'POST', '/api/tickets/checkin/pulse/torneo/nope/resolve', {})
      expect(bad.status).toBe(400)
    } finally {
      await server.close()
    }
  })
})
