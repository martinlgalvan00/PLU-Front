import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import MotionPreferencePicker from '../src/components/ui/MotionPreferencePicker.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { installMotionPreferenceMedia, writeMotionPreference } from '../src/lib/motionPreference.js'
import MotionProvider, { useMotionConfig } from '../src/motion/MotionProvider.tsx'

function Probe() {
  const { reducedMotion, tier } = useMotionConfig()
  return <output data-testid="probe">{`${tier}:${reducedMotion ? 'quieto' : 'anima'}`}</output>
}

function renderPicker() {
  return render(
    <I18nProvider>
      <MotionProvider>
        <MotionPreferencePicker />
        <Probe />
      </MotionProvider>
    </I18nProvider>,
  )
}

beforeAll(() => {
  installMotionPreferenceMedia()
})

afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  act(() => writeMotionPreference('auto'))
})

describe('MotionPreferencePicker (perfil)', () => {
  it('ordena las opciones de más liviano a más animado, con Automático marcado', () => {
    renderPicker()
    const radios = screen.getAllByRole('radio')
    expect(radios.map((radio) => radio.value)).toEqual(['performance', 'auto', 'aesthetic'])
    expect(screen.getByRole('radio', { name: 'Automático' }).checked).toBe(true)
    expect(screen.getByRole('group', { name: 'Animaciones' })).toBeTruthy()
  })

  it('cada opción se nombra corto y se describe con lo que cambia', () => {
    renderPicker()
    const performance = screen.getByRole('radio', { name: 'Rendimiento' })
    const description = performance
      .getAttribute('aria-describedby')
      .split(' ')
      .map((id) => document.getElementById(id).textContent)
      .join(' ')
    expect(description).toMatch(/gasta menos batería/)
    expect(description).toMatch(/Nada/)
  })

  it('en Automático dice qué está haciendo ahora el sitio', () => {
    // El nivel sale del equipo (núcleos): se fija para que no dependa de la
    // máquina que corre el test (el runner del CI tiene 4 núcleos → "mid").
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(8)
    renderPicker()
    expect(screen.getByText(/^Ahora: tu equipo sostiene todas las animaciones/)).toBeTruthy()
  })

  it('Rendimiento congela al instante y lo explica', () => {
    renderPicker()
    fireEvent.click(screen.getByRole('radio', { name: 'Rendimiento' }))
    expect(screen.getByRole('radio', { name: 'Rendimiento' }).checked).toBe(true)
    expect(screen.getByTestId('probe').textContent).toBe('low:quieto')
    expect(document.documentElement.dataset.motionPreference).toBe('performance')
    expect(screen.getByText(/^Ahora: el sitio está quieto/)).toBeTruthy()
  })

  it('Estética fuerza todo encendido y avisa cómo volver', () => {
    renderPicker()
    fireEvent.click(screen.getByRole('radio', { name: 'Estética' }))
    expect(screen.getByTestId('probe').textContent).toBe('high:anima')
    expect(screen.getByText(/volvé a Automático/)).toBeTruthy()
  })
})
