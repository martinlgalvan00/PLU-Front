import { createHash, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import {
  STATION_RESULT,
  adminClient,
  checkInCounts,
  cleanupCompetitionDay,
  confirmButton,
  identify,
  openStation,
  seedCompetitionDay,
  uniqueDni,
} from './competition-day-helpers.js'

/**
 * «Aprobar QRs» desde el puesto de Seguridad, de punta a punta (12/12): quien
 * compró por la página llega a la puerta sin el QR habilitado. El puesto lo
 * busca, aprueba y la entrada abre la puerta en el mismo teléfono. Contra la
 * API y el Supabase locales de verdad.
 */

const PROOF_BUCKET = 'ticket-payment-proofs'
const PROOF_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

let admin
let day

test.beforeAll(async () => {
  admin = adminClient()
  day = await seedCompetitionDay(admin, { label: 'aprobar-qrs' })
})

test.afterAll(async () => {
  await cleanupCompetitionDay(admin, day)
})

/** Compra por la página que quedó esperando: efectivo o transferencia. */
async function pendingPurchase(fullName, channel, { withProof = false } = {}) {
  const dni = uniqueDni('8')
  const idempotencyKey = `e2e-aprobar-qrs-${randomUUID()}`
  const { data, error } = await admin.rpc('create_ticket_order_v2', {
    p_event_slug: day.eventSlug,
    p_attendees: [{ fullName, dni, ticketTypeId: day.generalTypeId }],
    // Como la compra por la página: manual nace «pendiente» con su canal.
    p_buyer: {
      name: fullName,
      email: `${dni}@e2e.test`,
      provider: 'manual',
      manualPaymentChannel: channel,
    },
    p_idempotency_key: idempotencyKey,
    p_access_token_hash: createHash('sha256').update(idempotencyKey).digest('hex'),
  })
  if (error) throw new Error(error.message)
  const orderId = data.order.id
  if (withProof) {
    const path = `${orderId}/comprobante.png`
    const upload = await admin.storage
      .from(PROOF_BUCKET)
      .upload(path, PROOF_PNG, { contentType: 'image/png', upsert: true })
    if (upload.error) throw new Error(upload.error.message)
    const update = await admin
      .from('ticket_orders')
      .update({ payment_proof_path: path, payment_proof_uploaded_at: new Date().toISOString() })
      .eq('id', orderId)
      .select('id')
    if (update.error) throw new Error(update.error.message)
  }
  return { orderId, dni, fullName, email: `${dni}@e2e.test` }
}

async function orderState(orderId) {
  const { data, error } = await admin
    .from('ticket_orders')
    .select('status, tickets(id, qr_token, status)')
    .eq('id', orderId)
    .single()
  if (error) throw new Error(error.message)
  return data
}

function queue(page) {
  return page.getByRole('dialog', { name: 'Aprobar QRs' })
}

async function openQueue(page) {
  await page.getByRole('button', { name: /^Aprobar QRs/ }).click()
  await expect(queue(page)).toBeVisible()
}

async function search(page, text) {
  await queue(page).getByLabel('DNI, nombre, mail o código').fill(text)
}

async function closeQueue(page) {
  await queue(page).getByRole('button', { name: 'Cerrar' }).first().click()
  await expect(queue(page)).toHaveCount(0)
}

test.describe('Aprobar QRs desde el puesto', () => {
  test.describe.configure({ timeout: 150_000 })

  test('efectivo: busca por DNI, cobra, aprueba y el QR entra una sola vez', async ({ page }) => {
    const buyer = await pendingPurchase('Carla Caja', 'cash_pitbull')
    await openStation(page, day, day.gateAEmail)
    await openQueue(page)
    await search(page, buyer.dni)

    // Una sola compra para ese DNI: la hoja la deja abierta con su botón.
    await queue(page).getByRole('button', { name: /Cobré .*aprobar/ }).click()
    await expect(queue(page)).toContainText('Carla Caja: aprobada')

    const order = await orderState(buyer.orderId)
    expect(order.status).toBe('aprobado')
    expect(order.tickets.map((ticket) => ticket.status)).toEqual(['pagada'])

    await closeQueue(page)
    const [ticket] = order.tickets
    await identify(page, day, ticket, 'Carla Caja')
    await confirmButton(page).click()
    await expect(page.locator(STATION_RESULT)).toContainText(/ingreso registrado|adelante|pasa/i)
    expect((await checkInCounts(admin, [ticket.id]))[ticket.id]).toBe(1)
  })

  test('transferencia con foto: busca por nombre, ve el comprobante y aprueba', async ({ page }) => {
    const buyer = await pendingPurchase('Tomás Transfer', 'bank_transfer', { withProof: true })
    await openStation(page, day, day.gateAEmail)
    await openQueue(page)
    await search(page, 'tomas transfer')

    await expect(queue(page).getByRole('img', { name: 'Comprobante de Tomás Transfer' })).toBeVisible()
    await expect(queue(page).getByRole('link', { name: /Abrir comprobante/ })).toBeVisible()
    await queue(page).getByRole('button', { name: 'Aprobar y enviar QR' }).click()
    await expect(queue(page)).toContainText('Tomás Transfer: aprobada')
    expect((await orderState(buyer.orderId)).status).toBe('aprobado')
  })

  test('ya aprobada: la encuentra por el mail y reenvía el QR sin aprobar de nuevo', async ({
    page,
  }) => {
    const buyer = await pendingPurchase('Ana Aprobada', 'cash_pitbull')
    const approve = await admin.from('ticket_orders').update({ status: 'aprobado' }).eq('id', buyer.orderId).select('id')
    if (approve.error) throw new Error(approve.error.message)
    const paid = await admin.from('tickets').update({ status: 'pagada' }).eq('order_id', buyer.orderId).select('id')
    if (paid.error) throw new Error(paid.error.message)

    await openStation(page, day, day.gateBEmail)
    await openQueue(page)
    await search(page, buyer.email)
    await expect(queue(page).getByRole('region', { name: 'Ya aprobadas' })).toContainText('Ana Aprobada')
    await expect(queue(page).getByRole('button', { name: /Cobré/ })).toHaveCount(0)

    // Aprobada no se abre sola (no hay nada que cobrar): se toca para reenviar.
    await queue(page).getByRole('button', { name: /^Ana Aprobada/ }).click()
    await queue(page).getByRole('button', { name: 'Reenviar QR' }).click()
    // El puesto es una cuenta compartida: el mail sale enmascarado.
    await expect(queue(page)).toContainText(`QR reenviado a ${buyer.email.slice(0, 2)}•••@e2e.test`)
    await expect(queue(page)).not.toContainText(buyer.email)
    expect((await orderState(buyer.orderId)).status).toBe('aprobado')
  })
})
