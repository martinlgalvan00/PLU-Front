#!/usr/bin/env node
/**
 * Graba los videos del tutorial de la puerta (pestaña Tutorial de
 * CheckInAppPage) sobre la pantalla real, con personas ficticias.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6007 --no-open
 *   2. Grabar:              node scripts/record-door-tutorial.mjs
 *
 * Sale a public/tutorials/puerta/<capítulo>.webm + <capítulo>.jpg (póster).
 * Requiere ffmpeg en el PATH (arma la cámara falsa con un QR y el póster).
 *
 * Nada sale a una base: la story `Pages/CheckInAppPage/DemoPuerta` trae la
 * lista y este script simula con `page.route` los tres endpoints que la
 * puerta usa al escanear (lista offline, verificación y telemetría) y el
 * ingreso que se envía al volver la señal. Personas y códigos son los de la
 * story; si cambian allá, cambian acá.
 *
 * Opciones: --only=scan,manual  --storybook=http://localhost:6007
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import QRCode from 'qrcode'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'public', 'tutorials', 'puerta')
const SIZE = { width: 390, height: 760 }
const EVENT_SLUG = 'pitbull-classic-2026'

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)
const STORYBOOK = args.storybook ?? 'http://localhost:6007'
const ONLY = args.only ? new Set(args.only.split(',')) : null

/* ── Datos: espejo de DEMO_PEOPLE / DEMO_GATE_CODES de la story ──────────── */
const PEOPLE = [
  ['Valentina Sosa', '41203558'],
  ['Joaquín Herrera', '39876120'],
  ['Camila Benítez', '43110987'],
  ['Tomás Medina', '40555231'],
  ['Florencia Ruiz', '38992014'],
  ['Matías Castro', '42760345'],
  ['Agustina Romero', '44012876'],
  ['Facundo Molina', '37654109'],
  ['Julieta Acosta', '41877230'],
  ['Lautaro Giménez', '40321765'],
  ['Micaela Torres', '43987512'],
  ['Santiago Vera', '39123456'],
]
const GATE_CODES = [
  'K4M-7QP', 'R8T-2WX', 'H3N-9RD', 'P7C-4VB', 'M2K-8TR', 'D9F-3HX',
  'B6W-5QN', 'T4J-7MC', 'X8K-2PD', 'C3R-6VK', 'N5H-9BT', 'F7Q-4WM',
]
const TICKETS = PEOPLE.map(([name, dni], index) => ({
  id: `demo-tkt-${index + 1}`,
  name,
  dni,
  qrToken: `demo-ticket-${index + 1}`,
  ticketCode: `TCK-${String(4100 + index).padStart(8, '0')}`,
  gateCode: GATE_CODES[index],
  ticketTypeId: index % 3 === 0 ? 'type-both' : 'type-day1',
  ticketTypeName: index % 3 === 0 ? 'Ambos días' : 'Público general 1 día',
  status: index === 4 || index === 9 ? 'pendiente_pago' : index === 2 || index === 7 ? 'usada' : 'pagada',
}))

const normalize = (value) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

function findTicket(code) {
  const raw = String(code ?? '')
  const token = raw.match(/credencial=([^&]+)/)?.[1] ?? raw
  const wanted = normalize(token)
  return TICKETS.find((ticket) =>
    [ticket.qrToken, ticket.gateCode, ticket.ticketCode, ticket.dni].some(
      (value) => normalize(value) === wanted,
    ),
  )
}

function snakeTicket(ticket, status = ticket.status) {
  return {
    id: ticket.id,
    ticket_code: ticket.ticketCode,
    qr_token: ticket.qrToken,
    gate_code: ticket.gateCode,
    attendee_name: ticket.name,
    attendee_dni: ticket.dni,
    ticket_type_id: ticket.ticketTypeId,
    ticket_type_name: ticket.ticketTypeName,
    credential_label: 'Espectador',
    credential_scopes: ['general'],
    status,
    is_primary_credential: true,
    addons: [],
  }
}

