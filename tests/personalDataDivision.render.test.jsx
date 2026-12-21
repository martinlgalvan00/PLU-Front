import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import PersonalDataSection from '../src/pages/profile/PersonalDataSection.jsx'

/**
 * La división no se pide en el perfil: se deduce de la fecha de nacimiento y se
 * elige (junto con Open) al inscribirse a cada torneo.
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

afterEach(() => cleanup())

const athlete = {
  id: 'ath-1',
  fullName: 'Ana Torres',
  documentId: '30111222',
  birthDate: '2005-06-01',
  country: 'Argentina',
  email: 'ana@plu.test',
  phone: '1155551234',
  city: 'Banfield',
  province: 'Buenos Aires',
  gym: 'Maximal',
  sex: 'Femenino',
  division: '',
  category: 'Raw',
  estimatedWeight: 60,
}

function renderSection(props = {}) {
  const onUpdateProfile = vi.fn(async () => ({}))
  render(
    <I18nProvider>
      <PersonalDataSection
        athlete={athlete}
        onUpdatePhoto={vi.fn()}
        onRemovePhoto={vi.fn()}
        onUpdateProfile={onUpdateProfile}
        {...props}
      />
    </I18nProvider>,
  )
  return { onUpdateProfile }
}

describe('PersonalDataSection — división', () => {
  it('no pide la división: es el mismo dato que la fecha de nacimiento', () => {
    renderSection()
    expect(document.querySelector('select[name="division"]')).toBeNull()
    expect(screen.queryByLabelText(/^División/i)).toBeNull()
  })

  it('la categoría de competencia sigue siendo un dato del perfil', () => {
    renderSection()
    expect(document.querySelector('select[name="category"]')).toBeTruthy()
    expect(screen.getByLabelText(/categoría de competencia/i)).toBeTruthy()
  })

  it('oculta el cargador cuando no se proporciona la acción de carga', () => {
    renderSection()
    expect(screen.queryByRole('heading', { name: 'Documentos de afiliación' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Tu legajo' })).toBeNull()
  })

  it('cualquier cuenta con acceso al perfil puede cargar el DNI sin tener afiliación', () => {
    render(
      <I18nProvider>
        <PersonalDataSection
          athlete={{ ...athlete, documents: [] }}
          onUpdateProfile={vi.fn()}
          onUpdatePhoto={vi.fn()}
          onRemovePhoto={vi.fn()}
          onUploadDocument={vi.fn()}
        />
      </I18nProvider>,
    )
    expect(screen.getByRole('heading', { name: 'Tu legajo' })).toBeTruthy()
    expect(screen.getAllByLabelText('Subir')).toHaveLength(3)
    expect(screen.getByLabelText('Cámara · Subir foto').getAttribute('capture')).toBe('user')
    expect(screen.getByLabelText('Cámara · DNI — frente').getAttribute('capture')).toBe('environment')
    expect(document.querySelector('#account-document-member-dni_front').accept).toContain('application/pdf')
    expect(screen.queryByText(/tu afiliación vigente/i)).toBeNull()
  })

  it('explica que la división sale de la edad y que Open se elige al inscribirse', () => {
    renderSection()
    expect(screen.getByText(/tu división por edad es junior/i)).toBeTruthy()
  })

  it('un perfil sin división guardada queda completo y guarda la calculada por edad', async () => {
    const { onUpdateProfile } = renderSection()
    fireEvent.submit(document.querySelector('form'))
    await waitFor(() => expect(onUpdateProfile).toHaveBeenCalled())
    const [, payload] = onUpdateProfile.mock.calls[0]
    expect(payload.division).toBe('Junior')
    expect(payload.category).toBe('Raw')
  })
})

describe('PersonalDataSection — Guardar', () => {
  const saved = { ...athlete, division: 'Junior' }

  it('sin cambios no ofrece guardar; al editar, sí', () => {
    renderSection({ athlete: saved })
    const save = screen.getByRole('button', { name: 'Guardar cambios' })
    expect(save.disabled).toBe(true)

    fireEvent.change(document.querySelector('input[name="phone"]'), {
      target: { value: '1155550000' },
    })
    expect(save.disabled).toBe(false)
  })

  it('después de guardar vuelve a quedar sin cambios', async () => {
    renderSection({ athlete: saved })
    const save = screen.getByRole('button', { name: 'Guardar cambios' })
    fireEvent.change(document.querySelector('input[name="phone"]'), {
      target: { value: '1155550000' },
    })
    fireEvent.click(save)

    await waitFor(() => expect(save.disabled).toBe(true))
  })

  it('la división completada por edad cuenta como cambio y se puede guardar', () => {
    renderSection()
    expect(screen.getByRole('button', { name: 'Guardar cambios' }).disabled).toBe(false)
  })
})

describe('PersonalDataSection — Soy entrenador/a', () => {
  const saved = { ...athlete, division: 'Junior' }
  const openSports = () =>
    fireEvent.click(document.querySelector('[aria-controls="account-sports-fields"]'))

  it('sin la columna en la base no muestra el switch (guardar fallaría)', () => {
    renderSection({ athlete: saved })
    openSports()
    expect(screen.queryByRole('switch', { name: 'Soy entrenador/a' })).toBeNull()
  })

  it('activarlo habilita Guardar y viaja sólo cuando cambió', async () => {
    const { onUpdateProfile } = renderSection({
      athlete: { ...saved, coachAvailabilityEnabled: true, isCoach: false },
    })
    openSports()
    const control = screen.getByRole('switch', { name: 'Soy entrenador/a' })
    expect(control.getAttribute('aria-checked')).toBe('false')
    const save = screen.getByRole('button', { name: 'Guardar cambios' })
    expect(save.disabled).toBe(true)

    fireEvent.click(control)
    expect(control.getAttribute('aria-checked')).toBe('true')
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    await waitFor(() => expect(onUpdateProfile).toHaveBeenCalled())
    expect(onUpdateProfile.mock.calls[0][1].isCoach).toBe(true)
  })

  it('si no lo tocó, el guardado no lo manda', async () => {
    const { onUpdateProfile } = renderSection({
      athlete: { ...saved, coachAvailabilityEnabled: true, isCoach: true },
    })
    fireEvent.change(document.querySelector('input[name="phone"]'), {
      target: { value: '1155550000' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(onUpdateProfile).toHaveBeenCalled())
    expect('isCoach' in onUpdateProfile.mock.calls[0][1]).toBe(false)
  })
})
