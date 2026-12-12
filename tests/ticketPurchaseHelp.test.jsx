import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider, useI18n } from '../src/i18n/I18nProvider.jsx'
import es from '../src/i18n/locales/es.js'
import en from '../src/i18n/locales/en.js'
import TicketPurchaseHelp from '../src/components/ui/TicketPurchaseHelp.jsx'
import { TICKET_HELP_TOPICS, ticketHelpTopicFor } from '../src/lib/ticketPurchaseHelp.js'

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

afterEach(cleanup)

/**
 * «¿Problemas para comprar?» (11/12): quien se traba al comprar llega desde el
 * error al tema que lo resuelve, y si no, al contacto.
 */
describe('tema de la ayuda para cada error de la compra', () => {
  it.each([
    ['Este DNI ya tiene una entrada para cada día.', 'dni'],
    ['El archivo supera el límite de 2 MB. Probá con una captura de pantalla.', 'proof'],
    ['Email del comprador invalido.', 'email'],
    ['Invalid email address', 'email'],
    ['Demasiadas solicitudes. Proba de nuevo en un momento.', 'connection'],
    ['Failed to fetch', 'connection'],
    ['La venta de entradas ya cerro.', 'closed'],
    ['La venta de entradas esta deshabilitada para este evento.', 'closed'],
    ['Evento agotado.', 'closed'],
    ['Canal de pago manual invalido.', 'payment'],
    ['Tu compra TCK-1 fue rechazada.', 'rejected'],
  ])('«%s» → %s', (message, topic) => {
    expect(ticketHelpTopicFor(message)).toBe(topic)
  })

  it('un mensaje sin tema abre la ayuda sin tema (queda el contacto)', () => {
    expect(ticketHelpTopicFor('Algo inesperado')).toBeNull()
    expect(ticketHelpTopicFor('')).toBeNull()
  })

  it('cada tema tiene pregunta y respuesta en español e inglés', () => {
    for (const locale of [es, en]) {
      const help = locale.pages.ticketsPage.help
      for (const key of ['title', 'lead', 'headerLink', 'contactLead', 'instagram', 'mailSubject']) {
        expect(help[key], key).toBeTruthy()
      }
      for (const id of TICKET_HELP_TOPICS) {
        expect(help.topics[id]?.q, id).toBeTruthy()
        expect(help.topics[id]?.a, id).toBeTruthy()
      }
      expect(locale.pages.tickets.submitErrorHelp).toBeTruthy()
    }
  })
})

function Help(props) {
  const { t } = useI18n()
  return <TicketPurchaseHelp t={t} {...props} />
}

describe('guía en /entradas', () => {
  it('abre el tema pedido y deja el contacto real', () => {
    render(
      <I18nProvider>
        <Help topic="proof" eventTitle="Pitbull Classic 2026" />
      </I18nProvider>,
    )
    const trigger = screen.getByRole('button', { name: /no puedo subir el comprobante/i })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/captura de pantalla del comprobante/i)).toBeTruthy()
    const otherTrigger = screen.getByRole('button', { name: /el dni ya tiene una entrada/i })
    expect(otherTrigger.getAttribute('aria-expanded')).toBe('false')

    expect(
      screen.getByRole('link', { name: /instagram @powerlifting\.united\.ar/i }).getAttribute('href'),
    ).toBe('https://www.instagram.com/powerlifting.united.ar/')
    const mail = screen.getByRole('link', { name: /@gmail\.com/i }).getAttribute('href')
    expect(mail).toMatch(/^mailto:/)
    expect(decodeURIComponent(mail)).toMatch(/Pitbull Classic 2026/)
  })

  it('sin tema, todo cerrado', () => {
    render(
      <I18nProvider>
        <Help />
      </I18nProvider>,
    )
    const triggers = screen.getAllByRole('button')
    expect(triggers).toHaveLength(TICKET_HELP_TOPICS.length)
    expect(triggers.every((button) => button.getAttribute('aria-expanded') === 'false')).toBe(true)
  })
})

const event = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }
const pricing = {
  eventDays: [],
  ticketTypes: [{ id: 'pg-1', name: 'PÚBLICO GENERAL 1 DÍA', price: 17000 }],
  addons: [],
}

function renderForm({ onSubmit, onShowHelp }) {
  const view = render(
    <I18nProvider>
      <TicketPurchaseSection
        event={event}
        pricing={pricing}
        tickets={[]}
        createdOrder={null}
        onSubmit={onSubmit}
        onShowHelp={onShowHelp}
        onUploadPaymentProof={() => {}}
      />
    </I18nProvider>,
  )
  const { container } = view
  fireEvent.change(container.querySelector('[name="attendee-0-fullName"]'), {
    target: { value: 'Ana Pérez' },
  })
  fireEvent.change(container.querySelector('[name="attendee-0-dni"]'), {
    target: { value: '30111222' },
  })
  fireEvent.change(container.querySelector('[name="buyer-name"]'), {
    target: { value: 'Ana Pérez' },
  })
  fireEvent.change(container.querySelector('[name="buyer-email"]'), {
    target: { value: 'ana@example.com' },
  })
  fireEvent.submit(container.querySelector('form.ticket-purchase'))
  return view
}

describe('error de la compra con «Cómo resolverlo»', () => {
  it('el botón lleva al tema del error', async () => {
    const onShowHelp = vi.fn()
    renderForm({
      onSubmit: vi.fn().mockResolvedValue({ error: 'La venta de entradas ya cerro.' }),
      onShowHelp,
    })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/ya cerro/)
    fireEvent.click(screen.getByRole('button', { name: /cómo resolverlo/i }))
    expect(onShowHelp).toHaveBeenCalledWith('closed')
  })

  it('sin la guía en la página, el error se muestra solo', async () => {
    renderForm({ onSubmit: vi.fn().mockResolvedValue({ error: 'Evento agotado.' }) })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/agotado/))
    expect(screen.queryByRole('button', { name: /cómo resolverlo/i })).toBeNull()
  })
})
