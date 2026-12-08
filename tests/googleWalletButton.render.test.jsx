import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import GoogleWalletButton, { resetWalletConfigCache } from '../src/components/ui/GoogleWalletButton.jsx'

const getWalletConfig = vi.fn()
const getGoogleWalletUrl = vi.fn()

vi.mock('../src/services/ticketApi.js', () => ({
  getWalletConfig: (...args) => getWalletConfig(...args),
  getGoogleWalletUrl: (...args) => getGoogleWalletUrl(...args),
}))

const ticket = { id: 'b2222222-2222-4222-8222-222222222222', qrToken: 'qr-vivo' }

function renderButton(props = {}) {
  return render(
    <I18nProvider>
      <GoogleWalletButton ticket={ticket} {...props} />
    </I18nProvider>,
  )
}

describe('GoogleWalletButton', () => {
  const assign = vi.fn()

  beforeEach(() => {
    resetWalletConfigCache()
    getWalletConfig.mockReset()
    getGoogleWalletUrl.mockReset()
    assign.mockReset()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('sin emisor configurado no aparece', async () => {
    getWalletConfig.mockResolvedValue({ google: false })
    const { container } = renderButton()
    await waitFor(() => expect(getWalletConfig).toHaveBeenCalled())
    expect(container.innerHTML).toBe('')
  })

  it('sin QR vivo no aparece aunque haya emisor', async () => {
    getWalletConfig.mockResolvedValue({ google: true })
    const { container } = renderButton({ ticket: { id: ticket.id, qrToken: null } })
    await waitFor(() => expect(getWalletConfig).toHaveBeenCalled())
    expect(container.innerHTML).toBe('')
  })

  it('con emisor, lleva a la URL firmada de esa entrada', async () => {
    getWalletConfig.mockResolvedValue({ google: true })
    getGoogleWalletUrl.mockResolvedValue('https://pay.google.com/gp/v/save/jwt')
    renderButton()
    fireEvent.click(await screen.findByRole('button', { name: /google wallet/i }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.google.com/gp/v/save/jwt'))
    expect(getGoogleWalletUrl).toHaveBeenCalledWith(ticket.id)
  })

  it('si el servidor falla, avisa y deja reintentar', async () => {
    getWalletConfig.mockResolvedValue({ google: true })
    getGoogleWalletUrl.mockRejectedValue(new Error('500'))
    renderButton()
    const button = await screen.findByRole('button', { name: /google wallet/i })
    fireEvent.click(button)
    expect((await screen.findByRole('status')).textContent).toMatch(/pase/i)
    expect(button.disabled).toBe(false)
    expect(assign).not.toHaveBeenCalled()
  })
})
