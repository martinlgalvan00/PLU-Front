import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventTicketIssue from '../src/components/admin/AdminEventTicketIssue.jsx'

vi.mock('../src/services/ticketApi.js', () => ({
  issueGuestTickets: vi.fn(),
  issueTestTicket: vi.fn(),
}))
vi.mock('../src/lib/adminToast.js', () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const event = {
  slug: 'pitbull-classic-2026',
  ticketTypes: [
    { id: 'type-general', name: 'Público general', active: true },
    { id: 'type-old', name: 'Preventa', active: false },
  ],
}

function renderIssue(props = {}) {
  return render(
    <I18nProvider>
      <AdminEventTicketIssue canEdit event={event} {...props} />
    </I18nProvider>,
  )
}

describe('AdminEventTicketIssue', () => {
  it('sin permiso de edición no ofrece emitir', () => {
    const { container } = renderIssue({ canEdit: false })
    expect(container.textContent).toBe('')
  })

  it('valida antes de emitir: nombre y DNI de 7 u 8 números', async () => {
    const { issueGuestTickets } = await import('../src/services/ticketApi.js')
    renderIssue()

    fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir entrada' }))

    expect(await screen.findByText('Escribí nombre y apellido.')).toBeTruthy()
    expect(screen.getByText('El DNI tiene 7 u 8 números.')).toBeTruthy()
    expect(issueGuestTickets).not.toHaveBeenCalled()
  })

  it('emite una cortesía del tipo activo y muestra el código de puerta al instante', async () => {
    const { issueGuestTickets } = await import('../src/services/ticketApi.js')
    issueGuestTickets.mockResolvedValue({
      issued: 1,
      emailed: 0,
      skipped: [],
      passes: [{ attendeeName: 'Prensa Uno', gateCode: 'K4M-7QP', ticketCode: 'TCK-1', email: null }],
    })
    const onIssued = vi.fn()
    renderIssue({ onIssued })

    fireEvent.change(screen.getByLabelText('Nombre y apellido'), { target: { value: 'Prensa Uno' } })
    fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '40.111.222' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir entrada' }))

    await waitFor(() => expect(screen.getByText('K4M-7QP')).toBeTruthy())
    expect(issueGuestTickets).toHaveBeenCalledWith('pitbull-classic-2026', {
      ticketTypeId: 'type-general',
      label: '',
      sendEmail: false,
      guests: [{ fullName: 'Prensa Uno', dni: '40111222', email: '' }],
    })
    expect(screen.getByText('Sin mail: dictale el código de puerta.')).toBeTruthy()
    expect(onIssued).toHaveBeenCalledTimes(1)
  })

  it('si la persona ya tiene entrada, lo dice en el DNI en vez de fallar en silencio', async () => {
    const { issueGuestTickets } = await import('../src/services/ticketApi.js')
    issueGuestTickets.mockResolvedValue({
      issued: 0,
      emailed: 0,
      skipped: [{ dni: '40111222', reason: 'already_has_ticket' }],
      passes: [],
    })
    renderIssue()

    fireEvent.change(screen.getByLabelText('Nombre y apellido'), { target: { value: 'Prensa Uno' } })
    fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '40111222' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir entrada' }))

    expect(
      await screen.findByText('Esa persona ya tiene una entrada vigente en este evento.'),
    ).toBeTruthy()
  })

  it('la entrada de prueba se genera con un clic y avisa dónde quedó', async () => {
    const { issueTestTicket } = await import('../src/services/ticketApi.js')
    issueTestTicket.mockResolvedValue({ attendeeName: 'Admin (prueba)', gateCode: 'Z9X-2AB', ticketCode: 'TCK-9' })
    renderIssue()

    fireEvent.click(screen.getByRole('button', { name: 'Entrada de prueba para mí' }))

    await waitFor(() => expect(screen.getByText('Z9X-2AB')).toBeTruthy())
    expect(issueTestTicket).toHaveBeenCalledWith('pitbull-classic-2026', { ticketTypeId: 'type-general' })
    expect(screen.getByText(/válida 24 horas desde ahora/)).toBeTruthy()
  })
})
