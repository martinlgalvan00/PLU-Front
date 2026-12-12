import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  buildPulseRow,
  clampAnsweredAt,
  createStaffPulseRepository,
  pulseDisplayName,
  pulsePersonState,
  summarizePulseAreas,
  summarizePulseRequest,
  summarizePulses,
  applyZoneShifts,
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

describe('clampAnsweredAt con la hora de envío', () => {
  it('usa solo la espera en la cola: un teléfono adelantado o atrasado no corre la hora', () => {
    // Teléfono 25 min adelantado, contestó y mandó 4 min después.
    const ahead = clampAnsweredAt(new Date(NOW + 25 * 60_000 - 4 * 60_000).toISOString(), NOW, new Date(NOW + 25 * 60_000).toISOString())
    expect(ahead).toBe(new Date(NOW - 4 * 60_000).toISOString())
    // Teléfono 2 h atrasado, mandó al instante.
    const behind = clampAnsweredAt(new Date(NOW - 2 * 60 * 60_000).toISOString(), NOW, new Date(NOW - 2 * 60 * 60_000).toISOString())
    expect(behind).toBe(new Date(NOW).toISOString())
    // Una espera imposible (envío antes de contestar) toma la del servidor.
    expect(clampAnsweredAt(new Date(NOW).toISOString(), NOW, new Date(NOW - 60_000).toISOString())).toBe(new Date(NOW).toISOString())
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

function buildApp(staffPulseRepository, prisma = {}) {
  return createApp({
    prisma,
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
      expect(summary).toHaveBeenCalledWith(EVENT_ID, { windowHours: 6, currentRelease: null })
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

describe('telemetría y pedidos de chequeo', () => {
  it('la fila guarda errores y pedido solo si vienen bien formados', () => {
    const base = { id: PULSE_ID, eventId: EVENT_ID, accountId: 'u1', accountLabel: 'Ana', ok: true, now: NOW }
    expect(buildPulseRow({ ...base, clientErrors: 3, requestId: EVENT_ID })).toMatchObject({
      client_errors: 3,
      request_id: EVENT_ID,
    })
    const plain = buildPulseRow({ ...base, clientErrors: -1, requestId: 'nope' })
    expect(plain).not.toHaveProperty('client_errors')
    expect(plain).not.toHaveProperty('request_id')
  })

  it('cuenta quién contestó desde el pedido y quién falta', () => {
    const request = { id: 'r1', requestedAt: minutesAgo(10), requestedBy: 'Org', note: null }
    const pulses = [
      { accountId: 'u1', name: 'Ana', gate: 'Puerta', ok: true, answeredAt: minutesAgo(5) },
      { accountId: 'u2', name: 'Beto', gate: 'Calor', ok: false, answeredAt: minutesAgo(4) },
      { accountId: 'u3', name: 'Caro', gate: 'Pesaje', ok: true, answeredAt: minutesAgo(30) },
      { accountId: 'u1', name: 'Ana', gate: 'Puerta', ok: true, answeredAt: minutesAgo(40) },
      // Más de 2 h antes del pedido: ya no estaba operando, no se la espera.
      { accountId: 'u9', name: 'Zoe', gate: 'Puerta', ok: true, answeredAt: minutesAgo(200) },
    ]
    expect(summarizePulseRequest(request, pulses, NOW)).toMatchObject({
      answered: 2,
      ok: 1,
      issues: 1,
      expected: 3,
      missing: [{ accountId: 'u3', name: 'Caro', gate: 'Pesaje' }],
      open: true,
    })
  })

  it('quien se fue después del pedido deja de faltar, y el pedido viejo ya no está abierto', () => {
    // Pedido a las 12; Caro contestó por última vez 11:50 y se fue.
    const request = { id: 'r1', requestedAt: minutesAgo(180), requestedBy: 'Org', note: null }
    const pulses = [
      { accountId: 'u3', name: 'Caro', gate: 'Pesaje', ok: true, answeredAt: minutesAgo(190) },
      { accountId: 'u1', name: 'Ana', gate: 'Puerta', ok: true, answeredAt: minutesAgo(170) },
      { accountId: 'u2', name: 'Beto', gate: 'Calor', ok: true, answeredAt: minutesAgo(185) },
      { accountId: 'u2', name: 'Beto', gate: 'Calor', ok: true, answeredAt: minutesAgo(100) },
    ]
    const summary = summarizePulseRequest(request, pulses, NOW)
    // Beto contestó después del pedido (a los 80 min): no falta. Caro se fue (> 2 h).
    expect(summary.missing).toEqual([])
    expect(summary.open).toBe(false)
  })

  it('la misma persona con dos teléfonos: se suman los ingresos sin enviar de los dos', () => {
    const summary = summarizePulses(
      [
        // Teléfono A, el último en contestar: todo enviado.
        row({ id: 'a', account_id: 'u1', device_id: 'tel-a', answered_at: minutesAgo(5), pending_offline: 0, online: true }),
        // Teléfono B, hace 20 min: 40 ingresos en cola y sin señal.
        row({ id: 'b', account_id: 'u1', device_id: 'tel-b', answered_at: minutesAgo(20), pending_offline: 40, online: false }),
        // Respuesta vieja del B: no cuenta.
        row({ id: 'c', account_id: 'u1', device_id: 'tel-b', answered_at: minutesAgo(45), pending_offline: 3, online: true }),
        // Teléfono C hace 2 h: ya no describe nada.
        row({ id: 'd', account_id: 'u1', device_id: 'tel-c', answered_at: minutesAgo(110), pending_offline: 9 }),
      ],
      [],
      { now: NOW },
    )
    const person = summary.people.find((entry) => entry.accountId === 'u1')
    expect(person).toMatchObject({ pendingOffline: 40, online: false, devices: 2 })
    expect(summary.totals.pendingOffline).toBe(40)
    expect(summary.totals.offlinePeople).toBe(1)
  })

    it('versión vieja = distinta de la del servidor, solo con respuestas de los últimos 50 min', () => {
    const summary = summarizePulses(
      [
        // Recargaron después del deploy: tienen la del servidor.
        row({ id: 'a', account_id: 'u1', answered_at: minutesAgo(3), app_release: 'sha-new' }),
        row({ id: 'b', account_id: 'u2', account_label: 'Beto', answered_at: minutesAgo(6), app_release: 'sha-new' }),
        // Contestó hace 10 min con la vieja: esa sí hay que recargarla.
        row({ id: 'c', account_id: 'u3', account_label: 'Caro', answered_at: minutesAgo(10), app_release: 'sha-old' }),
        // Respuestas viejas (> 50 min): no dicen qué tienen hoy.
        row({ id: 'd', account_id: 'u4', account_label: 'Dani', answered_at: minutesAgo(70), app_release: 'sha-old' }),
        row({ id: 'e', account_id: 'u5', account_label: 'Eva', answered_at: minutesAgo(80), app_release: 'sha-old' }),
        row({ id: 'f', account_id: 'u6', account_label: 'Fede', answered_at: minutesAgo(90), app_release: 'sha-old' }),
      ],
      [],
      { now: NOW, currentRelease: 'sha-new' },
    )
    expect(summary.totals.outdatedPeople).toBe(1)
    expect(summary.releases[0]).toEqual({ release: 'sha-new', people: 2, current: true })
  })

  it('al terminar el turno de su zona, quien no contesta pasa a fuera de turno, no a atrasado', () => {
    const shiftZones = [
      { name: 'Mañana', shiftStart: minutesAgo(8 * 60), shiftEnd: minutesAgo(30), members: [{ id: 'u1', name: 'Ana' }] },
      { name: 'Tarde', shiftStart: minutesAgo(60), shiftEnd: null, members: [{ id: 'u2', name: 'Beto' }] },
    ]
    const summary = summarizePulses(
      [
        row({ id: 'a', account_id: 'u1', answered_at: minutesAgo(70) }),
        row({ id: 'b', account_id: 'u2', account_label: 'Beto', answered_at: minutesAgo(65) }),
      ],
      [],
      { now: NOW },
    )
    expect(summary.totals.latePeople).toBe(2)
    const shifted = applyZoneShifts(summary, shiftZones, NOW)
    expect(shifted.people.find((person) => person.accountId === 'u1').state).toBe('gone')
    // Beto sigue en turno: atrasado de verdad.
    expect(shifted.people.find((person) => person.accountId === 'u2').state).toBe('late')
    expect(shifted.totals).toMatchObject({ latePeople: 1, activePeople: 1 })
    const areas = summarizePulseAreas(shifted.people, shifted.openIssues, shiftZones, NOW)
    expect(areas.map((area) => [area.name, area.state])).toEqual([
      ['Mañana', 'idle'],
      ['Tarde', 'late'],
    ])
  })

  it('el resumen suma errores de la última hora y agrupa versiones', () => {
    const summary = summarizePulses(
      [
        row({ answered_at: minutesAgo(5), client_errors: 2, app_release: 'index-new.js' }),
        row({ answered_at: minutesAgo(50), client_errors: 1, app_release: 'index-new.js' }),
        row({ account_id: 'u2', account_label: 'Beto', answered_at: minutesAgo(8), app_release: 'index-old.js', online: false }),
      ],
      [],
      { now: NOW },
    )
    expect(summary.totals.clientErrorsLastHour).toBe(3)
    expect(summary.totals.offlinePeople).toBe(1)
    // Sin la versión del servidor (local) no se marca a nadie como viejo.
    expect(summary.totals.outdatedPeople).toBe(0)
    expect(summary.releases).toEqual([
      { release: 'index-new.js', people: 1, current: false },
      { release: 'index-old.js', people: 1, current: false },
    ])
    expect(summary.people.find((person) => person.accountId === 'u1').errorsLastHour).toBe(3)
    expect(summary.lastRequest).toBeNull()
  })

  it('sin las columnas nuevas guarda la respuesta igual', async () => {
    const inserted = []
    const fake = {
      from: () => ({
        insert: async (value) => {
          inserted.push(value)
          return 'client_errors' in value
            ? { error: { code: 'PGRST204', message: "Could not find the 'client_errors' column" } }
            : { error: null }
        },
      }),
    }
    await expect(
      createStaffPulseRepository(fake).record({
        id: PULSE_ID,
        eventId: EVENT_ID,
        accountId: 'u1',
        accountLabel: 'Ana',
        ok: true,
        clientErrors: 4,
      }),
    ).resolves.toEqual({ id: PULSE_ID, duplicate: false })
    expect(inserted).toHaveLength(2)
    expect(inserted[1]).not.toHaveProperty('client_errors')
  })

  it('dos pedidos seguidos devuelven el mismo y no vuelven a sonar', async () => {
    const previous = { id: 'r1', requested_by: 'Org · org@plu.test', note: null, requested_at: new Date().toISOString() }
    const insert = vi.fn()
    const fake = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: previous, error: null }) }) }),
          }),
        }),
        insert,
      }),
    }
    const result = await createStaffPulseRepository(fake).request(EVENT_ID, { requestedBy: 'Otro' })
    expect(result).toMatchObject({ recent: true, request: { id: 'r1', requestedBy: 'Org' } })
    expect(insert).not.toHaveBeenCalled()
  })

  it('pedir chequeo: el Administrador puede, el puesto no', async () => {
    const request = vi.fn(async () => ({ request: { id: 'r1' }, recent: false }))
    const server = await listen(buildApp({ request }))
    try {
      readSessionFromRequest.mockResolvedValue(
        session({ role: 'seguridad_plu_arg', permissions: ['admin.checkin.execute'], eventSlug: 'torneo', eventId: EVENT_ID }),
      )
      expect((await request_(server, '/api/tickets/checkin/pulse/torneo/request')).status).toBe(403)
      readSessionFromRequest.mockResolvedValue(
        session({ role: 'admin_plu_arg', permissions: ['admin.checkin.execute', 'admin.checkin.audit'] }),
      )
      const response = await request_(server, '/api/tickets/checkin/pulse/torneo/request', { note: 'Arranca la tanda 3' })
      expect(response.status).toBe(201)
      expect(request).toHaveBeenCalledWith(EVENT_ID, {
        requestedBy: 'Staff Uno · staff@plu.test',
        note: 'Arranca la tanda 3',
      })
    } finally {
      await server.close()
    }
  })
})

