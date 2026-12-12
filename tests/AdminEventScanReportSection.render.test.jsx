import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventScanReportSection from '../src/components/admin/AdminEventScanReportSection.jsx'

afterEach(cleanup)

function renderSection(onGetReport, extraProps = {}) {
  return render(
    <I18nProvider>
      <AdminEventScanReportSection
        eventSlug="pitbull-classic-2026"
        onGetReport={onGetReport}
        {...extraProps}
      />
    </I18nProvider>,
  )
}

const REPORT_WITH_DATA = {
  summary: {
    total: 5,
    admitted: 3,
    rejected: 2,
    byOutcome: [
      { outcome: 'checked_in', count: 3 },
      { outcome: 'expired', count: 2 },
    ],
  },
  byGate: [],
  byHour: [],
  repeated: [
    {
      qrFingerprint: 'fingerprint-abc',
      attempts: 3,
      gates: ['Puerta norte'],
      outcomes: ['expired'],
      firstAt: '2026-08-15T14:00:00.000Z',
      lastAt: '2026-08-15T14:10:00.000Z',
      ticketCode: 'TCK-1',
      credentialLabel: 'Entrada general',
    },
  ],
  recent: [
    {
      id: 'evt-1',
      scannedAt: '2026-08-15T14:10:00.000Z',
      outcome: 'expired',
      kind: 'ticket',
      evidence: 'server',
      gate: 'Puerta norte',
      zoneScope: 'gate_tickets',
      offline: false,
      ticketId: 'ticket-abc-1',
      ticketCode: 'TCK-1',
      credentialLabel: 'Entrada general',
      ticketTypeName: 'Público general — Día 1',
    },
  ],
}

