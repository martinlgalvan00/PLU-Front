import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import TicketPdfSheet from '../src/components/ui/TicketPdfSheet.jsx'
import es from '../src/i18n/locales/es.js'
import en from '../src/i18n/locales/en.js'

/**
 * El código impreso bajo el QR es el que se le dicta a Seguridad. El puesto
 * sólo acepta el QR o el código corto XXX-XXX (`gate_code`): el número de
 * entrada (TCK-…) no lo busca. Una entrada vieja sin `gate_code` imprimía el
 * TCK con «decile este código a seguridad», y en la puerta rebotaba.
 */

afterEach(cleanup)

function renderSheet(props = {}) {
  return render(
    <I18nProvider>
      <TicketPdfSheet
        eventTitle="Pitbull Classic 2026"
        holder="Camila Rearte"
        ticketCode="TCK-00000042"
        {...props}
      />
    </I18nProvider>,
  )
}

describe('TicketPdfSheet: código para Seguridad', () => {
  it('con código de puerta, lo imprime bajo el QR para dictarlo', () => {
    const { container } = renderSheet({ gateCode: 'K4M-7QP' })
    expect(container.querySelector('.ticket-pdf__code')?.textContent).toBe('K4M-7QP')
    expect(container.querySelector('.ticket-pdf__code-hint')?.textContent).toMatch(/seguridad/i)
  })

  it('sin código de puerta, no ofrece el TCK como código para Seguridad', () => {
    const { container } = renderSheet({ gateCode: '' })
    expect(container.querySelector('.ticket-pdf__code')).toBeNull()
    const hint = container.querySelector('.ticket-pdf__code-hint')?.textContent ?? ''
    expect(hint).not.toMatch(/c[óo]digo a seguridad/i)
    expect(hint).toMatch(/mesa/i)
  })

  it('sin código de puerta, el número de entrada sigue impreso como tal (no como código de puerta)', () => {
    renderSheet({ gateCode: '' })
    expect(screen.getByText('TCK-00000042').className).toContain('ticket-pdf__number-value')
  })

  it('el texto sin código existe en los dos idiomas y deriva a la mesa', () => {
    expect(es.pages.tickets.pdf.noGateCodeHint).toMatch(/mesa/i)
    expect(en.pages.tickets.pdf.noGateCodeHint).toMatch(/desk/i)
    expect(en.pages.tickets.pdf.noGateCodeHint).not.toMatch(/code to security/i)
  })
})
