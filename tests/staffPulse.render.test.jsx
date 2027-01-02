import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import StaffPulsePrompt from '../src/components/security/StaffPulsePrompt.jsx'
import SecurityPulseBoard from '../src/components/admin/SecurityPulseBoard.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { setDoorBusy } from '../src/lib/doorActivity.js'
import {
  PULSE_FIRST_DELAY_MS,
  PULSE_INTERVAL_MS,
  buildPulsePayload,
  enqueuePulse,
  flushPulseOutbox,
  markPulseAnswered,
  nextPulseDueAt,
  pulseRequestApplies,
  readPulseOutbox,
  readPulseState,
} from '../src/lib/staffPulse.js'
import { pulseVerdict } from '../src/lib/staffPulseVerdict.js'
import {
  __resetClientErrorReporter,
  clientErrorCountSince,
  reportClientError,
} from '../src/lib/clientErrorReporter.js'

/**
 * Pulso del equipo: cuándo se pregunta "¿Está todo OK?", qué sale para el
 * servidor, qué pasa sin señal y qué ve quien mira Métricas.
 */

const EVENT = 'torneo-a'
const ACCOUNT = 'staff-1'
const withI18n = (ui) => render(<I18nProvider>{ui}</I18nProvider>)

beforeEach(() => {
  window.localStorage.clear()
  setDoorBusy(false)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('nextPulseDueAt', () => {
  it('la primera a los 3 min de abrir; después, 40 min desde la última', () => {
    expect(nextPulseDueAt({ openedAt: 1_000, now: 1_000 })).toBe(1_000 + PULSE_FIRST_DELAY_MS)
    expect(nextPulseDueAt({ lastAnsweredAt: 5_000, openedAt: 1_000, now: 6_000 })).toBe(
      5_000 + PULSE_INTERVAL_MS,
    )
  })

  it('una hora guardada en el futuro (reloj cambiado) no posterga la pregunta', () => {
    expect(nextPulseDueAt({ lastAnsweredAt: 99_000, openedAt: 1_000, now: 2_000 })).toBe(
      1_000 + PULSE_FIRST_DELAY_MS,
    )
  })
})

describe('buildPulsePayload', () => {
  it('un Sí no lleva nota; un No lleva nota y temas válidos', () => {
    const yes = buildPulsePayload({ eventSlug: EVENT, ok: true, note: 'x', id: 'a', now: 0 })
    expect(yes).toEqual({ id: 'a', eventSlug: EVENT, ok: true, answeredAt: new Date(0).toISOString() })
    const no = buildPulsePayload({
      eventSlug: EVENT,
      ok: false,
      note: '  sin señal ',
      topics: ['signal', 'nope', 'signal'],
      pendingOffline: 3,
      online: false,
      id: 'b',
      now: 0,
    })
    expect(no).toMatchObject({ note: 'sin señal', topics: ['signal'], pendingOffline: 3, online: false })
  })
})

describe('cola sin señal', () => {
  it('sin red queda en cola y sale cuando vuelve; un 400 no se reintenta', async () => {
    enqueuePulse({ id: 'p1', eventSlug: EVENT, ok: true, answeredAt: new Date().toISOString() }, ACCOUNT)
    enqueuePulse({ id: 'p2', eventSlug: EVENT, ok: true, answeredAt: new Date().toISOString() }, ACCOUNT)

    const offline = vi.fn().mockRejectedValue(Object.assign(new Error('red'), { status: 0 }))
    await expect(flushPulseOutbox(offline, ACCOUNT)).resolves.toMatchObject({ sent: 0, left: 2 })
    expect(offline).toHaveBeenCalledTimes(1)

    const send = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('mal'), { status: 400 }))
      .mockResolvedValueOnce({})
    await expect(flushPulseOutbox(send, ACCOUNT)).resolves.toMatchObject({ sent: 1, left: 0 })
    // El dueño no viaja al servidor.
    expect(send.mock.calls[1][0]).not.toHaveProperty('owner')
  })

  it('con otra cuenta en el teléfono, lo de la anterior no sale a su nombre', async () => {
    enqueuePulse({ id: 'p1', eventSlug: EVENT, ok: true, answeredAt: new Date().toISOString() }, 'otra')
    const send = vi.fn().mockResolvedValue({})
    await flushPulseOutbox(send, ACCOUNT)
    expect(send).not.toHaveBeenCalled()
    expect(readPulseOutbox()).toHaveLength(1)
  })
})