describe('AdminEventScanReportSection', () => {
  it('muestra el estado vacío cuando todavía no hubo escaneos', async () => {
    renderSection(async () => ({
      summary: { total: 0, admitted: 0, rejected: 0, byOutcome: [] },
      byGate: [],
      byHour: [],
      repeated: [],
      recent: [],
    }))

    await screen.findByText('Todavía no hay escaneos')
  })

  it('muestra los contadores y el detalle de rechazos repetidos con datos', async () => {
    renderSection(async () => REPORT_WITH_DATA)

    await waitFor(() => screen.getByText('Escaneos totales'))
    screen.getByText('QR con rechazos repetidos')
    screen.getByText('3 intentos · Puerta norte')
    expect(screen.getAllByText('Entrada general').length).toBeGreaterThan(0)
  })

  it('muestra el aviso de conexión cuando el pedido falla', async () => {
    const error = new Error('sin conexión')
    error.status = 0
    renderSection(async () => {
      throw error
    })

    await screen.findByText('El servicio de administración está desconectado')
  })

  it('nunca renderiza un DNI aunque el informe lo incluyera por error', async () => {
    const poisoned = {
      ...REPORT_WITH_DATA,
      recent: [
        {
          ...REPORT_WITH_DATA.recent[0],
          // El backend nunca debería mandar esto -- si algún día lo hiciera
          // por un bug, el componente no debe pintarlo en ninguna columna.
          attendeeDni: '30111222',
        },
      ],
    }
    renderSection(async () => poisoned)

    await waitFor(() => screen.getByText('Escaneos totales'))
    expect(screen.queryByText('30111222')).toBeNull()
  })

  it('no pide nada si falta eventSlug u onGetReport', () => {
    const onGetReport = vi.fn()
    render(
      <I18nProvider>
        <AdminEventScanReportSection eventSlug={null} onGetReport={onGetReport} />
      </I18nProvider>,
    )
    expect(onGetReport).not.toHaveBeenCalled()
  })

  it('no ofrece excepción de acceso sin permiso ni handler', async () => {
    renderSection(async () => REPORT_WITH_DATA)
    await waitFor(() => screen.getByText('Escaneos totales'))
    expect(screen.queryByText('Excepción de acceso')).toBeNull()
  })

  it('no ofrece excepción de acceso para un outcome que no la resuelve', async () => {
    const alreadyUsed = {
      ...REPORT_WITH_DATA,
      recent: [{ ...REPORT_WITH_DATA.recent[0], outcome: 'already_used' }],
    }
    renderSection(async () => alreadyUsed, {
      canManageAccessOverride: true,
      onSetTicketAccessOverride: vi.fn(),
    })
    await waitFor(() => screen.getByText('Escaneos totales'))
    expect(screen.queryByText('Excepción de acceso')).toBeNull()
  })

  it('otorga una excepción de acceso desde una fila vencida', async () => {
    const onSetTicketAccessOverride = vi.fn().mockResolvedValue(undefined)
    renderSection(async () => REPORT_WITH_DATA, {
      canManageAccessOverride: true,
      onSetTicketAccessOverride,
    })
    await waitFor(() => screen.getByText('Escaneos totales'))

    fireEvent.click(screen.getByText('Excepción de acceso'))
    await screen.findByRole('dialog')

    const dateInputs = screen.getAllByPlaceholderText('dd/mm/aaaa')
    const timeInputs = screen.getAllByPlaceholderText('hh:mm')
    fireEvent.change(dateInputs[0], { target: { value: '17/09/2026' } })
    fireEvent.change(timeInputs[0], { target: { value: '10:00' } })
    fireEvent.change(dateInputs[1], { target: { value: '18/09/2026' } })
    fireEvent.change(timeInputs[1], { target: { value: '10:00' } })

    fireEvent.click(screen.getByRole('button', { name: 'Guardar excepción' }))

    await waitFor(() => expect(onSetTicketAccessOverride).toHaveBeenCalledTimes(1))
    const [ticketId, payload] = onSetTicketAccessOverride.mock.calls[0]
    expect(ticketId).toBe('ticket-abc-1')
    expect(payload.enabled).toBe(true)
    expect(payload.validFrom).toEqual(expect.any(String))
    expect(payload.validUntil).toEqual(expect.any(String))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  describe('análisis y filtros', () => {
    const ANALYZED = {
      summary: {
        total: 10,
        admitted: 6,
        rejected: 4,
        byOutcome: [
          { outcome: 'checked_in', count: 6 },
          { outcome: 'already_used', count: 3 },
          { outcome: 'expired', count: 1 },
        ],
      },
      byGate: [
        { gate: 'Puerta norte', count: 7 },
        { gate: 'Puerta sur', count: 3 },
      ],
      byHour: [
        { hour: '2026-08-15T13:00:00.000Z', count: 2 },
        { hour: '2026-08-15T14:00:00.000Z', count: 8 },
      ],
      repeated: [],
      recent: [
        { ...REPORT_WITH_DATA.recent[0], id: 'a', outcome: 'checked_in', ticketCode: 'TCK-OK' },
        { ...REPORT_WITH_DATA.recent[0], id: 'b', outcome: 'already_used', ticketCode: 'TCK-DUP' },
        { ...REPORT_WITH_DATA.recent[0], id: 'c', outcome: 'checked_in', ticketCode: 'TCK-OFF', offline: true },
      ],
    }

    it('resume el rechazo y su motivo principal, con el reparto por puesto', async () => {
      renderSection(async () => ANALYZED)
      await waitFor(() => screen.getByText('Escaneos totales'))

      expect(screen.getByText(/40% de rechazo/)).toBeTruthy()
      expect(screen.getByText(/Motivo principal: Ya ingresó \(3\)/)).toBeTruthy()
      expect(screen.getByText('Escaneos por puesto')).toBeTruthy()
      expect(screen.getAllByText('Puerta norte').length).toBeGreaterThan(1)
      expect(screen.getByText(/Hora pico/)).toBeTruthy()
    })

    it('filtra los últimos intentos por resultado y los cuenta', async () => {
      renderSection(async () => ANALYZED)
      await waitFor(() => screen.getByText('Escaneos totales'))

      const group = screen.getByRole('group', { name: 'Filtrar intentos' })
      expect(group.textContent).toContain('Todos3')
      expect(group.textContent).toContain('Rechazados1')
      expect(group.textContent).toContain('Sin señal1')

      fireEvent.click(screen.getByRole('button', { name: /Rechazados/ }))
      expect(screen.getByRole('button', { name: /Rechazados/ }).getAttribute('aria-pressed')).toBe('true')
      expect(screen.getAllByText(/TCK-DUP/).length).toBeGreaterThan(0)
      expect(screen.queryByText(/TCK-OK/)).toBeNull()
    })

    it('el % de rechazo no se diluye con las vistas previas de la mesa (ready)', async () => {
      // 6 ingresos + 4 rechazos + 10 vistas previas: 40 %, no 20 %.
      renderSection(async () => ({
        ...ANALYZED,
        summary: {
          ...ANALYZED.summary,
          total: 20,
          previewed: 10,
          byOutcome: [...ANALYZED.summary.byOutcome, { outcome: 'ready', count: 10 }],
        },
      }))
      await waitFor(() => screen.getByText('Escaneos totales'))
      expect(screen.getByText(/40% de rechazo/)).toBeTruthy()
      expect(screen.getByText('Ingresos registrados')).toBeTruthy()
    })

    it('dice cuántos intentos trae la tabla y a qué hora se leyó el informe', async () => {
      renderSection(async () => ANALYZED)
      await waitFor(() => screen.getByText('Escaneos totales'))
      // Los chips cuentan sobre esos intentos, no sobre el total del evento.
      expect(screen.getByText('Últimos 3 intentos')).toBeTruthy()
      expect(screen.getByText(/^Actualizado \d{2}:\d{2}$/)).toBeTruthy()
    })

    it('busca por código sin tocar el resumen', async () => {
      renderSection(async () => ANALYZED)
      await waitFor(() => screen.getByText('Escaneos totales'))

      fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar por código, entrada o persona de staff' }), {
        target: { value: 'off' },
      })
      expect(screen.getAllByText(/TCK-OFF/).length).toBeGreaterThan(0)
      expect(screen.queryByText(/TCK-DUP/)).toBeNull()
      // Los contadores salen del informe completo, no de la búsqueda.
      expect(screen.getByRole('group', { name: 'Filtrar intentos' }).textContent).toContain('Todos3')
    })

    it('busca también por quién escaneó', async () => {
      const rows = ANALYZED.recent.map((row, index) => ({ ...row, actorLabel: index === 0 ? 'Pedro · pedro@plu.test' : 'Ana' }))
      renderSection(async () => ({ ...ANALYZED, recent: rows }))
      await waitFor(() => screen.getByText('Escaneos totales'))
      fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar por código, entrada o persona de staff' }), {
        target: { value: 'pedro' },
      })
      expect(screen.getAllByText(new RegExp(rows[0].ticketCode)).length).toBeGreaterThan(0)
      expect(screen.queryByText(new RegExp(rows[1].ticketCode))).toBeNull()
    })
  })
})
