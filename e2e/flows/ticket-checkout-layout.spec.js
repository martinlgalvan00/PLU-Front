import { expect, test } from '@playwright/test'
import { acceptCookies, mockApi, openEvent } from './mock-api.js'

/**
 * Checkout público de entradas: que no se rompa en ningún ancho ni tema y que
 * después de comprar se sepa en qué etapa está la compra. Sin Docker: API
 * simulada (ver playwright.flows.config.js). Cada aserción nace de un defecto
 * visto en el render real:
 *  - columna del formulario pisada por el resumen (desktop),
 *  - errores de campo encima del label siguiente y cortados con "…",
 *  - barra fija del resumen más ancha que el panel (tablet),
 *  - botón de ayuda flotante tapando "Continuar" (mobile),
 *  - encabezado "Reservá tu lugar" con la compra ya creada.
 */

const SLUG = 'checkout-layout-e2e'

// Fechas relativas a hoy: con fechas fijas, el día del evento la venta ya no
// se ofrece y el test pasaba a mostrar otro evento.
const DAY_MS = 24 * 60 * 60 * 1000
const isoDay = (offset) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10)
const DAY_1 = isoDay(7)
const DAY_2 = isoDay(8)

function ticketEvent() {
  return {
    id: 'evt-pitbull',
    slug: SLUG,
    title: 'Pitbull Classic',
    venue: 'La Troupé multieventos - Banfield',
    location: 'Banfield',
    starts_at: `${DAY_1}T15:00:00Z`,
    ends_at: `${DAY_2}T23:00:00Z`,
    status: 'inscripcion_abierta',
    published: true,
    price: 17000,
    currency: 'ARS',
    rules: {
      ticketsEnabled: true,
      salesIntent: 'charge',
      landing: { templateId: 'meet', themeId: 'plu-default', publicVisible: true },
    },
    eventDays: [
      { id: 'day-1', day_index: 0, label: 'Día 1', date: DAY_1 },
      { id: 'day-2', day_index: 1, label: 'Día 2', date: DAY_2 },
    ],
    ticketTypes: [
      {
        id: 'type-general',
        name: 'Público General 1 Día',
        description: 'Incluye el ingreso solamente para un día del evento, sea día 1 o día 2',
        price: 17000,
        sort_order: 1,
        active: true,
        access_usage_mode: 'once_per_event_day',
        ticketTypeDays: [{ event_day_id: 'day-1' }, { event_day_id: 'day-2' }],
        credentials: [
          { id: 'cred-1', label: 'Entrada general', zone_scopes: ['gate_tickets'], sort_order: 0 },
        ],
      },
      {
        id: 'type-full',
        name: 'Público General 2 Días',
        description: 'Ingreso los dos días del evento',
        price: 30000,
        sort_order: 2,
        active: true,
        access_usage_mode: 'once_per_event_day',
        ticketTypeDays: [{ event_day_id: 'day-1' }, { event_day_id: 'day-2' }],
        credentials: [
          { id: 'cred-2', label: 'Entrada general', zone_scopes: ['gate_tickets'], sort_order: 0 },
        ],
      },
      {
        id: 'type-coach',
        name: 'Entrenador',
        description: 'Incluye entrada en calor',
        price: 25000,
        sort_order: 3,
        active: true,
        access_usage_mode: 'once_per_event_day',
        ticketTypeDays: [{ event_day_id: 'day-1' }, { event_day_id: 'day-2' }],
        credentials: [
          { id: 'cred-3', label: 'Entrada general', zone_scopes: ['gate_tickets'], sort_order: 0 },
          {
            id: 'cred-4',
            label: 'Entrada en calor',
            zone_scopes: ['athletes_coaches'],
            sort_order: 1,
          },
        ],
      },
    ],
  }
}

async function setup(page, theme) {
  await page.addInitScript((value) => localStorage.setItem('plu-arg-theme', value), theme)
  await mockApi(page, { events: [ticketEvent(), openEvent()] })
  await page.route('**/api/tickets/**', async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === `/api/tickets/availability/${SLUG}`) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          availability: null,
          checkout: {
            ticketEnabled: true,
            channels: {
              mercado_pago: true,
              bank_transfer: true,
              cash_pitbull: false,
              wise_transfer: false,
            },
          },
        }),
      })
    }
    if (route.request().method() === 'POST' && pathname === '/api/tickets/orders') {
      const body = route.request().postDataJSON()
      const manual = body.provider === 'manual'
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          order: {
            id: 'order-1',
            reference: 'TORD-AUDIT1',
            amount: 17000,
            currency: 'ARS',
            provider: body.provider,
            status: 'pendiente',
            buyer_email: body.buyer?.email,
            created_at: new Date().toISOString(),
          },
          tickets: body.attendees.map((a, i) => ({
            id: 't' + i,
            order_id: 'order-1',
            ticket_code: 'TCK-0000000' + i,
            attendee_name: a.fullName,
            attendee_dni: a.dni,
            ticket_type_id: a.ticketTypeId,
            status: 'pendiente',
          })),
          orderAccessToken: 'tok',
        }),
      })
    }
    return route.fallback()
  })
}

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop-1152', width: 1152, height: 800 },
  { name: 'desktop-1440', width: 1440, height: 900 },
]