function request_(server, path, body = {}) {
  return request(server, 'POST', path, body)
}

describe('tiempos de atención de los problemas', () => {
  it('mediana de resolución y el abierto más viejo', () => {
    const resolved = (answered, resolvedAfter) =>
      row({
        id: `r${answered}`,
        ok: false,
        note: 'algo pasa',
        status: 'resolved',
        answered_at: minutesAgo(answered),
        resolved_at: minutesAgo(answered - resolvedAfter),
        resolved_by: 'Org',
      })
    const open = row({ id: 'o1', ok: false, note: 'sin señal', status: 'open', answered_at: minutesAgo(25) })
    const summary = summarizePulses([resolved(90, 10), resolved(60, 4), resolved(30, 20), open], [open], { now: NOW })
    expect(summary.totals.resolvedInWindow).toBe(3)
    expect(summary.totals.resolveMedianMinutes).toBe(10)
    expect(summary.totals.oldestOpenMinutes).toBe(25)
  })

  it('sin problemas no inventa tiempos', () => {
    const summary = summarizePulses([row({ answered_at: minutesAgo(5) })], [], { now: NOW })
    expect(summary.totals.resolveMedianMinutes).toBeNull()
    expect(summary.totals.oldestOpenMinutes).toBeNull()
  })
})

