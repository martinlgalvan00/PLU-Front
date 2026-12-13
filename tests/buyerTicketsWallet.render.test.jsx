import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
    // Un solo QR a la vista: «Repartir entradas» lista personas, no QR.
    expect(screen.getAllByTestId('ticket-pass-preview')).toHaveLength(1)

    // Un solo selector de titulares (sin flechas ni contador): el activo está marcado.
    const group = screen.getByRole('group', { name: 'Entradas de esta compra' })
    expect(screen.getByRole('button', { name: 'Camila Rearte' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Juan Perez' }))

    expect(screen.getByTestId('ticket-pass-preview').textContent).toBe('Juan Perez')
    expect(screen.getByRole('button', { name: 'Juan Perez' }).getAttribute('aria-pressed')).toBe('true')

    // Con el teclado, las flechas del selector también cambian de entrada.
    fireEvent.keyDown(group, { key: 'ArrowLeft' })
    expect(screen.getByTestId('ticket-pass-preview').textContent).toBe('Camila Rearte')
  })

  it('con una sola entrada no hay selector', () => {
    renderWallet()
    expect(screen.queryByRole('group', { name: 'Entradas de esta compra' })).toBeNull()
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
    expect(screen.queryByRole('button', { name: 'Descargar imagen' })).toBeNull()
    // Fecha corta, con espacios no cortables para que no se parta en mobile.
    expect(screen.getByText(/Se habilita el lun\s1\sjun\s·\s00:00/)).toBeTruthy()
    // Cuenta regresiva y línea de tiempo con las fechas reales de la entrada.
    // Texto oculto a la vista, no aria-label: un <p> no lo admite.
    expect(screen.getByText(/Faltan \d+ días, \d+ horas y \d+ minutos para que se habilite tu QR/)).toBeTruthy()
    expect(screen.getByText('Hoy')).toBeTruthy()
    expect(screen.getByText('Tu QR')).toBeTruthy()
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
    expect(screen.queryByText(/Se habilita el/)).toBeNull()
    // La ficha lleva DNI y código una sola vez, como datos separados.
    expect(screen.getAllByText('30111222')).toHaveLength(1)
    expect(screen.getAllByText('TCK-1')).toHaveLength(1)
    // El código de puerta ya no abre nada: no se ofrece "cantáselo a seguridad".
    expect(screen.queryByText('AB12CD')).toBeNull()
  })

  it('leída ayer como vigente, un pase de 1 día ya usado sale vencido hoy y sin QR', () => {
    // La pestaña quedó abierta desde el sábado (sin señal para releer): el
    // servidor dijo "live" el sábado, pero el día trabado ya pasó.
    const saturday = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    renderWallet({
      tickets: [
        ticket({
          credentialState: 'live',
          qrValidityMode: 'first_entry_day',
          accessActivatedAt: saturday,
          checkedInAt: null,
        }),
      ],
    })

    expect(screen.getByText('Credencial vencida')).toBeTruthy()
    expect(screen.queryByTestId('ticket-pass-preview')).toBeNull()
  })

  it('la otra credencial del juego, el mismo día, sigue con el QR (el servidor sabe cuál entró)', () => {
    renderWallet({
      tickets: [
        ticket({
          credentialState: 'live',
          qrValidityMode: 'first_entry_day',
          accessActivatedAt: new Date().toISOString(),
          checkedInAt: null,
        }),
      ],
    })
    expect(screen.getByTestId('ticket-pass-preview')).toBeTruthy()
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

    // «La entrada dice qué vale»: un solo día, y cuáles son las opciones.
    expect(screen.queryByText(/^Válida los dos días/)).toBeNull()
    expect(screen.getByText(/^Válida un solo día: .+ o .+/)).toBeTruthy()
    expect(screen.getByText(/El primer ingreso lo deja válido/)).toBeTruthy()
  })

  it('un pase de dos jornadas dice que vale los dos días', () => {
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

    expect(screen.getByText(/^Válida los dos días: .+ y .+/)).toBeTruthy()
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

    // Sin acreditar la fila informa: no es un botón que parezca abrir algo.
    expect(screen.queryByRole('button', { name: /Camila Rearte/ })).toBeNull()
    const row = screen.getByText('Camila Rearte').closest('li')
    expect(row.textContent).toContain('Público General 2 Días')
    expect(row.textContent).not.toContain('Incluye el ingreso')
    expect(row.textContent).not.toContain('Día 1')
    expect(row.textContent).toMatch(/12 dic/)
    expect(row.textContent).toMatch(/13 dic/)
    expect(screen.queryByRole('button', { name: /Día 1/ })).toBeNull()
  })
  describe('cambiar día', () => {
    const openChange = {
      state: 'open',
      deadline: '2026-12-05',
      options: [
        { id: 'day-1', label: 'Día 1', date: '2026-12-12', dayIndex: 0 },
        { id: 'day-2', label: 'Día 2', date: '2026-12-13', dayIndex: 1 },
      ],
    }
    const pass = (overrides = {}) =>
      ticket({
        credentialState: 'live',
        validityMode: 'first_entry_day',
        chosenDayId: 'day-1',
        dayChange: openChange,
        ...overrides,
      })

    it('ofrece "Cambiar día" y guarda la jornada elegida', async () => {
      const onChangeDay = vi.fn().mockResolvedValue(undefined)
      renderWallet({ tickets: [pass()], onChangeDay })

      fireEvent.click(screen.getByRole('button', { name: 'Cambiar día' }))
      expect(screen.getByText(/Podés cambiarlo hasta el/)).toBeTruthy()
      const save = screen.getByRole('button', { name: 'Guardar día' })
      expect(save.disabled).toBe(true)

      fireEvent.click(screen.getByRole('radio', { name: /13 dic/i }))
      expect(save.disabled).toBe(false)
      fireEvent.click(save)

      await waitFor(() => expect(onChangeDay).toHaveBeenCalledTimes(1))
      expect(onChangeDay.mock.calls[0][1]).toBe('day-2')
      await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/13 dic/i))
    })

    it('si el servidor rechaza el cambio, muestra el motivo y deja reintentar', async () => {
      const onChangeDay = vi.fn().mockRejectedValue(new Error('El cambio de día cerró el 05/12/2026.'))
      renderWallet({ tickets: [pass()], onChangeDay })

      fireEvent.click(screen.getByRole('button', { name: 'Cambiar día' }))
      fireEvent.click(screen.getByRole('radio', { name: /13 dic/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Guardar día' }))

      expect((await screen.findByRole('alert')).textContent).toMatch(/cerró el 05\/12\/2026/)
      expect(screen.getByRole('button', { name: 'Guardar día' })).toBeTruthy()
    })

    it('pasado el plazo no hay botón: queda la fecha en que cerró', () => {
      renderWallet({
        tickets: [pass({ dayChange: { ...openChange, state: 'closed' } })],
        onChangeDay: vi.fn(),
      })
      expect(screen.queryByRole('button', { name: 'Cambiar día' })).toBeNull()
      expect(screen.getByText(/El cambio de día cerró el/)).toBeTruthy()
    })

    it.each([
      ['una entrada que no se mueve', { dayChange: { state: 'unsupported', options: [] } }],
      ['una entrada sin datos de cambio', { dayChange: null }],
    ])('no muestra nada para %s', (_name, overrides) => {
      renderWallet({ tickets: [pass(overrides)], onChangeDay: vi.fn() })
      expect(screen.queryByRole('button', { name: 'Cambiar día' })).toBeNull()
    })

    it('sin onChangeDay (búsqueda pública) no hay botón', () => {
      renderWallet({ tickets: [pass()] })
      expect(screen.queryByRole('button', { name: 'Cambiar día' })).toBeNull()
    })

    it('también se ofrece con el pase sellado antes del evento', () => {
      renderWallet({
        tickets: [
          pass({ qrToken: null, gateCode: null, passSealed: true, revealAt: '2026-12-11T12:00:00.000Z' }),
        ],
        onChangeDay: vi.fn(),
      })
      expect(screen.getByRole('button', { name: 'Cambiar día' })).toBeTruthy()
    })
  })

  describe('12/12: entrada de entrenador', () => {
    const pair = [
      ticket({ id: 'spec', bundleId: 'b-1', isPrimaryCredential: true, credentialLabel: 'Espectador', credentialScopes: ['gate_tickets'] }),
      ticket({ id: 'coach', qrToken: 'qr-2', bundleId: 'b-1', isPrimaryCredential: false, credentialLabel: 'ENTRENADOR', credentialScopes: ['athletes_coaches'] }),
    ]

    it('el QR del Espectador dice que es el de la puerta principal', () => {
      renderWallet({ tickets: pair })
      expect(screen.getByText('Mostrá este en la puerta principal')).toBeTruthy()
    })

    it('una entrada común sola no lo dice', () => {
      renderWallet({ tickets: [ticket({ credentialScopes: ['gate_tickets'] })] })
      expect(screen.queryByText('Mostrá este en la puerta principal')).toBeNull()
    })
  })
})
