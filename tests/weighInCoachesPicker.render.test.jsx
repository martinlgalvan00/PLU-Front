import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import WeighInCoachesPicker from '../src/components/admin/WeighInCoachesPicker.jsx'

const EMA = { id: 'a-ema', fullName: 'Emanuel Castelli', gym: 'Fuerza Sur', city: 'CABA', coachedCount: 12, registrationId: 'r-ema' }
const EMILIA = { id: 'a-emilia', fullName: 'Emilia Zarzuela', gym: null, city: null, coachedCount: 0, registrationId: null }

function Harness({ initial = { coaches: [], none: false }, suggestion = null, onSearch, onValue }) {
  const [value, setValue] = useState(initial)
  return (
    <WeighInCoachesPicker
      value={value}
      suggestion={suggestion}
      onSearch={onSearch}
      onChange={(next) => {
        setValue(next)
        onValue?.(next)
      }}
    />
  )
}

function renderPicker(props) {
  return render(
    <I18nProvider>
      <Harness {...props} />
    </I18nProvider>,
  )
}

async function typeAndWait(text) {
  vi.useFakeTimers()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  vi.useRealTimers()
}

describe('WeighInCoachesPicker', () => {
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('busca en la base con 3 letras y dice quién está inscripto', async () => {
    const onSearch = vi.fn(async () => [EMA, EMILIA])
    let last = null
    renderPicker({ onSearch, onValue: (next) => (last = next) })
    await typeAndWait('em')
    expect(onSearch).not.toHaveBeenCalled()
    await typeAndWait('emma')
    expect(onSearch).toHaveBeenCalledWith('emma')
    const ema = screen.getByRole('button', { name: /Emanuel Castelli/ })
    expect(ema.textContent).toMatch(/12/)
    expect(ema.textContent).toMatch(/Inscripto|Registered/)
    expect(screen.getByRole('button', { name: /Emilia Zarzuela/ }).textContent).toMatch(/No inscripto|Not registered/)
    fireEvent.click(ema)
    expect(last).toEqual({
      coaches: [{ athleteId: 'a-ema', name: 'Emanuel Castelli', gym: 'Fuerza Sur', registrationId: 'r-ema' }],
      none: false,
    })
    expect(screen.getByRole('searchbox').value).toBe('')
  })

  it('lo declarado en el perfil se confirma con un toque', () => {
    let last = null
    renderPicker({
      suggestion: { coachName: 'Emanuel Castelli', coachAthleteId: 'a-ema', coachRegistrationId: 'r-ema', coachLinked: true },
      onValue: (next) => (last = next),
    })
    expect(screen.getByText(/Emanuel Castelli/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Confirmar|Confirm/ }))
    expect(last.coaches[0].athleteId).toBe('a-ema')
    expect(screen.queryByRole('button', { name: /Confirmar|Confirm/ })).toBeNull()
  })

  it('si lo escribió a mano, "Buscarlo" lo pone en el buscador', () => {
    renderPicker({ suggestion: { coachName: 'Emma', coachAthleteId: null, coachLinked: false } })
    fireEvent.click(screen.getByRole('button', { name: /Buscarlo|Search/ }))
    expect(screen.getByRole('searchbox').value).toBe('Emma')
  })

  it('"Sin entrenador" es una respuesta y esconde el buscador', () => {
    let last = null
    renderPicker({ onValue: (next) => (last = next) })
    fireEvent.click(screen.getByRole('checkbox'))
    expect(last).toEqual({ coaches: [], none: true })
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('con tres elegidos no deja buscar más; quitar vuelve a habilitar', () => {
    const coaches = ['a', 'b', 'c'].map((id) => ({ athleteId: id, name: `Coach ${id}`, gym: null, registrationId: null }))
    renderPicker({ initial: { coaches, none: false } })
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Coach a/ }))
    expect(screen.getByRole('searchbox')).toBeTruthy()
  })
  it('borrado el texto, una búsqueda lenta no vuelve a pintar resultados viejos', async () => {
    let resolveFirst
    const onSearch = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockImplementation(() => new Promise(() => {}))
    renderPicker({ onSearch })
    await typeAndWait('emma')
    await typeAndWait('em')
    await act(async () => {
      resolveFirst([EMA])
    })
    await typeAndWait('emi')
    expect(onSearch).toHaveBeenLastCalledWith('emi')
    expect(screen.queryByText('Emanuel Castelli')).toBeNull()
  })
})
