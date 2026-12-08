import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import CoachField from '../src/components/ui/CoachField.jsx'
import { splitMatch } from '../src/lib/matchHighlight.js'

const people = [
  { id: 'c1', fullName: 'Emanuel Cascallar', gym: 'Pitbull Barbell Club', city: 'Florencio Varela', coachedCount: 12 },
  { id: 'c2', fullName: 'Emanuel Joel Novas', gym: null, city: 'CABA', coachedCount: 0 },
]

function Harness({ onSearch, onChange }) {
  const [value, setValue] = useState({ athleteId: null, name: '', selfCoached: false })
  return (
    <I18nProvider>
      <CoachField
        label="Entrenador/a"
        value={value}
        onSearch={onSearch}
        onChange={(next) => {
          setValue(next)
          onChange?.(next)
        }}
        selfCoachedLabel="Me entreno solo/a"
        verifyNote="Lo validamos en el pesaje."
      />
    </I18nProvider>
  )
}

async function type(text) {
  const input = screen.getByRole('combobox')
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: text } })
}

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('splitMatch', () => {
  it('resalta lo tipeado sin importar tildes ni mayúsculas, prefiriendo el comienzo de palabra', () => {
    expect(splitMatch('Emanuel Cascallar', 'ema')).toEqual(['', 'Ema', 'nuel Cascallar'])
    expect(splitMatch('Gema Emanuel', 'ema')).toEqual(['Gema ', 'Ema', 'nuel'])
    expect(splitMatch('José Pérez', 'jose')).toEqual(['', 'José', ' Pérez'])
    expect(splitMatch('Ana (x)', '(x')).toEqual(['Ana ', '(x', ')'])
  })

  it('sin coincidencia literal (la base encontró por parecido) no resalta', () => {
    expect(splitMatch('Pablo', 'zzz')).toBeNull()
    expect(splitMatch('Pablo', '  ')).toBeNull()
  })
})

describe('CoachField (autocompletado de entrenador/a)', () => {
  it('muestra "Buscando" mientras espera y después las coincidencias con lo tipeado resaltado', async () => {
    vi.useFakeTimers()
    let resolve
    const onSearch = vi.fn(() => new Promise((r) => (resolve = r)))
    render(<Harness onSearch={onSearch} />)
    await type('Ema')
    expect(screen.getByText(/Buscando|Searching/)).toBeTruthy()
    await flush()
    expect(onSearch).toHaveBeenCalledWith('Ema')
    await act(async () => resolve(people))
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(2)
    expect(options[0].querySelector('mark').textContent).toBe('Ema')
    expect(screen.getByRole('status').textContent).toMatch(/2/)
  })

  it('sin resultados avisa que se guarda tal cual (el texto libre vale)', async () => {
    vi.useFakeTimers()
    render(<Harness onSearch={async () => []} />)
    await type('Zzzq')
    await flush()
    expect(screen.queryByRole('option')).toBeNull()
    expect(screen.getAllByText(/No aparece|Not in PLU/).length).toBeGreaterThan(0)
  })

  it('flechas + Enter eligen y vinculan; Enter sin nada marcado no elige', async () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    render(<Harness onSearch={async () => people} onChange={onChange} />)
    await type('Ema')
    await flush()
    const input = screen.getByRole('combobox')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({ athleteId: 'c1' }))
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1].id)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith({ athleteId: 'c2', name: 'Emanuel Joel Novas', selfCoached: false })
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('volver a una búsqueda ya hecha no repite el pedido', async () => {
    vi.useFakeTimers()
    const onSearch = vi.fn(async () => people)
    render(<Harness onSearch={onSearch} />)
    await type('Ema')
    await flush()
    await type('Eman')
    await flush()
    await type('Ema')
    expect(screen.getAllByRole('option')).toHaveLength(2)
    await flush()
    expect(onSearch).toHaveBeenCalledTimes(2)
  })

  it('una respuesta lenta de una búsqueda vieja no pisa a la nueva', async () => {
    vi.useFakeTimers()
    const pending = {}
    const onSearch = vi.fn((term) => new Promise((r) => (pending[term] = r)))
    render(<Harness onSearch={onSearch} />)
    await type('Ema')
    await flush()
    await type('Zzzq')
    await flush()
    await act(async () => pending.Zzzq([]))
    await act(async () => pending.Ema(people))
    expect(screen.queryByRole('option')).toBeNull()
  })

  it('elegida una persona se ve su tarjeta, y "Cambiar" vuelve al buscador vacío con el foco', async () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    render(<Harness onSearch={vi.fn(async () => people)} onChange={onChange} />)
    await type('Ema')
    await flush()
    fireEvent.mouseDown(screen.getAllByRole('option')[0])

    expect(screen.queryByRole('combobox')).toBeNull()
    const card = screen.getByRole('group', { name: 'Entrenador/a' })
    expect(card.textContent).toContain('Emanuel Cascallar')
    expect(card.textContent).toContain('Pitbull Barbell Club · Florencio Varela')
    expect(card.querySelector('.coach-person__mono').textContent).toBe('EC')

    fireEvent.click(screen.getByRole('button', { name: /Emanuel Cascallar/ }))
    expect(onChange).toHaveBeenLastCalledWith({ athleteId: null, name: '', selfCoached: false })
    const input = screen.getByRole('combobox')
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
  })
})
