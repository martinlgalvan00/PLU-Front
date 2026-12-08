#!/usr/bin/env node
/**
 * Graba los videos del tutorial de la puerta (pestaña Tutorial de
 * CheckInAppPage) sobre la pantalla real, con personas ficticias.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6007 --no-open
 *   2. Grabar:              node scripts/record-door-tutorial.mjs
 *
 * Sale a public/tutorials/puerta/<capítulo>.webm + .mp4 (H.264, para iPhone) + <capítulo>.jpg (póster).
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
import {
  OVERLAY,
  SCALE,
  card,
  encode,
  focus,
  pause,
  startScreencast,
  step,
  tap,
  type,
} from './lib/tutorialRecorder.mjs'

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
    summary: 'La puerta sigue andando con la lista guardada y envía cada ingreso cuando vuelve la señal.',
    rule: 'Sin señal se sigue. No salgas hasta que se envíe todo.',
    steps: 5,
    async run(page, context) {
      const chip = page.locator('.door-pending-sync__chip')
      const header = page.locator('.checkin-app__top')
      await step(page, this, 1, 'La lista ya está guardada en el teléfono: dice la hora.', page.locator('.door-sync-line'))
      await context.setOffline(true)
      await page.evaluate(() => window.dispatchEvent(new Event('offline')))
      await pause(page, 500)
      await step(page, this, 2, 'Se corta la señal: arriba a la derecha aparece Sin conexión.', chip, { hold: 2600 })
      const codeTab = page.getByRole('tab', { name: /código|manual/i })
      const input = page.locator('#admin-checkin-manual')
      await focus(page, null)
      await tap(page, codeTab, { after: 400 })
      await step(page, this, 3, 'Seguí escaneando: la puerta valida con la lista guardada.', input, { hold: 1600 })
      await type(page, input, 'X8K2PD')
      await tap(page, page.getByRole('button', { name: /^verificar$/i }), { after: 800 })
      await step(page, this, 3, 'Registrá el ingreso.', admitButton(page), { hold: 1500 })
      await tap(page, admitButton(page), { after: 900 })
      await focus(page, null)
      await closeResult(page)
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }))
      await pause(page, 400)
      await step(page, this, 4, 'Queda en el teléfono: el número de arriba cuenta cuántos faltan.', chip, { hold: 2400 })
      await tap(page, chip, { after: 500 })
      await step(page, this, 4, 'Tocalo para ver quiénes son.', page.locator('.door-pending-sync__panel'), { hold: 3000 })
      await tap(page, page.getByRole('button', { name: /cerrar lista/i }), { after: 400 })
      await context.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await step(page, this, 5, 'Vuelve la señal: se envían solos.', header, { hold: 600 })
      await page.locator('.door-pending-sync').waitFor({ state: 'detached', timeout: 40_000 })
      await step(page, this, 5, 'El número desapareció: todo enviado. Recién ahí podés salir.', header, { hold: 3000 })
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
      stop = await startScreencast(page, SIZE)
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
  encode(capture, webm, SIZE)
  // El mismo capítulo en H.264: el iPhone no reproduce WebM.
  encode(capture, path.join(OUT_DIR, `${name}.mp4`), SIZE, { codec: 'h264', crf: 24 })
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
