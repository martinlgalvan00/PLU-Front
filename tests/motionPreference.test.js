// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MOTION_PREFERENCE_KEY,
  installMotionPreferenceMedia,
  readMotionPreference,
  resolveReducedMotionQuery,
  writeMotionPreference,
} from '../src/lib/motionPreference.js'

/**
 * La preferencia de animaciones decide la consulta de movimiento reducido en
 * todo el sitio (componentes, `motion`, escenas 3D). Si esto se rompe, el modo
 * Rendimiento deja de congelar o "Estética" deja de forzar.
 */

/** matchMedia de mentira: el sistema operativo pide (o no) menos movimiento. */
function fakeWindow(systemReduces) {
  const listeners = new Set()
  const win = {
    matchMedia: vi.fn((query) => ({
      media: query,
      get matches() {
        if (/no-preference/.test(query)) return !win.systemReduces
        if (/prefers-reduced-motion/.test(query)) return win.systemReduces
        return query === '(min-width: 1px)'
      },
      addEventListener: (_type, fn) => listeners.add(fn),
      removeEventListener: (_type, fn) => listeners.delete(fn),
    })),
    systemReduces,
    setSystem(value) {
      win.systemReduces = value
      for (const fn of [...listeners]) fn()
    },
  }
  return win
}

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-motion-preference')
})

afterEach(() => {
  writeMotionPreference('auto')
})

describe('resolveReducedMotionQuery', () => {
  it('automático deja pasar lo que pide el sistema', () => {
    expect(resolveReducedMotionQuery('reduce', true, 'auto')).toBe(true)
    expect(resolveReducedMotionQuery('reduce', false, 'auto')).toBe(false)
  })

  it('rendimiento siempre reduce; estética nunca, aunque el sistema lo pida', () => {
    expect(resolveReducedMotionQuery('reduce', false, 'performance')).toBe(true)
    expect(resolveReducedMotionQuery('no-preference', false, 'performance')).toBe(false)
    expect(resolveReducedMotionQuery('reduce', true, 'aesthetic')).toBe(false)
    expect(resolveReducedMotionQuery('no-preference', true, 'aesthetic')).toBe(true)
  })
})

describe('writeMotionPreference', () => {
  it('guarda en el dispositivo, marca <html> y "automático" no deja rastro', () => {
    writeMotionPreference('performance')
    expect(window.localStorage.getItem(MOTION_PREFERENCE_KEY)).toBe('performance')
    expect(document.documentElement.dataset.motionPreference).toBe('performance')
    expect(readMotionPreference()).toBe('performance')

    writeMotionPreference('auto')
    expect(window.localStorage.getItem(MOTION_PREFERENCE_KEY)).toBeNull()
    expect(document.documentElement.dataset.motionPreference).toBe('auto')
  })

  it('un valor desconocido en el storage vale como automático', () => {
    window.localStorage.setItem(MOTION_PREFERENCE_KEY, 'turbo')
    expect(readMotionPreference()).toBe('auto')
  })
})

describe('installMotionPreferenceMedia', () => {
  it('responde la preferencia en las tres formas de la consulta y deja pasar el resto', () => {
    const win = fakeWindow(false)
    installMotionPreferenceMedia(win)

    expect(win.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(false)
    writeMotionPreference('performance')
    expect(win.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    // La librería `motion` pregunta sin valor.
    expect(win.matchMedia('(prefers-reduced-motion)').matches).toBe(true)
    expect(win.matchMedia('(prefers-reduced-motion: no-preference)').matches).toBe(false)
    expect(win.matchMedia('(min-width: 1px)').matches).toBe(true)
  })

  it('"Estética" gana aunque el sistema pida menos movimiento', () => {
    const win = fakeWindow(true)
    installMotionPreferenceMedia(win)
    expect(win.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    writeMotionPreference('aesthetic')
    expect(win.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(false)
  })

  it('avisa a quien escucha cuando cambia la preferencia o el sistema, sin recargar', () => {
    const win = fakeWindow(false)
    installMotionPreferenceMedia(win)
    const list = win.matchMedia('(prefers-reduced-motion: reduce)')
    const seen = []
    const onChange = (event) => seen.push(event.matches)
    list.addEventListener('change', onChange)

    writeMotionPreference('performance')
    writeMotionPreference('performance') // sin cambio real: no vuelve a avisar
    writeMotionPreference('auto')
    win.setSystem(true)
    expect(seen).toEqual([true, false, true])

    list.removeEventListener('change', onChange)
    writeMotionPreference('aesthetic')
    expect(seen).toEqual([true, false, true])
  })

  it('se instala una sola vez', () => {
    const win = fakeWindow(false)
    installMotionPreferenceMedia(win)
    const wrapped = win.matchMedia
    installMotionPreferenceMedia(win)
    expect(win.matchMedia).toBe(wrapped)
  })
})
