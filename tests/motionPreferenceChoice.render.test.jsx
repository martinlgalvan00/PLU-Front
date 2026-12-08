import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import MotionPreferenceChoice from '../src/components/ui/MotionPreferenceChoice.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { installMotionPreferenceMedia, writeMotionPreference } from '../src/lib/motionPreference.js'
import MotionProvider, { useMotionConfig } from '../src/motion/MotionProvider.tsx'

function Probe() {
  const { reducedMotion, tier } = useMotionConfig()
  return <output data-testid="probe">{`${tier}:${reducedMotion ? 'quieto' : 'anima'}`}</output>
}

function renderChoice() {
  return render(
    <I18nProvider>
      <MotionProvider>
        <MotionPreferenceChoice />
        <Probe />
      </MotionProvider>
    </I18nProvider>,
  )
}

beforeAll(() => {
  installMotionPreferenceMedia()
})

afterEach(() => {
  cleanup()
  act(() => writeMotionPreference('auto'))
})

describe('MotionPreferenceChoice', () => {
  it('arranca en Automático y explica qué hace', () => {
    renderChoice()
    expect(screen.getByRole('radio', { name: 'Automático' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(screen.getByText(/se adapta a tu equipo/)).toBeTruthy()
  })

  it('Rendimiento congela al instante: nivel bajo y movimiento reducido', () => {
    renderChoice()
    fireEvent.click(screen.getByRole('radio', { name: 'Rendimiento' }))
    expect(screen.getByRole('radio', { name: 'Rendimiento' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(screen.getByTestId('probe').textContent).toBe('low:quieto')
    expect(document.documentElement.dataset.motionPreference).toBe('performance')
    expect(screen.getByText(/Todo quieto/)).toBeTruthy()
  })

  it('Estética fuerza el nivel alto y las animaciones', () => {
    renderChoice()
    fireEvent.click(screen.getByRole('radio', { name: 'Estética' }))
    expect(screen.getByTestId('probe').textContent).toBe('high:anima')
    expect(screen.getByText(/aunque tu equipo sea lento/)).toBeTruthy()
  })

  it('la elección queda para la próxima visita en este dispositivo', () => {
    renderChoice()
    fireEvent.click(screen.getByRole('radio', { name: 'Rendimiento' }))
    cleanup()
    renderChoice()
    expect(screen.getByRole('radio', { name: 'Rendimiento' }).getAttribute('aria-checked')).toBe(
      'true',
    )
  })
})
