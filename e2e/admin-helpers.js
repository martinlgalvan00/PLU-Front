import { expect } from '@playwright/test'
import { buildAdminEventPath } from '../src/lib/adminEventRoute.js'
import { acceptCookies } from './ticket-purchase-helpers.js'

/**
 * Login de staff al panel. Apaga el tour y deja el sidebar expandido para
 * que los specs no dependan de un viewport concreto.
 */
/**
 * Entra a una sección desde la barra lateral del panel.
 *
 * Personas, Cobros y Shop son submenús: el título sólo despliega sus vistas, y
 * la vista se elige adentro (`view`, p. ej. 'Atletas' o 'Configuración'). El
 * resto de las secciones son ítems sueltos y alcanza con el nombre.
 */
export async function openAdminNav(page, label, view) {
  const shell = page.locator('.admin-shell')
  const byLabel = (text) => page.getByText(text, { exact: true })
  if (!view) {
    await shell.locator('.ant-menu-item').filter({ has: byLabel(label) }).first().click()
    return
  }
  const submenu = shell
    .locator('.ant-menu-submenu')
    .filter({ has: page.locator('.ant-menu-submenu-title', { has: byLabel(label) }) })
    .first()
  const title = submenu.locator('.ant-menu-submenu-title').first()
  if ((await title.getAttribute('aria-expanded')) !== 'true') await title.click()
  await submenu.locator('.ant-menu-sub .ant-menu-item').filter({ has: byLabel(view) }).click()
}

export async function loginAsAdmin(page, { email, password }) {
  await page.addInitScript(() => {
    localStorage.setItem('plu-tour-mode', 'off')
    localStorage.setItem('plu-admin-sidebar-mode', 'expanded')
  })
  await page.goto('/acceder')
  await acceptCookies(page)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.getByRole('button', { name: /^Ingresar$/i }).click()
  await expect(page.locator('.admin-shell')).toBeVisible({ timeout: 20_000 })
}

export async function openAdminEventSecurity(page, eventSlug) {
  await page.goto(buildAdminEventPath(eventSlug))
  await expect(page.getByRole('region', { name: /evento seleccionado/i })).toBeVisible({
    timeout: 20_000,
  })
  await page.getByRole('tab', { name: /zonas y seguridad/i }).click()
  // Desde #237 el primer capítulo es «Seguimiento»: zonas y equipo están en
  // «Preparar», que hay que abrir.
  await page.getByRole('tab', { name: /^preparar/i }).click()
  await expect(page.locator('.admin-event-zones')).toBeVisible({ timeout: 15_000 })
  // El reporte de escaneo comparte la clase raíz: se apunta a la sección de equipo.
  await expect(page.locator('.admin-event-security:not(.admin-event-scan-report)')).toBeVisible()
  await expect(page.locator('.admin-event-zones__empty, .admin-event-zones__list')).toBeVisible()
}
