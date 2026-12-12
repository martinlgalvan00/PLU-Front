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
 * Venta en puerta (12/12): el puesto de Seguridad vende con un toque.
 * Contra la API y el Supabase locales de verdad: crea la orden, sube la foto
 * del comprobante al bucket, la aprueba y la entrada abre la puerta. Un corte
 * en el último paso se retoma sin duplicar la venta, y una venta a medias se
 * descarta liberando el cupo.
 */

const PROOF_BUCKET = 'ticket-payment-proofs'
const DOOR_PRICE = 12000
// PNG de 1x1: lo que importa es que llegue al bucket y quede registrado.
const PROOF_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

let admin
let day

test.beforeAll(async () => {
  admin = adminClient()
  day = await seedCompetitionDay(admin, { label: 'venta-puerta' })
  // Precio de puerta propio, distinto del de lista: la hoja tiene que cobrar este.
  const { error } = await admin
    .from('ticket_types')
    .update({ manual_price: DOOR_PRICE })
    .eq('id', day.generalTypeId)
  if (error) throw new Error(error.message)
})

test.afterAll(async () => {
  await cleanupCompetitionDay(admin, day)
})

function sheet(page) {
  return page.getByRole('dialog', { name: 'Entrada en puerta' })
}

async function openSheet(page) {
  await page.getByRole('button', { name: 'Entrada en puerta' }).click()
  await expect(sheet(page)).toBeVisible()
}

async function fillSale(page, { fullName, dni, email, channel }) {
  const dialog = sheet(page)
  await dialog.getByRole('radio', { name: /Público general/ }).check()
  await dialog.getByLabel('Nombre y apellido').fill(fullName)
  await dialog.getByLabel('DNI').fill(dni)
  await dialog.getByLabel('Email').fill(email)
  await dialog
    .getByRole('radio', { name: channel === 'cash' ? /Efectivo/ : /Transferencia/ })
    .check()
  if (channel === 'transfer') {
    await dialog.locator('input[type="file"][capture]').setInputFiles({
      name: 'comprobante.png',
      mimeType: 'image/png',
      buffer: PROOF_PNG,
    })
    await expect(dialog.getByRole('img', { name: 'Comprobante cargado' })).toBeVisible()
  }
  await expect(dialog.locator('.door-sale__summary')).toContainText('12.000')
  await expect(dialog).toContainText(`Se envía a ${email}`)
}

function submit(page) {
  return sheet(page)
    .getByRole('button', { name: /Habilitar entrada/ })
    .click()
}

async function ordersFor(email) {
  const { data, error } = await admin
    .from('ticket_orders')
    .select('id, status, provider, manual_payment_channel, amount, payment_proof_path')
    .eq('buyer_email', email)
  if (error) throw new Error(error.message)
  return data
}

async function ticketsOf(orderId) {
  const { data, error } = await admin
    .from('tickets')
    .select('id, qr_token, status, attendee_name')
    .eq('order_id', orderId)
  if (error) throw new Error(error.message)
  return data
}

