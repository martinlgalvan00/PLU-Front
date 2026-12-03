import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import DialogFocusScope from '../src/components/ui/DialogFocusScope.jsx'
import { HelpProvider, useHelp } from '../src/providers/HelpProvider.jsx'

afterEach(() => cleanup())

function Drawer() {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button onClick={() => setOpen(true)}>abrir</button>
      {open ? (
        <DialogFocusScope onClose={() => setOpen(false)}>
          <button>primero</button>
          <button>ultimo</button>
        </DialogFocusScope>
      ) : null}
    </div>
  )
}

describe('DialogFocusScope', () => {
  it('manda el foco adentro, lo atrapa con Tab, cierra con Escape y lo devuelve', () => {
    render(<Drawer />)
    const opener = screen.getByText('abrir')
    opener.focus()
    fireEvent.click(opener)

    expect(document.activeElement).toBe(screen.getByText('primero'))
    expect(document.body.style.overflow).toBe('hidden')

    screen.getByText('ultimo').focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByText('primero'))

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('primero')).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(document.body.style.overflow).not.toBe('hidden')
  })
})

describe('HelpProvider', () => {
  function Launcher() {
    const { open, toggleHelp, closeHelp } = useHelp()
    return (
      <div>
        <button onClick={() => toggleHelp('dock')}>ayuda</button>
        {open ? <button onClick={closeHelp}>cerrar</button> : null}
      </div>
    )
  }

  it('devuelve el foco a quien pidió la ayuda aunque el lanzador lo haya perdido', () => {
    render(
      <HelpProvider>
        <Launcher />
      </HelpProvider>,
    )
    const launcher = screen.getByText('ayuda')
    launcher.focus()
    fireEvent.click(launcher)
    // Mobile: el lanzador queda oculto mientras el panel está abierto y el foco cae al body.
    launcher.blur()
    expect(document.activeElement).toBe(document.body)

    fireEvent.click(screen.getByText('cerrar'))
    expect(document.activeElement).toBe(launcher)
  })
})
