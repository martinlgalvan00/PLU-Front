import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AlertTriangle } from 'lucide-react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminOfflineSyncStatus from '../src/components/admin/AdminOfflineSyncStatus.jsx'
import AdminQrScanner from '../src/components/admin/AdminQrScanner.jsx'
import CheckInScanResult from '../src/components/admin/CheckInScanResult.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { CAMERA_AUTO_RETRY_MS, CAMERA_STALL_MS } from '../src/lib/cameraTuning.js'

/**
 * Lo que ve y toca el guardia en la puerta: por qué no abre la cámara, si hay
 * linterna, qué pasa con la sesión vencida y cuándo/dónde ya ingresó alguien.
 */

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const withI18n = (ui) => render(<I18nProvider>{ui}</I18nProvider>)

describe('AdminQrScanner: cámara', () => {
  let getUserMedia

  beforeEach(() => {
    getUserMedia = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })
    HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
    HTMLCanvasElement.prototype.getContext = vi.fn(() => null)
    window.matchMedia ??= () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    })
  })

  const named = (name) => Object.assign(new Error(name), { name })
  const renderScanner = () => withI18n(<AdminQrScanner onScan={() => {}} />)

  it('sin permiso explica cómo habilitarla y no la vuelve a pedir sola', async () => {
    getUserMedia.mockRejectedValue(named('NotAllowedError'))
    renderScanner()

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/bloqueada/i)
    expect(alert.textContent).toMatch(/permitir/i)
    // Pedirla de nuevo no muestra ningún cartel: el reintento es del operador,
    // después de habilitarla, nunca un bucle de la pantalla.
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /^reintentar$/i })).toBeNull()
    expect(screen.getByRole('button', { name: /ya la permití/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /escribir código/i })).toBeTruthy()
  })

  it('lo tipeado llega marcado como manual: el puesto distingue un QR de un código', async () => {
    getUserMedia.mockRejectedValue(named('NotFoundError'))
    const onScan = vi.fn()
    withI18n(<AdminQrScanner onScan={onScan} />)
    fireEvent.click(await screen.findByRole('button', { name: /escribir código/i }))
    const input = await screen.findByRole('textbox')
    fireEvent.change(input, { target: { value: 'K4M-7QP' } })
    fireEvent.submit(input.closest('form'))
    expect(onScan).toHaveBeenCalledTimes(1)
    expect(onScan.mock.calls[0][0]).toBe('K4M-7QP')
    expect(onScan.mock.calls[0][2]).toEqual({ source: 'manual' })
  })

  it('sin cámara en el equipo lo dice, en vez de pedir permisos que ya están bien', async () => {
    getUserMedia.mockRejectedValue(named('NotFoundError'))
    renderScanner()

    expect((await screen.findByRole('alert')).textContent).toMatch(/no encontramos una cámara/i)
  })

  it('con la cámara ocupada prueba tres veces y deja cargar el código', async () => {
    getUserMedia.mockRejectedValue(named('NotReadableError'))
    renderScanner()

    // Tres intentos solos y después el puesto sigue por el código, no por un botón
    // que desaparece con el cambio de modo.
    expect(await screen.findByText(/no abrió después de 3 intentos/i)).toBeTruthy()
    expect(getUserMedia).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('tab', { name: /manual/i }).getAttribute('aria-selected')).toBe('true')

    fireEvent.click(screen.getByRole('tab', { name: /cámara/i }))
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(6), { timeout: 3000 })
    expect(await screen.findByText(/no abrió después de 3 intentos/i)).toBeTruthy()
  })

  const liveTrack = () => ({
    getCapabilities: () => ({}),
    getSettings: () => ({}),
    applyConstraints: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn(),
  })
  const streamOf = (track) => ({ getTracks: () => [track], getVideoTracks: () => [track] })

  it('si la cámara ocupada se libera, vuelve sola a escanear sin tocar Reintentar', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      getUserMedia
        .mockRejectedValueOnce(named('NotReadableError'))
        .mockRejectedValueOnce(named('NotReadableError'))
        .mockRejectedValueOnce(named('NotReadableError'))
        .mockResolvedValue(streamOf(liveTrack()))
      renderScanner()
      expect(await screen.findByText(/no abrió después de 3 intentos/i)).toBeTruthy()

      await act(() => vi.advanceTimersByTimeAsync(CAMERA_AUTO_RETRY_MS + 200))
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))
      await waitFor(() =>
        expect(screen.getByRole('tab', { name: /cámara/i }).getAttribute('aria-selected')).toBe('true'),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('no le saca el campo al guardia que está tipeando un código', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      getUserMedia.mockRejectedValue(named('NotReadableError'))
      renderScanner()
      expect(await screen.findByText(/no abrió después de 3 intentos/i)).toBeTruthy()
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'K4M' } })

      await act(() => vi.advanceTimersByTimeAsync(CAMERA_AUTO_RETRY_MS * 3))
      expect(getUserMedia).toHaveBeenCalledTimes(3)
      expect(screen.getByRole('tab', { name: /manual/i }).getAttribute('aria-selected')).toBe('true')
    } finally {
      vi.useRealTimers()
    }
  })

  it('si el guardia eligió escribir el código, la cámara no vuelve sola', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      getUserMedia.mockResolvedValue(streamOf(liveTrack()))
      renderScanner()
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1))
      fireEvent.click(screen.getByRole('tab', { name: /manual/i }))

      await act(() => vi.advanceTimersByTimeAsync(CAMERA_AUTO_RETRY_MS * 3))
      expect(getUserMedia).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('con la imagen congelada vuelve a abrir la cámara sola', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let time = 0
    const ready = vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
    const current = vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockImplementation(() => time)
    try {
      getUserMedia.mockResolvedValue(streamOf(liveTrack()))
      renderScanner()
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1))
      // Corre un momento y se congela: el visor queda quieto aunque el track siga vivo.
      await act(() => vi.advanceTimersByTimeAsync(300))
      time = 0.3
      await act(() => vi.advanceTimersByTimeAsync(300))

      await act(() => vi.advanceTimersByTimeAsync(CAMERA_STALL_MS + 500))
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
    } finally {
      ready.mockRestore()
      current.mockRestore()
      vi.useRealTimers()
    }
  })

  it('un navegador que nunca mueve el reloj del video no entra en un bucle de reinicios', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const ready = vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
    const current = vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockReturnValue(0)
    try {
      getUserMedia.mockResolvedValue(streamOf(liveTrack()))
      renderScanner()
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1))
      await act(() => vi.advanceTimersByTimeAsync(CAMERA_STALL_MS * 3))
      expect(getUserMedia).toHaveBeenCalledTimes(1)
    } finally {
      ready.mockRestore()
      current.mockRestore()
      vi.useRealTimers()
    }
  })

  it('el campo del código le pide mayúsculas al teclado del teléfono', async () => {
    getUserMedia.mockRejectedValue(named('NotFoundError'))
    renderScanner()
    fireEvent.click(await screen.findByRole('button', { name: /escribir código/i }))
    expect((await screen.findByRole('textbox')).getAttribute('autocapitalize')).toBe('characters')
  })

  it('ofrece la linterna sólo si la cámara la declara y la prende con aplicarConstraints', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined)
    const track = { getCapabilities: () => ({ torch: true }), applyConstraints, stop: vi.fn() }
    getUserMedia.mockResolvedValue({
      getTracks: () => [track],
      getVideoTracks: () => [track],
    })
    renderScanner()

    const torch = await screen.findByRole('button', { name: /linterna/i })
    await act(async () => {
      fireEvent.click(torch)
    })

    expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] })
    expect(screen.getByRole('button', { name: /linterna/i }).getAttribute('aria-pressed')).toBe(
      'true',
    )
  })

  it('sin soporte de linterna no muestra el botón', async () => {
    const track = { getCapabilities: () => ({}), applyConstraints: vi.fn(), stop: vi.fn() }
    getUserMedia.mockResolvedValue({
      getTracks: () => [track],
      getVideoTracks: () => [track],
    })
    renderScanner()

    await waitFor(() => expect(getUserMedia).toHaveBeenCalled())
    await screen.findByText(/listo para escanear|cámara lista|apuntá/i).catch(() => {})
    expect(screen.queryByRole('button', { name: /linterna/i })).toBeNull()
  })
})

