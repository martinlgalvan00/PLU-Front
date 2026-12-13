import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { XCircle } from 'lucide-react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CheckInScanResult from '../src/components/admin/CheckInScanResult.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { enableTicketForToday, enableTodayWindow } from '../src/services/ticketApi.js'
import { apiRequest } from '../src/lib/api.js'

vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  apiRequest: vi.fn(async () => ({ ticket: { id: 'ticket-1' } })),
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// Domingo del torneo, 15:30 en Argentina: el pase de 1 día se usó el sábado.
const NOW = new Date('2026-12-13T18:30:00.000Z')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

function expiredResult(extra = {}) {
  return {
    kind: 'ticket',
    outcome: 'expired',
    canCheckIn: false,
    status: 'pagada',
    qrToken: 'qr-1',
    ticket: { id: 'ticket-1', status: 'pagada' },
    row: {
      id: 'tkt-qr-1',
      ticketId: 'ticket-1',
      type: 'espectador',
      name: 'Persona Ficticia',
      ticketTypeName: 'ENTRENADOR 1 DÍA',
      credentialScopes: ['gate_tickets'],
      status: 'pagada',
      validFrom: '2026-12-12T11:00:00.000Z',
      validUntil: '2026-12-13T02:59:59.000Z',
    },
    ...extra,
  }
}

function renderResult({ scanResult = expiredResult(), canEnableToday = true, onEnableToday = vi.fn(), ...rest } = {}) {
  const view = render(
    <I18nProvider>
      <CheckInScanResult
        canCheckIn
        canEnableToday={canEnableToday}
        locale="es-AR"
        onDismiss={() => {}}
        onEnableToday={onEnableToday}
        onScanCheckIn={vi.fn()}
        scanBusy={false}
        scanPersonName="Persona Ficticia"
        scanTicketPaid
        scanVerdict={{ Icon: XCircle, tone: 'danger' }}
        scanResult={scanResult}
        {...rest}
      />
    </I18nProvider>,
  )
  return { ...view, onEnableToday }
}

