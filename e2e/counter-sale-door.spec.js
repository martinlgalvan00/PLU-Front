import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import {
  STATION_RESULT,
  adminClient,
  checkInCounts,
  cleanupCompetitionDay,
  confirmButton,
  goOffline,
  identify,
  openStation,
  scanValue,
  seedCompetitionDay,
  uniqueDni,
} from './competition-day-helpers.js'
import { FIXTURE_PATH } from './global-setup.js'
import { LOCAL_WEB_URL } from './local-env.js'
import { scanCredential } from './security-gate-helpers.js'

/**
 * Venta de mostrador → puerta. La caja vende en efectivo por la API real
 * (`POST /api/tickets/orders/manual`, la misma del diálogo "Venta manual"):
 * el efectivo se aprueba en el mismo pedido y la entrada tiene que abrir la
 * puerta en el acto. Un puesto que bajó la lista ANTES de la venta y quedó sin
 * señal no la conoce: la deriva a la mesa ("no está en la lista"), no la
 * rechaza como inválida ni la deja pasar.
 */
let admin
let day
let fixture

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  admin = adminClient()
  day = await seedCompetitionDay(admin, { label: 'mostrador' })
})

test.afterAll(async () => {
  await cleanupCompetitionDay(admin, day)
})

/** Vende una entrada en efectivo como lo hace la caja, con la cuenta admin. */
async function sellAtCounter(playwright, fullName) {
  const api = await playwright.request.newContext({
    baseURL: LOCAL_WEB_URL,
    extraHTTPHeaders: { Origin: LOCAL_WEB_URL, 'X-PLU-Request': 'browser' },
  })
  try {
    const login = await api.post('/api/auth/login', {
      data: { email: fixture.adminEmail, password: fixture.adminPassword },
    })
    expect(login.status(), 'login admin para la caja').toBe(200)
    const dni = uniqueDni('3')
    const response = await api.post('/api/tickets/orders/manual', {
      data: {
        eventSlug: day.eventSlug,
        attendees: [{ fullName, dni, ticketTypeId: day.generalTypeId }],
        buyer: { name: fullName, email: `${dni}@e2e.test` },
        manualPaymentChannel: 'cash_pitbull',
        idempotencyKey: randomUUID(),
      },
    })
    const body = await response.json()
    expect(response.status(), `venta de mostrador: ${JSON.stringify(body).slice(0, 300)}`).toBe(201)
    expect(body.order?.status, 'el efectivo se aprueba en el mismo pedido').toBe('aprobado')
    const { data: tickets, error } = await admin
      .from('tickets')
      .select('id, qr_token, status, attendee_name')
      .eq('order_id', body.order.id)
    if (error) throw new Error(error.message)
    expect(tickets).toHaveLength(1)
    expect(tickets[0].status).toBe('pagada')
    return tickets[0]
  } finally {
    await api.dispose()
  }
}

test.describe('Venta de mostrador → puerta', () => {
  test.describe.configure({ timeout: 120_000 })

  test('la entrada vendida en efectivo abre la puerta en el acto, una sola vez', async ({ page, playwright }) => {
    await openStation(page, day, day.gateAEmail)
    const ticket = await sellAtCounter(playwright, 'Mora Mostrador')

    await identify(page, day, ticket, 'Mora Mostrador')
    await confirmButton(page).click()
    await expect(page.locator(STATION_RESULT)).toContainText(/ingreso registrado|adelante|pasa/i)
    expect((await checkInCounts(admin, [ticket.id]))[ticket.id]).toBe(1)

    // El mismo QR otra vez: ya ingresó.
    await scanCredential(page, scanValue(day, ticket))
    await expect(page.locator(STATION_RESULT)).toContainText(/ya ingresó/i)
    expect((await checkInCounts(admin, [ticket.id]))[ticket.id]).toBe(1)
  })

  test('un puesto sin señal con la lista de antes de la venta la deriva a la mesa', async ({
    page,
    context,
    playwright,
  }) => {
    await openStation(page, day, day.gateBEmail)
    await goOffline(page, context)
    const ticket = await sellAtCounter(playwright, 'Nico Nuevo')

    await scanCredential(page, scanValue(day, ticket))
    await expect(page.locator(STATION_RESULT)).toContainText(/no está en la lista/i)
    await expect(page.locator('.station-confirm')).toHaveCount(0)
    expect((await checkInCounts(admin, [ticket.id]))[ticket.id]).toBe(0)
  })
})
