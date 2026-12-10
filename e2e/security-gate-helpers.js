import { expect } from '@playwright/test'
import { buildSecurityGatePath } from '../src/lib/securityGateRoute.js'
import { acceptCookies } from './ticket-purchase-helpers.js'

export function ticketCredentialScanValue(qrToken, eventSlug) {
  return `/?credencial=${qrToken}&tipo=ticket&evento=${eventSlug}`
}

export async function openSecurityGate(page, eventSlug) {
  await page.goto(buildSecurityGatePath(eventSlug))
  await acceptCookies(page)
}

// En ramas con login por pestañas arranca en "Código de puerta"; en las demás
// el mail ya está a la vista. Sólo cambiamos de pestaña si existe.
//
// Se espera a que la pantalla de login termine de montar (pestaña o mail) antes
// de decidir: con `isVisible()` de una sola vez, si la ruta lazy todavía no
// había pintado, se salteaba el clic y el mail no aparecía nunca. El clic va
// con tope propio y se reintenta: sin `actionTimeout`, un clic que no podía
// completarse esperaba hasta el timeout del test.
export async function chooseAccountLogin(page) {
  const accountTab = page.getByRole('tab', { name: /cuenta/i })
  const email = page.locator('input[name="email"]')
  await expect(accountTab.or(email).first()).toBeVisible({ timeout: 20_000 })
  await expect(async () => {
    if (await email.isVisible()) return
    // El aviso de cookies puede pintarse tarde y tapar la pestaña.
    const cookies = page.getByRole('button', { name: /^Aceptar todo$/i })
    if (await cookies.isVisible()) await cookies.click({ timeout: 3_000 })
    await accountTab.click({ timeout: 3_000 })
    await expect(email).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 20_000 })
}

// Al pasar de "Código de puerta" a la cuenta, el cambio de panel anima los dos
// formularios a la vez por un instante, y cada uno tiene su "Entrar a
// seguridad": el botón se busca dentro del formulario que tiene el mail.
export function accountLoginSubmit(page) {
  return page
    .locator('form', { has: page.locator('input[name="email"]') })
    .getByRole('button', { name: /entrar a seguridad/i })
}

export async function loginSecurityGate(page, { email, password, eventTitle }) {
  await chooseAccountLogin(page)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await accountLoginSubmit(page).click()
  await expect(page.locator('.checkin-app')).toBeVisible({ timeout: 15_000 })
  await switchToManualScan(page)
  // El puesto de Seguridad muestra el puesto ("Tu puesto · Puerta 1"), no el
  // evento: el título sólo se ve en la vista de mesa.
  if (eventTitle && (await page.locator('.checkin-app--station').count()) === 0) {
    await expect(page.locator('.checkin-app')).toContainText(eventTitle)
  }
}

/**
 * El puesto de Seguridad (`SecurityStationPage`): escáner con "Cámara · Manual",
 * el puesto en el encabezado y un resultado por escaneo. Una credencial válida
 * no entra sola: el puesto la identifica ("Cotejá y confirmá el ingreso") y el
 * ingreso se registra recién con "Confirmar ingreso".
 */
const STATION_RESULT = '.station-result'

/** Veredicto de una credencial que puede pasar, antes de confirmar el ingreso. */
export const IDENTIFIED = /cotejá y confirmá/i

export async function assertGateZone(page, zoneName) {
  const zone = page.locator('.checkin-app__brand-copy strong')
  await expect(zone).toBeVisible()
  await expect(zone).toContainText(zoneName)
}

export async function switchToManualScan(page) {
  const manualTab = page.getByRole('tab', { name: /manual|código/i })
  await manualTab.click()
  await expect(page.locator('#admin-checkin-manual')).toBeVisible()
}

/**
 * Con una persona identificada el escáner queda en pausa hasta decidir: para
 * leer la siguiente se responde "No pasa", que no registra ningún ingreso.
 */
export async function dismissScanResult(page) {
  const confirm = page.locator('.station-confirm')
  if (!(await confirm.isVisible().catch(() => false))) return
  await confirm.getByRole('button', { name: /no pasa/i }).click()
  await expect(confirm).toHaveCount(0)
}

export async function scanCredential(page, codeOrUrl) {
  await dismissScanResult(page)
  const input = page.locator('#admin-checkin-manual')
  if (!(await input.isVisible().catch(() => false))) await switchToManualScan(page)
  await expect(input).toBeEnabled()
  await input.fill('')
  await input.fill(codeOrUrl)
  // El campo acomoda lo escrito al formato de la puerta (mayúsculas, guion):
  // alcanza con que haya quedado algo para verificar.
  await expect(input).not.toHaveValue('')
  await page.getByRole('button', { name: /^verificar$/i }).click()
  await expect(page.locator(STATION_RESULT)).toBeVisible({ timeout: 15_000 })
}

export async function assertScanResult(page, { outcome, name, label, status }) {
  const result = page.locator(STATION_RESULT)
  await expect(result).toBeVisible()
  if (outcome) await expect(result).toContainText(outcome)
  if (name) await expect(result).toContainText(name)
  if (label) await expect(result.locator('.station-result__kind')).toContainText(label)
  if (status) await expect(result).toContainText(status)
}

export async function assertMarkEntryHidden(page) {
  await expect(page.locator('.station-confirm')).toHaveCount(0)
}

export async function markGateEntry(page) {
  await page.locator('.station-confirm').getByRole('button', { name: /confirmar ingreso/i }).click()
  await expect(page.locator(STATION_RESULT)).toContainText(/ingreso registrado/i, {
    timeout: 10_000,
  })
}