describe('señal y cola del teléfono', () => {
  it('solo cuentan respuestas de menos de 50 min', () => {
    const summary = summarizePulses(
      [
        row({ id: 'a', account_id: 'u1', online: false, pending_offline: 3, answered_at: minutesAgo(70) }),
        row({ id: 'b', account_id: 'u2', online: false, pending_offline: 2, answered_at: minutesAgo(10) }),
      ],
      [],
      { now: NOW },
    )
    expect(summary.totals).toMatchObject({ offlinePeople: 1, pendingOffline: 2, activePeople: 2 })
  })
})

describe('lista de resueltos', () => {
  it('trae solo los resueltos: muchos abiertos no la vacían ni se mandan dos veces', () => {
    const open = Array.from({ length: 45 }, (_, i) =>
      row({ id: `o${i}`, account_id: `u${i}`, ok: false, status: 'open', note: 'Cámara', answered_at: minutesAgo(1 + i / 10) }),
    )
    const resolved = row({ id: 'r1', ok: false, status: 'resolved', note: 'Señal', resolved_at: minutesAgo(1), answered_at: minutesAgo(30) })
    const summary = summarizePulses([...open, resolved], open, { now: NOW })
    expect(summary.issues.map((issue) => issue.id)).toEqual(['r1'])
    expect(summary.openIssues).toHaveLength(45)
  })
})