describe('cola: lo que no se puede perder', () => {
  it('una respuesta que entra mientras se vacía la cola sale en la misma tanda', async () => {
    enqueuePulse({ id: 'viejo', eventSlug: EVENT, ok: true, answeredAt: new Date().toISOString() }, ACCOUNT)
    let release
    const send = vi.fn().mockImplementationOnce(() => new Promise((resolve) => (release = resolve))).mockResolvedValue({})
    const first = flushPulseOutbox(send, ACCOUNT)
    enqueuePulse({ id: 'nuevo', eventSlug: EVENT, ok: false, note: 'Cámara', answeredAt: new Date().toISOString() }, ACCOUNT)
    const second = flushPulseOutbox(send, ACCOUNT)
    release({})
    await first
    await expect(second).resolves.toMatchObject({ left: 0 })
    expect(send.mock.calls.map(([item]) => item.id)).toEqual(['viejo', 'nuevo'])
    expect(send.mock.calls[0][0].sentAt).toEqual(expect.any(String))
  })

  it('con la sesión vencida (401) la respuesta espera; un 403 no se reintenta', async () => {
    enqueuePulse({ id: 'p1', eventSlug: EVENT, ok: true, answeredAt: new Date().toISOString() }, ACCOUNT)
    const expired = vi.fn().mockRejectedValue(Object.assign(new Error('sesión'), { status: 401 }))
    await expect(flushPulseOutbox(expired, ACCOUNT)).resolves.toMatchObject({ sent: 0, left: 1 })
    const forbidden = vi.fn().mockRejectedValue(Object.assign(new Error('no'), { status: 403 }))
    await expect(flushPulseOutbox(forbidden, ACCOUNT)).resolves.toMatchObject({ left: 0 })
  })
})