const EVENT = { id: 'demo-event', slug: EVENT_SLUG, title: 'Pitbull Classic 2026' }
const json = (route, body, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockDoorApi(page) {
  await page.route('**/api/tickets/allowlist/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { ETag: '"demo-1"' },
      body: JSON.stringify({
        tickets: TICKETS.map((ticket) => ({
          qrToken: ticket.qrToken,
          ticketCode: ticket.ticketCode,
          gateCode: ticket.gateCode,
          attendeeName: ticket.name,
          attendeeDocumentLast4: ticket.dni.slice(-4),
          ticketTypeId: ticket.ticketTypeId,
          ticketTypeName: ticket.ticketTypeName,
          credentialLabel: 'Espectador',
          credentialScopes: ['general'],
          status: ticket.status,
          checkedInAt: ticket.status === 'usada' ? '2026-12-06T13:05:00.000Z' : null,
        })),
        registrations: [],
        competitorDoorWindow: null,
        serverNow: new Date().toISOString(),
      }),
    }),
  )
  await page.route('**/api/tickets/checkin/scan-events', (route) => json(route, {}))
  await page.route('**/api/tickets/checkin/preview', (route) => {
    const ticket = findTicket(JSON.parse(route.request().postData() || '{}').code)
    if (!ticket) return json(route, { error: 'not_found', message: 'Credencial no encontrada' }, 404)
    return json(route, {
      ticket: {
        ticket: snakeTicket(ticket),
        event: EVENT,
        checkIn:
          ticket.status === 'usada'
            ? { id: `ci-${ticket.id}`, scanned_at: '2026-12-06T13:05:00.000Z', gate: 'Puerta principal' }
            : null,
        bundle: null,
      },
      serverNow: new Date().toISOString(),
    })
  })
  // El ingreso que el teléfono guardó sin señal y envía al volver.
  await page.route(/\/api\/tickets\/checkin\/demo-ticket-\d+$/, (route) => {
    const token = route.request().url().split('/').pop()
    const ticket = TICKETS.find((item) => item.qrToken === token)
    return json(route, {
      ticket: snakeTicket(ticket, 'usada'),
      checkIn: { id: `ci-${token}`, scanned_at: new Date().toISOString(), gate: 'Puerta principal' },
    })
  })
}

/* ── Capa de grabación (solo en el video) ────────────────────────────────
 * Portada, foco, banda de texto y toque. La banda vive debajo de la app
 * (el body reserva su alto), así nunca tapa lo que se está explicando. */
