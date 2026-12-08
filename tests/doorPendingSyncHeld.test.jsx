import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

// H9: ingresos que registró otra cuenta en este teléfono. El chip los cuenta
// sin nombres ni códigos y dice que salen cuando esa cuenta vuelva a entrar.
const listPendingPeople = vi.fn(async () => [])
const countHeldCheckins = vi.fn(async () => 0)
vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  listPendingPeople: (...args) => listPendingPeople(...args),
  countHeldCheckins: (...args) => countHeldCheckins(...args),
}))

const { default: DoorPendingSync } = await import('../src/components/admin/DoorPendingSync.jsx')

afterEach(cleanup)
beforeEach(() => {
  listPendingPeople.mockReset().mockResolvedValue([])
  countHeldCheckins.mockReset().mockResolvedValue(0)
})

function renderChip(props = {}) {
  return render(
    <I18nProvider>
      <DoorPendingSync eventSlug="pitbull" isOnline pendingCount={0} {...props} />
    </I18nProvider>,
  )
}

describe('DoorPendingSync con ingresos de otra cuenta', () => {
  it('con señal y nada propio, igual avisa que hay ingresos de otra cuenta', async () => {
    countHeldCheckins.mockResolvedValue(2)
    renderChip()

    const chip = await screen.findByRole('button', { name: /2 ingresos de otra cuenta/i })
    fireEvent.click(chip)
    expect(
      await screen.findByText(/registró otra cuenta en este teléfono\. Se envían cuando esa cuenta vuelva a entrar/i),
    ).toBeTruthy()
    // Sin datos personales: ni la lista de personas ni el "no hay ingresos".
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByText(/no hay ingresos esperando/i)).toBeNull()
    expect(countHeldCheckins).toHaveBeenCalledWith('pitbull')
  })

  it('en singular dice 1 ingreso', async () => {
    countHeldCheckins.mockResolvedValue(1)
    renderChip()
    expect(await screen.findByRole('button', { name: /1 ingreso de otra cuenta/i })).toBeTruthy()
  })

  it('sin nada de otra cuenta ni propio, con señal, no hay chip', async () => {
    renderChip()
    await Promise.resolve()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('si el teléfono no puede leer la cola, el chip no rompe la pantalla', async () => {
    countHeldCheckins.mockRejectedValue(new Error('IndexedDB trabado'))
    renderChip({ pendingCount: 3 })
    expect(await screen.findByRole('button', { name: /3 por sincronizar/i })).toBeTruthy()
  })
})
