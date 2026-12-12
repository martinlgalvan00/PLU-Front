import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { act } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CheckInScanResult from '../src/components/admin/CheckInScanResult.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function renderResult({ validUntil, outcome = 'ready' } = {}) {
  return render(
    <I18nProvider>
      <CheckInScanResult
        canCheckIn
        locale="es-AR"
        onDismiss={() => {}}
        onScanCheckIn={() => {}}
        scanBusy={false}
        scanPersonDoc="30111222"
        scanPersonName="Juana Pérez"
        scanTicketPaid
        scanVerdict={{ Icon: CheckCircle2, tone: 'success' }}
        scanResult={{
          kind: 'ticket',
          outcome,
          canCheckIn: outcome === 'ready',
          status: 'pagada',
          row: {
            id: 'ticket-1',
            type: 'espectador',
            name: 'Juana Pérez',
            document: '30111222',
            ticketTypeName: 'General',
            credentialScopes: ['gate_tickets'],
            status: 'pagada',
            validFrom: '2026-08-15T10:00:00.000Z',
            validUntil,
          },
        }}
      />
    </I18nProvider>,
  )
}

describe('CheckInScanResult: reloj de vigencia', () => {
  it('avisa que vence en un minuto sin bloquear una entrada todavía válida', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-15T12:00:00.000Z'))
    renderResult({ validUntil: '2026-08-15T12:01:00.000Z' })

    // El reloj visible corre por segundo y queda fuera del lector; lo anunciado
    // es la versión por minuto, dentro de un texto oculto a la vista.
    const labels = screen.getAllByText(/vence dentro de 1 minuto/i)
    expect(labels.some((node) => node.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(labels.some((node) => node.classList.contains('visually-hidden'))).toBe(true)
    expect(screen.getByRole('button', { name: /registrar ingreso/i }).disabled).toBe(false)
  })

  it('pasa a vencido al minuto exacto y bloquea el ingreso local', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-15T12:00:00.000Z'))
    renderResult({ validUntil: '2026-08-15T12:00:01.000Z' })

    act(() => vi.advanceTimersByTime(2_000))

    expect(screen.getByText(/credencial vencida/i)).toBeTruthy()
    expect(screen.getByText(/venció hace 1 segundo/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /registrar ingreso/i }).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: /forzar ingreso/i })).toBeNull()
  })

  it('ofrece forzar este ingreso cuando la entrada paga está vencida', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-15T13:00:00.000Z'))
    render(
      <I18nProvider>
        <CheckInScanResult
          canCheckIn
          canForceCheckIn
          locale="es-AR"
          onDismiss={() => {}}
          onForceCheckIn={() => {}}
          onScanCheckIn={() => {}}
          scanBusy={false}
          scanPersonDoc="30111222"
          scanPersonName="Juana Pérez"
          scanTicketPaid
          scanVerdict={{ Icon: CheckCircle2, tone: 'success' }}
          scanResult={{
            kind: 'ticket',
            outcome: 'expired',
            canCheckIn: false,
            status: 'pagada',
            row: {
              status: 'pagada',
              validFrom: '2026-08-15T10:00:00.000Z',
              validUntil: '2026-08-15T12:00:00.000Z',
            },
          }}
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('button', { name: /forzar ingreso/i })).toBeTruthy()
  })

  it('ofrece habilitar una entrada que todavía no está paga', () => {
    render(
      <I18nProvider>
        <CheckInScanResult
          canCheckIn
          canEnableTickets
          locale="es-AR"
          onDismiss={() => {}}
          onEnableTicket={() => {}}
          onRejectTicket={() => {}}
          onScanCheckIn={() => {}}
          scanBusy={false}
          scanPersonDoc="30111222"
          scanPersonName="Juana Pérez"
          scanTicketPaid={false}
          scanVerdict={{ Icon: CheckCircle2, tone: 'warning' }}
          scanResult={{
            kind: 'ticket',
            outcome: 'not_ready',
            canCheckIn: false,
            status: 'pendiente_pago',
            row: { status: 'pendiente_pago', orderId: 'order-1' },
          }}
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('button', { name: /habilitar entrada/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /forzar ingreso/i })).toBeNull()
  })

  it('sin permiso de Finanzas, abre «Aprobar QRs» con esa persona (12/12)', () => {
    const onOpenDoorQueue = vi.fn()
    render(
      <I18nProvider>
        <CheckInScanResult
          canCheckIn
          locale="es-AR"
          onDismiss={() => {}}
          onOpenDoorQueue={onOpenDoorQueue}
          onScanCheckIn={() => {}}
          scanBusy={false}
          scanPersonDoc="30111222"
          scanPersonName="Juana Pérez"
          scanTicketPaid={false}
          scanVerdict={{ Icon: CheckCircle2, tone: 'warning' }}
          scanResult={{
            kind: 'ticket',
            outcome: 'not_ready',
            canCheckIn: false,
            status: 'pendiente_pago',
            row: { status: 'pendiente_pago', orderId: 'order-1', name: 'Juana Pérez' },
          }}
        />
      </I18nProvider>,
    )

    expect(screen.queryByRole('button', { name: /habilitar entrada/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /aprobar su compra/i }))
    expect(onOpenDoorQueue).toHaveBeenCalledWith('Juana Pérez')
  })

  it('con permiso de Finanzas sigue habilitando acá mismo', () => {
    render(
      <I18nProvider>
        <CheckInScanResult
          canCheckIn
          canEnableTickets
          locale="es-AR"
          onDismiss={() => {}}
          onEnableTicket={() => {}}
          onOpenDoorQueue={() => {}}
          onScanCheckIn={() => {}}
          scanBusy={false}
          scanPersonDoc="30111222"
          scanPersonName="Juana Pérez"
          scanTicketPaid={false}
          scanVerdict={{ Icon: CheckCircle2, tone: 'warning' }}
          scanResult={{
            kind: 'ticket',
            outcome: 'not_ready',
            canCheckIn: false,
            status: 'pendiente_pago',
            row: { status: 'pendiente_pago', orderId: 'order-1' },
          }}
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('button', { name: /habilitar entrada/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /aprobar su compra/i })).toBeNull()
  })
})