const intersects = (a, b) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2

async function ensureMobileDrawerClosed(page) {
  const close = page.getByRole('button', { name: /cerrar menú/i })
  if (await close.isVisible().catch(() => false)) {
    await close.click()
  }
  await expect(page.locator('#plu-mobile-drawer')).toHaveCount(0)
}

async function openCheckout(page, theme, viewport) {
  // Sin motion el sticky/CTA no “baila” y Playwright no ve el botón inestable.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await setup(page, theme)
  await page.goto(`/evento/entradas?evento=${SLUG}`)
  await acceptCookies(page)
  // Hasta que llega la lista de eventos, la página muestra el checkout del
  // evento por defecto y después cambia al pedido, montando uno nuevo: lo que
  // se eligiera antes se pierde. En un runner lento eso pasaba en medio del
  // test. Se espera al evento correcto y a que la red quede quieta.
  await expect(page.getByRole('heading', { level: 1, name: 'Pitbull Classic' })).toBeVisible({
    timeout: 20_000,
  })
  await page.waitForLoadState('networkidle')
  await ensureMobileDrawerClosed(page)
  const form = page.locator('form.ticket-purchase--wizard')
  await expect(form).toBeVisible({ timeout: 20_000 })
  await form.evaluate((node) => node.scrollIntoView({ block: 'start' }))
  return form
}

async function noHorizontalOverflow(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(overflow, 'scroll horizontal').toBeLessThanOrEqual(1)
}