const OVERLAY = `
  (() => {
    const BAND = 108
    const css = \`
      .app-shell { padding: 0 !important; }
      body { padding-bottom: \${BAND}px !important; }
      #tut-card { position: fixed; inset: 0; z-index: 2147483647; display: flex;
        flex-direction: column; justify-content: center; gap: 14px; padding: 0 34px 60px;
        background: #fafafa; color: #111; font-family: Poppins, system-ui, sans-serif;
        transition: opacity .35s ease; }
      #tut-card.is-off { opacity: 0; pointer-events: none; }
      #tut-card .k { font-size: 13px; font-weight: 600; color: #6b6b6b; letter-spacing: .02em; }
      #tut-card .t { font-size: 31px; line-height: 1.12; font-weight: 700; letter-spacing: -.015em; margin: 0; }
      #tut-card .s { font-size: 17px; line-height: 1.45; color: #4a4a4a; margin: 0; max-width: 26ch; }
      #tut-card .r { width: 36px; height: 3px; border-radius: 2px; background: #111; }
      #tut-band { position: fixed; left: 0; right: 0; bottom: 0; height: \${BAND}px; z-index: 2147483646;
        display: flex; flex-direction: column; justify-content: center; gap: 10px; padding: 0 22px;
        background: #fff; border-top: 1px solid #e7e7e7; color: #111;
        font-family: Poppins, system-ui, sans-serif; pointer-events: none; }
      #tut-band .dots { display: flex; gap: 5px; }
      #tut-band .dots i { width: 18px; height: 3px; border-radius: 2px; background: #e2e2e2;
        transition: background .3s ease; }
      #tut-band .dots i.on { background: #111; }
      #tut-band p { margin: 0; font-size: 17px; line-height: 1.35; font-weight: 600;
        transition: opacity .22s ease, transform .22s ease; }
      #tut-band p.is-out { opacity: 0; transform: translateY(4px); }
      #tut-spot { position: fixed; z-index: 2147483640; pointer-events: none; border-radius: 14px;
        box-shadow: 0 0 0 200vmax rgba(17,17,17,.46); opacity: 0;
        transition: opacity .3s ease, left .4s cubic-bezier(.2,.8,.2,1), top .4s cubic-bezier(.2,.8,.2,1),
          width .4s cubic-bezier(.2,.8,.2,1), height .4s cubic-bezier(.2,.8,.2,1); }
      #tut-spot.is-on { opacity: 1; }
      #tut-dot { position: fixed; z-index: 2147483645; width: 22px; height: 22px; margin: -11px 0 0 -11px;
        border-radius: 50%; pointer-events: none; background: rgba(17,17,17,.32);
        border: 2px solid rgba(255,255,255,.95); opacity: 0; transition: opacity .2s ease, transform .12s ease; }
      #tut-dot.is-on { opacity: 1; }
      #tut-dot.is-down { transform: scale(.8); }
      .tut-ring { position: fixed; z-index: 2147483645; width: 46px; height: 46px; margin: -23px 0 0 -23px;
        border-radius: 50%; border: 2px solid #111; pointer-events: none; }
    \`
    let spotEl = null, hideDot = 0
    const $ = (id) => document.getElementById(id)
    const mount = () => {
      if ($('tut-band')) return
      const style = document.createElement('style'); style.textContent = css
      document.head.append(style)
      const card = document.createElement('div'); card.id = 'tut-card'
      const band = document.createElement('div'); band.id = 'tut-band'
      band.innerHTML = '<div class="dots"></div><p></p>'; band.style.visibility = 'hidden'
      const spot = document.createElement('div'); spot.id = 'tut-spot'
      const dot = document.createElement('div'); dot.id = 'tut-dot'
      document.body.append(spot, dot, band, card)
      addEventListener('mousemove', (e) => {
        dot.style.left = e.clientX + 'px'; dot.style.top = e.clientY + 'px'
        dot.classList.add('is-on'); clearTimeout(hideDot)
        hideDot = setTimeout(() => dot.classList.remove('is-on'), 900)
      }, true)
      addEventListener('mousedown', (e) => {
        dot.classList.add('is-down')
        const ring = document.createElement('div'); ring.className = 'tut-ring'
        ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px'
        document.body.append(ring)
        ring.animate([{ transform: 'scale(.5)', opacity: .7 }, { transform: 'scale(1.5)', opacity: 0 }],
          { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' }).finished.then(() => ring.remove())
      }, true)
      addEventListener('mouseup', () => dot.classList.remove('is-down'), true)
      const follow = () => {
        if (spotEl && spotEl.isConnected) {
          const r = spotEl.getBoundingClientRect(), pad = 6
          Object.assign(spot.style, { left: r.left - pad + 'px', top: r.top - pad + 'px',
            width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' })
          spot.classList.add('is-on')
        } else spot.classList.remove('is-on')
        requestAnimationFrame(follow)
      }
      follow()
    }
    if (document.body) mount(); else addEventListener('DOMContentLoaded', mount)
    window.__tut = {
      card({ kicker, title, text, rule }) {
        mount()
        $('tut-card').innerHTML = (kicker ? '<span class="k"></span>' : '') + (rule ? '<span class="r"></span>' : '')
          + '<h1 class="t"></h1>' + (text ? '<p class="s"></p>' : '')
        if (kicker) $('tut-card').querySelector('.k').textContent = kicker
        $('tut-card').querySelector('.t').textContent = title
        if (text) $('tut-card').querySelector('.s').textContent = text
        $('tut-card').classList.remove('is-off')
      },
      hideCard() { $('tut-card').classList.add('is-off') },
      caption(step, total, text) {
        mount()
        const band = $('tut-band'), p = band.querySelector('p')
        band.style.visibility = 'visible'
        band.querySelector('.dots').innerHTML = Array.from({ length: total }, (_, i) => '<i class="' + (i < step ? 'on' : '') + '"></i>').join('')
        p.classList.add('is-out')
        setTimeout(() => { p.textContent = text; p.classList.remove('is-out') }, 180)
      },
      focus(el) {
        spotEl = el || null
        if (!el) return
        const r = el.getBoundingClientRect()
        const visible = innerHeight - BAND
        const delta = r.top + r.height / 2 - visible / 2
        if (r.top < 8 || r.bottom > visible - 8) scrollBy({ top: delta, behavior: 'smooth' })
      },
    }
  })()
`