test.describe('Venta en puerta desde el puesto', () => {
  test.describe.configure({ timeout: 150_000 })

  test('efectivo: la entrada queda habilitada con el precio de puerta y abre la puerta', async ({
    page,
  }) => {
    await openStation(page, day, day.gateAEmail)
    await openSheet(page)
    const dni = uniqueDni('5')
    const email = `${dni}@e2e.test`
    await fillSale(page, { fullName: 'Ema Efectivo', dni, email, channel: 'cash' })
    await submit(page)

    await expect(sheet(page)).toContainText('Entrada habilitada')
    await expect(sheet(page)).toContainText(`Enviamos la entrada a ${email}`)
    const gateCode = (
      await sheet(page).locator('.door-sale__gate-code strong').textContent()
    )?.trim()
    expect(gateCode).toBeTruthy()

    const [order] = await ordersFor(email)
    expect(order).toMatchObject({
      status: 'aprobado',
      provider: 'manual',
      manual_payment_channel: 'cash_pitbull',
    })
    expect(Number(order.amount)).toBe(DOOR_PRICE)
    const [ticket] = await ticketsOf(order.id)
    expect(ticket.status).toBe('pagada')

    // "Otra entrada" deja tipo y medio listos y limpia a la persona.
    await sheet(page).getByRole('button', { name: 'Otra entrada' }).click()
    await expect(sheet(page).getByRole('radio', { name: /Efectivo/ })).toBeChecked()
    await expect(sheet(page).getByLabel('Nombre y apellido')).toHaveValue('')
    await sheet(page).getByRole('button', { name: 'Cerrar' }).click()
    await expect(sheet(page)).toHaveCount(0)

    // La entrada recién vendida entra por el mismo puesto.
    await identify(page, day, ticket, 'Ema Efectivo')
    await confirmButton(page).click()
    await expect(page.locator(STATION_RESULT)).toContainText(/ingreso registrado|adelante|pasa/i)
    expect((await checkInCounts(admin, [ticket.id]))[ticket.id]).toBe(1)
  })

  test('transferencia: la foto llega al bucket, queda registrada y la orden se aprueba', async ({
    page,
  }) => {
    await openStation(page, day, day.gateAEmail)
    await openSheet(page)
    const dni = uniqueDni('6')
    const email = `${dni}@e2e.test`
    await fillSale(page, { fullName: 'Teo Transferencia', dni, email, channel: 'transfer' })
    await submit(page)

    await expect(sheet(page)).toContainText('Entrada habilitada')
    const [order] = await ordersFor(email)
    expect(order).toMatchObject({ status: 'aprobado', manual_payment_channel: 'bank_transfer' })
    expect(order.payment_proof_path?.startsWith(`${order.id}/`)).toBe(true)

    const name = order.payment_proof_path.split('/').pop()
    const { data: objects, error } = await admin.storage
      .from(PROOF_BUCKET)
      .list(order.id, { search: name })
    if (error) throw new Error(error.message)
    expect(objects.map((object) => object.name)).toContain(name)
  })

  test('un corte al habilitar se retoma sin duplicar la venta ni pedir otra foto', async ({
    page,
  }) => {
    await openStation(page, day, day.gateAEmail)
    await openSheet(page)
    const dni = uniqueDni('7')
    const email = `${dni}@e2e.test`
    await fillSale(page, { fullName: 'Rita Reintento', dni, email, channel: 'transfer' })

    // Se cae la red justo en el último paso: la orden y la foto ya están.
    await page.route('**/door-approve', (route) => route.abort('internetdisconnected'))
    await submit(page)
    const alert = sheet(page).getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert.getByRole('button', { name: 'Descartar venta' })).toBeVisible()
    expect((await ordersFor(email)).map((order) => order.status)).toEqual(['pendiente'])

    // Se cierra la hoja y se vuelve a abrir: retoma con los datos cargados.
    await page.unroute('**/door-approve')
    await sheet(page).getByRole('button', { name: 'Cancelar' }).click()
    await openSheet(page)
    await expect(sheet(page)).toContainText('Quedó una venta sin terminar')
    await expect(sheet(page).getByLabel('Nombre y apellido')).toHaveValue('Rita Reintento')
    await expect(sheet(page)).toContainText('El comprobante ya se subió')
    await submit(page)

    await expect(sheet(page)).toContainText('Entrada habilitada')
    const orders = await ordersFor(email)
    expect(orders, 'una sola orden: el reintento no duplica').toHaveLength(1)
    expect(orders[0].status).toBe('aprobado')
  })

  test('descartar una venta a medias la cancela y libera el cupo', async ({ page }) => {
    await openStation(page, day, day.gateAEmail)
    await openSheet(page)
    const dni = uniqueDni('8')
    const email = `${dni}@e2e.test`
    await fillSale(page, { fullName: 'Dani Descarte', dni, email, channel: 'transfer' })

    // La foto no llega: la orden queda creada, sin comprobante.
    await page.route(`**/storage/v1/object/upload/sign/${PROOF_BUCKET}/**`, (route) =>
      route.abort('internetdisconnected'),
    )
    await submit(page)
    const alert = sheet(page).getByRole('alert')
    await alert.getByRole('button', { name: 'Descartar venta' }).click()
    await expect(sheet(page).getByRole('alert')).toHaveCount(0)

    const [order] = await ordersFor(email)
    expect(order.status).toBe('cancelado')
    expect(order.payment_proof_path).toBeNull()
    const [ticket] = await ticketsOf(order.id)
    expect(ticket.status).toBe('cancelada')
  })
  test('alta sin cargo: un entrenador recibe sus dos QR sin mail y entra por la puerta y al calor', async ({
    page,
    browser,
  }) => {
    await openStation(page, day, day.gateAEmail)
    await openSheet(page)
    const dialog = sheet(page)
    const dni = uniqueDni('9')
    // «¿Quién entra?» (#321): las entradas de entrenador aparecen al elegir
    // Entrenador. Antes de elegirlo, la única opción que empieza así es esa.
    await dialog.getByRole('radio', { name: /^Entrenador/ }).check()
    await dialog.getByRole('radio', { name: /Entrenadores/ }).check()
    await dialog.getByLabel('Nombre y apellido').fill('Sofi Cortesía')
    await dialog.getByLabel('DNI').fill(dni)
    await dialog.getByRole('radio', { name: /Sin cargo/ }).check()
    await expect(dialog.locator('.door-sale__summary')).toContainText('Sin cargo')
    await expect(dialog.getByText('Sacar foto')).toHaveCount(0)
    await submit(page)

    await expect(dialog).toContainText('Entrada habilitada')
    await expect(dialog.getByText('QR Espectador')).toBeVisible()
    await expect(dialog.getByText('QR ENTRENADOR')).toBeVisible()
    await expect(dialog).toContainText('Sin mail')

    const { data: tickets, error } = await admin
      .from('tickets')
      .select(
        'id, qr_token, status, attendee_name, credential_label, is_primary_credential, order_id',
      )
      .eq('event_id', day.eventId)
      .eq('attendee_dni', dni)
    if (error) throw new Error(error.message)
    expect(tickets.map((ticket) => ticket.credential_label).sort()).toEqual([
      'ENTRENADOR',
      'Espectador',
    ])
    expect(tickets.every((ticket) => ticket.status === 'pagada')).toBe(true)
    const { data: order } = await admin
      .from('ticket_orders')
      .select('status, amount, manual_payment_channel')
      .eq('id', tickets[0].order_id)
      .single()
    expect(order).toMatchObject({ status: 'aprobado', manual_payment_channel: 'courtesy' })
    expect(Number(order.amount)).toBe(0)

    // Un segundo alta para el mismo DNI no emite otra entrada.
    await dialog.getByRole('button', { name: 'Otra entrada' }).click()
    await dialog.getByLabel('Nombre y apellido').fill('Sofi Cortesía')
    await dialog.getByLabel('DNI').fill(dni)
    await submit(page)
    await expect(dialog.getByRole('alert')).toContainText(/ya tiene una entrada/i)
    await dialog.getByRole('button', { name: 'Cancelar' }).click()

    // En la puerta general muestra el QR de ENTRENADOR (12/12 salía "otra
    // zona"): el puesto toma su Espectador, lo avisa y registra ese.
    const spectator = tickets.find((ticket) => ticket.is_primary_credential)
    const coachQr = tickets.find((ticket) => !ticket.is_primary_credential)
    await identify(page, day, coachQr, 'Sofi Cortesía')
    await expect(page.locator(STATION_RESULT)).toContainText('Mostró el QR de ENTRENADOR')
    await confirmButton(page).click()
    await expect(page.locator(STATION_RESULT)).toContainText(/ingreso registrado|adelante|pasa/i)
    const atGate = await checkInCounts(admin, [spectator.id, coachQr.id])
    expect(atGate[spectator.id]).toBe(1)
    expect(atGate[coachQr.id] ?? 0).toBe(0)

    // Y el de ENTRENADOR abre la entrada en calor, en el teléfono de esa zona.
    const warmupContext = await browser.newContext()
    try {
      const warmup = await warmupContext.newPage()
      await openStation(warmup, day, day.warmupEmail)
      const coach = tickets.find((ticket) => !ticket.is_primary_credential)
      await identify(warmup, day, coach, 'Sofi Cortesía')
      await confirmButton(warmup).click()
      await expect(warmup.locator(STATION_RESULT)).toContainText(
        /ingreso registrado|adelante|pasa/i,
      )
      expect((await checkInCounts(admin, [coach.id]))[coach.id]).toBe(1)
    } finally {
      await warmupContext.close()
    }
  })
})