describe('«Habilitar para hoy» en la puerta', () => {
  it('pide el motivo y habilita con él', async () => {
    const onEnableToday = vi.fn(async () => {})
    renderResult({ onEnableToday })

    fireEvent.click(screen.getByRole('button', { name: 'Habilitar para hoy' }))
    expect(screen.getByText(/vale hasta las 23:59 de hoy/i)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Pase usado el sábado' } })
    fireEvent.click(screen.getByRole('button', { name: 'Habilitar hasta las 23:59' }))

    await waitFor(() => expect(onEnableToday).toHaveBeenCalledWith('Pase usado el sábado'))
  })

  it('un motivo corto no habilita', () => {
    const onEnableToday = vi.fn()
    renderResult({ onEnableToday })

    fireEvent.click(screen.getByRole('button', { name: 'Habilitar para hoy' }))
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'ok' } })
    fireEvent.click(screen.getByRole('button', { name: 'Habilitar hasta las 23:59' }))

    expect(onEnableToday).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/al menos 8/)
  })

  it('si el servidor no deja, el error queda en la ficha', async () => {
    const onEnableToday = vi.fn(async () => {
      throw new Error('No tenés permisos para dejar una vigencia individual.')
    })
    renderResult({ onEnableToday })

    fireEvent.click(screen.getByRole('button', { name: 'Habilitar para hoy' }))
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Pase usado el sábado' } })
    fireEvent.click(screen.getByRole('button', { name: 'Habilitar hasta las 23:59' }))

    expect((await screen.findByRole('alert')).textContent).toMatch(/no tenés permisos/i)
  })

  it('sin el permiso (Seguridad común) no aparece', () => {
    renderResult({ canEnableToday: false })
    expect(screen.queryByRole('button', { name: 'Habilitar para hoy' })).toBeNull()
  })

  it('un rechazo que no es de vigencia no lo ofrece', () => {
    renderResult({ scanResult: expiredResult({ outcome: 'wrong_zone' }) })
    expect(screen.queryByRole('button', { name: 'Habilitar para hoy' })).toBeNull()
  })

  it('una entrada sin pagar no lo ofrece', () => {
    renderResult({
      scanTicketPaid: false,
      scanResult: expiredResult({
        status: 'pendiente_pago',
        ticket: { id: 'ticket-1', status: 'pendiente_pago' },
        row: { ...expiredResult().row, status: 'pendiente_pago' },
      }),
    })
    expect(screen.queryByRole('button', { name: 'Habilitar para hoy' })).toBeNull()
  })

  it('sin habilitar, el rechazo sigue diciendo que no pasa', () => {
    const { container } = renderResult()

    expect(screen.getByText('Credencial vencida')).toBeTruthy()
    expect(screen.getByText(/derivá a la mesa/i)).toBeTruthy()
    expect(container.querySelector('.admin-checkin-result--danger')).not.toBeNull()
    expect(screen.queryByRole('button', { name: /registrar ingreso/i })).toBeNull()
  })

  it('habilitada: deja de decir que no pasa y «Registrar ingreso» es la acción principal', () => {
    const { container } = renderResult({ scanResult: expiredResult({ enabledToday: true, canCheckIn: true }) })

    expect(screen.getByText('Habilitada para hoy')).toBeTruthy()
    expect(screen.getByText('Vale hasta las 23:59 de hoy, con el mismo QR.')).toBeTruthy()
    expect(screen.queryByText('Credencial vencida')).toBeNull()
    expect(screen.queryByText(/derivá a la mesa/i)).toBeNull()
    expect(screen.queryByText(/venció hace/i)).toBeNull()
    expect(screen.queryByText(/venció el/i)).toBeNull()
    // La ventana vieja (ayer) no queda en la ficha al lado de "hasta las 23:59".
    expect(screen.queryByText('Vence')).toBeNull()
    expect(screen.queryByText('Válida desde')).toBeNull()
    // Tono de "habilitado" (el mismo que un QR listo), no el rojo del rechazo.
    expect(container.querySelector('.admin-checkin-result--action')).not.toBeNull()
    expect(container.querySelector('.admin-checkin-result--danger')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Habilitar para hoy' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Forzar ingreso' })).toBeNull()
    const register = screen.getByRole('button', { name: /registrar ingreso/i })
    expect(register.className).toContain('btn--primary')
    expect(register.disabled).toBe(false)
  })

  it('la marca de habilitada no cambia otro rechazo (ya usada)', () => {
    renderResult({ scanResult: expiredResult({ outcome: 'already_used', enabledToday: true }) })
    expect(screen.queryByText('Habilitada para hoy')).toBeNull()
    expect(screen.getByText('Ya ingresó')).toBeTruthy()
  })
})

describe('ventana de «Habilitar para hoy»', () => {
  it('va de ahora (con 5 min de margen) a las 23:59:59.999 de Argentina', () => {
    expect(enableTodayWindow(NOW)).toEqual({
      validFrom: '2026-12-13T18:25:00.000Z',
      validUntil: '2026-12-14T02:59:59.999Z',
    })
  })

  it('a las 22:30 en Argentina (01:30 UTC del día siguiente) sigue siendo hoy en la sede', () => {
    expect(enableTodayWindow(new Date('2026-12-14T01:30:00.000Z')).validUntil).toBe('2026-12-14T02:59:59.999Z')
  })

  it('manda el motivo a la vigencia individual existente', async () => {
    await enableTicketForToday('ticket-1', '  Pase usado el sábado  ', NOW)
    const [path, init] = apiRequest.mock.calls[0]
    expect(path).toBe('/api/tickets/ticket-1/access-override')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({
      enabled: true,
      validFrom: '2026-12-13T18:25:00.000Z',
      validUntil: '2026-12-14T02:59:59.999Z',
      reason: 'Pase usado el sábado',
    })
  })

  it('sin motivo no llama al servidor', async () => {
    await expect(enableTicketForToday('ticket-1', ' ', NOW)).rejects.toThrow('reason_required')
    expect(apiRequest).not.toHaveBeenCalled()
  })
})