const pause = (page, ms) => page.waitForTimeout(ms)
// Tiempo de lectura: ~240 ms por palabra, entre 1,5 y 3,2 s.
const readTime = (text) => Math.min(3200, Math.max(1500, 900 + text.split(/\s+/).length * 240))

async function focus(page, locator) {
  if (!locator) return page.evaluate(() => window.__tut.focus(null))
  await locator.waitFor({ state: 'visible', timeout: 20_000 })
  // Los chips viven en un carril horizontal: traerlos a la vista antes del foco.
  await locator.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'center' }))
  await locator.evaluate((el) => window.__tut.focus(el))
  await pause(page, 450)
}

/** Un paso: la frase y el foco a la vez, y tiempo para leerla. */
async function step(page, chapter, n, text, locator, { hold } = {}) {
  await page.evaluate(([s, t, x]) => window.__tut.caption(s, t, x), [n, chapter.steps, text])
  await focus(page, locator)
  await pause(page, hold ?? readTime(text))
}

async function card(page, content, hold) {
  await page.evaluate((c) => window.__tut.card(c), content)
  await pause(page, hold)
}

async function tap(page, locator, { after = 700 } = {}) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Elemento sin caja para tocar')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 20 })
  await pause(page, 260)
  await page.mouse.down()
  await pause(page, 110)
  await page.mouse.up()
  await pause(page, after)
}

async function type(page, locator, text) {
  await tap(page, locator, { after: 250 })
  await locator.pressSequentially(text, { delay: 110 })
  await pause(page, 400)
}

