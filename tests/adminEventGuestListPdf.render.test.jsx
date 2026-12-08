import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventGuestList from '../src/components/admin/AdminEventGuestList.jsx'

/**
 * PDF de la lista de invitados: cada invitado vigente tiene el suyo, la lista
 * entera sale en un ZIP y lo recién emitido se baja sin volver a pedirlo. El
 * QR se pide al servidor solo al descargar. El armado real del PDF se prueba
 * en el navegador; acá importa qué entradas se mandan a la hoja.
 */

const listGuestTickets = vi.fn()
const fetchGuestPasses = vi.fn()
const issueGuestTickets = vi.fn()
vi.mock('../src/services/ticketApi.js', () => ({
  listGuestTickets: (...args) => listGuestTickets(...args),
  fetchGuestPasses: (...args) => fetchGuestPasses(...args),
  issueGuestTickets: (...args) => issueGuestTickets(...args),
  cancelGuestTicket: vi.fn(),
}))
vi.mock('../src/lib/adminToast.js', () => ({ notifyError: vi.fn(), notifySuccess: vi.fn(), notifyWarning: vi.fn() }))

const pdfRun = vi.fn()
vi.mock('../src/hooks/useTicketPdfExport.js', () => ({
  useTicketPdfExport: () => ({ job: null, stageRef: { current: null }, busy: false, failed: false, run: pdfRun }),
}))

const ID_A = '00000000-0000-4000-8000-00000000000a'
const ID_B = '00000000-0000-4000-8000-00000000000b'
const ID_USED = '00000000-0000-4000-8000-00000000000c'
const ID_GONE = '00000000-0000-4000-8000-00000000000d'

const event = {
  slug: 'pitbull-classic-2026',
  title: 'Pitbull Classic 2026',
  date: '12 y 13 de diciembre',
  venue: 'Club Ejemplo',
  ticketTypes: [{ id: 'type-general', name: 'Público general', active: true }],
}

function guest(orderId, fullName, overrides = {}) {
  return { orderId, fullName, dni: '30111222', email: null, label: 'Invitado', status: 'aprobado', ...overrides }
}

function pass(orderId, attendeeName, overrides = {}) {
  return {
    orderId,
    ticketId: `t-${orderId.slice(-1)}`,
    attendeeName,
    ticketCode: `TCK-${orderId.slice(-1).toUpperCase()}`,
    gateCode: 'K4M-7QP',
    qrToken: `tok-${orderId.slice(-1)}`,
    credentialLabel: '',
    ticketTypeName: 'Público general',
    label: 'Invitado',
    ...overrides,
  }
}

