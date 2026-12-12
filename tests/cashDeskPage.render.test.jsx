import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { ThemeProvider } from '../src/providers/ThemeProvider.jsx'

const api = vi.hoisted(() => ({
  listTicketOrders: vi.fn(),
  approveTicketOrder: vi.fn(),
  resendTicketOrder: vi.fn(),
  changeTicketOrderBuyerEmail: vi.fn(),
}))

vi.mock('../src/services/ticketApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  ...api,
}))

const { default: CashDeskPage } = await import('../src/pages/CashDeskPage.jsx')

const FINANCE = {
  role: 'finanzas_plu_arg',
  name: 'Caja Uno',
  permissions: ['admin.payments.read', 'admin.payments.approve'],
}

const CASH = {
  orderId: 'o-cash',
  reference: 'TORD-aa11bb22cc33dd44',
  amount: 15000,
  currency: 'ARS',
  status: 'pendiente',
  provider: 'manual',
  manualPaymentChannel: 'cash_pitbull',
  buyerName: 'Julieta Abraham',
  buyerEmail: 'juli@example.com',
  entries: [{ name: 'Julieta Abraham', dni: '40111222', typeName: 'PÚBLICO GENERAL 1 DÍA' }],
}

const TRANSFER_NO_PROOF = {
  ...CASH,
  orderId: 'o-transfer',
  manualPaymentChannel: 'bank_transfer',
  paymentProofPath: null,
  buyerName: 'Sebastián Contreras',
  buyerEmail: 'seba@example.com',
}

const APPROVED = {
  ...CASH,
  orderId: 'o-ok',
  status: 'aprobado',
  buyerName: 'Pablo Gómez',
  buyerEmail: 'pablo@example.com',
}

afterEach(() => cleanup())
beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
})

function renderPage(props = {}) {
  const handlers = { onLogin: vi.fn(async () => {}), onLogout: vi.fn(), ...props }
  render(
    <ThemeProvider>
      <I18nProvider>
        <CashDeskPage
          eventSlug="pitbull-classic-2026"
          events={[{ slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }]}
          session={FINANCE}
          {...handlers}
        />
      </I18nProvider>
    </ThemeProvider>,
  )
  return handlers
}

