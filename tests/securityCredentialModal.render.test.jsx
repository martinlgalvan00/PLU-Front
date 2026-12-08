import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import SecurityCredentialModal from '../src/components/admin/SecurityCredentialModal.jsx'

/**
 * "Regenerar" cambia el código y la clave. El mail que se manda después no
 * puede llevar la clave (sólo se guarda el hash): el modal lo dice, para que
 * quien administra no crea que viajó y se la pase a la persona.
 */

vi.mock('../src/lib/credentialQr.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, generateCredentialQr: vi.fn(async () => 'data:image/png;base64,qr') }
})

afterEach(cleanup)

const CURRENT = {
  url: 'https://plu-arg.com/seguridad/pitbull-classic-2026#c=AB2-K4M',
  code: 'AB2-K4M',
  expiresAt: '2099-12-14T03:00:00.000Z',
}

function renderModal(onGenerate) {
  return render(
    <I18nProvider>
      <SecurityCredentialModal user={{ id: 'usr-1', name: 'Lucía Paz' }} onGenerate={onGenerate} onClose={() => {}} />
    </I18nProvider>,
  )
}

describe('credencial de Seguridad: clave nueva y mail', () => {
  it('al abrir no muestra clave ni el aviso', async () => {
    renderModal(vi.fn(async () => CURRENT))
    await screen.findByText('AB2-K4M')
    expect(screen.queryByText(/no viaja por mail/)).toBeNull()
  })

  it('después de regenerar avisa que la clave nueva no va en el mail', async () => {
    const onGenerate = vi.fn(async (options) =>
      options?.rotate ? { ...CURRENT, code: 'QW7-M3N', tempPassword: 'Tmp-9xk2' } : CURRENT,
    )
    renderModal(onGenerate)
    await screen.findByText('AB2-K4M')

    fireEvent.click(screen.getByRole('button', { name: 'Reemplazar código y contraseña' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí, reemplazar y cerrar sesiones' }))

    await screen.findByText('Tmp-9xk2')
    expect(onGenerate).toHaveBeenLastCalledWith(expect.objectContaining({ rotate: true, resetPassword: true }))
    expect(screen.getByText(/Esta clave nueva no viaja por mail/)).toBeTruthy()
  })
})
