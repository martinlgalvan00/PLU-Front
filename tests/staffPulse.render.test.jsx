import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
  readPulseOutbox,
} from '../src/lib/staffPulse.js'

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

describe('StaffPulsePrompt', () => {
  const due = () => markPulseAnswered(EVENT, ACCOUNT, Date.now() - PULSE_INTERVAL_MS - 1_000)

  it('antes de la hora no pregunta', () => {
    markPulseAnswered(EVENT, ACCOUNT, Date.now())
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={vi.fn()} />)
    expect(screen.queryByText('¿Está todo OK en tu puesto?')).toBeNull()
  })

  it('Sí es un toque: manda, agradece y no vuelve a preguntar hasta dentro de 40 min', async () => {
    due()
    const send = vi.fn().mockResolvedValue({})
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} pendingOffline={2} online send={send} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, todo OK' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0][0]).toMatchObject({ eventSlug: EVENT, ok: true, pendingOffline: 2, online: true })
    expect(screen.getByText('Listo, gracias.')).toBeTruthy()
    expect(nextPulseDueAt({ lastAnsweredAt: Date.now(), openedAt: 0 }) - Date.now()).toBeGreaterThan(
      PULSE_INTERVAL_MS - 5_000,
    )
  })

  it('No exige contar qué pasa antes de mandar', async () => {
    due()
    const send = vi.fn().mockResolvedValue({})
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={send} />)
    fireEvent.click(await screen.findByRole('button', { name: 'No, hay un problema' }))
    fireEvent.click(screen.getByRole('button', { name: 'Avisar a la organización' }))
    expect(screen.getByRole('alert').textContent).toMatch(/Escribí qué pasa/)
    expect(send).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Sin señal' }))
    fireEvent.change(screen.getByLabelText('Contanos qué pasa'), {
      target: { value: 'En calor no hay señal' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Avisar a la organización' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0][0]).toMatchObject({
      ok: false,
      note: 'En calor no hay señal',
      topics: ['signal'],
    })
  })

  it('se esconde mientras hay un ingreso en pantalla y vuelve al liberarse', async () => {
    due()
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} send={vi.fn()} />)
    await screen.findByText('¿Está todo OK en tu puesto?')
    act(() => setDoorBusy(true))
    expect(screen.queryByText('¿Está todo OK en tu puesto?')).toBeNull()
    act(() => setDoorBusy(false))
    expect(screen.getByText('¿Está todo OK en tu puesto?')).toBeTruthy()
  })

  it('no tapa una ficha que espera Pasa/No pasa', async () => {
    due()
    withI18n(<StaffPulsePrompt eventSlug={EVENT} accountId={ACCOUNT} hidden send={vi.fn()} />)
    await act(async () => {})
    expect(screen.queryByText('¿Está todo OK en tu puesto?')).toBeNull()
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
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    await waitFor(() => expect(onResolve).toHaveBeenCalledWith(EVENT, 'i1', 'Le llevamos un router'))
    await waitFor(() => expect(onLoad).toHaveBeenCalledTimes(2))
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
