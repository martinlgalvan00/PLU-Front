import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import TicketPassPreview from '../src/components/ui/TicketPassPreview.jsx'

/**
 * "Descargar imagen" de una entrada es una captura de este pase. El código de
 * puerta (XXX-XXX) tiene que ir legible bajo el QR, con qué hacer con él: en
 * la imagen no está el panel "Código de puerta" de la billetera.
 */

vi.mock('../src/lib/credentialQr.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, generateCredentialQr: vi.fn(async () => 'data:image/png;base64,qr') }
})

afterEach(() => cleanup())

function renderPass(props) {
  return render(
    <I18nProvider>
      <TicketPassPreview
        live
        interactive={false}
        entrance={false}
        attendeeName="Camila Rearte"
        eventTitle="Pitbull Classic 2026"
        eventSlug="pitbull-classic-2026"
        {...props}
      />
    </I18nProvider>,
  )
}

describe('código de puerta en el pase', () => {
  it('una entrada real lleva el XXX-XXX bajo el QR y no lo repite en el pie', () => {
    const { container } = renderPass({ qrCode: 'qr-token-1', displayCode: 'K7M-2QD' })

    const gate = container.querySelector('.ticket-pass-preview__gate')
    expect(gate?.querySelector('.ticket-pass-preview__gate-code')?.textContent).toBe('K7M-2QD')
    expect(gate?.textContent).toContain('cantale este código a seguridad')
    expect(container.querySelector('.ticket-pass-preview__code')).toBeNull()
  })

  it('sin código de puerta, el número de entrada sigue chico en el pie', () => {
    const { container } = renderPass({ qrCode: 'qr-token-1', displayCode: 'TCK-00021' })

    expect(container.querySelector('.ticket-pass-preview__gate')).toBeNull()
    expect(container.querySelector('.ticket-pass-preview__code')?.textContent).toBe('TCK-00021')
  })

  it('el pase de muestra (sin QR real) no presenta un código como dictable', () => {
    const { container } = renderPass({ displayCode: '' })

    expect(container.querySelector('.ticket-pass-preview__gate')).toBeNull()
  })
})
