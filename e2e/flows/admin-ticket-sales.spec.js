import { expect, test } from '@playwright/test'
import { acceptCookies, mockApi } from './mock-api.js'
import { getDefaultPermissionsForRole } from '../../src/lib/permissions.js'

/**
 * Panel de ventas de entradas (admin), en el shell real y con la API simulada.
 * Cubre lo que la auditoría de diciembre encontró roto en el render:
 *  - el encabezado de Cobros contaba siempre la cola de atletas;
 *  - en mobile el encabezado de Cobros quedaba fijo (~205px) y tapaba los chips
 *    de estado de la cola;
 *  - las acciones del evento (Ocultar del sitio, Cambiar fecha) quedaban fuera
 *    de vista en una fila con scroll horizontal sin barra.
 */

const SLUG = 'pitbull-classic-e2e'

const ADMIN = {
  id: 'admin-1',
  email: 'admin@plu.test',
  name: 'Admin Prueba',
  role: 'admin_maximal',
  roleKey: 'admin_maximal',
  roleLabel: null,
  permissions: getDefaultPermissionsForRole('admin_maximal'),
  status: 'active',
  mustChangePassword: false,
  eventId: null,
  eventSlug: null,
  scope: 'global',
  eventScoped: false,
}

const event = {
  id: 'evt-pitbull',
  slug: SLUG,
  title: 'Pitbull Classic',
  venue: 'La Troupé',
  location: 'Banfield',
  starts_at: '2026-12-11T15:00:00Z',
  ends_at: '2026-12-12T23:00:00Z',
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
    { id: 'day-1', day_index: 0, label: 'Día 1', date: '2026-12-11' },
    { id: 'day-2', day_index: 1, label: 'Día 2', date: '2026-12-12' },
  ],
  ticketTypes: [
    {
      id: 'tt-general',
      name: 'Público General 1 Día',
      price: 17000,
      sort_order: 1,
      active: true,
      ticketTypeDays: [{ event_day_id: 'day-1' }, { event_day_id: 'day-2' }],
      credentials: [
        { id: 'c1', label: 'Entrada general', zone_scopes: ['gate_tickets'], sort_order: 0 },
      ],
    },
    {
      id: 'tt-coach',
      name: 'Entrenador',
      price: 25000,
      sort_order: 2,
      active: true,
      ticketTypeDays: [{ event_day_id: 'day-1' }],
      credentials: [{ id: 'c2', label: 'General', zone_scopes: ['gate_tickets'], sort_order: 0 }],
    },
  ],
}

const row = (i, o = {}) => {
  const { order: orderOverride = {}, ...rest } = o
  const types = [
    {
      name: i % 2 ? 'Público General 1 Día' : 'Entrenador',
      days: ['Día 1', 'Día 2'],
      pickOne: i % 2 === 1,
      chosenDays: [],
      entered: false,
    },
  ]
  return {
    order: {
      id: `ord-${i}`,
      reference: `TORD-A${1000 + i}`,
      status: 'pendiente',
      provider: 'manual',
      manual_payment_channel: null,
      amount: 17000 * (1 + (i % 3)),
      currency: 'ARS',
      buyer_name: `Comprador ${i}`,
      buyer_email: `c${i}@mail.com`,
      created_at: new Date(Date.now() - i * 3.6e6).toISOString(),
      payment_proof_path: i % 2 ? 'p.png' : null,
      payment_proof_uploaded_at: i % 2 ? new Date().toISOString() : null,
      ...orderOverride,
    },
    event: { slug: SLUG, title: 'Pitbull Classic' },
    ticketCount: 1 + (i % 3),
    attendees: [{ name: `Asistente ${i}`, dni: `3011${1000 + i}`, ticketTypes: types }],
    ticketTypes: types,
    ...rest,
  }
}
const ORDERS = [
  row(1),
  row(2),
  row(3, { order: { status: 'aprobado', provider: 'mercado_pago' } }),
  row(4, {
    order: { status: 'aprobado', provider: 'manual', manual_payment_channel: 'cash_pitbull' },
  }),
  row(5, { order: { status: 'rechazado' } }),
  row(6, { order: { status: 'cancelado' } }),
]

