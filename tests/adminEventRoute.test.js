import { afterEach, describe, expect, it } from 'vitest'
import {
  buildAdminEventPath,
  clearAdminEventRoute,
  isAdminEventCreateSlug,
  matchAdminEventRoute,
  matchAdminPanelRoute,
  pushAdminEventCreateRoute,
  pushAdminEventRoute,
  pushAdminPanelRoute,
  shouldClearAdminEventWorkspace,
} from '../src/lib/adminEventRoute.js'
import { isCanonicalPathname } from '../src/lib/canonicalPaths.js'

afterEach(() => {
  window.history.pushState(null, '', '/')
})

describe('ruta de administración de un evento', () => {
  it('reconoce /admin/eventos/:slug y devuelve el slug decodificado', () => {
    expect(matchAdminEventRoute('/admin/eventos/pitbull-classic-2026')).toEqual({
      eventSlug: 'pitbull-classic-2026',
    })
    expect(matchAdminEventRoute('/admin/eventos/pitbull-classic-2026/')).toEqual({
      eventSlug: 'pitbull-classic-2026',
    })
    expect(matchAdminEventRoute('/admin/eventos/copa%20norte')).toEqual({
      eventSlug: 'copa norte',
    })
  })

  it('no reconoce nada que no sea un evento puntual del panel', () => {
    expect(matchAdminEventRoute('/admin')).toBeNull()
    expect(matchAdminEventRoute('/admin/eventos')).toBeNull()
    expect(matchAdminEventRoute('/admin/eventos/a/b')).toBeNull()
    expect(matchAdminEventRoute('/eventos/pitbull-classic-2026')).toBeNull()
    expect(matchAdminEventRoute('/')).toBeNull()
  })

  it('trata /admin/eventos/nuevo como la página de alta y es ruta canónica', () => {
    expect(matchAdminEventRoute('/admin/eventos/nuevo')).toEqual({ eventSlug: 'nuevo' })
    expect(isAdminEventCreateSlug('nuevo')).toBe(true)
    expect(isAdminEventCreateSlug('nuevo-2026')).toBe(false)
    expect(isAdminEventCreateSlug(null)).toBe(false)
    expect(isCanonicalPathname('/admin/eventos/nuevo')).toBe(true)
  })

  it('empuja la ruta de alta al historial', () => {
    pushAdminEventCreateRoute()
    expect(window.location.pathname).toBe('/admin/eventos/nuevo')
  })

  it('construye el path escapando el slug', () => {
    expect(buildAdminEventPath('pitbull-classic-2026')).toBe('/admin/eventos/pitbull-classic-2026')
    expect(buildAdminEventPath('copa norte')).toBe('/admin/eventos/copa%20norte')
  })

  it('entra al workspace dejando el path en la ruta del evento', () => {
    pushAdminEventRoute('pitbull-classic-2026')
    expect(window.location.pathname).toBe('/admin/eventos/pitbull-classic-2026')
    expect(matchAdminEventRoute()).toEqual({ eventSlug: 'pitbull-classic-2026' })
  })

  /**
   * La regresión que este archivo existe para evitar: `clearAdminEventRoute`
   * navegaba a `/admin`, que NO es canónico, y el handler de `popstate` de
   * `App` manda a `notFound` cualquier path no canónico. El botón Volver del
   * workspace tiraba toda la SPA a 404.
   */
  it('sale del workspace al resumen canónico /admin', () => {
    pushAdminEventRoute('pitbull-classic-2026')
    clearAdminEventRoute()

    expect(matchAdminEventRoute()).toBeNull()
    expect(matchAdminPanelRoute()).toBe(true)
    expect(isCanonicalPathname(window.location.pathname)).toBe(true)
    expect(window.location.pathname).toBe('/admin')
  })

  it('suelta el workspace al ir a otra sección, o al volver a tocar Eventos', () => {
    expect(
      shouldClearAdminEventWorkspace({
        workspaceSlug: 'pitbull-classic-2026',
        currentSection: 'events',
        nextSection: 'people',
      }),
    ).toBe(true)
    expect(
      shouldClearAdminEventWorkspace({
        workspaceSlug: 'pitbull-classic-2026',
        currentSection: 'events',
        nextSection: 'events',
      }),
    ).toBe(true)
    expect(
      shouldClearAdminEventWorkspace({
        workspaceSlug: 'pitbull-classic-2026',
        currentSection: 'dashboard',
        nextSection: 'events',
      }),
    ).toBe(false)
    expect(
      shouldClearAdminEventWorkspace({
        workspaceSlug: null,
        currentSection: 'events',
        nextSection: 'people',
      }),
    ).toBe(false)
  })

  it('deja la ruta del evento y /admin como paths canónicos', () => {
    expect(isCanonicalPathname('/admin/eventos/pitbull-classic-2026')).toBe(true)
    expect(isCanonicalPathname('/admin')).toBe(true)
    expect(matchAdminPanelRoute('/admin')).toBe(true)
    expect(matchAdminPanelRoute('/admin/')).toBe(true)
    expect(matchAdminPanelRoute('/admin/eventos/pitbull-classic-2026')).toBe(false)
  })

  it('empuja /admin al historial', () => {
    pushAdminPanelRoute()
    expect(window.location.pathname).toBe('/admin')
    expect(matchAdminPanelRoute()).toBe(true)
  })
})
