import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import TicketClaimPanel from '../src/components/ui/TicketClaimPanel.jsx'
import { captureTicketClaimFromUrl, clearTicketClaim, peekTicketClaim } from '../src/lib/ticketClaimParam.js'

afterEach(cleanup)
beforeEach(() => {
  clearTicketClaim()
  window.history.replaceState({}, '', '/mi-cuenta')
})

function renderPanel(props) {
  return render(
    <I18nProvider>
      <TicketClaimPanel {...props} />
    </I18nProvider>,
  )
}

describe('traer compras de otro mail', () => {
  it('el ?claim= se guarda y sale de la barra, sin tocar la ficha', () => {
    window.history.replaceState({}, '', '/mi-cuenta?section=entradas&claim=abc.def')
    expect(captureTicketClaimFromUrl()).toBe('abc.def')
    expect(window.location.search).toBe('?section=entradas')
    expect(peekTicketClaim()).toBe('abc.def')
  })

  it('pide el enlace para el mail tipeado', async () => {
    const request = vi.fn().mockResolvedValue({ status: 'queued' })
    renderPanel({ request, confirm: vi.fn() })
    fireEvent.click(screen.getByRole('button', { name: /Compraste con otro mail/ }))
    fireEvent.change(screen.getByLabelText('Mail de la compra'), { target: { value: 'otro@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mandarme el enlace' }))
    await waitFor(() => expect(request).toHaveBeenCalledWith('otro@example.com'))
    expect((await screen.findByRole('status')).textContent).toMatch(/otro@example.com/)
  })

  it('con el enlace guardado, confirma, recarga la lista y lo descarta', async () => {
    window.history.replaceState({}, '', '/mi-cuenta?claim=tok.sig')
    captureTicketClaimFromUrl()
    const confirm = vi.fn().mockResolvedValue({ claimed: 2 })
    const onClaimed = vi.fn()
    renderPanel({ confirm, request: vi.fn(), onClaimed })
    await waitFor(() => expect(onClaimed).toHaveBeenCalledTimes(1))
    expect(confirm).toHaveBeenCalledWith('tok.sig')
    expect((await screen.findByText(/trajimos 2 compras/)).textContent).toBeTruthy()
    expect(peekTicketClaim()).toBeNull()
  })

  it('el enlace de otra cuenta lo explica y no recarga', async () => {
    window.history.replaceState({}, '', '/mi-cuenta?claim=otra.cuenta')
    captureTicketClaimFromUrl()
    const confirm = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { status: 403 }))
    const onClaimed = vi.fn()
    renderPanel({ confirm, request: vi.fn(), onClaimed })
    expect((await screen.findByRole('alert')).textContent).toMatch(/otra cuenta/)
    expect(onClaimed).not.toHaveBeenCalled()
    expect(peekTicketClaim()).toBeNull()
  })

  it('sin sesión lista (401) guarda el enlace para el próximo intento', async () => {
    window.history.replaceState({}, '', '/mi-cuenta?claim=espera.login')
    captureTicketClaimFromUrl()
    const confirm = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { status: 401 }))
    renderPanel({ confirm, request: vi.fn() })
    await screen.findByRole('alert')
    expect(peekTicketClaim()).toBe('espera.login')
  })
})
