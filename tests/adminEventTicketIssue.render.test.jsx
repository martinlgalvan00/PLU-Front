import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventTicketIssue from '../src/components/admin/AdminEventTicketIssue.jsx'

vi.mock('../src/services/ticketApi.js', () => ({
  fetchGuestPasses: vi.fn(),
  issueGuestTickets: vi.fn(),
  issueTestTicket: vi.fn(),
}))
vi.mock('../src/lib/adminToast.js', () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }))

// El armado real (html2canvas + jsPDF) se prueba aparte: acá importa qué
// entrada se manda a la hoja, no rasterizarla en jsdom.
const pdfRun = vi.fn()
vi.mock('../src/hooks/useTicketPdfExport.js', () => ({
  useTicketPdfExport: () => ({ job: null, stageRef: { current: null }, busy: false, failed: false, run: pdfRun }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const event = {
  slug: 'pitbull-classic-2026',
  title: 'Pitbull Classic 2026',
  date: '12 y 13 de diciembre',
  venue: 'Club Ejemplo',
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
      label: 'Invitado especial',
      sendEmail: false,
      guests: [{ fullName: 'Prensa Uno', dni: '40111222', email: '' }],
    })
    expect(screen.getByText('Sin mail: dictale el código de puerta.')).toBeTruthy()
    expect(onIssued).toHaveBeenCalledTimes(1)
  })

  it('sin token de QR no ofrece el PDF: sería una hoja con un código que no abre nada', async () => {
    const { issueGuestTickets } = await import('../src/services/ticketApi.js')
    issueGuestTickets.mockResolvedValue({
      issued: 1,
      emailed: 0,
      skipped: [],
      passes: [{ attendeeName: 'Prensa Uno', gateCode: 'K4M-7QP', ticketCode: 'TCK-1', email: null }],
    })
    renderIssue()

    fireEvent.change(screen.getByLabelText('Nombre y apellido'), { target: { value: 'Prensa Uno' } })
    fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '40111222' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir entrada' }))

    await waitFor(() => expect(screen.getByText('K4M-7QP')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Descargar PDF' })).toBeNull()
  })

  it('con DNI y nombre emite y baja el PDF de esa credencial: QR, código de puerta y tipo, sin DNI', async () => {
    const { issueGuestTickets } = await import('../src/services/ticketApi.js')
    issueGuestTickets.mockResolvedValue({
      issued: 1,
      emailed: 0,
      skipped: [],
      passes: [
        {
          attendeeName: 'Prensa Uno',
          attendeeDni: '40111222',
          gateCode: 'K4M-7QP',
          ticketCode: 'TCK-1',
          qrToken: 'tok-123',
          credentialLabel: '',
          email: null,
        },
      ],
    })
    renderIssue()

    fireEvent.change(screen.getByLabelText('Nombre y apellido'), { target: { value: 'Prensa Uno' } })
    fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '40111222' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir entrada' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Descargar PDF' }))

    await waitFor(() => expect(pdfRun).toHaveBeenCalledTimes(1))
    const request = pdfRun.mock.calls[0][0]
    expect(request.filename).toBe('entrada-pitbull-classic-2026-prensa-uno-tck-1.pdf')
    expect(request.items).toHaveLength(1)
    const [item] = request.items
    expect(item.qrText).toContain('tok-123')
    expect(item.props).toMatchObject({
      eventTitle: 'Pitbull Classic 2026',
      date: '12 y 13 de diciembre',
      venue: 'Club Ejemplo',
      accessTitle: 'Público general',
      holder: 'Prensa Uno',
      gateCode: 'K4M-7QP',
      ticketCode: 'TCK-1',
    })
    expect(JSON.stringify(item.props)).not.toContain('40111222')
  })

  it('al emitir también se puede bajar la imagen de la misma hoja, con QR y código de puerta', async () => {
    const { issueGuestTickets } = await import('../src/services/ticketApi.js')
    issueGuestTickets.mockResolvedValue({
      issued: 1,
      emailed: 0,
      skipped: [],
      passes: [
        {
          attendeeName: 'Prensa Uno',
          attendeeDni: '40111222',
          gateCode: 'K4M-7QP',
          ticketCode: 'TCK-1',
          qrToken: 'tok-123',
          credentialLabel: '',
          email: null,
        },
      ],
    })
    renderIssue()

    fireEvent.change(screen.getByLabelText('Nombre y apellido'), { target: { value: 'Prensa Uno' } })
    fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '40111222' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir entrada' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Descargar imagen' }))

    await waitFor(() => expect(pdfRun).toHaveBeenCalledTimes(1))
    const request = pdfRun.mock.calls[0][0]
    expect(request.format).toBe('png')
    expect(request.items[0].qrText).toContain('tok-123')
    expect(request.items[0].props.gateCode).toBe('K4M-7QP')
    expect(JSON.stringify(request.items[0].props)).not.toContain('40111222')
  })

  it('el rótulo viaja con la emisión y el PDF sale de la lista, con sello y jornadas', async () => {
    const { fetchGuestPasses, issueGuestTickets } = await import('../src/services/ticketApi.js')
    issueGuestTickets.mockResolvedValue({
      issued: 1,
      emailed: 0,
      skipped: [],
      passes: [
        {
          orderId: 'order-1',
          attendeeName: 'Persona Uno',
          gateCode: 'K4M-7QP',
          ticketCode: 'TCK-1',
          qrToken: 'tok-1',
          credentialLabel: 'Prensa acreditada',
          email: null,
        },
      ],
    })
    fetchGuestPasses.mockResolvedValue([
      {
        orderId: 'order-1',
        ticketId: 't-1',
        attendeeName: 'Persona Uno',
        attendeeDni: '40111222',
        gateCode: 'K4M-7QP',
        ticketCode: 'TCK-1',
        qrToken: 'tok-1',
        credentialLabel: 'Prensa acreditada',
        ticketTypeName: 'Público general 2 días',
        validityMode: 'event_days',
        accessDays: [
          { label: 'Día 1', date: '2026-12-12', dayIndex: 1 },
          { label: 'Día 2', date: '2026-12-13', dayIndex: 2 },
        ],
        label: 'Prensa acreditada',
      },
    ])
    renderIssue()

    const labelInput = screen.getByLabelText('Rótulo en la puerta')
    expect(labelInput.value).toBe('Invitado especial')
    fireEvent.change(labelInput, { target: { value: 'Prensa acreditada' } })
    fireEvent.change(screen.getByLabelText('Nombre y apellido'), { target: { value: 'Persona Uno' } })
    fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '40111222' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir entrada' }))

    await waitFor(() => expect(issueGuestTickets).toHaveBeenCalled())
    expect(issueGuestTickets.mock.calls[0][1].label).toBe('Prensa acreditada')
    expect(await screen.findByText('Prensa acreditada')).toBeTruthy()

    fireEvent.click(await screen.findByRole('button', { name: 'Descargar PDF' }))
    await waitFor(() => expect(pdfRun).toHaveBeenCalledTimes(1))
    expect(fetchGuestPasses).toHaveBeenCalledWith('pitbull-classic-2026', ['order-1'])
    const [item] = pdfRun.mock.calls[0][0].items
    expect(item.props).toMatchObject({
      seal: 'Prensa acreditada',
      accessTitle: 'Público general 2 días',
      date: 'Sáb 12 y dom 13 dic 2026',
    })
    expect(item.props.dayLines).toHaveLength(2)
  })

  it('una cortesía de entrenador muestra los dos códigos y baja las dos credenciales en un PDF', async () => {
    const { fetchGuestPasses, issueGuestTickets } = await import('../src/services/ticketApi.js')
    const coachPasses = [
      { orderId: 'order-2', attendeeName: 'Coach Uno', gateCode: 'K4M-7QP', ticketCode: 'TCK-7', qrToken: 'tok-esp', credentialLabel: 'Espectador', email: null },
      { orderId: 'order-2', attendeeName: 'Coach Uno', gateCode: 'R8T-2WX', ticketCode: 'TCK-8', qrToken: 'tok-ent', credentialLabel: 'ENTRENADOR', email: null },
    ]
    issueGuestTickets.mockResolvedValue({ issued: 1, emailed: 0, skipped: [], passes: coachPasses })
    fetchGuestPasses.mockResolvedValue(coachPasses)
    renderIssue()

    fireEvent.change(screen.getByLabelText('Nombre y apellido'), { target: { value: 'Coach Uno' } })
    fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '40111333' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir entrada' }))

    expect(await screen.findByText('K4M-7QP')).toBeTruthy()
    expect(screen.getByText('R8T-2WX')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Descargar PDF' }))
    await waitFor(() => expect(pdfRun).toHaveBeenCalledTimes(1))
    const { items } = pdfRun.mock.calls[0][0]
    expect(items).toHaveLength(2)
    expect(items.map((item) => item.qrText).join(' ')).toMatch(/tok-esp[\s\S]*tok-ent/)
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
