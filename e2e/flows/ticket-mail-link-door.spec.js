import { expect, test } from '@playwright/test'
import jsQR from 'jsqr'
import { acceptCookies, mockApi, openEvent } from './mock-api.js'

/**
 * El recorrido del asistente el día del evento, sin Docker: abre en el
 * teléfono el link del mail (`/entradas?ref=…&k=…`), ve sus entradas sin
 * iniciar sesión y las muestra en la puerta a pantalla completa. Los QR que
 * se ven tienen que leerse y ser los de cada entrada; el DNI no se muestra.
 * La validación en la puerta está en `e2e/ticket-gate-code.spec.js`.
 */

const SLUG = 'puerta-mail-2026'
const REFERENCE = 'TORD-mail'
const OPEN_KEY = 'k-demo-0001'
const TOKENS = ['6ba7b810-9dad-11d1-80b4-00c04fd430c8', '6ba7b811-9dad-11d1-80b4-00c04fd430c8']
const HOLDERS = ['Sol Puerta', 'Luz Puerta']
const DNI = '43111001'

function ticketEvent() {
  return {
    id: 'evt-mail',
    slug: SLUG,
    title: 'Pitbull Mail',
    venue: 'QA Gym',
    location: 'CABA',
    starts_at: '2027-06-12T15:00:00Z',
    ends_at: '2027-06-13T23:00:00Z',
    status: 'inscripcion_abierta',
    published: true,
    price: 20000,
    currency: 'ARS',
    rules: {
      ticketsEnabled: true,
      salesIntent: 'charge',
      landing: { templateId: 'meet', themeId: 'plu-default', publicVisible: true },
    },
    eventDays: [{ id: 'day-1', day_index: 0, label: 'Día 1', date: '2027-06-12' }],
    ticketTypes: [
      {
        id: 'type-general',
        name: 'Público general',
        price: 20000,
        sort_order: 1,
        active: true,
        access_usage_mode: 'once_per_event_day',
        ticketTypeDays: [{ event_day_id: 'day-1' }],
        credentials: [{ id: 'cred-1', label: 'Entrada general', zone_scopes: ['gate_tickets'], sort_order: 0 }],
      },
    ],
  }
}

function ticket(index) {
  return {
    id: `t${index + 1}`,
    order_id: 'order-mail',
    ticket_code: `TCK-0000004${index + 1}`,
    qr_token: TOKENS[index],
    gate_code: index === 0 ? 'K4M-7QP' : 'H2R-9TX',
    attendee_name: HOLDERS[index],
    attendee_dni: DNI,
    status: 'pagada',
    credential_label: 'Entrada general',
    credential_scopes: ['gate_tickets'],
    is_primary_credential: true,
    ticket_type_name: 'Público general',
  }
}

/**
 * Lee el QR tal como se ve en la pantalla, como lo haría el lector de la
 * puerta: captura del elemento renderizado, no el archivo de la imagen.
 */
async function readShownQr(page, img) {
  await expect(img).toBeVisible()
  await expect.poll(() => img.evaluate((node) => node.complete && node.naturalWidth > 0)).toBe(true)
  const shot = (await img.screenshot()).toString('base64')
  const { width, height, data } = await page.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
    return { width: pixels.width, height: pixels.height, data: Array.from(pixels.data) }
  }, shot)
  return jsQR(Uint8ClampedArray.from(data), width, height)?.data ?? null
}

for (const theme of ['light', 'dark']) {
  test(`desde el link del mail, en el teléfono, muestra cada QR en la puerta · ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript((value) => window.localStorage.setItem('plu-arg-theme', value), theme)
    const state = await mockApi(page, { events: [ticketEvent(), openEvent()] })

    await page.route('**/api/tickets/**', async (route) => {
      const request = route.request()
      const { pathname, searchParams } = new URL(request.url())
      if (request.method() === 'GET' && pathname === `/api/tickets/availability/${SLUG}`) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            availability: null,
            checkout: { ticketEnabled: true, channels: { mercado_pago: true, bank_transfer: true } },
          }),
        })
      }
      if (request.method() === 'GET' && pathname === '/api/tickets/orders/lookup') {
        // El link del mail abre con la clave, sin pedir el mail.
        expect(searchParams.get('reference')).toBe(REFERENCE)
        expect(searchParams.get('k')).toBe(OPEN_KEY)
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            order: { reference: REFERENCE, status: 'aprobado', eventTitle: 'Pitbull Mail', eventSlug: SLUG },
            tickets: [ticket(0), ticket(1)],
          }),
        })
      }
      state.unhandled.push(`${request.method()} ${pathname}`)
      return route.fallback()
    })

    await page.goto(`/entradas?evento=${SLUG}&ref=${REFERENCE}&k=${OPEN_KEY}`)
    await acceptCookies(page)

    const wallet = page.locator('.buyer-tickets-wallet').first()
    await expect(wallet).toBeVisible({ timeout: 20_000 })
    await expect(wallet.locator('.buyer-tickets-wallet__gate-value').first()).toHaveText('K4M-7QP')

    // Sin desborde lateral en el teléfono.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await page.getByRole('button', { name: 'Mostrar en la puerta' }).click()
    const pass = page.getByRole('dialog', { name: 'Pitbull Mail' })
    await expect(pass).toBeVisible()
    await expect(pass.getByText('Entrada 1 de 2')).toBeVisible()
    await expect(pass.getByText(HOLDERS[0], { exact: true })).toBeVisible()
    await expect(pass.getByText('K4M-7QP')).toBeVisible()
    await expect(pass).not.toContainText(DNI)

    // El lector lee en continuo: se reintenta hasta que el pase termina de entrar.
    const firstImg = pass.getByRole('img', { name: `QR de ingreso de ${HOLDERS[0]}` })
    await expect.poll(() => readShownQr(page, firstImg), { timeout: 8_000 }).toContain(TOKENS[0])
    expect(await readShownQr(page, firstImg)).toContain(`evento=${SLUG}`)

    await pass.getByRole('button', { name: 'Entrada siguiente' }).click()
    await expect(pass.getByText('Entrada 2 de 2')).toBeVisible()
    await expect(pass.getByText('H2R-9TX')).toBeVisible()
    const secondImg = pass.getByRole('img', { name: `QR de ingreso de ${HOLDERS[1]}` })
    await expect.poll(() => readShownQr(page, secondImg), { timeout: 8_000 }).toContain(TOKENS[1])

    await page.keyboard.press('Escape')
    await expect(pass).toBeHidden()
    expect(state.unhandled).toEqual([])
  })
}