describe('AdminOfflineSyncStatus: sesión vencida', () => {
  const props = {
    conflictCount: 0,
    downloadAllowlist: () => {},
    isOnline: true,
    lastDownloadedAt: '2026-08-15T10:00:00.000Z',
    lastSyncedAt: null,
    pendingCount: 3,
    syncNow: () => {},
    syncing: false,
  }

  it('avisa cuántos ingresos esperan y que no se pierden', () => {
    withI18n(<AdminOfflineSyncStatus {...props} syncIssue="auth" />)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toMatch(/3 ingreso/i)
    expect(alert.textContent).toMatch(/no se pierden/i)
  })

  it('volver a entrar avisa y no toca la cola desde este aviso', () => {
    const reenter = vi.fn()
    withI18n(<AdminOfflineSyncStatus {...props} onReauthenticate={reenter} syncIssue="auth" />)
    fireEvent.click(screen.getByRole('button', { name: /volver a entrar/i }))
    expect(reenter).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/3 ingreso/i)).toBeTruthy()
  })

  it('sin problema de sesión no muestra el aviso', () => {
    withI18n(<AdminOfflineSyncStatus {...props} syncIssue={null} />)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sin pendientes no hay nada que avisar', () => {
    withI18n(<AdminOfflineSyncStatus {...props} pendingCount={0} syncIssue="auth" />)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sin internet avisa que el ingreso quedó en el teléfono y muestra el QR', () => {
    withI18n(
      <AdminOfflineSyncStatus
        {...props}
        isOnline={false}
        pendingCount={1}
        queueLog={[{ localId: '1', label: 'TCK-1', status: 'pending' }]}
      />,
    )
    expect(screen.getByRole('status').textContent).toMatch(/este teléfono/i)
    expect(screen.getByText('TCK-1')).toBeTruthy()
    expect(screen.getByText('En cola')).toBeTruthy()
  })

  it('sin internet la cola queda a la vista y no ofrece sincronizar', () => {
    const reload = vi.fn()
    withI18n(
      <AdminOfflineSyncStatus
        {...props}
        isOnline={false}
        onReloadAndSync={reload}
        pendingCount={1}
        queueLog={[{ localId: '1', label: 'Ana Torres', gate: 'Puerta', at: '2026-10-30T18:00:00.000Z', status: 'pending' }]}
        workList
      />,
    )
    expect(screen.getByText('Ana Torres')).toBeTruthy()
    expect(screen.getByText('En cola')).toBeTruthy()
    expect(screen.getByText(/Puerta/)).toBeTruthy()
    // Sin señal no hay botones que no andan: solo qué pasa y qué hacer.
    expect(screen.queryByRole('button', { name: /actualizar y enviar/i })).toBeNull()
    expect(screen.getByText(/seguí escaneando/i)).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
  })

  it('sin señal y sin lista avisa que el teléfono no puede validar', () => {
    withI18n(
      <AdminOfflineSyncStatus {...props} isOnline={false} lastDownloadedAt={null} pendingCount={0} />,
    )
    expect(screen.getByRole('status').textContent).toMatch(/planilla en papel/i)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('con señal, volver a cargar sincroniza la cola', () => {
    const reload = vi.fn()
    withI18n(
      <AdminOfflineSyncStatus
        {...props}
        isOnline
        onReloadAndSync={reload}
        pendingCount={1}
        queueLog={[{ localId: '2', label: 'Luis Gómez', status: 'pending' }]}
        syncIssue="auth"
        workList
      />,
    )
    expect(screen.getByText('Sin sesión')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /actualizar y enviar/i }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('al volver la señal se puede ver qué QR ya se registró', () => {
    withI18n(
      <AdminOfflineSyncStatus
        {...props}
        pendingCount={0}
        queueLog={[{ localId: '9', label: 'TCK-9', status: 'synced' }]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /ingresos de este teléfono/i }))
    expect(screen.getByText('TCK-9')).toBeTruthy()
    expect(screen.getByText('Enviado')).toBeTruthy()
  })
})

describe('CheckInScanResult: ya ingresó', () => {
  // "Ingresó" también es la etiqueta del estado: se busca sólo el título de la fila.
  const admittedLabel = () =>
    [...document.querySelectorAll('dt')].find((node) => node.textContent === 'Ingresó')

  function renderAlreadyUsed(row) {
    return withI18n(
      <CheckInScanResult
        canCheckIn={false}
        locale="es-AR"
        onDismiss={() => {}}
        onScanCheckIn={() => {}}
        scanBusy={false}
        scanPersonDoc="30111222"
        scanPersonName="Juana Pérez"
        scanTicketPaid
        scanVerdict={{ Icon: AlertTriangle, tone: 'warning' }}
        scanResult={{
          kind: 'ticket',
          outcome: 'already_used',
          canCheckIn: false,
          status: 'usada',
          row: {
            id: 'ticket-1',
            type: 'espectador',
            name: 'Juana Pérez',
            document: '30111222',
            ticketTypeName: 'General',
            credentialScopes: ['gate_tickets'],
            status: 'usada',
            ...row,
          },
        }}
      />,
    )
  }

  it('dice cuándo y por qué puesto ingresó, para cortar la discusión en la puerta', () => {
    renderAlreadyUsed({ checkedInAt: '2026-08-15T14:32:00.000Z', checkedInGate: 'Puerta 2' })
    const label = admittedLabel()
    expect(label.nextElementSibling.textContent).toMatch(/Puerta 2/)
  })

  it('sin puesto registrado muestra sólo la hora', () => {
    renderAlreadyUsed({ checkedInAt: '2026-08-15T14:32:00.000Z', checkedInGate: null })
    const label = admittedLabel()
    expect(label.nextElementSibling.textContent).not.toMatch(/·/)
  })

  it('sin hora de ingreso no inventa una fila', () => {
    renderAlreadyUsed({ checkedInAt: null })
    expect(admittedLabel()).toBeUndefined()
  })
})
