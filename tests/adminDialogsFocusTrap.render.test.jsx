import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { trapTab } from '../src/components/admin/useAdminModal.js'

/**
 * Los diálogos del panel con Escape propio (guarda de `busy`, cierre en capas)
 * reimplementaban la trampa de Tab con selectores parciales, y Auditoría y
 * Traza de pago no la tenían: Tab sacaba el foco a la tabla de atrás.
 */

vi.mock('../src/services/paymentService.js', () => ({
  // Pendiente a propósito: el diálogo se queda en "cargando" con sus controles.
  getPaymentOrderAudit: vi.fn(() => new Promise(() => {})),
}))

const PaymentTraceDialog = (await import('../src/components/admin/PaymentTraceDialog.jsx')).default
const AdminDeleteConfirmDialog = (
  await import('../src/components/admin/AdminDeleteConfirmDialog.jsx')
).default

afterEach(() => cleanup())

function focusables(dialog) {
  return [
    ...dialog.querySelectorAll(
      'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href]',
    ),
  ]
}

describe('trapTab', () => {
  function setup(markup) {
    document.body.innerHTML = `<button id="behind">atrás</button><div id="panel">${markup}</div>`
    return document.getElementById('panel')
  }
  function press(panel, shiftKey = false) {
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey,
      cancelable: true,
      bubbles: true,
    })
    trapTab(event, panel)
    return event.defaultPrevented
  }

  it('cierra el ciclo cuando el último control es un textarea (antes se escapaba)', () => {
    const panel = setup('<button id="a">a</button><textarea id="t"></textarea>')
    document.getElementById('t').focus()
    expect(press(panel)).toBe(true)
    expect(document.activeElement.id).toBe('a')
  })

  it('con Shift+Tab desde el primero va al último', () => {
    const panel = setup('<button id="a">a</button><a id="l" href="#x">l</a>')
    document.getElementById('a').focus()
    expect(press(panel, true)).toBe(true)
    expect(document.activeElement.id).toBe('l')
  })

  it('en el medio deja que el navegador siga su orden', () => {
    const panel = setup('<button id="a">a</button><input id="i" /><button id="b">b</button>')
    document.getElementById('i').focus()
    expect(press(panel)).toBe(false)
  })

  it('si el foco quedó fuera del panel lo trae de vuelta', () => {
    const panel = setup('<button id="a">a</button><button id="b">b</button>')
    document.getElementById('behind').focus()
    expect(press(panel)).toBe(true)
    expect(document.activeElement.id).toBe('a')
  })

  it('ignora otras teclas', () => {
    const panel = setup('<button id="a">a</button>')
    const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    trapTab(event, panel)
    expect(event.defaultPrevented).toBe(false)
  })
})

describe('diálogos del panel', () => {
  it('Traza de pago atrapa Tab y Escape la cierra', () => {
    const onClose = vi.fn()
    render(
      <I18nProvider>
        <PaymentTraceDialog orderId="order-1" onClose={onClose} />
      </I18nProvider>,
    )
    const dialog = screen.getByRole('dialog')
    const items = focusables(dialog)
    items.at(-1).focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(items[0])
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(items.at(-1))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Eliminar mantiene el ciclo y respeta la guarda de ocupado', () => {
    const onCancel = vi.fn()
    const { rerender } = render(
      <I18nProvider>
        <AdminDeleteConfirmDialog
          title="Eliminar"
          description="x"
          confirmLabel="Eliminar"
          cancelLabel="Cancelar"
          onCancel={onCancel}
          onConfirm={() => {}}
        />
      </I18nProvider>,
    )
    const dialog = screen.getByRole('dialog')
    const items = focusables(dialog)
    items.at(-1).focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(items[0])

    rerender(
      <I18nProvider>
        <AdminDeleteConfirmDialog
          busy
          title="Eliminar"
          description="x"
          confirmLabel="Eliminar"
          cancelLabel="Cancelar"
          busyLabel="…"
          onCancel={onCancel}
          onConfirm={() => {}}
        />
      </I18nProvider>,
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).not.toHaveBeenCalled()
  })
})
