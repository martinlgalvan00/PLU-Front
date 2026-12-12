import { describe, expect, it } from 'vitest'
import { shouldReloadOnNavigation } from '../src/lib/appUpdateNavigation.js'

/**
 * Una pestaña en uso con una versión nueva lista se actualiza en la próxima
 * navegación interna, solo hacia vistas que la URL reconstruye enteras.
 */
describe('recarga al navegar con una versión nueva lista', () => {
  it('sin versión nueva nunca recarga', () => {
    expect(shouldReloadOnNavigation('results', { ready: false, pathname: '/resultados' })).toBe(false)
  })

  it('hacia una vista pública con su URL ya puesta, recarga', () => {
    expect(shouldReloadOnNavigation('results', { ready: true, pathname: '/resultados' })).toBe(true)
    expect(shouldReloadOnNavigation('home', { ready: true, pathname: '/' })).toBe(true)
    expect(
      shouldReloadOnNavigation('events', { ready: true, pathname: '/evento/pitbull-classic-2026' }),
    ).toBe(true)
    expect(shouldReloadOnNavigation('tickets', { ready: true, pathname: '/evento/entradas' })).toBe(true)
  })

  it('si la URL todavía no dice esa vista, no recarga (caería en otra página)', () => {
    expect(shouldReloadOnNavigation('results', { ready: true, pathname: '/' })).toBe(false)
  })

  it('checkout, acceso, registro, perfil y panel nunca recargan', () => {
    expect(shouldReloadOnNavigation('competition', { ready: true, pathname: '/inscripcion/pitbull' })).toBe(false)
    expect(shouldReloadOnNavigation('login', { ready: true, pathname: '/acceder' })).toBe(false)
    expect(shouldReloadOnNavigation('register', { ready: true, pathname: '/crear-cuenta' })).toBe(false)
    expect(shouldReloadOnNavigation('profile', { ready: true, pathname: '/perfil' })).toBe(false)
    expect(shouldReloadOnNavigation('admin', { ready: true, pathname: '/' })).toBe(false)
  })
})
