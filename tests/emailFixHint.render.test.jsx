import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import EmailFixHint from '../src/components/ui/EmailFixHint.jsx'

afterEach(cleanup)

function Form({ initial }) {
  const [email, setEmail] = useState(initial)
  return (
    <I18nProvider>
      <input aria-label="Email" value={email} onChange={(event) => setEmail(event.target.value)} />
      <EmailFixHint value={email} onAccept={setEmail} />
    </I18nProvider>
  )
}

describe('EmailFixHint', () => {
  it('sugiere el dominio conocido y lo aplica con un toque', () => {
    render(<Form initial="juana@gamil.com" />)
    const fix = screen.getByRole('button', { name: /juana@gmail\.com/ })
    fireEvent.click(fix)
    expect(screen.getByLabelText('Email').value).toBe('juana@gmail.com')
    // Corregido, la sugerencia desaparece.
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('no muestra nada con un mail bien escrito, a medio tipear o de un dominio propio', () => {
    for (const value of ['juana@gmail.com', 'juana@', '', 'juana@unlp.edu.ar']) {
      const { unmount } = render(<Form initial={value} />)
      expect(screen.queryByRole('button')).toBeNull()
      unmount()
    }
  })

  it('no se puede tocar mientras el formulario está ocupado', () => {
    render(
      <I18nProvider>
        <EmailFixHint value="juana@hotmial.com" disabled onAccept={() => {}} />
      </I18nProvider>,
    )
    expect(screen.getByRole('button').disabled).toBe(true)
  })
})
