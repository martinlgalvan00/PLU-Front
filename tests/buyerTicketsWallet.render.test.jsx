import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import BuyerTicketsWallet from '../src/components/ui/BuyerTicketsWallet.jsx'

vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: ({ attendeeName }) => <div data-testid="ticket-pass-preview">{attendeeName}</div>,
}))

vi.mock('../src/services/eventCardService.js', () => ({
  generateEventCard: vi.fn(),
  downloadCard: vi.fn(),
  buildCardFilename: vi.fn(() => 'pase.png'),
  preloadEventCardCapture: vi.fn().mockResolvedValue({}),
}))

afterEach(cleanup)

function ticket(overrides = {}) {
  return {
    id: 'tk-1',
    attendeeName: 'Camila Rearte',
    attendeeDni: '30111222',
    ticketCode: 'TCK-1',
    qrToken: 'qr-1',
    gateCode: 'AB12CD',
    ...overrides,
  }
}

function renderWallet(props = {}) {
  return render(
    <I18nProvider>
      <BuyerTicketsWallet orderStatus="aprobado" tickets={[ticket()]} {...props} />
    </I18nProvider>,
  )
}

describe('BuyerTicketsWallet', () => {
  it('muestra el QR adelante y cambia de entrada sin listar todas', () => {
    renderWallet({
      tickets: [
        ticket(),
        ticket({ id: 'tk-2', attendeeName: 'Juan Perez', qrToken: 'qr-2', gateCode: 'ZX98QW' }),
      ],
    })

    expect(screen.getByTestId('ticket-pass-preview').textContent).toBe('Camila Rearte')
    expect(screen.getByText('1 de 2')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Entrada siguiente' }))

    expect(screen.getByTestId('ticket-pass-preview').textContent).toBe('Juan Perez')
    expect(screen.getByText('2 de 2')).toBeTruthy()
  })

  it('una entrada reservada no muestra el QR y dice cuándo se habilita', () => {
    const revealAt = '2099-06-01T03:00:00.000Z'
    renderWallet({
      tickets: [
        ticket({
          qrToken: null,
          gateCode: null,
          passSealed: true,
          revealAt,
        }),
      ],
    })

    expect(screen.queryByTestId('ticket-pass-preview')).toBeNull()
    expect(screen.queryByText('AB12CD')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Descargar entrada' })).toBeNull()
    expect(screen.getByText(/Se habilita para verla el lunes 1 de junio de 2099/)).toBeTruthy()
  })

  it('una entrada ya usada dice "Ya ingresaste" y no que se habilita más adelante', () => {
    // El servidor deja de mandar el QR después del ingreso, pero la entrada
    // conserva su fecha de revelado (ya pasada). No es una entrada sellada.
    renderWallet({
      tickets: [
        ticket({
          qrToken: null,
          gateCode: 'AB12CD',
          revealAt: '2026-11-29T03:00:00.000Z',
          qrValidityMode: 'first_entry_day',
          accessActivatedAt: new Date().toISOString(),
        }),
      ],
    })

    expect(screen.getByText('Ya ingresaste')).toBeTruthy()
    expect(screen.queryByText(/Se habilita para verla/)).toBeNull()
    expect(screen.getAllByText('DNI 30111222 · TCK-1')).toHaveLength(1)
    // El código de puerta ya no abre nada: no se ofrece "cantáselo a seguridad".
    expect(screen.queryByText('AB12CD')).toBeNull()
  })

  it('un pase de 1 día a elección no promete "un solo QR para estas jornadas"', () => {
    renderWallet({
      tickets: [
        ticket({
          validityMode: 'first_entry_day',
          accessDays: [
            { label: 'Día 1', date: '2099-12-12', dayIndex: 0 },
            { label: 'Día 2', date: '2099-12-13', dayIndex: 1 },
          ],
        }),
      ],
    })

    expect(screen.queryByText('Un solo QR para estas jornadas.')).toBeNull()
    expect(screen.getByText(/El primer ingreso lo deja válido/)).toBeTruthy()
  })

  it('un pase de dos jornadas sí avisa que es el mismo QR', () => {
    renderWallet({
      tickets: [
        ticket({
          validityMode: 'event_days',
          accessDays: [
            { label: 'Día 1', date: '2099-12-12', dayIndex: 0 },
            { label: 'Día 2', date: '2099-12-13', dayIndex: 1 },
          ],
        }),
      ],
    })

    expect(screen.getByText('Un solo QR para estas jornadas.')).toBeTruthy()
  })

  it('una compra sin pago acreditado no abre el pase', () => {
    renderWallet({ orderStatus: 'pendiente', tickets: [ticket()] })

    expect(screen.queryByTestId('ticket-pass-preview')).toBeNull()
    expect(screen.getByText('Camila Rearte')).toBeTruthy()
    expect(screen.getByText('Se habilita cuando se acredite el pago')).toBeTruthy()
  })

  it('en la fila el tipo se lee corto y las dos fechas no repiten el nombre del día', () => {
    renderWallet({
      orderStatus: 'pendiente',
      tickets: [
        ticket({
          ticketTypeName:
            'PÚBLICO GENERAL 2 DÍAS (Incluye el ingreso los dos días del evento)',
          accessDays: [
            { label: 'Día 1', date: '2026-12-12', dayIndex: 0 },
            { label: 'Día 2', date: '2026-12-13', dayIndex: 1 },
          ],
        }),
      ],
    })

    const row = screen.getByRole('button', { name: /Camila Rearte/ })
    expect(row.textContent).toContain('Público General 2 Días')
    expect(row.textContent).not.toContain('Incluye el ingreso')
    expect(row.textContent).not.toContain('Día 1')
    expect(row.textContent).toMatch(/12 dic/)
    expect(row.textContent).toMatch(/13 dic/)
    expect(screen.queryByRole('button', { name: /Día 1/ })).toBeNull()
  })
})
