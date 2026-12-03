import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DateField, Field, Select } from '../src/components/ui/FormFields.jsx'

/**
 * El control va envuelto en su <label>, así que el texto del error (que vive
 * dentro del label) se colaba en el nombre accesible: "Email Ingresá un email
 * válido". El nombre es sólo el rótulo; el error se anuncia como descripción.
 */

afterEach(cleanup)

describe('campos de formulario: nombre accesible', () => {
  it('Field: el error no forma parte del nombre y sí de la descripción', () => {
    render(<Field name="email" label="Email" error="Ingresá un email válido" defaultValue="" />)

    const input = screen.getByRole('textbox', { name: 'Email' })
    expect(input.getAttribute('aria-describedby')).toBe('email-error')
    expect(document.getElementById('email-error').textContent).toBe('Ingresá un email válido')
  })

  it('Field sin error conserva el nombre por su rótulo', () => {
    render(<Field name="email" label="Email" defaultValue="" />)
    expect(screen.getByRole('textbox', { name: 'Email' })).toBeTruthy()
  })

  it('Field con rótulo oculto sigue nombrándose por aria-label', () => {
    render(<Field name="q" label="Buscar" hideLabel error="Demasiado corto" defaultValue="" />)
    expect(screen.getByRole('textbox', { name: 'Buscar' })).toBeTruthy()
  })

  it('Select: el error no forma parte del nombre', () => {
    render(
      <Select
        name="category"
        label="Categoría"
        error="Elegí una categoría"
        options={[
          ['', 'Elegir'],
          ['a', 'A'],
        ]}
        value=""
        onChange={() => {}}
      />,
    )
    expect(screen.getByRole('combobox', { name: 'Categoría' })).toBeTruthy()
  })

  it('DateField: el error no forma parte del nombre', () => {
    const { container } = render(
      <DateField
        name="dob"
        label="Fecha de nacimiento"
        error="Fecha inválida"
        value=""
        onChange={() => {}}
      />,
    )
    const input = container.querySelector('input[type="date"]')
    expect(screen.getByLabelText('Fecha de nacimiento', { selector: 'input' })).toBe(input)
  })
})
