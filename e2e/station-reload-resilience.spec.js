import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { FIXTURE_PATH } from './global-setup.js'
import { resolveLocalSupabase } from './local-supabase.js'
import {
  assertScanResult,
  loginSecurityGate,
  openSecurityGate,
  scanCredential,
  switchToManualScan,
  ticketCredentialScanValue,
  IDENTIFIED,
} from './security-gate-helpers.js'

/**
 * El puesto cuando la pestaña se recarga o la señal va y viene a mitad de un
 * ingreso: lo que pasa en la puerta real cuando Android descarta la pestaña o
 * el wifi del estadio se cae un instante. Navegador de verdad, servidor y
 * Postgres locales.
 */
let fixture
let admin

const STATION_ROUTE = '**/api/tickets/checkin/station'
const SYNC_ROUTE = '**/api/tickets/checkin/station/sync'
const STATUS = '.checkin-app__station-sync'

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  const supabase = resolveLocalSupabase()
  admin = createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
})

function uniqueDni(prefix) {
  return `${prefix}${String(Date.now() % 1_000_000).padStart(6, '0')}`
}

async function buyPaidTicket({ fullName, dni }) {
  const idempotencyKey = `e2e-station-reload-${randomUUID()}`
  const { data, error } = await admin.rpc('create_ticket_order_v2', {
    p_event_slug: fixture.ticketEventSlug,
    p_attendees: [{ fullName, dni, ticketTypeId: fixture.generalTypeId }],
    p_buyer: { name: fullName, email: `${dni}@e2e.test`, provider: 'mercado_pago' },
    p_idempotency_key: idempotencyKey,
    p_access_token_hash: createHash('sha256').update(idempotencyKey).digest('hex'),
  })
  if (error) throw new Error(error.message)
  const { error: payError } = await admin.from('tickets').update({ status: 'pagada' }).eq('order_id', data.order.id)
  if (payError) throw new Error(payError.message)
  const { data: tickets, error: readError } = await admin
    .from('tickets')
    .select('id, qr_token')
    .eq('order_id', data.order.id)
  if (readError) throw new Error(readError.message)
  return tickets[0]
}

async function checkInCount(ticketId) {
  const { count, error } = await admin
    .from('check_ins')
    .select('id', { count: 'exact', head: true })
    .eq('ticket_id', ticketId)
  if (error) throw new Error(error.message)
  return count
}

async function openStationWithList(page) {
  const listed = page.waitForResponse(
    (response) => response.url().includes('/allowlist') && response.status() === 200,
    { timeout: 30_000 },
  )
  await openSecurityGate(page, fixture.ticketEventSlug)
  await loginSecurityGate(page, {
    email: fixture.gateEmail,
    password: fixture.gatePassword,
    eventTitle: fixture.ticketEventTitle,
  })
  await listed
  // La lista llega un instante antes de quedar guardada en el teléfono.
  await page.waitForTimeout(500)
}

async function confirmEntry(page) {
  await page.locator('.station-confirm').getByRole('button', { name: /confirmar ingreso/i }).click()
}