describe('CheckInScanResult: quiosco de molinete', () => {
  it('no pide confirmación y reenvía el pulso sin otro ingreso', () => {
    const onScanCheckIn = vi.fn()
    const onRetryTurnstile = vi.fn()
    render(
      <I18nProvider>
        <CheckInScanResult
          canCheckIn
          kiosk
          locale="es-AR"
          onDismiss={() => {}}
          onRetryTurnstile={onRetryTurnstile}
          onScanCheckIn={onScanCheckIn}
          scanBusy={false}
          scanPersonDoc="30111222"
          scanPersonName="Juana Pérez"
          scanTicketPaid
          scanVerdict={{ Icon: CheckCircle2, tone: 'success' }}
          turnstileGate="failed"
          scanResult={{
            kind: 'ticket',
            outcome: 'checked_in',
            canCheckIn: true,
            status: 'usada',
            row: { status: 'usada', name: 'Juana Pérez', document: '30111222' },
          }}
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('alert').textContent).toMatch(/el molinete no respondió/i)
    expect(screen.queryByRole('button', { name: /registrar ingreso/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /reenviar pulso/i }))
    expect(onRetryTurnstile).toHaveBeenCalledOnce()
    expect(onScanCheckIn).not.toHaveBeenCalled()
  })
})

describe('CheckInScanResult: habilitado no es registrado', () => {
  function renderWith(scanResult, verdict = { Icon: CheckCircle2, tone: 'action' }) {
    return render(
      <I18nProvider>
        <CheckInScanResult
          canCheckIn
          locale="es-AR"
          onDismiss={() => {}}
          onScanCheckIn={() => {}}
          scanBusy={false}
          scanPersonDoc="···1222"
          scanPersonName="Juana Pérez"
          scanTicketPaid
          scanVerdict={verdict}
          scanResult={{
            kind: 'ticket',
            status: 'pagada',
            row: {
              id: 'ticket-1',
              type: 'espectador',
              name: 'Juana Pérez',
              document: '···1222',
              ticketTypeName: 'General',
              credentialScopes: ['gate_tickets'],
              status: 'pagada',
            },
            ...scanResult,
          }}
        />
      </I18nProvider>,
    )
  }

  it('"habilitado" pide tocar Registrar y no usa el tono de ingreso confirmado', () => {
    const { container } = renderWith({ outcome: 'ready', canCheckIn: true })

    expect(screen.getByText(/tocá registrar para dejarlo pasar/i)).toBeTruthy()
    expect(container.querySelector('.admin-checkin-result--action')).toBeTruthy()
    expect(container.querySelector('.admin-checkin-result--success')).toBeNull()
  })

  it('sin señal aclara que el veredicto salió de la lista local', () => {
    renderWith({ outcome: 'ready', canCheckIn: true, offline: true, localList: true })

    expect(screen.getByText(/validado con la lista local/i)).toBeTruthy()
  })

  it('un QR ya guardado en este teléfono se muestra como ingreso pendiente de sincronizar', () => {
    renderWith(
      { outcome: 'already_used', canCheckIn: false, localPending: true },
      { Icon: CheckCircle2, tone: 'danger' },
    )

    expect(screen.getByText(/ya ingresó por este puesto, pendiente de sincronizar/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /registrar ingreso/i })).toBeNull()
  })
})