describe('StaffPulsePrompt', () => {
  const due = () => markPulseAnswered(EVENT, ACCOUNT, Date.now() - PULSE_INTERVAL_MS - 1_000)

  it('antes de la hora no pregunta', () => {
    markPulseAnswered(EVENT, ACCOUNT, Date.now())
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={vi.fn()} />)
    expect(screen.queryByText('¿Todo OK en tu puesto?')).toBeNull()
  })

  it('Sí es un toque: manda, agradece y no vuelve a preguntar hasta dentro de 40 min', async () => {
    due()
    const send = vi.fn().mockResolvedValue({})
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} pendingOffline={2} online send={send} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Todo OK' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0][0]).toMatchObject({ eventSlug: EVENT, ok: true, pendingOffline: 2, online: true })
    expect(screen.getByText('Gracias. La próxima, en 40 min.')).toBeTruthy()
    expect(nextPulseDueAt({ lastAnsweredAt: Date.now(), openedAt: 0 }) - Date.now()).toBeGreaterThan(
      PULSE_INTERVAL_MS - 5_000,
    )
  })

  it('Problema: con tocar un tema alcanza; sin tema ni detalle no sale', async () => {
    due()
    const send = vi.fn().mockResolvedValue({})
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={send} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Problema' }))
    // El foco va al título: no se abre el teclado solo.
    expect(document.activeElement?.textContent).toBe('¿Qué pasa?')
    fireEvent.click(screen.getByRole('button', { name: 'Avisar' }))
    expect(screen.getByRole('alert').textContent).toMatch(/Elegí qué pasa/)
    expect(send).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Sin señal' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fila larga' }))
    fireEvent.click(screen.getByRole('button', { name: 'Avisar' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // Sin detalle escrito, la explicación son los temas.
    expect(send.mock.calls[0][0]).toMatchObject({
      ok: false,
      note: 'Sin señal · Fila larga',
      topics: ['signal', 'crowd'],
    })
  })

  it('Problema con detalle escrito manda el detalle', async () => {
    due()
    const send = vi.fn().mockResolvedValue({})
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={send} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Problema' }))
    fireEvent.change(screen.getByLabelText('Detalle (opcional)'), {
      target: { value: 'En calor no hay señal' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Avisar' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0][0]).toMatchObject({ ok: false, note: 'En calor no hay señal' })
    expect(send.mock.calls[0][0].topics).toBeUndefined()
  })

  it('salir del puesto y volver no vuelve a contar los errores ya informados', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const start = Date.parse('2026-12-12T13:00:00.000Z')
      vi.setSystemTime(start)
      __resetClientErrorReporter()
      reportClientError(new Error('falló la cámara'))
      reportClientError(new Error('falló la red'))
      // Esos dos ya viajaron con la respuesta anterior.
      markPulseAnswered(EVENT, ACCOUNT, start + 1_000)
      vi.setSystemTime(start + PULSE_INTERVAL_MS + 60_000)
      reportClientError(new Error('falló el sonido'))
      const send = vi.fn().mockResolvedValue({})
      // Montaje nuevo: la persona fue a Mi cuenta y volvió al puesto.
      withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={send} />)
      fireEvent.click(await screen.findByRole('button', { name: 'Todo OK' }))
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      expect(send.mock.calls[0][0]).toMatchObject({ clientErrors: 1 })
    } finally {
      vi.useRealTimers()
    }
  })

    it('Escape vuelve a la pregunta; nombra el puesto', async () => {
    due()
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} gate="Puerta 1" send={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Problema' }))
    fireEvent.keyDown(screen.getByRole('button', { name: 'Sin señal' }), { key: 'Escape' })
    expect(screen.getByText('¿Todo OK en Puerta 1?')).toBeTruthy()
  })

  it('sin contestar en 90 s se achica a una pastilla que vuelve a abrirse', async () => {
    due()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={vi.fn()} />)
      await screen.findByText('¿Todo OK en tu puesto?')
      act(() => vi.advanceTimersByTime(91_000))
      expect(screen.queryByRole('button', { name: 'Todo OK' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '¿Todo OK?' }))
      expect(screen.getByRole('button', { name: 'Todo OK' })).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('se esconde mientras hay un ingreso en pantalla y vuelve al liberarse', async () => {
    due()
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={vi.fn()} />)
    await screen.findByText('¿Todo OK en tu puesto?')
    act(() => setDoorBusy(true))
    expect(screen.queryByText('¿Todo OK en tu puesto?')).toBeNull()
    act(() => setDoorBusy(false))
    expect(screen.getByText('¿Todo OK en tu puesto?')).toBeTruthy()
  })

  it('al abrir el puesto levanta un pedido de chequeo reciente aunque no sea la hora', async () => {
    markPulseAnswered(EVENT, ACCOUNT, Date.now() - 60_000)
    const fetchRequest = vi.fn().mockResolvedValue({
      request: { id: 'r1', requestedAt: new Date(Date.now() - 1_000).toISOString(), requestedBy: 'Agustín' },
      serverNow: new Date().toISOString(),
    })
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={vi.fn()} fetchRequest={fetchRequest} />)
    expect(await screen.findByRole('button', { name: 'Todo OK' })).toBeTruthy()
    expect(fetchRequest).toHaveBeenCalledWith(EVENT)
  })

  it('con el reloj del teléfono adelantado igual abre el pedido', async () => {
    // El teléfono va 20 min adelantado: contestó "a las 12:10" de su reloj, que
    // en el servidor fueron las 11:50; el pedido es de las 12:00 del servidor.
    const skew = 20 * 60_000
    markPulseAnswered(EVENT, ACCOUNT, Date.now() - 10 * 60_000)
    const serverNow = Date.now() - skew
    const fetchRequest = vi.fn().mockResolvedValue({
      request: { id: 'r2', requestedAt: new Date(serverNow - 5 * 60_000).toISOString() },
      serverNow: new Date(serverNow).toISOString(),
    })
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={vi.fn()} fetchRequest={fetchRequest} />)
    expect(await screen.findByRole('button', { name: 'Todo OK' })).toBeTruthy()
  })

  it('un pedido que llega mientras cuenta un Problema no le borra lo que eligió', async () => {
    due()
    const fetchRequest = vi.fn().mockResolvedValue({ request: null })
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={vi.fn()} fetchRequest={fetchRequest} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Problema' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sin señal' }))
    fetchRequest.mockResolvedValue({
      request: { id: 'r3', requestedAt: new Date().toISOString() },
      serverNow: new Date().toISOString(),
    })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(fetchRequest).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('button', { name: 'Sin señal' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('no tapa una ficha que espera Pasa/No pasa', async () => {
    due()
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} hidden send={vi.fn()} />)
    await act(async () => {})
    expect(screen.queryByText('¿Todo OK en tu puesto?')).toBeNull()
  })
})

