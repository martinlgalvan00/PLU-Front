/**
 * Puente entre la barra inferior mobile y el menú del navbar.
 *
 * Con la barra inferior visible, el navbar de arriba se oculta, pero su menú
 * (drawer) sigue siendo el único: la pestaña "Más" lo abre con un evento en
 * vez de duplicarlo, y el navbar avisa si está abierto para que la pestaña
 * refleje el estado (aria-expanded).
 */
export const MOBILE_MENU_TOGGLE_EVENT = 'plu:mobile-menu-toggle'
export const MOBILE_MENU_STATE_EVENT = 'plu:mobile-menu-state'

export function requestMobileMenuToggle(trigger = null) {
  window.dispatchEvent(new CustomEvent(MOBILE_MENU_TOGGLE_EVENT, { detail: { trigger } }))
}

export function announceMobileMenuState(open) {
  window.dispatchEvent(new CustomEvent(MOBILE_MENU_STATE_EVENT, { detail: { open } }))
}