describe('CheckInScanResult: ficha del competidor', () => {
  function renderAthlete(row, { outcome = 'ready' } = {}) {
    return render(
      <I18nProvider>
        <CheckInScanResult
          canCheckIn
          locale="es-AR"
          onDismiss={() => {}}
          onScanCheckIn={() => {}}
          scanBusy={false}
          scanPersonDoc="40111222"
          scanPersonName="Martina Gómez"
          scanVerdict={{ Icon: CheckCircle2, tone: 'success' }}
          scanResult={{
            kind: 'registration',
            outcome,
            canCheckIn: outcome === 'ready',
            status: 'pagada',
            row: {
              id: 'reg-1',
              registrationId: '1',
              type: 'atleta',
              name: 'Martina Gómez',
              document: '40111222',
              status: 'pagada',
              ...row,
            },
          }}
        />
      </I18nProvider>,
    )
  }

  it('muestra edad, torneo, día y ronda de hoy, y quién la entrena', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-12T13:00:00.000Z'))
    renderAthlete({
      birthDate: '1998-05-10',
      eventTitle: 'Pitbull Classic 2026',
      portraitUrl: '/api/tickets/credentials/x/portrait?eventSlug=pitbull',
      coaches: { names: ['Ana Ruiz'], source: 'validated', selfCoached: false },
      schedule: {
        dayId: 'd1',
        dayIndex: 0,
        dayLabel: 'Día 1',
        dayDate: '2026-12-12',
        sessionId: 's1',
        sessionName: 'Ronda 1.A',
        platform: 'Plataforma 1',
        startsAt: '2026-12-12T12:00:00.000Z',
      },
    })

    expect(screen.getByText(/28 años/)).toBeTruthy()
    expect(screen.getByText('Pitbull Classic 2026')).toBeTruthy()
    // El día con fecha, la plataforma debajo (se lee como una frase); tanda e
    // inicio en columnas.
    expect(document.querySelector('.admin-checkin-result__compete-day').textContent).toMatch(
      /^Día 1 · .* · Plataforma 1$/,
    )
    expect(screen.getByText('Compite hoy')).toBeTruthy()
    const compete = screen.getByRole('region', { name: 'Compite' })
    expect(within(compete).getByText('Tanda').nextSibling.textContent).toBe('Ronda 1.A')
    expect(within(compete).getByText('Inicio').nextSibling.textContent).toBe('09:00')
    expect(screen.getByText('Ana Ruiz')).toBeTruthy()
    expect(screen.getByText('Validado en el pesaje')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Foto de Martina Gómez' })).toBeTruthy()
  })

  it('otro día lo avisa; sin entrenador lo dice y sin foto no deja hueco', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-12T13:00:00.000Z'))
    renderAthlete({
      coaches: { names: [], source: null, selfCoached: true },
      schedule: { dayId: 'd2', dayIndex: 1, dayLabel: 'Día 2', dayDate: '2026-12-13' },
    })

    expect(screen.getByText('Hoy no compite')).toBeTruthy()
    expect(screen.getByText('Se entrena solo/a')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })

  const doorWindow = {
    validFrom: '2026-12-12T03:00:00.000Z',
    validUntil: '2026-12-14T03:00:00.000Z',
    firstDay: '2026-12-12',
    lastDay: '2026-12-13',
  }

  it('junto al torneo dice qué días abre la puerta', () => {
    renderAthlete({ eventTitle: 'Pitbull Classic 2026', doorWindow })
    expect(screen.getByText('Abre la puerta: 12 dic – 13 dic')).toBeTruthy()
  })

  it('fuera de las fechas del torneo explica por qué no abre', () => {
    renderAthlete({ eventTitle: 'Pitbull Classic 2026', doorWindow }, { outcome: 'expired' })
    expect(screen.getByText('Este QR ya venció')).toBeTruthy()
    expect(screen.getByText(/El torneo terminó el 13 dic/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /registrar ingreso/i })).toBeNull()
    cleanup()
    renderAthlete({ eventTitle: 'Pitbull Classic 2026', doorWindow }, { outcome: 'not_yet_valid' })
    expect(screen.getByText(/El torneo arranca el 12 dic/)).toBeTruthy()
  })
})

describe('CheckInScanResult: entrada de espectador', () => {
  it('dice que es espectador y que da un solo ingreso', () => {
    renderResult({ validUntil: '2099-01-01T00:00:00.000Z' })
    expect(screen.getByText('Espectador')).toBeTruthy()
    expect(screen.getByText('Un solo ingreso · todavía no lo usó')).toBeTruthy()
  })

  it('ya usada: lo dice en la misma línea', () => {
    renderResult({ validUntil: '2099-01-01T00:00:00.000Z', outcome: 'already_used' })
    expect(screen.getByText('Un solo ingreso · ya lo usó')).toBeTruthy()
  })
})
