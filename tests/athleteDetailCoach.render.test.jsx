import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AthleteDetailSection from '../src/pages/admin/AthleteDetailSection.jsx'

/**
 * «Es entrenador/a» desde la ficha del panel (12/12): hasta ahora sólo lo
 * podía declarar la propia persona, y los entrenadores del Pitbull se
 * marcaron por script.
 */

beforeAll(() => {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })
  }
})

afterEach(cleanup)

function detailFor(overrides = {}) {
  return {
    athlete: {
      id: 'a0000000-0000-4000-8000-000000000001',
      fullName: 'Persona de prueba',
      documentId: '30111222',
      gym: 'Gimnasio de prueba',
      status: 'registrado',
      isCoach: false,
      coachAvailabilityEnabled: true,
      ...overrides,
    },
    memberships: [],
    registrations: [],
    payments: [],
  }
}

function renderDetail(detail, onUpdate) {
  return render(
    <I18nProvider>
      <AthleteDetailSection detail={detail} canEdit onUpdate={onUpdate} onBack={() => {}} />
    </I18nProvider>,
  )
}

describe('ficha del atleta: marcar entrenador', () => {
  it('manda isCoach sólo cuando cambia', async () => {
    const onUpdate = vi.fn().mockResolvedValue({})
    renderDetail(detailFor(), onUpdate)

    fireEvent.click(screen.getByRole('button', { name: /Editar/ }))
    const toggle = screen.getByRole('switch', { name: 'Es entrenador/a' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }))

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
    expect(onUpdate.mock.calls[0][1]).toMatchObject({ isCoach: true })
  })

  it('sin tocar el switch no manda isCoach', async () => {
    const onUpdate = vi.fn().mockResolvedValue({})
    renderDetail(detailFor({ isCoach: true }), onUpdate)

    fireEvent.click(screen.getByRole('button', { name: /Editar/ }))
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }))

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
    expect(onUpdate.mock.calls[0][1]).not.toHaveProperty('isCoach')
  })

  it('sin la columna en la base no muestra el switch', () => {
    renderDetail(detailFor({ coachAvailabilityEnabled: false }), vi.fn())
    fireEvent.click(screen.getByRole('button', { name: /Editar/ }))
    expect(screen.queryByRole('switch', { name: 'Es entrenador/a' })).toBeNull()
  })
})