test.describe('Puesto de seguridad — recargas y señal intermitente', () => {
  test.describe.configure({ timeout: 120_000 })

  test('recargado con la API caída, el puesto vuelve a abrir con su lista en vez del login', async ({ page }) => {
    const ticket = await buyPaidTicket({ fullName: 'Rita Recarga', dni: uniqueDni('44') })
    await openStationWithList(page)

    // Sin respuesta de la API (ni /auth/me): la app se sirve, el servidor no.
    await page.route('**/api/**', (route) => route.abort('failed'))
    await page.reload()

    await expect(page.locator('.checkin-app--station')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('input[name="email"]')).toHaveCount(0)

    // Y valida con la lista del teléfono: identifica, confirma y encola.
    await switchToManualScan(page)
    await scanCredential(page, ticketCredentialScanValue(ticket.qr_token, fixture.ticketEventSlug))
    await assertScanResult(page, { outcome: IDENTIFIED, name: 'Rita Recarga' })
    await confirmEntry(page)
    await expect(page.locator('.station-result')).toContainText(/guardado sin señal/i)
    expect(await checkInCount(ticket.id)).toBe(0)

    // Vuelve el servidor: la cookie sigue viva y el ingreso se registra una vez.
    await page.unroute('**/api/**')
    await expect.poll(() => checkInCount(ticket.id), { timeout: 60_000, intervals: [1_000] }).toBe(1)
  })

  test('con señal y el ingreso sin señal todavía en la cola, la captura del mismo QR no pasa de nuevo', async ({
    page,
    context,
  }) => {
    const ticket = await buyPaidTicket({ fullName: 'Cora Captura', dni: uniqueDni('45') })
    await openStationWithList(page)

    await context.setOffline(true)
    await scanCredential(page, ticketCredentialScanValue(ticket.qr_token, fixture.ticketEventSlug))
    await assertScanResult(page, { outcome: IDENTIFIED, name: 'Cora Captura' })
    await confirmEntry(page)
    await expect(page.locator('.station-result')).toContainText(/guardado sin señal/i)

    // Vuelve la señal, pero la cola todavía no sale (reintento pendiente).
    await page.route(SYNC_ROUTE, (route) => route.abort('failed'))
    let previews = 0
    await page.route(STATION_ROUTE, async (route) => {
      if (route.request().postDataJSON()?.mode === 'preview') previews += 1
      await route.continue()
    })
    await context.setOffline(false)
    await expect(page.locator(STATUS)).not.toContainText(/sin señal · validando/i, { timeout: 20_000 })

    // Alguien muestra la captura del mismo QR: el servidor no lo conoce todavía,
    // este teléfono sí.
    await scanCredential(page, ticketCredentialScanValue(ticket.qr_token, fixture.ticketEventSlug))
    await assertScanResult(page, { outcome: /ya ingresó/i })
    await expect(page.locator('.station-confirm')).toHaveCount(0)
    expect(previews).toBeGreaterThan(0)
    expect(await checkInCount(ticket.id)).toBe(0)

    // La cola sale y queda un solo ingreso.
    await page.unroute(SYNC_ROUTE)
    await expect.poll(() => checkInCount(ticket.id), { timeout: 60_000, intervals: [1_000] }).toBe(1)
  })

  test('si el sistema mata la pestaña con el registro en vuelo, el reescaneo reconoce el ingreso en vez de dar "ya ingresó"', async ({
    page,
    context,
  }) => {
    const ticket = await buyPaidTicket({ fullName: 'Vera Vuelo', dni: uniqueDni('46') })
    await openStationWithList(page)

    // El registro llega al servidor y se graba, pero la respuesta nunca vuelve:
    // el sistema mata la pestaña (Android la descarta al pasar a WhatsApp) sin
    // que corra nada más de la página. Una recarga prolija no sirve para esto:
    // aborta el pedido y deja correr el catch.
    let registered = false
    await page.route(STATION_ROUTE, async (route) => {
      if (route.request().postDataJSON()?.mode === 'preview') return route.continue()
      await route.fetch()
      registered = true
      // Sin respuesta: queda colgado hasta que muere la pestaña.
    })
    await scanCredential(page, ticketCredentialScanValue(ticket.qr_token, fixture.ticketEventSlug))
    await assertScanResult(page, { outcome: IDENTIFIED, name: 'Vera Vuelo' })
    await confirmEntry(page)
    await expect.poll(() => registered, { timeout: 3_000, intervals: [50] }).toBe(true)
    expect(await checkInCount(ticket.id)).toBe(1)

    // Lo que el navegador conserva de la pestaña al descartarla es su estado en
    // ese instante; al volver a ella la reabre con ese sessionStorage.
    const tabState = await page.evaluate(() => JSON.stringify(Object.entries(window.sessionStorage)))
    await page.close({ runBeforeUnload: false })
    const revived = await context.newPage()
    await revived.addInitScript((entries) => {
      if (window.sessionStorage.getItem('e2e:revived')) return
      for (const [key, value] of JSON.parse(entries)) window.sessionStorage.setItem(key, value)
      window.sessionStorage.setItem('e2e:revived', '1')
    }, tabState)
    await openSecurityGate(revived, fixture.ticketEventSlug)

    await expect(revived.locator('.checkin-app--station')).toBeVisible({ timeout: 20_000 })
    await switchToManualScan(revived)
    await scanCredential(revived, ticketCredentialScanValue(ticket.qr_token, fixture.ticketEventSlug))
    await assertScanResult(revived, { outcome: /ingreso registrado/i })
    // Es el ingreso de antes, reconocido: ámbar con "hace X s", no el verde de
    // un ingreso nuevo (auditoría 10/12).
    await expect(revived.locator('.station-result')).toHaveAttribute('data-outcome', 'replayed_admission')
    expect(await checkInCount(ticket.id)).toBe(1)
  })
})
