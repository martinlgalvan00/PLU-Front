// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flattenModernColors } from '../src/services/eventCardService.js'

// jsdom no calcula color-mix ni pinta en canvas: se simula lo que hace Chrome
// (estilo computado con `color(srgb …)`) y un píxel que vuelve como rgba.
function fakeCanvas(rgba) {
  return {
    width: 1,
    height: 1,
    getContext: () => ({
      clearRect() {},
      fillRect() {},
      set fillStyle(_value) {},
      getImageData: () => ({ data: rgba }),
    }),
  }
}

afterEach(() => vi.restoreAllMocks())

describe('flattenModernColors (copia que pinta html2canvas)', () => {
  it('cambia color(srgb …) de un degradé por rgba y deja intactos los colores comunes', () => {
    document.body.innerHTML = '<div id="card"><span id="bg"></span><span id="plain"></span></div>'
    const root = document.getElementById('card')
    const computed = {
      bg: {
        'background-image':
          'radial-gradient(70% 55% at 88% 4%, color(srgb 0.46 0.75 0.92 / 0.15) 0%, rgba(0, 0, 0, 0) 55%)',
      },
      plain: { color: 'rgb(255, 255, 255)' },
    }
    vi.spyOn(window, 'getComputedStyle').mockImplementation((node) => ({
      getPropertyValue: (prop) => computed[node.id]?.[prop] ?? '',
    }))
    const createElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag) =>
      tag === 'canvas' ? fakeCanvas([117, 191, 234, 38]) : createElement(tag),
    )

    expect(flattenModernColors(root)).toBe(1)
    const bg = document.getElementById('bg').style.getPropertyValue('background-image')
    expect(bg).not.toContain('color(')
    expect(bg).toContain('rgba(117, 191, 234, 0.149)')
    expect(document.getElementById('plain').getAttribute('style')).toBe(null)
  })

  it('no confunde "background-color" ni lab dentro de oklab', () => {
    document.body.innerHTML = '<div id="card"></div>'
    const root = document.getElementById('card')
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({
      getPropertyValue: (prop) =>
        prop === 'box-shadow' ? 'oklab(0.5 0.1 0.1) 0px 2px 4px 0px' : '',
    }))
    const createElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag) =>
      tag === 'canvas' ? fakeCanvas([10, 20, 30, 255]) : createElement(tag),
    )
    expect(flattenModernColors(root)).toBe(1)
    expect(root.style.getPropertyValue('box-shadow')).toBe('rgba(10, 20, 30, 1) 0px 2px 4px 0px')
  })
})
