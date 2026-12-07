import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AuditLedgerCheck from '../src/components/admin/AuditLedgerCheck.jsx'

afterEach(cleanup)

function renderCheck(verify) {
  return render(
    <I18nProvider>
      <AuditLedgerCheck verify={verify} />
    </I18nProvider>,
  )
}

describe('AuditLedgerCheck', () => {
  it('libro íntegro: cuenta registros y sellos firmados', async () => {
    const verify = vi.fn().mockResolvedValue({ status: 'ok', entries: 1200, checkpoints: { signed: 3, unsigned: 0 } })
    renderCheck(verify)
    fireEvent.click(screen.getByRole('button', { name: 'Verificar integridad' }))
    expect(await screen.findByText('Íntegro. Registros encadenados: 1200. Sellos firmados verificados: 3.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.querySelector('.audit-ledger--success')).toBeTruthy()
  })

  it('alteración: alerta con el registro y el motivo', async () => {
    const verify = vi.fn().mockResolvedValue({ status: 'broken', break: { seq: 57, reason: 'link_mismatch' } })
    renderCheck(verify)
    fireEvent.click(screen.getByRole('button', { name: 'Verificar integridad' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('n.º 57')
    expect(alert.textContent).toContain('la cadena fue reescrita')
  })

  it('clave de desarrollo: lo avisa aunque la cadena esté bien', async () => {
    const verify = vi.fn().mockResolvedValue({
      status: 'ok',
      entries: 2,
      checkpoints: { signed: 1, unsigned: 1 },
      ephemeralKey: true,
    })
    renderCheck(verify)
    fireEvent.click(screen.getByRole('button', { name: 'Verificar integridad' }))
    expect(await screen.findByText('Se firmó con una clave de desarrollo: no vale como prueba.')).toBeTruthy()
    expect(screen.getByText(/^Sellos sin firma: 1\./)).toBeTruthy()
    // Con sellos sin firma no se da por íntegro en verde.
    expect(document.querySelector('.audit-ledger--success')).toBeNull()
  })

  it('sin ningún sello firmado no se pinta "íntegro" en verde', async () => {
    const verify = vi.fn().mockResolvedValue({ status: 'ok', entries: 40, checkpoints: { signed: 0, unsigned: 0 }, pending: 40 })
    renderCheck(verify)
    fireEvent.click(screen.getByRole('button', { name: 'Verificar integridad' }))
    expect(await screen.findByText(/Todavía no hay sellos firmados/)).toBeTruthy()
    expect(screen.getByText('Registros todavía sin sellar: 40.')).toBeTruthy()
    expect(document.querySelector('.audit-ledger--success')).toBeNull()
  })
})
