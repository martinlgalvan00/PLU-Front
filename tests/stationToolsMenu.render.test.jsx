import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import StationToolsMenu from '../src/components/admin/StationToolsMenu.jsx'

afterEach(cleanup)

// El corte entre barra y menú lo decide el CSS; acá se prueba el contrato:
// el disparador refleja el estado, Escape devuelve el foco y lo que abre otra
// pantalla (manual, salir) cierra el menú.
function renderMenu({ onExit = vi.fn(), onTheme = vi.fn() } = {}) {
  render(
    <StationToolsMenu label="Más opciones">
      <button type="button" data-station-tools-close onClick={onExit}>
        Salir
      </button>
      <button type="button" onClick={onTheme}>
        Tema
      </button>
    </StationToolsMenu>,
  )
  return { trigger: screen.getByRole('button', { name: 'Más opciones' }), onExit, onTheme }
}

describe('Menú «Más» del puesto', () => {
  it('abre y cierra con el disparador, que apunta al panel', () => {
    const { trigger } = renderMenu()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    const panel = document.getElementById(trigger.getAttribute('aria-controls'))
    expect(panel.contains(screen.getByRole('button', { name: 'Salir' }))).toBe(true)

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('Escape lo cierra y devuelve el foco al disparador', () => {
    const { trigger } = renderMenu()
    fireEvent.click(trigger)
    screen.getByRole('button', { name: 'Tema' }).focus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
  })

  it('lo que abre otra pantalla lo cierra; idioma y tema lo dejan abierto', () => {
    const { trigger, onExit, onTheme } = renderMenu()
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: 'Tema' }))
    expect(onTheme).toHaveBeenCalledTimes(1)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Salir' }))
    expect(onExit).toHaveBeenCalledTimes(1)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('tocar afuera lo cierra', () => {
    const { trigger } = renderMenu()
    fireEvent.click(trigger)
    fireEvent.pointerDown(document.body)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })
})