async function openDoor(page, chapter, index, startCapture) {
  // La portada tapa la carga de Storybook: el video arranca limpio.
  await page.goto(
    `${STORYBOOK}/iframe.html?viewMode=story&id=pages-checkinapppage--demo-puerta&globals=theme:light`,
  )
  await page.evaluate(
    (c) => window.__tut.card(c),
    { kicker: `${index} de ${CHAPTER_COUNT}`, title: chapter.title, text: chapter.summary },
  )
  await startCapture()
  await page.waitForSelector('.checkin-app__top', { timeout: 60_000 })
  // La lista guardada en el teléfono, como queda antes de abrir la puerta.
  const save = page.getByRole('button', { name: /guardar lista sin conexión/i })
  // Puede guardarse sola y desaparecer a mitad del clic; la portada tapa el botón.
  if (await save.isVisible().catch(() => false)) await save.dispatchEvent('click').catch(() => {})
  await page.waitForSelector('.door-sync-line', { timeout: 15_000 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await pause(page, 2600)
}

const result = (page) => page.locator('.admin-checkin-result')
const admitButton = (page) => result(page).getByRole('button', { name: /registrar ingreso/i })
const closeResult = async (page) => {
  const close = result(page).getByRole('button', { name: /^cerrar$/i })
  if (await close.isVisible().catch(() => false)) await tap(page, close)
}

/* ── Capítulos: una idea por paso, el foco en un solo lugar ──────────────── */
const CHAPTERS = {
  scan: {
    title: 'Escanear un QR',
    summary: 'El color del resultado dice si la persona entra.',
    rule: 'Verde entra. Ámbar o rojo, no.',
    steps: 4,
    // La cámara falsa muestra el QR de Valentina Sosa a los ~6 s de abrirse.
    async run(page) {
      await step(page, this, 1, 'Apuntá la cámara al QR.', page.locator('.admin-checkin-scanner__viewport-wrap'), { hold: 400 })
      await page.waitForSelector('.admin-checkin-result', { timeout: 20_000 })
      await step(page, this, 2, 'Verde: puede entrar.', result(page).locator('.admin-checkin-result__header'))
      await step(page, this, 3, 'Cotejá nombre y DNI con el documento.', result(page).locator('.admin-checkin-result__identity'))
      await step(page, this, 4, 'Tocá Registrar ingreso.', admitButton(page), { hold: 1500 })
      await tap(page, admitButton(page), { after: 700 })
      await step(page, this, 4, 'Listo. Ya podés escanear al siguiente.', result(page).locator('.admin-checkin-result__header'), { hold: 2600 })
    },
  },

  manual: {
    title: 'Cuando el QR no se lee',
    summary: 'Con el código de la entrada o el DNI se valida igual.',
    rule: 'Código, compra o DNI: misma validación que el QR.',
    steps: 5,
    async run(page) {
      const codeTab = page.getByRole('tab', { name: /código|manual/i })
      const input = page.locator('#admin-checkin-manual')
      const verify = page.getByRole('button', { name: /^verificar$/i })
      await step(page, this, 1, 'Tocá Código.', codeTab, { hold: 1400 })
      await tap(page, codeTab, { after: 400 })
      await step(page, this, 2, 'Escribí el código de puerta y tocá Verificar.', input)
      await type(page, input, 'B6W5QN')
      await tap(page, verify, { after: 800 })
      await step(page, this, 3, 'Verde: registrá el ingreso.', admitButton(page), { hold: 1600 })
      await tap(page, admitButton(page), { after: 500 })
      await step(page, this, 3, 'Listo: ingresó.', result(page).locator('.admin-checkin-result__header'), { hold: 1800 })
      await focus(page, null)
      await closeResult(page)
      await step(page, this, 4, 'Sin código, sirve el DNI.', input, { hold: 1600 })
      await type(page, input, '38992014')
      await tap(page, verify, { after: 800 })
      await step(page, this, 5, 'Ámbar: falta el pago. No entra.', result(page).locator('.admin-checkin-result__header'), { hold: 3000 })
    },
  },

  list: {
    title: 'Buscar en la lista',
    summary: 'Para dudas, reclamos o cuando no hay QR a mano.',
    rule: 'La lista valida lo mismo que el escáner.',
    steps: 4,
    async run(page) {
      const dayTab = page.locator('.checkin-app__tab', { hasText: /Día 1/ })
      const search = page.locator('.checkin-app__search input')
      await step(page, this, 1, 'Abrí el día de hoy.', dayTab, { hold: 1400 })
      await tap(page, dayTab, { after: 700 })
      await step(page, this, 2, 'Buscá por nombre, DNI o código.', search)
      await type(page, search, 'Tomás')
      const rowAdmit = page.locator('.checkin-app__list').getByRole('button', { name: /registrar ingreso/i }).first()
      await step(page, this, 3, 'Registrá el ingreso desde la fila.', rowAdmit, { hold: 1700 })
      await tap(page, rowAdmit, { after: 1400 })
      await focus(page, null)
      await closeResult(page)
      await search.fill('')
      const unpaid = page.locator('.checkin-app__filters').getByRole('button', { name: /sin habilitar/i })
      await step(page, this, 4, 'Filtrá a quién le falta algo.', unpaid, { hold: 1600 })
      await tap(page, unpaid, { after: 800 })
      const firstCard = page.locator('.checkin-app__list .data-table-cards > *').first()
      if (!(await firstCard.textContent()).includes('Sin pagar')) {
        throw new Error('El filtro "Sin habilitar" no se aplicó: el cierre mostraría a alguien pago')
      }
      await step(page, this, 4, 'Sin pagar: no entra hasta que se acredite.', firstCard, { hold: 3000 })
    },
  },

  offline: {
    title: 'Trabajar sin señal',
    summary: 'La lista guardada en el teléfono sigue validando.',
    rule: 'Sin señal se sigue. No cierres con ingresos pendientes.',
    steps: 5,
    async run(page, context) {
      await step(page, this, 1, 'La lista ya está guardada en el teléfono.', page.locator('.door-sync-line'))
      await context.setOffline(true)
      await page.evaluate(() => window.dispatchEvent(new Event('offline')))
      await pause(page, 500)
      await step(page, this, 2, 'Se corta la señal: aparece este aviso.', page.locator('.admin-offline-sync-status'))
      const codeTab = page.getByRole('tab', { name: /código|manual/i })
      const input = page.locator('#admin-checkin-manual')
      await focus(page, null)
      await tap(page, codeTab, { after: 400 })
      await step(page, this, 3, 'La puerta valida igual, con la lista guardada.', input, { hold: 1600 })
      await type(page, input, 'X8K2PD')
      await tap(page, page.getByRole('button', { name: /^verificar$/i }), { after: 800 })
      await step(page, this, 3, 'Registrá el ingreso.', admitButton(page), { hold: 1500 })
      await tap(page, admitButton(page), { after: 900 })
      await focus(page, null)
      await closeResult(page)
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }))
      await pause(page, 400)
      await step(page, this, 4, 'Queda pendiente en el teléfono.', page.locator('.admin-offline-sync-status__pending'), { hold: 2400 })
      await context.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await step(page, this, 5, 'Al volver la señal, se envía solo.', page.locator('.door-sync-line'), { hold: 2800 })
    },
  },
}
const CHAPTER_COUNT = Object.keys(CHAPTERS).length

