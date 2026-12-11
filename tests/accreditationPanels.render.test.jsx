import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventCommandCenter from '../src/components/admin/AdminEventCommandCenter.jsx'
import AdminPaperDigitization from '../src/components/admin/AdminPaperDigitization.jsx'
import { parsePaperLines } from '../src/lib/paperSheetLines.js'

afterEach(cleanup)

const NOW = new Date().toISOString()

const SNAPSHOT = {
  event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic' },
  serverNow: NOW,
  people: {
    ticketsIssued: 400,
    ticketsPending: 3,
    ticketsCancelled: 2,
    competitorsConfirmed: 120,
    competitorsPending: 4,
    spectatorsInToday: 100,
    spectatorsInTotal: 180,
    competitorsInToday: 30,
    competitorsInTotal: 60,
  },
  rate: {
    minutes: 3,
    series: [
      { minute: NOW, count: 2 },
      { minute: NOW, count: 0 },
      { minute: NOW, count: 5 },
    ],
  },
  byGate: [{ gate: 'Puerta Norte', count: 70 }],
  attempts: {
    alreadyUsed: 7,
    invalid: 3,
    notEligible: 1,
    deniedByStaff: 2,
    offline: 4,
    rejectedOffline: 2,
    paperAdmitted: 9,
    paperRejected: 1,
  },
  stations: [
    {
      station: 'dev-1',
      label: 'Ana · ana@plu.test',
      gate: 'Puerta Norte',
      lastScanAt: NOW,
      scansLast15: 12,
      admittedToday: 50,
      offlineToday: 4,
    },
  ],
}

describe('AdminEventCommandCenter', () => {
  it('muestra personas, no intentos, con el porcentaje sobre emitidas y los conflictos', async () => {
    const onLoad = vi.fn(async () => SNAPSHOT)
    render(
      <I18nProvider>
        <AdminEventCommandCenter eventSlug="pitbull-classic-2026" onLoad={onLoad} />
      </I18nProvider>,
    )
    expect(await screen.findByText('Espectadores hoy')).toBeTruthy()
    expect(screen.getByText('de 400 entradas emitidas · 25%')).toBeTruthy()
    expect(screen.getByText('2 rechazados al sincronizar')).toBeTruthy()
    // El "No pasa" de Seguridad (20280121100000) se ve junto a los rechazos.
    expect(screen.getByText('3 QR inválidos · 1 no habilitados · 2 "No pasa"')).toBeTruthy()
    expect(
      screen.getByText('Planillas de papel hoy: 9 filas registradas como ingreso y 1 para revisar.'),
    ).toBeTruthy()
    // El último punto (5) es el minuto en curso: "último minuto" es el 0 del
    // minuto completo anterior y el promedio es de los completos (2 y 0).
    expect(
      screen.getByText('Promedio de 10 min completos: 1/min · minuto en curso: 5'),
    ).toBeTruthy()
    // "N sin señal" del puesto: con 20280128150000 son los ingresos que subió
    // su cola (un subconjunto de "Ingresos hoy").
    expect(screen.getByText('50 · 4 sin señal')).toBeTruthy()
    // Sin `admittedLast15` (función anterior) la columna queda como antes.
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.getByText('Ana · ana@plu.test')).toBeTruthy()
    expect(onLoad).toHaveBeenCalledWith('pitbull-classic-2026')
  })

  it('con la función anterior del tablero (sin deniedByStaff ni previewed) no inventa números', async () => {
    const { deniedByStaff: _omit, ...oldAttempts } = SNAPSHOT.attempts
    const onLoad = vi.fn(async () => ({ ...SNAPSHOT, attempts: oldAttempts }))
    const { container } = render(
      <I18nProvider>
        <AdminEventCommandCenter eventSlug="pitbull-classic-2026" onLoad={onLoad} />
      </I18nProvider>,
    )
    expect(await screen.findByText('3 QR inválidos · 1 no habilitados')).toBeTruthy()
    expect(container.textContent).not.toMatch(/undefined|NaN|No pasa/)
  })

  it('compara competidores contra los de hoy, resume los rechazos y da el ritmo por puesto', async () => {
    const onLoad = vi.fn(async () => ({
      ...SNAPSHOT,
      people: { ...SNAPSHOT.people, competitorsExpectedToday: 60 },
      attempts: { ...SNAPSHOT.attempts, admitted: 87 },
      stations: [{ ...SNAPSHOT.stations[0], admittedLast15: 9 }],
    }))
    render(
      <I18nProvider>
        <AdminEventCommandCenter eventSlug="pitbull-classic-2026" onLoad={onLoad} />
      </I18nProvider>,
    )
    // 30 de 60 que compiten hoy, no de los 120 confirmados de los dos días.
    expect(await screen.findByText('de 60 que compiten hoy · 50%')).toBeTruthy()
    expect(
      screen.getByText('Rechazos de hoy: 13 de 100 intentos (13%). El más frecuente: entrada ya usada.'),
    ).toBeTruthy()
    expect(screen.getByText('9 ingresos · 12 escaneos')).toBeTruthy()
  })

  it('dice hace cuánto fue el último ingreso registrado', async () => {
    const lastCheckInAt = new Date(Date.parse(NOW) - 7.5 * 60_000).toISOString()
    render(
      <I18nProvider>
        <AdminEventCommandCenter eventSlug="pitbull-classic-2026" onLoad={vi.fn(async () => ({ ...SNAPSHOT, lastCheckInAt }))} />
      </I18nProvider>,
    )
    expect(await screen.findByText(/Último ingreso registrado: .* \(hace 7 min\)\./)).toBeTruthy()
  })

  it('si falta la migración lo dice con todas las letras', async () => {
    const error = Object.assign(new Error('Error interno'), {
      status: 503,
      body: { code: 'command_center_unavailable' },
    })
    render(
      <I18nProvider>
        <AdminEventCommandCenter eventSlug="x" onLoad={vi.fn(async () => Promise.reject(error))} />
      </I18nProvider>,
    )
    expect(await screen.findByText(/Falta aplicar la migración del tablero/)).toBeTruthy()
  })
})

