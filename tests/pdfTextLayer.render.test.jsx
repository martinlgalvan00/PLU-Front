import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import TicketPdfSheet from '../src/components/ui/TicketPdfSheet.jsx'
import CredentialPdfSheet from '../src/components/ui/CredentialPdfSheet.jsx'
import { TEXT_LAYER_SELECTOR } from '../src/services/ticketPdfService.js'

/**
 * El PDF es una imagen con una capa de texto invisible encima: es lo que se
 * busca, se copia y lee el lector de pantalla. La capa elige los datos por
 * clase, así que un rediseño de la hoja que cambie una clase la deja sin el
 * evento o sin el código sin que nada falle a la vista.
 */

afterEach(() => cleanup())

function layerTexts(container) {
  return [...container.querySelectorAll(TEXT_LAYER_SELECTOR)].map((node) =>
    node.textContent.replace(/\s+/g, ' ').trim(),
  )
}

describe('capa de texto del PDF', () => {
  it('la hoja de la entrada expone evento, fecha, titular, código de puerta y número', () => {
    const { container } = render(
      <I18nProvider>
        <TicketPdfSheet
          eventTitle="Pitbull Classic 2026"
          date="12 de diciembre"
          venue="Maximal Strength Club"
          dayLabel="Día 1 · sáb, 12 dic"
          accessTitle="Público General"
          holder="Camila Rearte"
          gateCode="K7M-2QD"
          ticketCode="TCK-00021"
        />
      </I18nProvider>,
    )
    const texts = layerTexts(container)
    for (const expected of ['Pitbull Classic 2026', '12 de diciembre', 'Camila Rearte', 'K7M-2QD', 'TCK-00021']) {
      expect(texts).toContain(expected)
    }
  })

  it('la hoja de la credencial expone el titular y el código para dictar', () => {
    const { container } = render(
      <I18nProvider>
        <CredentialPdfSheet
          name="Martina Rivas"
          season="2026"
          memberCode="PLU-2026-001"
          spokenCode="KPR-7XM"
          spokenKind="door"
          eventTitle="Pitbull Classic 2026"
        />
      </I18nProvider>,
    )
    const texts = layerTexts(container)
    expect(texts).toContain('KPR-7XM')
    expect(texts.some((text) => text.includes('Martina Rivas'))).toBe(true)
  })
})