const SUMMARY = {
  event: { slug: SLUG, title: 'Pitbull Classic' },
  capacity: {
    byType: [
      {
        ticketTypeId: 'tt-general',
        name: 'Público General 1 Día',
        quota: 300,
        sold: 214,
        reserved: 228,
        pending: 14,
      },
      {
        ticketTypeId: 'tt-coach',
        name: 'Entrenador',
        quota: 40,
        sold: 36,
        reserved: 38,
        pending: 2,
      },
    ],
    totals: { sold: 250, reserved: 266, pending: 16, eventLimit: 340, remaining: 74 },
  },
  revenue: {
    byCurrency: [{ currency: 'ARS', amount: 4_500_000, orders: 240 }],
    byChannel: [
      { key: 'mercado_pago', currency: 'ARS', amount: 3_000_000, orders: 170 },
      { key: 'bank_transfer', currency: 'ARS', amount: 1_100_000, orders: 52 },
      { key: 'cash_pitbull', currency: 'ARS', amount: 400_000, orders: 18 },
    ],
  },
  daily: Array.from({ length: 30 }, (_, i) => ({
    date: new Date(2026, 10, i + 1).toISOString().slice(0, 10),
    count: Math.max(0, Math.round(12 + 10 * Math.sin(i / 3))),
  })),
  rangeDays: 30,
}
const TICKETS = [1, 2, 3, 4, 5].map((i) => ({
  ticket: {
    id: `tk-${i}`,
    ticket_code: `TCK-0000000${i}`,
    order_id: `ord-${i}`,
    event_id: 'evt-pitbull',
    attendee_name: `Asistente ${i}`,
    attendee_dni: `3011${1000 + i}`,
    ticket_type_id: i % 2 ? 'tt-general' : 'tt-coach',
    ticket_type_name: i % 2 ? 'Público General 1 Día' : 'Entrenador',
    credential_label: 'General',
    unit_price: 17000,
    status: i === 2 ? 'pendiente_pago' : 'pagada',
    created_at: new Date().toISOString(),
  },
  checkIn: i === 1 ? { scanned_at: '2026-12-11T15:40:00.000Z', gate: 'puerta' } : null,
  order: {
    id: `ord-${i}`,
    reference: `TORD-A${1000 + i}`,
    status: i === 2 ? 'pendiente' : 'aprobado',
    provider: i % 2 ? 'mercado_pago' : 'manual',
    manual_payment_channel: i % 2 ? null : 'bank_transfer',
    buyer_name: `Comprador ${i}`,
    buyer_email: `c${i}@mail.com`,
    amount: 17000,
    currency: 'ARS',
  },
}))

async function setup(page, theme, unhandled) {
  await page.addInitScript((t) => {
    localStorage.setItem('plu-arg-theme', t)
    localStorage.setItem('plu-tour-mode', 'off')
    localStorage.setItem('plu-admin-sidebar-mode', 'expanded')
  }, theme)
  await mockApi(page, { events: [event] })
  const json = (route, body, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname
    const m = req.method()
    if (m === 'POST' && p === '/api/auth/login')
      return json(route, { user: ADMIN, supabaseAuth: null })
    if (m === 'GET' && p === '/api/tickets/orders') {
      return json(route, {
        orders: ORDERS,
        counts: { pending: 2, heldProof: 1, aprobado: 2, rechazado: 1, cancelado: 1, all: 6 },
      })
    }
    if (m === 'GET' && p === '/api/tickets/orders/pending-manual')
      return json(route, { orders: ORDERS.slice(0, 2) })
    if (m === 'GET' && p === '/api/athletes/admin')
      return json(route, {
        athletes: [],
        memberships: [],
        registrations: [],
        payments: [],
        paymentOrders: [],
      })
    if (m === 'GET' && p === '/api/events') return json(route, { events: [event] })
    if (m === 'GET' && p === '/api/admin-queue') return json(route, { items: [] })
    if (m === 'GET' && p === '/api/users') return json(route, { users: [] })
    if (m === 'GET' && p === '/api/access-control/roles') return json(route, { roles: [] })
    if (m === 'POST' && p.startsWith('/api/analytics')) return json(route, { ok: true })
    if (m === 'GET' && p.startsWith('/api/tickets/sales-summary/')) return json(route, SUMMARY)
    if (m === 'GET' && p === '/api/athletes/admin/payment-orders')
      return json(route, { orders: [], counts: { pending: 0, all: 0 } })
    if (m === 'GET' && p === '/api/payment-proofs/summary')
      return json(route, { held: 0, total: 0 })
    if (m === 'GET' && p === '/api/tickets') return json(route, { tickets: TICKETS })
    unhandled.add(`${m} ${p}`)
    return route.fallback()
  })
}

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 1024, height: 768 },
  { name: 'mobile', width: 390, height: 844 },
]

