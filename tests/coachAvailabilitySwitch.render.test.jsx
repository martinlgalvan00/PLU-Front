// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import CoachAvailabilitySwitch from '../src/components/ui/CoachAvailabilitySwitch.jsx'

function Harness({ initial = false }) {
  const [checked, setChecked] = useState(initial)
  return (
    <CoachAvailabilitySwitch
      checked={checked}
      onChange={setChecked}
      label="Soy entrenador/a"
      onHint="Aparecés en el buscador."
      offHint="Activalo si entrenás."
    />
  )
}

afterEach(cleanup)

describe('CoachAvailabilitySwitch', () => {
  it('es un switch con nombre y explica el estado en que está', () => {
    render(<Harness />)
    const control = screen.getByRole('switch', { name: 'Soy entrenador/a' })
    expect(control.getAttribute('aria-checked')).toBe('false')
    const hint = document.getElementById(control.getAttribute('aria-describedby'))
    expect(hint.textContent).toBe('Activalo si entrenás.')

    fireEvent.click(control)
    expect(control.getAttribute('aria-checked')).toBe('true')
    expect(hint.textContent).toBe('Aparecés en el buscador.')
  })

  it('no forma parte del submit del formulario', () => {
    render(
      <form>
        <Harness initial />
      </form>,
    )
    expect(screen.getByRole('switch').getAttribute('type')).toBe('button')
  })

  it('encendido muestra cómo te ven en el buscador; apagado, no', () => {
    function WithPreview() {
      const [checked, setChecked] = useState(false)
      return (
        <CoachAvailabilitySwitch
          checked={checked}
          onChange={setChecked}
          label="Soy entrenador/a"
          onHint="Aparecés en el buscador."
          offHint="Activalo si entrenás."
          previewLabel="Así te ven en el buscador"
          preview={<span>Agustín Di Santo</span>}
          note={checked ? 'Se aplica cuando guardes los cambios.' : ''}
        />
      )
    }
    render(<WithPreview />)
    expect(screen.queryByText('Así te ven en el buscador')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()

    fireEvent.click(screen.getByRole('switch'))
    expect(screen.getByText('Así te ven en el buscador')).toBeTruthy()
    expect(screen.getByText('Agustín Di Santo')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Se aplica cuando guardes los cambios.')
  })
})