beforeEach(() => {
  listGuestTickets.mockResolvedValue([
    guest(ID_A, 'Ana Pérez'),
    guest(ID_B, 'Bruno Díaz'),
    guest(ID_USED, 'Carla Ruiz', { checkedInAt: '2026-12-12T13:00:00Z' }),
    guest(ID_GONE, 'Dante Gil', { status: 'cancelado', cancelledAt: '2026-12-10T10:00:00Z' }),
  ])
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderList() {
  return render(
    <I18nProvider>
      <AdminEventGuestList canEdit event={event} />
    </I18nProvider>,
  )
}

describe('AdminEventGuestList — PDF de invitados', () => {
  it('ofrece el PDF solo a quien todavía puede entrar', async () => {
    renderList()
    expect(await screen.findByRole('button', { name: 'PDF de la entrada de Ana Pérez' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'PDF de la entrada de Bruno Díaz' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'PDF de la entrada de Carla Ruiz' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'PDF de la entrada de Dante Gil' })).toBeNull()
  })

  it('de a uno: pide el QR de esa invitación y arma una sola hoja, sin DNI', async () => {
    fetchGuestPasses.mockResolvedValue([pass(ID_A, 'Ana Pérez')])
    renderList()

    fireEvent.click(await screen.findByRole('button', { name: 'PDF de la entrada de Ana Pérez' }))

    await waitFor(() => expect(pdfRun).toHaveBeenCalledTimes(1))
    expect(fetchGuestPasses).toHaveBeenCalledWith('pitbull-classic-2026', [ID_A])
    const request = pdfRun.mock.calls[0][0]
    expect(request.zipName).toBe('')
    expect(request.items).toHaveLength(1)
    expect(request.items[0].qrText).toContain('tok-a')
    expect(request.items[0].props).toMatchObject({
      eventTitle: 'Pitbull Classic 2026',
      holder: 'Ana Pérez',
      accessTitle: 'Público general',
      gateCode: 'K4M-7QP',
    })
    expect(JSON.stringify(request.items[0].props)).not.toContain('30111222')
  })

  it('la imagen sale de la misma hoja, con el QR y el código de puerta, para quien no abre un PDF', async () => {
    fetchGuestPasses.mockResolvedValue([pass(ID_A, 'Ana Pérez')])
    renderList()

    expect(screen.queryByRole('button', { name: /Imagen de la entrada de Carla Ruiz/ })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: /Imagen de la entrada de Ana Pérez/ }))

    await waitFor(() => expect(pdfRun).toHaveBeenCalledTimes(1))
    const request = pdfRun.mock.calls[0][0]
    expect(request.format).toBe('png')
    expect(request.items).toHaveLength(1)
    expect(request.items[0].qrText).toContain('tok-a')
    expect(request.items[0].props.gateCode).toBe('K4M-7QP')
  })

  it('todos: pide los vigentes y los entrega en un ZIP, un PDF por persona', async () => {
    fetchGuestPasses.mockResolvedValue([pass(ID_A, 'Ana Pérez'), pass(ID_B, 'Bruno Díaz')])
    renderList()

    fireEvent.click(await screen.findByRole('button', { name: 'PDF de todos (2)' }))

    await waitFor(() => expect(pdfRun).toHaveBeenCalledTimes(1))
    expect(fetchGuestPasses).toHaveBeenCalledWith('pitbull-classic-2026', [ID_A, ID_B])
    const request = pdfRun.mock.calls[0][0]
    expect(request.separate).toBe(true)
    expect(request.zipName).toBe('invitados-pitbull-classic-2026.zip')
    expect(request.items.map((item) => item.props.holder)).toEqual(['Ana Pérez', 'Bruno Díaz'])
  })

  it('si ya no hay nada vigente, avisa y no arma un PDF vacío', async () => {
    const { notifyError } = await import('../src/lib/adminToast.js')
    fetchGuestPasses.mockResolvedValue([])
    renderList()

    fireEvent.click(await screen.findByRole('button', { name: 'PDF de la entrada de Ana Pérez' }))

    await waitFor(() => expect(notifyError).toHaveBeenCalled())
    expect(pdfRun).not.toHaveBeenCalled()
  })

  it('después de la carga masiva baja los PDF de lo emitido por la misma ruta que la lista', async () => {
    issueGuestTickets.mockResolvedValue({
      issued: 2,
      emailed: 0,
      emailFailed: 0,
      skipped: [],
      passes: [pass(ID_A, 'Ana Pérez'), pass(ID_B, 'Bruno Díaz')],
    })
    renderList()

    fireEvent.click(await screen.findByRole('button', { name: 'Cargar invitados' }))
    fireEvent.change(screen.getByLabelText('Pegá la lista'), {
      target: { value: 'Ana Pérez, 30111222\nBruno Díaz, 30111333' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^Emitir/ }))

    fetchGuestPasses.mockResolvedValue([pass(ID_A, 'Ana Pérez'), pass(ID_B, 'Bruno Díaz')])
    fireEvent.click(await screen.findByRole('button', { name: 'Bajar los 2 PDF' }))
    // Misma hoja que "PDF de todos" (con las jornadas) y la entrega queda auditada.
    await waitFor(() => expect(pdfRun).toHaveBeenCalledTimes(1))
    expect(fetchGuestPasses).toHaveBeenCalledWith('pitbull-classic-2026', [ID_A, ID_B])
    expect(pdfRun.mock.calls[0][0].zipName).toBe('invitados-pitbull-classic-2026.zip')
  })

  it('si no se emitió nada, avisa (no festeja) y dice quién quedó afuera y por qué', async () => {
    const { notifySuccess, notifyWarning } = await import('../src/lib/adminToast.js')
    issueGuestTickets.mockResolvedValue({
      issued: 0,
      emailed: 0,
      emailFailed: 0,
      passes: [],
      skipped: [
        { fullName: 'Ana Pérez', dni: '30111222', reason: 'already_has_ticket' },
        { fullName: 'Ana Pérez', dni: '30111222', reason: 'duplicate_in_list' },
      ],
    })
    renderList()

    fireEvent.click(await screen.findByRole('button', { name: 'Cargar invitados' }))
    fireEvent.change(screen.getByLabelText('Pegá la lista'), {
      target: { value: 'Ana Pérez, 30111222\nAna Pérez, 30111222' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^Emitir/ }))

    await waitFor(() => expect(notifyWarning).toHaveBeenCalled())
    expect(notifySuccess).not.toHaveBeenCalled()
    expect(await screen.findByText('Ver los 2 omitidos')).toBeTruthy()
    expect(screen.getByText(/ya tiene entrada para este evento/)).toBeTruthy()
    expect(screen.getByText(/repetido en la lista/)).toBeTruthy()
  })
})

describe('AdminEventGuestList — carga y conteo', () => {
  it('el conteo concuerda en singular: "1 ingresó"', async () => {
    renderList()
    expect(await screen.findByText('3 vigentes · 1 ingresó')).toBeTruthy()
  })

  it('el rótulo de la puerta viene precargado y viaja con la emisión', async () => {
    issueGuestTickets.mockResolvedValue({ issued: 1, emailed: 0, emailFailed: 0, skipped: [], passes: [] })
    renderList()
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar invitados' }))
    const labelInput = screen.getByLabelText('Rótulo en la puerta (opcional)')
    expect(labelInput.value).toBe('Invitado especial')
    fireEvent.change(screen.getByLabelText('Pegá la lista'), { target: { value: 'Ana Gómez, 30111999' } })
    fireEvent.click(screen.getByRole('button', { name: 'Emitir 1 entrada' }))
    await waitFor(() => expect(issueGuestTickets).toHaveBeenCalled())
    expect(issueGuestTickets.mock.calls[0][1].label).toBe('Invitado especial')
  })
})