async function enterAdmin(page) {
  await page.goto('/acceder')
  await acceptCookies(page)
  await page.locator('input[name="email"]').fill('admin@plu.test')
  await page.locator('input[name="password"]').fill('x-Pass-2026!')
  await page.getByRole('button', { name: /^Ingresar$/i }).click()
  await page.locator('.admin-shell').waitFor({ timeout: 20_000 })
}

/** En mobile el menú es un drawer; en desktop, la barra lateral. */
async function goToSection(page, name) {
  const label = new RegExp(`^${name}`)
  if ((page.viewportSize()?.width ?? 0) < 900) {
    await page
      .getByRole('button', { name: /panel lateral/i })
      .first()
      .click()
    await page
      .locator('.ant-menu-item')
      .filter({ hasText: label })
      .filter({ visible: true })
      .first()
      .click()
  } else {
    await page
      .getByRole('link', { name: label })
      .or(page.getByRole('button', { name: label }))
      .filter({ visible: true })
      .first()
      .click()
  }
}

const horizontalOverflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

async function openCobrosEntradas(page) {
  // Las vistas de Cobros son un submenú de la barra (no pestañas). En mobile el
  // menú es un drawer: hay que abrirlo y expandir "Cobros" antes de elegir la vista.
  if ((page.viewportSize()?.width ?? 0) < 900) {
    await page
      .getByRole('button', { name: /panel lateral/i })
      .first()
      .click()
  }
  // Por el rótulo exacto, no por todo el texto del ítem: «Entradas» puede
  // llevar al lado el contador de fotos por validar (como en admin-helpers).
  const entradas = page
    .locator('.ant-menu-item')
    .filter({ has: page.getByText('Entradas', { exact: true }) })
    .filter({ visible: true })
    .first()
  if (!(await entradas.isVisible())) {
    await page
      .locator('.ant-menu-submenu-title')
      .filter({ hasText: /^Cobros/ })
      .filter({ visible: true })
      .first()
      .click()
  }
  await entradas.click()
  await expect(page.locator('.admin-orders-block--tickets').first()).toBeVisible()
}

async function openEventSale(page) {
  await goToSection(page, 'Eventos')
  await page.getByText('Pitbull Classic').first().click()
  await page.getByRole('tab', { name: /^Venta/ }).click()
  await expect(page.locator('.admin-event-bar')).toBeVisible()
}