describe('parsePaperLines', () => {
  it('lee ref, hora, iniciales y observación con la fecha del día', () => {
    const { entries, invalid } = parsePaperLines(
      'tck-00012 14:05 JP\nINS-1A2B3C4D 9.07 MR sin pulsera\n\nbasura\nTCK-1 25:00',
      '2026-12-12',
    )
    expect(entries).toEqual([
      { ref: 'TCK-00012', markedAt: '2026-12-12T14:05:00-03:00', operator: 'JP' },
      {
        ref: 'INS-1A2B3C4D',
        markedAt: '2026-12-12T09:07:00-03:00',
        operator: 'MR',
        note: 'sin pulsera',
      },
    ])
    expect(invalid).toEqual([3, 4])
  })
})

describe('AdminPaperDigitization', () => {
  it('manda las filas, muestra el choque y deja en el cuadro solo lo que no entró', async () => {
    const onSubmit = vi.fn(async () => ({
      listReference: 'LST-PITBULL-CLASSIC-AM-v1',
      listStatus: 'superseded',
      results: [
        { ref: 'TCK-00012', outcome: 'checked_in' },
        {
          ref: 'TCK-00013',
          outcome: 'already_used',
          previous: { at: '2026-12-12T13:00:00Z', gate: 'Puerta 2', sameList: false },
        },
      ],
    }))
    render(
      <I18nProvider>
        <AdminPaperDigitization eventSlug="pitbull-classic-2026" onSubmit={onSubmit} />
      </I18nProvider>,
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Número de listado' }), {
      target: { value: 'LST-PITBULL-CLASSIC-AM-v1' },
    })
    const lines = screen.getByRole('textbox', { name: 'Filas marcadas' })
    fireEvent.change(lines, { target: { value: 'TCK-00012 14:05 JP\nTCK-00013 14:06 JP' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar filas (2)' }))

    expect(await screen.findByText('1 de 2 filas registradas como ingreso.')).toBeTruthy()
    expect(screen.getByText('Conflicto: ya ingresó')).toBeTruthy()
    expect(screen.getByText('Listado reemplazado por una versión nueva')).toBeTruthy()
    await waitFor(() => expect(lines.value).toBe('TCK-00013 14:06 JP'))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      eventSlug: 'pitbull-classic-2026',
      listReference: 'LST-PITBULL-CLASSIC-AM-v1',
    })
  })

  it('no manda nada con líneas mal escritas', () => {
    const onSubmit = vi.fn()
    render(
      <I18nProvider>
        <AdminPaperDigitization eventSlug="x" onSubmit={onSubmit} />
      </I18nProvider>,
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Número de listado' }), {
      target: { value: 'LST-X-AZ-v1' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Filas marcadas' }), {
      target: { value: 'TCK-1 14:05\nsin hora' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar filas (1)' }))
    expect(screen.getByRole('alert').textContent).toContain('2')
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