describe('estado por área', () => {
  const zones = [
    { name: 'Puerta 1', members: [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Beto' }] },
    { name: 'Calentamiento', members: [{ id: 'u3', name: 'Caro' }] },
    { name: 'Puerta 2', members: [] },
    {
      name: 'Puerta noche',
      shiftStart: new Date(NOW + 3 * 60 * 60_000).toISOString(),
      members: [{ id: 'u9', name: 'Nico' }],
    },
  ]

  it('cuenta por zona asignada, marca el área en silencio y nombra a quién falta', () => {
    const summary = summarizePulses(
      [
        row({ id: 'a', account_id: 'u1', gate: 'Puerta 1', answered_at: minutesAgo(5) }),
        // Sin zona asignada: cuenta por el puesto con el que contestó.
        row({ id: 'b', account_id: 'admin', account_label: 'Nico Admin', gate: null, answered_at: minutesAgo(8) }),
      ],
      [],
      { now: NOW },
    )
    const areas = summarizePulseAreas(summary.people, summary.openIssues, zones, NOW)
    expect(areas.map((area) => [area.name, area.state])).toEqual([
      ['Puerta 1', 'ok'],
      ['Calentamiento', 'silent'],
      // En turno y sin nadie asignado: no es «Fuera de turno».
      ['Puerta 2', 'unstaffed'],
      ['Puerta noche', 'idle'],
      [null, 'ok'],
    ])
    expect(areas[0]).toMatchObject({ assigned: 2, active: 1, ok: 1, silentMembers: ['Beto'] })
    expect(areas[1]).toMatchObject({ assigned: 1, active: 0, silentMembers: ['Caro'] })
    // Fuera de turno no se espera respuesta: no se nombra a nadie.
    expect(areas[3]).toMatchObject({ onShift: false, silentMembers: [] })
  })

  it('un problema abierto pone el área en rojo aunque la persona ya no esté activa', () => {
    const open = row({ id: 'x', account_id: 'u3', gate: 'Calentamiento', ok: false, status: 'open', note: 'Cámara', answered_at: minutesAgo(200) })
    const summary = summarizePulses([], [open], { now: NOW })
    const areas = summarizePulseAreas(summary.people, summary.openIssues, zones, NOW)
    expect(areas.find((area) => area.name === 'Calentamiento')).toMatchObject({ state: 'issue', openIssues: 1 })
  })

  it('una persona atrasada pone el área en atrasada; si cambió de zona cuenta en la nueva', () => {
    const summary = summarizePulses(
      [row({ id: 'c', account_id: 'u3', gate: 'Puerta 1', answered_at: minutesAgo(70) })],
      [],
      { now: NOW },
    )
    const areas = summarizePulseAreas(summary.people, summary.openIssues, zones, NOW)
    expect(areas.find((area) => area.name === 'Calentamiento')).toMatchObject({ state: 'late', late: 1, active: 1 })
    expect(areas.find((area) => area.name === 'Puerta 1')).toMatchObject({ state: 'silent', active: 0 })
  })

  it('el tablero trae las áreas y el total de áreas en silencio; sin zonas no se rompe', async () => {
    const summary = vi.fn(async () =>
      summarizePulses([row({ id: 'a', account_id: 'u1', answered_at: minutesAgo(5) })], [], { now: NOW }),
    )
    const findMany = vi.fn(async () => [
      { name: 'Puerta', shiftStart: null, shiftEnd: null, members: [{ id: 'u1', email: 'ana@plu.test', profile: { displayName: null, firstName: 'Ana', lastName: 'Pérez' } }] },
      { name: 'Calor', shiftStart: null, shiftEnd: null, members: [{ id: 'u3', email: 'caro@plu.test', profile: null }] },
    ])
    const admin = session({ role: 'admin_plu_arg', permissions: ['admin.checkin.execute', 'admin.checkin.audit', 'admin.audit.read'] })
    let server = await listen(buildApp({ summary }, { eventSecurityZone: { findMany } }))
    try {
      readSessionFromRequest.mockResolvedValue(admin)
      const body = await (await request(server, 'GET', '/api/tickets/checkin/pulse/torneo')).json()
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { eventSlug: 'torneo' } }))
      expect(body.totals.silentAreas).toBe(1)
      expect(body.areas.map((area) => area.state)).toEqual(['ok', 'silent'])
      expect(body.areas[1].silentMembers).toEqual(['caro@plu.test'])
    } finally {
      await server.close()
    }

    vi.spyOn(console, 'warn').mockImplementation(() => {})
    server = await listen(buildApp({ summary }, { eventSecurityZone: { findMany: vi.fn(async () => { throw new Error('caída') }) } }))
    try {
      readSessionFromRequest.mockResolvedValue(admin)
      const response = await request(server, 'GET', '/api/tickets/checkin/pulse/torneo')
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.totals.silentAreas).toBe(0)
      expect(body.areas).toEqual([expect.objectContaining({ name: 'Puerta', zone: false, state: 'ok' })])
    } finally {
      await server.close()
    }
  })
})