for (const theme of ['light', 'dark']) {
  for (const vp of VIEWPORTS) {
    test.describe(`Admin · ventas de entradas · ${theme} · ${vp.name}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await setup(page, theme, new Set())
        await enterAdmin(page)
      })

      test('Cobros / Entradas no desborda horizontalmente', async ({ page }) => {
        await openCobrosEntradas(page)
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)
      })

      test('la venta del evento no desborda y sus acciones se ven completas', async ({ page }) => {
        await openEventSale(page)
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)

        const hidden = await page.evaluate(() => {
          const bar = document.querySelector('.admin-event-bar')
          let clipRight = window.innerWidth
          for (let node = bar.parentElement; node; node = node.parentElement) {
            if (getComputedStyle(node).overflowX !== 'visible') {
              clipRight = Math.min(clipRight, node.getBoundingClientRect().right)
            }
          }
          clipRight = Math.min(clipRight, bar.getBoundingClientRect().right)
          return [...bar.querySelectorAll('button')]
            .map((button) => ({
              name: button.textContent.trim(),
              overshoot: Math.round(button.getBoundingClientRect().right - clipRight),
            }))
            .filter((button) => button.overshoot > 1)
        })
        expect(hidden, 'acciones del evento fuera de vista').toEqual([])
      })
    })
  }
}

test.describe('Admin · Cobros · encabezado y cola de entradas', () => {
  test('el encabezado cuenta las entradas por validar de la cola activa', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await setup(page, 'light', new Set())
    await enterAdmin(page)
    await openCobrosEntradas(page)

    const pulse = page.locator('.admin-payments-ops-pulse')
    // Dos órdenes abiertas, una sola con comprobante ($ 34.000): sólo esa es trabajo de Finanzas.
    await expect(pulse.locator('.admin-payments-ops-pulse__value').first()).toHaveText('1')
    await expect(pulse).toContainText('34.000')
  })

  test('en mobile el encabezado no queda fijo y no tapa los chips de estado', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await setup(page, 'light', new Set())
    await enterAdmin(page)
    await openCobrosEntradas(page)

    const chrome = page.locator('.admin-payments-ops-chrome')
    await expect(chrome).toHaveCSS('position', 'relative')

    const chip = page.getByRole('button', { name: /^Aprobadas/ }).first()
    await chip.scrollIntoViewIfNeeded()
    const covered = await chip.evaluate((node) => {
      const box = node.getBoundingClientRect()
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return !(top === node || node.contains(top))
    })
    expect(covered, 'otro elemento tapa el chip "Aprobadas"').toBe(false)
  })
})

test.describe('Admin · evento · espacio de trabajo en mobile', () => {
  test('el contenido de la venta no queda en una ventana de scroll diminuta', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await setup(page, 'light', new Set())
    await enterAdmin(page)
    await openEventSale(page)
    await page
      .getByRole('tab', { name: /^Entradas/ })
      .first()
      .click()
    const save = page
      .getByRole('button', { name: /^Guardar/ })
      .filter({ visible: true })
      .first()
    await expect(save).toBeVisible()

    // Antes: la cabecera (~480px entre identidad y pestañas) quedaba fija y el
    // formulario scrolleaba en una ventana de ~300px de 844 (el 37%).
    const scrollport = await save.evaluate((node) => {
      for (let a = node.parentElement; a; a = a.parentElement) {
        const overflow = getComputedStyle(a).overflowY
        if ((overflow === 'auto' || overflow === 'scroll') && a.scrollHeight > a.clientHeight) {
          return { height: a.clientHeight, viewport: window.innerHeight }
        }
      }
      return null
    })
    expect(scrollport, 'ningún contenedor scrollea el formulario').not.toBeNull()
    expect(scrollport.height / scrollport.viewport).toBeGreaterThan(0.7)

    // Y se llega hasta el final: scrollear a fondo deja el borde inferior del
    // formulario dentro de la pantalla (si el contenedor recortara, quedaría
    // cientos de px más abajo, inalcanzable).
    const reachesEnd = await save.evaluate(async (node) => {
      const scrollers = []
      for (let a = node.parentElement; a; a = a.parentElement) {
        const overflow = getComputedStyle(a).overflowY
        if (overflow === 'auto' || overflow === 'scroll') scrollers.push(a)
      }
      scrollers.forEach((el) => {
        el.scrollTop = el.scrollHeight
      })
      await new Promise((resolve) => setTimeout(resolve, 300))
      const form = document.querySelector('.admin-event-form--editor')
      return {
        bottom: Math.round(form.getBoundingClientRect().bottom),
        viewport: window.innerHeight,
      }
    })
    expect(reachesEnd.bottom).toBeLessThanOrEqual(reachesEnd.viewport + 2)
  })
})
