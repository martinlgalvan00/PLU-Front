import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CheckInExitDialog from '../src/components/admin/CheckInExitDialog.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

afterEach(cleanup)

function renderDialog(props = {}) {
  const handlers = { onCancel: vi.fn(), onConfirm: vi.fn(), onSync: vi.fn() }
  render(
    <I18nProvider>
      <CheckInExitDialog isOnline pendingCount={3} {...handlers} {...props} />
    </I18nProvider>,
  )
  return handlers
}

describe('salir de la puerta con ingresos sin enviar', () => {
  it('con señal avisa cuántos quedan y ofrece sincronizar antes de salir', () => {
    const handlers = renderDialog()

    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(screen.getByText(/todavía no se enviaron 3 ingresos guardados en este teléfono/i)).toBeTruthy()
    // Salir no los borra: el aviso no puede asustar con algo falso.
    expect(screen.getByText(/no se borran/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /sincronizar ahora/i }))
    expect(handlers.onSync).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /salir igual/i }))
    expect(handlers.onConfirm).toHaveBeenCalledTimes(1)
  })

  it('con un solo ingreso lo dice en singular', () => {
    renderDialog({ pendingCount: 1 })
    expect(screen.getByText(/todavía no se envió 1 ingreso guardado/i)).toBeTruthy()
  })

  it('sin señal no deja salir: esos ingresos no tienen otra copia', () => {
    const handlers = renderDialog({ isOnline: false })

    expect(screen.getByText(/sin señal no se pueden enviar/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /salir igual/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /sincronizar ahora/i })).toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(handlers.onCancel).toHaveBeenCalledTimes(1)
    expect(handlers.onConfirm).not.toHaveBeenCalled()
  })
})