describe('SecurityPulseBoard', () => {
  const board = {
    serverNow: new Date().toISOString(),
    intervalMinutes: 40,
    graceMinutes: 10,
    bucketMinutes: 20,
    windowHours: 8,
    totals: {
      answersLastHour: 3,
      okLastHour: 2,
      issuesLastHour: 1,
      okRateLastHour: 67,
      openIssues: 1,
      activePeople: 2,
      okPeople: 1,
      latePeople: 0,
      issuePeople: 1,
      pendingOffline: 4,
    },
    people: [
      {
        accountId: 'u2',
        name: 'Beto',
        role: 'Seguridad',
        gate: 'Calor',
        lastAnsweredAt: new Date().toISOString(),
        lastOk: false,
        lastStatus: 'open',
        pendingOffline: 4,
        online: false,
        answers: 2,
        issues: 1,
        state: 'issue',
      },
    ],
    series: [{ start: new Date().toISOString(), ok: 2, issues: 1 }],
    openIssues: [
      {
        id: 'i1',
        name: 'Beto',
        gate: 'Calor',
        ok: false,
        note: 'En calor no hay señal',
        topics: ['signal'],
        pendingOffline: 4,
        online: false,
        answeredAt: new Date().toISOString(),
        status: 'open',
      },
    ],
    issues: [],
  }

  it('muestra el problema abierto y lo marca resuelto con la nota', async () => {
    const onLoad = vi.fn().mockResolvedValue(board)
    const onResolve = vi.fn().mockResolvedValue({})
    withI18n(<SecurityPulseBoard eventSlug={EVENT} onLoad={onLoad} onResolve={onResolve} />)
    expect(await screen.findByText('En calor no hay señal')).toBeTruthy()
    expect(screen.getByText('67 %')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Marcar resuelto' }))
    fireEvent.change(screen.getByLabelText('¿Qué se hizo? (opcional)'), {
      target: { value: 'Le llevamos un router' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar resolución' }))
    await waitFor(() => expect(onResolve).toHaveBeenCalledWith(EVENT, 'i1', 'Le llevamos un router'))
    await waitFor(() => expect(onLoad).toHaveBeenCalledTimes(2))
  })

  it('por área: en orden, en silencio con quién falta, y el motivo en el veredicto', async () => {
    const onLoad = vi.fn().mockResolvedValue({
      ...board,
      totals: { ...board.totals, openIssues: 0, silentAreas: 1 },
      openIssues: [],
      areas: [
        { name: 'Puerta 1', zone: true, onShift: true, state: 'ok', assigned: 2, active: 2, ok: 2, late: 0, issue: 0, openIssues: 0, silentMembers: [], lastAnsweredAt: new Date().toISOString() },
        { name: 'Calor', zone: true, onShift: true, state: 'silent', assigned: 1, active: 0, ok: 0, late: 0, issue: 0, openIssues: 0, silentMembers: ['Caro'], lastAnsweredAt: null },
        { name: null, zone: false, onShift: true, state: 'ok', assigned: 0, active: 1, ok: 1, late: 0, issue: 0, openIssues: 0, silentMembers: [], lastAnsweredAt: null },
      ],
    })
    withI18n(<SecurityPulseBoard eventSlug={EVENT} onLoad={onLoad} />)
    const list = await screen.findByRole('list', { name: 'Estado de cada área' })
    const items = within(list).getAllByRole('listitem')
    expect(items.map((item) => item.getAttribute('data-state'))).toEqual(['ok', 'silent', 'ok'])
    expect(within(items[0]).getByText(/2 de 2 contestaron/)).toBeTruthy()
    expect(within(items[1]).getByText('Sin respuestas')).toBeTruthy()
    expect(within(items[1]).getByText('Faltan: Caro')).toBeTruthy()
    expect(within(items[2]).getByText('Sin puesto asignado')).toBeTruthy()
    expect(screen.getByText('Áreas en turno sin ninguna respuesta: 1')).toBeTruthy()
  })

  it('sin la migración lo dice en vez de un error genérico', async () => {
    const onLoad = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('x'), { status: 503, body: { code: 'pulse_unavailable' } }),
      )
    withI18n(<SecurityPulseBoard eventSlug={EVENT} onLoad={onLoad} />)
    expect(await screen.findByText(/Falta aplicar la migración del pulso/)).toBeTruthy()
  })
})

describe('pedido de chequeo en el teléfono', () => {
  const now = Date.parse('2026-12-12T15:00:00Z')
  const request = { id: 'r1', requestedAt: new Date(now - 60_000).toISOString() }

  it('abre la pregunta si es reciente y no se contestó después', () => {
    expect(pulseRequestApplies(request, { now })).toBe(true)
    // Ya contestó después del pedido, o ese mismo pedido.
    expect(pulseRequestApplies(request, { lastAnsweredAt: now - 30_000, now })).toBe(false)
    expect(pulseRequestApplies(request, { lastRequestId: 'r1', now })).toBe(false)
    // Un pedido de hace más de 15 min (reconectó tarde) no abre nada.
    expect(pulseRequestApplies({ id: 'r0', requestedAt: new Date(now - 16 * 60_000).toISOString() }, { now })).toBe(false)
    expect(pulseRequestApplies(null, { now })).toBe(false)
  })

  it('al contestar recuerda el pedido sin perder la hora', () => {
    markPulseAnswered(EVENT, ACCOUNT, 1_000, 'r1')
    markPulseAnswered(EVENT, ACCOUNT, 2_000)
    expect(readPulseState(EVENT, ACCOUNT)).toEqual({ lastAnsweredAt: 2_000, lastRequestId: 'r1' })
  })

  it('la respuesta lleva errores y pedido', () => {
    const payload = buildPulsePayload({ eventSlug: EVENT, ok: true, clientErrors: 2, requestId: 'r1', id: 'a', now: 0 })
    expect(payload).toMatchObject({ clientErrors: 2, requestId: 'r1' })
  })

  it('cuenta los errores de la pestaña aunque no se reporten (tests/dev)', () => {
    __resetClientErrorReporter()
    const before = Date.now()
    reportClientError(new Error('falló la cámara'))
    reportClientError({ name: 'AbortError', message: 'cancelado' })
    expect(clientErrorCountSince(before)).toBe(1)
    expect(clientErrorCountSince(Date.now() + 1_000)).toBe(0)
    __resetClientErrorReporter()
  })
})

describe('pulseVerdict', () => {
  const base = { totals: { activePeople: 3, openIssues: 0, latePeople: 0, clientErrorsLastHour: 0 }, releases: [] }

  it('todo en orden sin motivos; sin nadie, neutral', () => {
    expect(pulseVerdict(base)).toEqual({ tone: 'ok', reasons: [] })
    expect(pulseVerdict({ totals: {} }).tone).toBe('neutral')
  })

  it('un problema abierto manda; versiones viejas y faltantes suman motivos', () => {
    const verdict = pulseVerdict({
      ...base,
      // Los viejos los cuenta el servidor contra su propia versión.
      totals: { ...base.totals, openIssues: 1, clientErrorsLastHour: 4, outdatedPeople: 1 },
      releases: [{ release: 'a', people: 2, current: true }, { release: 'b', people: 1, current: false }],
      lastRequest: { open: true, missing: [{ accountId: 'u3', name: 'Caro' }] },
    })
    expect(verdict.tone).toBe('danger')
    expect(verdict.reasons.map((reason) => [reason.key, reason.count])).toEqual([
      ['openIssues', 1],
      ['missing', 1],
      ['errors', 4],
      ['releases', 1],
    ])
  })

  it('un pedido de hace más de 50 min ya no pone ámbar por los que faltan', () => {
    const verdict = pulseVerdict({
      ...base,
      lastRequest: { open: false, missing: [{ accountId: 'u3', name: 'Caro' }] },
    })
    expect(verdict.reasons.map((reason) => reason.key)).not.toContain('missing')
  })
})

describe('SecurityPulseBoard: pedir chequeo', () => {
  const board = {
    serverNow: new Date().toISOString(),
    intervalMinutes: 40,
    graceMinutes: 10,
    bucketMinutes: 20,
    windowHours: 8,
    totals: { activePeople: 2, openIssues: 0, latePeople: 0, clientErrorsLastHour: 0, answersLastHour: 2, okLastHour: 2, okRateLastHour: 100 },
    people: [],
    series: [],
    openIssues: [],
    issues: [],
    releases: [{ release: 'index-a.js', people: 2 }],
    lastRequest: {
      id: 'r1',
      requestedAt: new Date().toISOString(),
      requestedBy: 'Agustín',
      note: 'Arranca la tanda 3',
      answered: 1,
      ok: 1,
      issues: 0,
      expected: 2,
      missing: [{ accountId: 'u3', name: 'Caro', gate: 'Pesaje' }],
    },
  }

  it('muestra quién falta, el veredicto y manda el pedido con el motivo', async () => {
    const onLoad = vi.fn().mockResolvedValue(board)
    const onRequest = vi.fn().mockResolvedValue({ request: { id: 'r2' }, recent: false })
    withI18n(<SecurityPulseBoard eventSlug={EVENT} onLoad={onLoad} onRequest={onRequest} />)

    expect(await screen.findByText('Hay cosas para mirar')).toBeTruthy()
    expect(screen.getByText('Faltan contestar el último pedido: 1')).toBeTruthy()
    expect(screen.getByText('Contestaron 1 de 2')).toBeTruthy()
    expect(screen.getByText('Faltan: Caro (Pesaje)')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Pedirle a todo el equipo que conteste ya'), {
      target: { value: 'Corte de luz' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Pedir chequeo ahora/ }))
    await waitFor(() => expect(onRequest).toHaveBeenCalledWith(EVENT, 'Corte de luz'))
    expect(await screen.findByText(/la pregunta les aparece ahora/)).toBeTruthy()
  })
})

describe('SecurityPulseBoard: aviso solo con temas', () => {
  it('no repite los temas como texto', async () => {
    const issue = {
      id: 'i9', name: 'Beto', gate: 'Calor', ok: false, note: 'Sin señal · Fila larga',
      topics: ['signal', 'crowd'], answeredAt: new Date().toISOString(), status: 'open',
    }
    const onLoad = vi.fn().mockResolvedValue({
      serverNow: new Date().toISOString(), totals: { activePeople: 1, openIssues: 1, oldestOpenMinutes: 3 },
      people: [], series: [], openIssues: [issue], issues: [issue], releases: [],
    })
    withI18n(<SecurityPulseBoard eventSlug={EVENT} onLoad={onLoad} />)
    expect(await screen.findByText('El más viejo espera hace 3 min')).toBeTruthy()
    expect(screen.queryByText('Sin señal · Fila larga')).toBeNull()
    expect(screen.getAllByText('Sin señal').length).toBeGreaterThan(0)
  })
})
