import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import CredentialPdfSheet from '../src/components/ui/CredentialPdfSheet.jsx'

/**
 * Una credencial sin código de puerta ni número de socio no tiene número para
 * mostrar. El PDF decía "mostrá este número en la mesa" con el número vacío:
 * ahora deriva a la mesa con el DNI.
 */

afterEach(cleanup)

function renderSheet(props) {
  return render(
    <I18nProvider>
      <CredentialPdfSheet name="Ana Pérez" {...props} />
    </I18nProvider>,
  )
}

describe('credencial en PDF · sin código', () => {
  it('sin ningún código no promete un número y deriva a la mesa con el DNI', () => {
    const { container } = renderSheet({ spokenCode: '', memberCode: '' })
    expect(container.querySelector('.ticket-pdf__code')).toBeNull()
    const hint = container.querySelector('.ticket-pdf__code-hint').textContent
    expect(hint).toMatch(/DNI/)
    expect(hint).not.toMatch(/este número/)
  })

  it('con número de socio y sin código de puerta, sigue pidiendo mostrar el número', () => {
    const { container } = renderSheet({ spokenCode: '', memberCode: '2026-00000123' })
    expect(container.querySelector('.ticket-pdf__code').textContent).toBe('2026-00000123')
    expect(container.querySelector('.ticket-pdf__code-hint').textContent).toMatch(/este número/)
  })
})