/* ── Cámara falsa: fondo neutro y el QR de la primera entrada a los 6 s ──── */
async function buildFakeCamera(dir) {
  const qr = path.join(dir, 'qr.png')
  await QRCode.toFile(
    qr,
    `${'https://www.pluarg.com.ar'}/?credencial=${TICKETS[0].qrToken}&tipo=ticket&evento=${EVENT_SLUG}`,
    { margin: 2, width: 260, color: { dark: '#111111', light: '#ffffff' } },
  )
  const withQr = path.join(dir, 'camera-qr.y4m')
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x2b2e33:s=480x480:d=40:r=15',
    '-i', qr,
    '-filter_complex', "[0][1]overlay=(W-w)/2:(H-h)/2:enable='gte(t,6)'",
    '-pix_fmt', 'yuv420p', withQr,
  ])
  // Los demás capítulos no escanean con la cámara: sin QR en cuadro.
  const empty = path.join(dir, 'camera-empty.y4m')
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x2b2e33:s=480x480:d=4:r=15',
    '-pix_fmt', 'yuv420p', empty,
  ])
  return { withQr, empty }
}

/* ── Grabación ───────────────────────────────────────────────────────────
 * recordVideo de Playwright graba a 1x (a 2x deja la imagen en un rincón del
 * lienzo), así que se capturan los cuadros del navegador con el screencast de
 * CDP a 2x y ffmpeg arma el video con la duración real de cada cuadro. */
const SCALE = 2
const FPS = 30

