import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { loginAsAdmin } from './admin-helpers.js'
import {
  adminClient,
  cleanupCompetitionDay,
  seedCompetitionDay,
  uniqueDni,
} from './competition-day-helpers.js'
import { FIXTURE_PATH } from './global-setup.js'

/**
 * «Aprobar QRs» (12/12): un comprobante subido esperaba 97 min de mediana a
 * que alguien abriera Cobros. Con el panel abierto en otra sección, una
 * transferencia con foto nueva tiene que sumar al contador de la pestaña sin
 * recargar: la base avisa por `ticket-orders` y el panel relee.
 */

let admin
let day

test.beforeAll(async () => {
  admin = adminClient()
  day = await seedCompetitionDay(admin, { label: 'aprobar-vivo' })
})

test.afterAll(async () => {
  await cleanupCompetitionDay(admin, day)
})

const titleCount = async (page) => Number((await page.title()).match(/^\((\d+)\+?\) /)?.[1] ?? 0)

async function transferWithProof(fullName) {
  const dni = uniqueDni()
  const idempotencyKey = `e2e-aprobar-${randomUUID()}`
  const { data, error } = await admin.rpc('create_ticket_order_v2', {
    p_event_slug: day.eventSlug,
    p_attendees: [{ fullName, dni, ticketTypeId: day.generalTypeId }],
    p_buyer: { name: fullName, email: `${dni}@e2e.test`, provider: 'mercado_pago' },
    p_idempotency_key: idempotencyKey,
    p_access_token_hash: createHash('sha256').update(idempotencyKey).digest('hex'),
  })
  if (error) throw new Error(error.message)
  const orderId = data.order.id
  const update = await admin
    .from('ticket_orders')
    .update({
      provider: 'manual',
      manual_payment_channel: 'bank_transfer',
      payment_proof_path: `e2e/${orderId}.png`,
      payment_proof_uploaded_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .select('id')
  if (update.error) throw new Error(update.error.message)
  return orderId
}

test('una transferencia con foto suma al contador de la pestaña sin recargar', async ({ page }) => {
  const fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  const pendingLoaded = page.waitForResponse((response) =>
    response.url().includes('/api/tickets/orders/pending-manual'),
  )
  await loginAsAdmin(page, { email: fixture.adminEmail, password: fixture.adminPassword })
  // El panel queda en el inicio, lejos de Cobros: lo que se prueba es enterarse desde ahí.
  await pendingLoaded
  await page.waitForTimeout(1_500)
  const before = await titleCount(page)

  let reloads = 0
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) reloads += 1
  })
  await transferWithProof('Transferencia En Vivo')

  await expect.poll(() => titleCount(page), { timeout: 20_000 }).toBeGreaterThan(before)
  expect(reloads).toBe(0)
})
