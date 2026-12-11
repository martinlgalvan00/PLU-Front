import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Cada línea del título de la portada sube desde debajo de su máscara
 * (`.hero__title-mask`, `overflow: clip`) con un transform. El tier se mide en
 * vivo y puede bajar con la entrada ya terminada: antes la coreografía se
 * recalculaba a mitad de camino y el H1 podía quedar oculto. Este test baja el
 * tier después de la entrada y exige que cada línea siga en su lugar.
 */

let reportTier = null

vi.mock('../src/motion/deviceTier', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    getDeviceTier: () => 'high',
    observeRuntimeMotionTier: (callback) => {
      reportTier = callback
      return () => {
        reportTier = null
      }
    },
  }
})

vi.mock('../src/motion/useReducedMotion.ts', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, hasFinePointer: () => true }
})

const { default: MotionProvider } = await import('../src/motion/MotionProvider.tsx')
const { default: HeroSection } = await import('../src/components/layout/HeroSection.jsx')
const { I18nProvider } = await import('../src/i18n/I18nProvider.jsx')

afterEach(cleanup)

function titleOffsets(container) {
  return [...container.querySelectorAll('.hero__title-mask > .hero__title-line')].map(
    (line) => line.style.transform,
  )
}

/** Descubierta: sin transform o con la línea de vuelta en 0. */
function expectUncovered(offsets) {
  expect(offsets).toHaveLength(2)
  for (const transform of offsets) expect(transform).toMatch(/^(none|)$|translateY\(0(%|px)?\)/)
}

describe('HeroSection con el tier cambiando en vivo', () => {
  it('bajar a "low" después de la entrada no vuelve a ocultar el título', async () => {
    const { container } = render(
      <I18nProvider>
        <MotionProvider>
          <HeroSection onNavigate={() => {}} onSelectEvent={() => {}} />
        </MotionProvider>
      </I18nProvider>,
    )

    // La entrada dura 0.7s más la cascada; se deja terminar.
    await act(() => new Promise((resolve) => setTimeout(resolve, 1400)))
    expectUncovered(titleOffsets(container))

    act(() => reportTier?.('low'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)))

    expect(document.documentElement.getAttribute('data-motion-tier')).toBe('low')
    expectUncovered(titleOffsets(container))
  })
})