describe('CashDeskPage', () => {
  it('sin sesión pide entrar con la cuenta y no manda el evento', async () => {
    const { onLogin } = renderPage({ session: null })
    fireEvent.change(screen.getByLabelText('Mail'), { target: { value: ' Caja@PLU.com ' } })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    await waitFor(() =>
      expect(onLogin).toHaveBeenCalledWith({ email: 'caja@plu.com', password: 'secreta' }),
    )
    expect(api.listTicketOrders).not.toHaveBeenCalled()
  })

  it('una cuenta sin permiso de cobros no ve la caja', () => {
    renderPage({ session: { role: 'seguridad_plu_arg', permissions: ['admin.checkin.execute'] } })
    expect(screen.getByRole('heading', { name: 'Esta cuenta no confirma pagos' })).toBeTruthy()
    expect(api.listTicketOrders).not.toHaveBeenCalled()
  })

  it('arranca con el efectivo por cobrar y lo acredita con confirmación', async () => {
    api.listTicketOrders.mockResolvedValue({ orders: [CASH] })
    api.approveTicketOrder.mockResolvedValue({ order: { id: 'o-cash', status: 'aprobado' } })
    renderPage()
    const card = await screen.findByRole('article', { name: 'Julieta Abraham' })
    expect(api.listTicketOrders).toHaveBeenCalledWith(
      expect.objectContaining({
        eventSlug: 'pitbull-classic-2026',
        channel: 'cash_pitbull',
        statuses: ['pendiente'],
      }),
    )
    expect(card.textContent).toContain('DNI 40111222')

    fireEvent.click(within(card).getByRole('button', { name: /Cobrar/ }))
    expect(within(card).getByText(/Recibiste .*15\.000.* en efectivo/)).toBeTruthy()
    expect(api.approveTicketOrder).not.toHaveBeenCalled()
    fireEvent.click(within(card).getByRole('button', { name: 'Sí, acreditar' }))

    expect(
      await within(card).findByText('Acreditada. Las entradas salen por mail a juli@example.com.'),
    ).toBeTruthy()
    expect(api.approveTicketOrder).toHaveBeenCalledWith('o-cash', {})
    expect(within(card).getByText('Acreditada', { selector: 'span' })).toBeTruthy()
  })

  it('una transferencia sin comprobante pide motivo antes de acreditar', async () => {
    api.listTicketOrders.mockResolvedValue({ orders: [TRANSFER_NO_PROOF] })
    api.approveTicketOrder.mockResolvedValue({ order: { id: 'o-transfer', status: 'aprobado' } })
    renderPage()
    const card = await screen.findByRole('article', { name: 'Sebastián Contreras' })
    expect(within(card).getByText('Sin comprobante cargado.')).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: 'Acreditar' }))
    const confirm = within(card).getByRole('button', { name: 'Sí, acreditar' })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(within(card).getByLabelText('Motivo (no hay comprobante)'), {
      target: { value: 'Pago visto en la cuenta' },
    })
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(api.approveTicketOrder).toHaveBeenCalledWith('o-transfer', {
        overrideReason: 'Pago visto en la cuenta',
      }),
    )
  })

  it('muestra el error del servidor y deja reintentar', async () => {
    api.listTicketOrders.mockResolvedValue({ orders: [CASH] })
    api.approveTicketOrder.mockRejectedValue(
      Object.assign(new Error('La validación está pausada.'), { status: 409 }),
    )
    renderPage()
    const card = await screen.findByRole('article', { name: 'Julieta Abraham' })
    fireEvent.click(within(card).getByRole('button', { name: /Cobrar/ }))
    fireEvent.click(within(card).getByRole('button', { name: 'Sí, acreditar' }))
    expect((await within(card).findByRole('alert')).textContent).toBe(
      'No se pudo acreditar: La validación está pausada.',
    )
    expect(within(card).getByRole('button', { name: 'Sí, acreditar' }).disabled).toBe(false)
  })

  it('busca por DNI y reenvía las entradas de una compra acreditada', async () => {
    api.listTicketOrders.mockImplementation(async (filters) => ({
      orders: filters.query ? [APPROVED] : [],
    }))
    api.resendTicketOrder.mockResolvedValue({ status: 'sent' })
    renderPage()
    expect(await screen.findByText('No queda efectivo por cobrar en este evento.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Buscar compra'), { target: { value: '34577073' } })
    const card = await screen.findByRole('article', { name: 'Pablo Gómez' })
    expect(api.listTicketOrders).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventSlug: 'pitbull-classic-2026', query: '34577073' }),
    )
    expect(within(card).queryByRole('button', { name: /Cobrar|Acreditar/ })).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: 'Reenviar entradas' }))
    fireEvent.click(within(card).getByRole('button', { name: 'Sí, reenviar' }))
    expect(await within(card).findByText('Entradas reenviadas a pablo@example.com.')).toBeTruthy()
  })

  it('corrige el mail de una compra acreditada y avisa que las entradas salieron', async () => {
    api.listTicketOrders.mockResolvedValue({ orders: [APPROVED] })
    api.changeTicketOrderBuyerEmail.mockResolvedValue({ email: 'pablo2@example.com', mail: 'sent' })
    renderPage()
    const card = await screen.findByRole('article', { name: 'Pablo Gómez' })
    fireEvent.click(within(card).getByRole('button', { name: 'Corregir mail' }))
    fireEvent.change(within(card).getByLabelText('Mail nuevo'), {
      target: { value: 'Pablo2@Example.com' },
    })
    fireEvent.click(within(card).getByRole('button', { name: 'Guardar y mandar entradas' }))
    expect(
      await within(card).findByText('Mail corregido y entradas enviadas a pablo2@example.com.'),
    ).toBeTruthy()
    expect(api.changeTicketOrderBuyerEmail).toHaveBeenCalledWith('o-ok', 'pablo2@example.com')
    expect(card.textContent).toContain('pablo2@example.com')
  })

  it('avisa que la casilla bloquea los mails y deja corregirla ahí mismo', async () => {
    api.listTicketOrders.mockResolvedValue({
      orders: [{ ...APPROVED, mailIssue: { status: 'suppressed', at: '2026-12-12T10:00:00Z' } }],
    })
    renderPage()
    const card = await screen.findByRole('article', { name: 'Pablo Gómez' })
    const note = within(card).getByRole('note')
    expect(note.textContent).toContain('La casilla bloquea nuestros mails')
    expect(within(card).getByRole('button', { name: 'Corregir mail' })).toBeTruthy()
  })

  it('si la lista no carga, lo dice y deja reintentar', async () => {
    api.listTicketOrders
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ orders: [CASH] })
    renderPage()
    expect(
      await screen.findByText('No se pudo leer la lista. Revisá la señal y probá de nuevo.'),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('article', { name: 'Julieta Abraham' })).toBeTruthy()
  })
})
