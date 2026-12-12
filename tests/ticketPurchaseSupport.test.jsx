import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import es from '../src/i18n/locales/es.js'
import en from '../src/i18n/locales/en.js'
import { buildSupportReportText, supportReferenceFor } from '../src/lib/supportReport.js'

const reportClientError = vi.fn()
vi.mock('../src/lib/clientErrorReporter.js', () => ({
  reportClientError: (...args) => reportClientError(...args),
  currentRelease: () => 'index-AbC123.js',
}))
vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: () => <div data-testid="ticket-pass-preview" />,
}))
vi.mock('../src/components/ui/MercadoPagoEmbeddedCheckout.jsx', () => ({
  default: () => <div data-testid="mp-embedded" />,
}))
vi.mock('../src/components/ui/CardPreviewModal.jsx', () => ({ default: () => null }))
vi.mock('../src/motion/MotionContentSwap.tsx', () => ({
  default: ({ children }) => <div>{children}</div>,
}))

const TicketPurchaseSection = (await import('../src/components/ui/TicketPurchaseSection.jsx'))
  .default

const labels = {
  title: 'Error al comprar entradas en PLU',
  event: 'Evento',
  error: 'Mensaje',
  code: 'Código para soporte',
  when: 'Fecha y hora',
  version: 'Versión de la app',
  device: 'Dispositivo',
}

/**
 * Código para soporte (11/12): quien se traba al comprar nos pasa un código
 * que en los logs se busca tal cual, en vez de "no me deja comprar".
 */
describe('código para soporte', () => {
  it('son los primeros 8 caracteres del id, en dos grupos', () => {
    expect(supportReferenceFor('3f9a1c2e-77aa-4b1b-9c1d-0a1b2c3d4e5f')).toBe('3F9A-1C2E')
    expect(supportReferenceFor('abc')).toBeNull()
    expect(supportReferenceFor(null)).toBeNull()
  })

  it('el texto para copiar trae mensaje, código, id completo, versión y evento, sin DNI', () => {
    const text = buildSupportReportText({
      message: 'La venta de entradas ya cerro.',
      id: '3f9a1c2e-77aa-4b1b-9c1d-0a1b2c3d4e5f',
      status: 409,
      eventTitle: 'Pitbull Classic 2026',
      release: 'index-AbC123.js',
      when: new Date('2026-12-12T01:00:00Z'),
      userAgent: 'Mozilla/5.0 (iPhone)',
      labels,
    })
    expect(text).toContain('Mensaje: La venta de entradas ya cerro. (409)')
    expect(text).toContain('Código para soporte: 3F9A-1C2E')
    expect(text).toContain('ID: 3f9a1c2e-77aa-4b1b-9c1d-0a1b2c3d4e5f')
    expect(text).toContain('Versión de la app: index-AbC123.js')
    expect(text).toContain('Evento: Pitbull Classic 2026')
    expect(text).toContain('11/12/26')
  })

  it('los textos existen en español e inglés', () => {
    for (const locale of [es, en]) {
      const support = locale.pages.tickets.support
      for (const key of [
        'code',
        'copy',
        'copied',
        'mail',
        'mailSubject',
        'hint',
        'reportTitle',
        'reportEvent',
        'reportError',
        'reportWhen',
        'reportVersion',
        'reportDevice',
      ]) {
        expect(support?.[key], key).toBeTruthy()
      }
    }
  })
})

const event = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }
const pricing = {
  eventDays: [],
  ticketTypes: [{ id: 'pg-1', name: 'PÚBLICO GENERAL 1 DÍA', price: 17000 }],
  addons: [],
}

function fillAndSubmit(container, { dni = '30111222' } = {}) {
  fireEvent.change(container.querySelector('[name="attendee-0-fullName"]'), {
    target: { value: 'Ana Pérez' },
  })
  fireEvent.change(container.querySelector('[name="attendee-0-dni"]'), {
    target: { value: dni },
  })
  fireEvent.change(container.querySelector('[name="buyer-name"]'), {
    target: { value: 'Ana Pérez' },
  })
  fireEvent.change(container.querySelector('[name="buyer-email"]'), {
    target: { value: 'ana@example.com' },
  })
  fireEvent.submit(container.querySelector('form.ticket-purchase'))
}

function renderForm(onSubmit) {
  const view = render(
    <I18nProvider>
      <TicketPurchaseSection
        event={event}
        pricing={pricing}
        tickets={[]}
        createdOrder={null}
        onSubmit={onSubmit}
        onUploadPaymentProof={() => {}}
      />
    </I18nProvider>,
  )
  return view
}

describe('error de la compra con código para soporte', () => {
  let writeText
  beforeEach(() => {
    reportClientError.mockClear()
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })
  afterEach(cleanup)

  it('un rechazo del servidor muestra su requestId como código y lo deja en los logs', async () => {
    const { container } = renderForm(
      vi.fn().mockResolvedValue({
        error: 'La venta de entradas ya cerro.',
        errorInfo: { requestId: '3f9a1c2e-77aa-4b1b-9c1d-0a1b2c3d4e5f', status: 409 },
      }),
    )
    fillAndSubmit(container)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('3F9A-1C2E')
    expect(reportClientError).toHaveBeenCalledWith(
      { name: 'TicketPurchaseError', message: 'La venta de entradas ya cerro.' },
      expect.objectContaining({
        action: 'ticket.purchase',
        requestId: '3f9a1c2e-77aa-4b1b-9c1d-0a1b2c3d4e5f',
        status: 409,
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: /copiar datos para soporte/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText.mock.calls[0][0]).toContain('3F9A-1C2E')
    expect(writeText.mock.calls[0][0]).toContain('index-AbC123.js')
    expect(await screen.findByText(/copiado/i)).toBeTruthy()

    const mail = screen.getByRole('link', { name: /mandar por mail/i })
    expect(decodeURIComponent(mail.getAttribute('href'))).toContain('código 3F9A-1C2E')
  })

  it('sin respuesta del servidor igual hay código, y es el mismo que va a los logs', async () => {
    const { container } = renderForm(vi.fn().mockResolvedValue({ error: 'Failed to fetch' }))
    fillAndSubmit(container)
    const alert = await screen.findByRole('alert')
    const code = alert.querySelector('code')?.textContent
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/)
    const sentId = reportClientError.mock.calls.at(-1)[1].requestId
    expect(supportReferenceFor(sentId)).toBe(code)
  })

  it('un rechazo del formulario también queda en los logs, aunque no llegue al servidor', () => {
    const onSubmit = vi.fn()
    const { container } = renderForm(onSubmit)
    fillAndSubmit(container, { dni: '12' })
    expect(onSubmit).not.toHaveBeenCalled()
    expect(reportClientError).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'TicketPurchaseError' }),
      expect.objectContaining({ action: 'ticket.validation' }),
    )
  })
})