for (const theme of ['light', 'dark']) {
  for (const viewport of VIEWPORTS) {
    test(`compra completa sin romper el layout · ${theme} · ${viewport.name}`, async ({ page }) => {
      test.setTimeout(90_000)
      const form = await openCheckout(page, theme, viewport)
      const action = page.locator('.ticket-flow-summary__action')

      // Paso 1: sin entradas el CTA queda deshabilitado. Un click forzado sobre
      // ese botón en mobile/tablet le pegaba al menú (drawer abierto o navegación
      // a Resultados) y el test moría esperando "Sumar".
      await expect(action).toBeDisabled()
      await noHorizontalOverflow(page)

      await ensureMobileDrawerClosed(page)
      await form.getByRole('button', { name: /^Sumar Público General 1 Día/ }).click()
      await form.getByRole('button', { name: /^Sumar Entrenador/ }).click()
      await expect(action).toBeEnabled()
      await noHorizontalOverflow(page)

      // La columna del formulario nunca queda debajo del resumen (desktop).
      if (viewport.width >= 1024) {
        const main = await form.locator('.ticket-purchase__main').boundingBox()
        const summary = await page.locator('.ticket-flow-summary').boundingBox()
        expect(main.width).toBeGreaterThan(420)
        expect(main.x + main.width).toBeLessThanOrEqual(summary.x + 1)
      } else {
        // Mobile/tablet: la barra fija queda dentro del panel, no sobresale.
        const bar = await page.locator('.ticket-flow-summary').boundingBox()
        const panel = await page.locator('.tickets-page__checkout-panel').boundingBox()
        expect(bar.x).toBeGreaterThanOrEqual(panel.x - 1)
        expect(bar.x + bar.width).toBeLessThanOrEqual(panel.x + panel.width + 1)
        // El botón de ayuda no tapa la acción. Se espera a que el dock exista:
        // si todavía no apareció, no hay nada que comprobar y el test mentiría.
        // Con la barra pegada abajo: el final del formulario tiene que quedar
        // por debajo de la pantalla, o la barra vuelve a su posición natural.
        await form.evaluate((node) => {
          const rect = node.getBoundingClientRect()
          window.scrollTo({
            top: window.scrollY + rect.top + rect.height - window.innerHeight - 200,
            behavior: 'instant',
          })
        })
        const dockButton = page.locator('.help-dock__button')
        await expect(dockButton).toBeVisible({ timeout: 10_000 })
        await page.waitForTimeout(600) // termina su entrada animada
        const dock = await dockButton.boundingBox()
        const button = await action.boundingBox()
        expect(
          button.y + button.height,
          'la barra no está pegada abajo: la medición no vale',
        ).toBeGreaterThan(viewport.height - 40)
        expect(
          intersects(
            { left: dock.x, right: dock.x + dock.width, top: dock.y, bottom: dock.y + dock.height },
            {
              left: button.x,
              right: button.x + button.width,
              top: button.y,
              bottom: button.y + button.height,
            },
          ),
          'el botón de ayuda tapa "Continuar"',
        ).toBe(false)
      }

      // Paso 2 con errores: cada mensaje se lee entero y no pisa el campo siguiente.
      await action.click()
      await expect(form.locator('[name="buyer-name"]')).toBeVisible()
      await action.click()
      const errors = form.locator('.field__error')
      await expect(errors.first()).toBeVisible()
      const geometry = await page.evaluate(() => {
        const errorNodes = [...document.querySelectorAll('.ticket-purchase--wizard .field__error')]
        const labels = [...document.querySelectorAll('.ticket-purchase--wizard .field__label')]
        const rect = (el) => el.getBoundingClientRect()
        return {
          truncated: errorNodes.filter((el) => el.scrollWidth > el.clientWidth + 1).length,
          covering: errorNodes.filter((el) =>
            labels.some((label) => {
              if (label.closest('.field') === el.closest('.field')) return false
              const a = rect(el)
              const b = rect(label)
              return (
                Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
              )
            }),
          ).length,
          count: errorNodes.length,
        }
      })
      expect(geometry.count).toBeGreaterThan(0)
      expect(geometry.truncated, 'errores cortados con …').toBe(0)
      expect(geometry.covering, 'errores encima de otro label').toBe(0)
      await noHorizontalOverflow(page)

      // Paso 3 y compra por transferencia.
      await form.locator('[name="buyer-name"]').fill('Sol Compradora')
      await form.locator('[name="buyer-email"]').fill('sol@e2e.test')
      await form.locator('[name="attendee-0-fullName"]').fill('Sol Compradora')
      await form.locator('[name="attendee-0-dni"]').fill('43111001')
      await form.locator('[name="attendee-1-fullName"]').fill('Beto Entrenador')
      await form.locator('[name="attendee-1-dni"]').fill('30111222')
      await action.click()
      await expect(form.getByRole('radio', { name: /transferencia/i })).toBeVisible()
      await noHorizontalOverflow(page)
      await form.getByText('Transferencia bancaria', { exact: true }).click()
      await expect(form.getByRole('radio', { name: /transferencia/i })).toBeChecked()
      await action.click()

      // Seguimiento: el encabezado habla de la compra en curso, hay un tracker
      // con la etapa actual y lo que hay que hacer va antes que "Crear mi cuenta".
      const confirmation = page.locator('.ticket-purchase--confirmation')
      await expect(confirmation).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('#tickets-checkout-title')).toHaveText(/tu compra está en curso/i)
      await expect(page.getByText(/reservá tu lugar/i)).toHaveCount(0)
      const tracker = confirmation.getByRole('navigation', { name: /estado de tu compra/i })
      await expect(tracker).toBeVisible()
      await expect(tracker.locator('[aria-current="step"]')).toContainText(/comprobante/i)
      await noHorizontalOverflow(page)

      const order = await confirmation.evaluate((node) => {
        const index = (selector) => {
          const target = node.querySelector(selector)
          return target ? [...node.querySelectorAll('*')].indexOf(target) : Number.POSITIVE_INFINITY
        }
        return {
          transfer: index('.ticket-purchase__transfer-panel'),
          account: index('.ticket-purchase__account-link'),
        }
      })
      expect(order.transfer).toBeLessThan(order.account)

      // El tracker no se pisa a sí mismo.
      const marks = await tracker.locator('.ticket-flow-steps__step').evaluateAll((items) =>
        items.map((item) => {
          const r = item.getBoundingClientRect()
          const text = item.querySelector('.ticket-flow-steps__label')
          return {
            left: r.left,
            right: r.right,
            textRight: text.getBoundingClientRect().right,
            hidden: getComputedStyle(text).position === 'absolute',
          }
        }),
      )
      marks.forEach((item, i) => {
        if (i < marks.length - 1 && !item.hidden) {
          expect(item.textRight).toBeLessThanOrEqual(marks[i + 1].left + 1)
        }
      })
    })
  }
}
