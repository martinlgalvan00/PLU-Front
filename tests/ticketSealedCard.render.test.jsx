import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import TicketSealedCard from '../src/components/ui/TicketSealedCard.jsx'

/**
 * La cuenta regresiva de la entrada sellada se anima número a número: el
 * lector de pantalla tiene que leer una frase entera, no los dígitos sueltos.
 * Un <p> no admite aria-label (axe: aria-prohibited-attr), así que la frase va
 * como texto oculto y los números quedan aria-hidden.
 */

afterEach(() => cleanup())

describe('TicketSealedCard: cuenta regresiva accesible', () => {
  it('lee la frase completa y no usa aria-label sobre el párrafo', () => {
    const revealAt = new Date(Date.now() + (2 * 24 * 60 + 3 * 60 + 10) * 60_000).toISOString()
    const { container } = render(
      <I18nProvider>
        <TicketSealedCard eventTitle="Pitbull Classic 2026" revealAt={revealAt} revealWhen="10 de dic" />
      </I18nProvider>,
    )
    const count = container.querySelector('.ticket-sealed__count')
    expect(count).not.toBeNull()
    expect(count.hasAttribute('aria-label')).toBe(false)
    const spoken = count.querySelector('.visually-hidden')?.textContent ?? ''
    expect(spoken).toMatch(/^Faltan 2 días, 3 horas y (9|10) minutos para que se habilite tu QR$/)
    for (const unit of count.querySelectorAll('.ticket-sealed__unit')) {
      expect(unit.getAttribute('aria-hidden')).toBe('true')
    }
  })
})
