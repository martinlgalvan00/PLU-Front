import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventSecuritySection from '../src/components/admin/AdminEventSecuritySection.jsx'

afterEach(cleanup)

const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString()

function mount() {
  return render(
    <I18nProvider>
      <AdminEventSecuritySection
        canManageUsers
        eventId="evt"
        eventSlug="pitbull-test"
        eventTitle="Pitbull Test"
        eventStartsAt={inDays(5)}
        eventEndsAt={inDays(6)}
        onListSecurityUsers={async () => []}
        onListZones={async () => []}
      />
    </I18nProvider>,
  )
}

const emailInput = async () => (await screen.findAllByPlaceholderText('nombre@empresa.com'))[0]
const nameInput = () => document.querySelector('input[name^="security-name-"]')

describe('alta de seguridad: nombre desde el mail', () => {
  it('propone nombre y apellido al escribir el mail y avisa que se dedujo', async () => {
    mount()
    fireEvent.change(await emailInput(), { target: { value: 'juan.portero@pluarg.com.ar' } })

    expect(nameInput().value).toBe('Juan Portero')
    expect(screen.getByText('Deducido del mail · podés corregirlo')).toBeTruthy()
  })

  it('acompaña al mail mientras nadie haya tocado el nombre', async () => {
    mount()
    const email = await emailInput()
    fireEvent.change(email, { target: { value: 'juan.portero@pluarg.com.ar' } })
    fireEvent.change(email, { target: { value: 'lucia.paz@pluarg.com.ar' } })

    expect(nameInput().value).toBe('Lucia Paz')
  })

  it('respeta el nombre escrito a mano: un mail nuevo no lo pisa y no hay aviso', async () => {
    mount()
    const email = await emailInput()
    fireEvent.change(email, { target: { value: 'juan.portero@pluarg.com.ar' } })
    fireEvent.change(nameInput(), { target: { value: 'Juan Carlos Portero' } })
    fireEvent.change(email, { target: { value: 'lucia.paz@pluarg.com.ar' } })

    expect(nameInput().value).toBe('Juan Carlos Portero')
    expect(screen.queryByText('Deducido del mail · podés corregirlo')).toBeNull()
  })
})