async function startScreencast(page) {
  const cdp = await page.context().newCDPSession(page)
  const frames = []
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    // `at` es el reloj de Chrome (sirve entre cuadros); `receivedAt`, el de
    // Node, para medir el último contra el final de la grabación.
    frames.push({ data, at: metadata.timestamp, receivedAt: Date.now() / 1000 })
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', {
    format: 'jpeg', quality: 92,
    maxWidth: SIZE.width * SCALE, maxHeight: SIZE.height * SCALE,
  })
  return async () => {
    await cdp.send('Page.stopScreencast').catch(() => {})
    return { frames, endedAt: Date.now() / 1000 }
  }
}

/** Arma un video a FPS constantes: en cada instante, el cuadro que estaba en pantalla. */
function encode({ frames, endedAt }, webm) {
  const start = frames[0].at
  const total = frames.at(-1).at - start + (endedAt - frames.at(-1).receivedAt)
  const decoded = new Map()
  const jpeg = (index) => {
    if (!decoded.has(index)) decoded.set(index, Buffer.from(frames[index].data, 'base64'))
    return decoded.get(index)
  }
  const sequence = []
  let index = 0
  for (let n = 0; n / FPS < total; n += 1) {
    while (index + 1 < frames.length && frames[index + 1].at - start <= n / FPS) index += 1
    sequence.push(jpeg(index))
  }
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', `scale=${SIZE.width * SCALE}:${SIZE.height * SCALE}:flags=lanczos,format=yuv420p`,
    '-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0', '-row-mt', '1',
    '-deadline', 'good', '-cpu-used', '2', '-an', webm,
  ], { input: Buffer.concat(sequence), maxBuffer: 1024 * 1024 * 1024 })
}

async function record(name, chapter, index, camera) {
  const browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${name === 'scan' ? camera.withQr : camera.empty}`,
    ],
  })
  const context = await browser.newContext({
    viewport: SIZE,
    deviceScaleFactor: SCALE,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    permissions: ['camera'],
    colorScheme: 'light',
    hasTouch: false,
  })
  await context.addInitScript(OVERLAY)
  let capture
  let posterAt = 0
  try {
    const page = await context.newPage()
    await mockDoorApi(page)
    let stop = null
    let startedAt = 0
    await openDoor(page, chapter, index, async () => {
      stop = await startScreencast(page)
      startedAt = Date.now()
    })
    // Póster: la portada del capítulo, con su título.
    posterAt = Math.max(0, (Date.now() - startedAt) / 1000 - 0.6)
    await page.evaluate(() => window.__tut.hideCard())
    await pause(page, 500)
    await chapter.run(page, context)
    await focus(page, null)
    await card(page, { kicker: 'Para recordar', title: chapter.rule, rule: true }, 3400)
    capture = await stop()
  } finally {
    // Siempre cerrar: un Chromium vivo deja tomados los archivos de la cámara.
    await browser.close()
  }
  const webm = path.join(OUT_DIR, `${name}.webm`)
  encode(capture, webm)
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-ss', posterAt.toFixed(2), '-i', webm,
    '-frames:v', '1', '-q:v', '3', path.join(OUT_DIR, `${name}.jpg`),
  ])
  console.log(`✓ ${name}: public/tutorials/puerta/${name}.webm (${capture.frames.length} cuadros)`)
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const workDir = mkdtempSync(path.join(tmpdir(), 'door-tutorial-'))
  try {
    const camera = await buildFakeCamera(workDir)
    const names = Object.keys(CHAPTERS)
    for (const [index, name] of names.entries()) {
      if (ONLY && !ONLY.has(name)) continue
      await record(name, CHAPTERS[name], index + 1, camera)
    }
  } finally {
    // Que la limpieza nunca tape el error real del capítulo.
    try {
      rmSync(workDir, { recursive: true, force: true })
    } catch {
      console.warn(`No se pudo borrar ${workDir}`)
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
