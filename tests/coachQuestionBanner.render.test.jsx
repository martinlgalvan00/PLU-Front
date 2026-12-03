import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import CoachQuestionBanner from '../src/components/ui/CoachQuestionBanner.jsx'

const pending = { id: 'a1', coachQuestionEnabled: true, coachAnsweredAt: null, coachName: '' }

function renderBanner(props) {
  return render(
    <I18nProvider>
      <CoachQuestionBanner onSearch={async () => []} {...props} />
    </I18nProvider>,
  )
}

describe('CoachQuestionBanner (aviso de Mi cuenta)', () => {
  afterEach(cleanup)

  it('no aparece si ya respondió o si la base todavía no tiene la pregunta', () => {
    const onSave = vi.fn()
    renderBanner({ athlete: { ...pending, coachSelfCoached: true }, onSave })
    expect(screen.queryByRole('textbox')).toBeNull()
    cleanup()
    renderBanner({ athlete: { ...pending, coachQuestionEnabled: false }, onSave })
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('pide una respuesta y avisa que se valida en el pesaje', async () => {
    const onSave = vi.fn()
    renderBanner({ athlete: pending, onSave })
    expect(screen.getByText(/pesaje|weigh-in/i)).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Guardar|Save/ }))
    })
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/solo\/a|coach myself/i)
  })

  it('"me entreno solo/a" se guarda y queda la confirmación', async () => {
    const onSave = vi.fn(async () => ({ coach: {} }))
    renderBanner({ athlete: pending, onSave })
    fireEvent.click(screen.getByRole('checkbox'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Guardar|Save/ }))
    })
    expect(onSave).toHaveBeenCalledWith('a1', { athleteId: null, name: null, selfCoached: true })
    expect(screen.getByRole('status').textContent).toMatch(/gracias|thanks/i)
  })

  it('un nombre escrito a mano también vale', async () => {
    const onSave = vi.fn(async () => ({ coach: {} }))
    renderBanner({ athlete: pending, onSave })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Emma Castelli' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Guardar|Save/ }))
    })
    expect(onSave).toHaveBeenCalledWith('a1', { athleteId: null, name: 'Emma Castelli', selfCoached: false })
  })
})
