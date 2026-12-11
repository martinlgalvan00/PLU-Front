#!/usr/bin/env node
/**
 * Captura las pantallas reales del reel "Flujo de la entrada" (sin la capa del
 * tutorial): billetera y pases del cliente en tema oscuro, y el puesto de
 * Seguridad en claro, como es la app. Datos ficticios; nada sale a una base:
 * el puesto se simula con `page.route`, con las mismas reglas que
 * scripts/record-station-tutorial.mjs.
 *
 *   1. Storybook propio:  npx storybook dev -p 6052 --no-open --ci
 *   2. Capturar:          node video/entrada-flujo/scripts/capture.mjs [--only=wallet,gate]
 *
 * Sale a video/entrada-flujo/assets/capturas/<toma>.mp4 (780×1688, 30 fps) y
 * marks.json: el segundo de cada evento (ficha, toque, verde) y dónde fue el
 * toque, para sincronizar sonidos y dedos en la composición.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import QRCode from 'qrcode'
import { DOOR_PRIVACY_VERSION, doorPrivacySalt, hashDoorToken } from '../../../shared/doorPrivacy.js'
import { encode, pause, startScreencast } from '../../../scripts/lib/tutorialRecorder.mjs'
import { SKIN, STATION_SKIN, loadBrandFonts } from '../../../scripts/lib/tutorialSkin.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.resolve(HERE, '..', 'assets', 'capturas')
const MARKS_FILE = path.join(OUT, 'marks.json')
const SIZE = { width: 390, height: 844 }
const SCALE = 2
const args = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
    const [k, v = 'true'] = a.slice(2).split('=')
    return [k, v]
  }),
)
// --at=<ISO>: el navegador y la API simulada viven en esa hora (corre desde ahí).
const SHIFT = args.at ? new Date(args.at).getTime() - Date.now() : 0
const now = () => new Date(Date.now() + SHIFT)
const STORYBOOK = args.storybook ?? 'http://localhost:6052'
const ONLY = args.only ? new Set(args.only.split(',')) : null

const EVENT_SLUG = 'pitbull-classic-2026'
const GATE = 'gate_tickets'
const WARMUP = 'athletes_coaches'
const STATION_STORY = {
  [GATE]: 'demo-puestoseguridad--puesto-puerta-general',
  [WARMUP]: 'demo-puestoseguridad--puesto',
}

const TOKENS = {
  athlete: 'd4444444-4444-4444-8444-444444444444',
  spectator: 'e7777777-7777-4777-8777-777777777777',
  coachGate: 'c5555555-5555-4555-8555-555555555555',
}
const PEOPLE = {
  athlete: {
    kind: 'athlete', name: 'Martina Rivas', credential: null, detail: 'Raw · Open',
    warmup: { allowed: true, reason: 'competes' }, portrait: 'demo-portrait',
  },
  spectator: {
    kind: 'ticket', name: 'Lucía Ferraro', credential: 'Entrada general', detail: 'PÚBLICO GENERAL 1 DÍA',
    warmup: { allowed: false, reason: 'not_included' }, portrait: null, scopes: [GATE],
  },
  // El QR Espectador de una entrada de entrenador: abre sólo la puerta general.
  coachGate: {
    kind: 'ticket', name: 'Tomás Gómez', credential: 'Espectador', detail: 'ENTRENADOR 1 DÍA',
    warmup: { allowed: false, reason: 'not_included' }, portrait: null, scopes: [GATE],
  },
}
const CODES = { R8T2WX: 'spectator' }
const personFor = (code) => {
  const raw = String(code ?? '')
  const byToken = Object.keys(TOKENS).find((who) => raw.includes(TOKENS[who]))
  return byToken ?? CODES[raw.toUpperCase().replace(/[^A-Z0-9]/g, '')] ?? null
}
// Una silueta, no una foto: muestra dónde va la cara sin usar la de nadie.
const PORTRAIT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <rect width="96" height="96" fill="#d5dde5"/>
  <circle cx="48" cy="38" r="17" fill="#6d7c8a"/>
  <path d="M13 96c2-20 16-31 35-31s33 11 35 31z" fill="#6d7c8a"/>
</svg>`

const json = (route, body, status = 200, headers = {}) =>
  route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) })

/** `used`: quién ya entró hoy (el preview responde already_used con hora y puerta). */
function stationVerdict(body, zoneScope, used) {
  const who = personFor(body.code)
  if (!who) return { outcome: 'not_found' }
  const { scopes, ...person } = PEOPLE[who]
  if (body.mode === 'deny') return { outcome: 'denied_by_staff' }
  if (used[who]) return { outcome: 'already_used', errorCode: 'PLU06', person, previous: used[who] }
  if (body.mode === 'preview') return { outcome: 'identified', person }
  const opens = person.kind === 'ticket' ? scopes.includes(zoneScope) : zoneScope !== WARMUP || person.warmup.allowed
  return { outcome: opens ? 'checked_in' : 'wrong_zone', person }
}

async function mockStationApi(page, zoneScope, used = {}) {
  const salt = doorPrivacySalt(EVENT_SLUG)
  const allowlist = {
    privacy: { version: DOOR_PRIVACY_VERSION, salt },
    tickets: [],
    registrations: [{
      registrationId: 'demo-reg-1',
      credentialHash: await hashDoorToken(salt, TOKENS.athlete),
      athleteName: PEOPLE.athlete.name,
      documentLast4: '4821',
      category: 'Raw', division: 'Open', status: 'confirmada',
    }],
    competitorDoorWindow: null,
  }
  const snapshot = () => ({ closesAt: '2099-12-07T03:00:00.000Z', serverNow: now().toISOString() })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const p = new URL(request.url()).pathname
    if (p === '/api/tickets/checkin/station/portrait') {
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PORTRAIT_SVG })
    }
    if (p === `/api/tickets/checkin/station/${EVENT_SLUG}`) return json(route, { ...snapshot(), zoneScope })
    if (p === `/api/tickets/checkin/station/${EVENT_SLUG}/allowlist`) {
      return json(route, { ...allowlist, serverNow: now().toISOString() }, 200, { ETag: '"demo-1"' })
    }
    if (p === '/api/tickets/checkin/station/sync') {
      return json(route, { checkIn: { id: 'demo-sync' }, serverNow: now().toISOString() })
    }
    if (p === '/api/tickets/checkin/station' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}')
      return json(route, { ...stationVerdict(body, zoneScope, used), ...snapshot() })
    }
    return json(route, {})
  })
}

/* ── Cámara falsa: fondo neutro y el QR que entra a cuadro a los `at` s ──── */
async function buildCamera(dir) {
  const qr = {}
  for (const [who, text] of [
    ['athlete', `https://www.pluarg.com/?credencial=${TOKENS.athlete}`],
    ['spectator', TOKENS.spectator],
    ['coachGate', TOKENS.coachGate],
  ]) {
    qr[who] = path.join(dir, `qr-${who}.png`)
    await QRCode.toFile(qr[who], text, { margin: 2, width: 260, color: { dark: '#111111', light: '#ffffff' } })
  }
  const made = new Map()
  return (who, at = 0) => {
    const key = `${who}@${at}`
    if (made.has(key)) return made.get(key)
    const file = path.join(dir, `cam-${who}-${String(at).replace('.', '_')}.y4m`)
    const base = ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x2b2e33:s=480x480:d=40:r=15']
    execFileSync('ffmpeg', who === 'empty'
      ? [...base, '-pix_fmt', 'yuv420p', file]
      : [...base, '-i', qr[who], '-filter_complex', `[0][1]overlay=(W-w)/2:(H-h)/2:enable='gte(t,${at})'`, '-pix_fmt', 'yuv420p', file])
    made.set(key, file)
    return file
  }
}

// Nombres ficticios en las stories que traen otro (la billetera de Storybook).
const RENAME = (who = 'Lucía Ferraro') => `
  (() => {
    const swap = [[/Agust[ií]n Di [Ss]anto/g, '${who}'], [/30111222/g, '30000000']]
    const fix = (node) => {
      const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      for (let t = w.nextNode(); t; t = w.nextNode()) {
        let v = t.nodeValue
        for (const [re, to] of swap) v = v.replace(re, to)
        if (v !== t.nodeValue) t.nodeValue = v
      }
    }
    new MutationObserver((list) => list.forEach((m) => {
      if (m.type === 'characterData') fix(m.target.parentNode ?? m.target)
      m.addedNodes.forEach((n) => fix(n.nodeType === 3 ? n.parentNode : n))
    })).observe(document, { subtree: true, childList: true, characterData: true })
  })()
`
// Sin scrollbars ni cursor de texto en la toma.
const CLEAN = `
  addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style')
    s.textContent = '::-webkit-scrollbar{display:none} *{caret-color:transparent !important; scrollbar-width:none}'
    document.head.append(s)
  })
`

async function open({ camera, theme, story, skin, who }) {
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${camera}`],
  })
  const context = await browser.newContext({
    viewport: SIZE, deviceScaleFactor: SCALE, locale: 'es-AR',
    timezoneId: args.tz ?? 'America/Argentina/Buenos_Aires', permissions: ['camera'],
    colorScheme: theme, hasTouch: false,
  })
  await context.addInitScript(skin)
  await context.addInitScript(RENAME(who))
  await context.addInitScript(CLEAN)
  await context.addInitScript(() => {
    window.localStorage.setItem('plu:station-tutorial:watched', '["scan"]')
    window.localStorage.setItem('plu-motion-preference', 'aesthetic')
  })
  const page = await context.newPage()
  // La mañana del torneo: el puesto y el pase muestran la hora de Buenos Aires.
  if (args.at) await page.clock.setSystemTime(now())
  await page.routeWebSocket(/.*/, (ws) => ws.close())
  page.on('pageerror', (e) => console.error('pageerror', e.message))
  return { browser, context, page, url: `${STORYBOOK}/iframe.html?viewMode=story&id=${story}&globals=theme:${theme}` }
}

/** Graba `run`; marca(nombre, locator?) anota el segundo y el centro del toque. */
async function take(name, setup, run) {
  const { browser, context, page, url } = setup
  try {
    await setup.before?.(page)
    await page.goto(url)
    await setup.ready(page)
    await loadBrandFonts(page)
    const stop = await startScreencast(page, SIZE, { scale: SCALE })
    const t0 = Date.now()
    const marks = {}
    const mark = async (key, locator) => {
      const entry = { t: +((Date.now() - t0) / 1000).toFixed(2) }
      if (locator) {
        const box = await locator.boundingBox()
        if (box) Object.assign(entry, { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) })
      }
      marks[key] = entry
    }
    const tap = async (key, locator, after = 600) => {
      const box = await locator.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await pause(page, 120)
      await mark(key, locator)
      await page.mouse.down()
      await pause(page, 90)
      await page.mouse.up()
      await pause(page, after)
    }
    await run({ page, context, mark, tap })
    const capture = await stop()
    const out = path.join(OUT, `${name}.mp4`)
    encode(capture, out, SIZE, { scale: SCALE, codec: 'h264', crf: 16 })
    const all = existsSync(MARKS_FILE) ? JSON.parse(readFileSync(MARKS_FILE, 'utf8')) : {}
    all[name] = marks
    writeFileSync(MARKS_FILE, JSON.stringify(all, null, 2))
    console.log(`✓ ${name}`, JSON.stringify(marks))
  } catch (error) {
    await page.screenshot({ path: path.join(tmpdir(), `reel-${name}-error.png`) }).catch(() => {})
    throw error
  } finally {
    await browser.close()
  }
}

const outcome = (page, value, timeout = 30_000) =>
  page.locator(`.station-result[data-outcome="${value}"]`).waitFor({ timeout })
const confirmBtn = (page) => page.getByRole('button', { name: /confirmar ingreso/i })
const codeTab = (page) => page.locator('.segmented-switch--checkin').getByText(/código/i).first()
const stationReady = (page) => page.waitForSelector('.station-result[data-outcome="ready"]', { timeout: 60_000 })

function station(zoneScope, camera, used) {
  return {
    theme: 'light', story: STATION_STORY[zoneScope], skin: STATION_SKIN, camera,
    before: (page) => mockStationApi(page, zoneScope, used),
    ready: stationReady,
  }
}

const TAKES = {
  /* Cliente: Mis entradas → beneficios → Mostrar en la puerta. */
  wallet: (cam) => ({
    setup: {
      theme: 'dark', story: 'cuenta-buyerticketswallet--con-beneficios', skin: SKIN, camera: cam('empty'),
      ready: (page) => page.waitForSelector('.buyer-tickets-wallet__stage', { timeout: 60_000 }),
    },
    async run({ page, mark, tap }) {
      await mark('start')
      await page.waitForSelector('.ticket-pass-preview__qr img, .ticket-pass-preview__qr canvas', { timeout: 20_000 }).catch(() => {})
      await mark('qr', page.locator('[data-pass-capture]').first())
      await mark('actions', page.locator('.buyer-tickets-wallet__actions').first())
      await pause(page, 3400)
      const perks = page.locator('.ticket-perks').first()
      if (await perks.count()) {
        await perks.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }))
        await pause(page, 900)
        await mark('perks', perks)
        await mark('remera', page.locator('.ticket-perks li, .ticket-perks [class*="item"]').first())
        await mark('pdf', page.getByRole('button', { name: /descargar pdf/i }).first())
        await pause(page, 5600)
        await page.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' }))
        await pause(page, 900)
      }
      const door = page.getByRole('button', { name: 'Mostrar en la puerta', exact: true }).first()
      await door.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }))
      await pause(page, 700)
      await tap('door', door, 300)
      await mark('doorOpen')
      await pause(page, 4200)
    },
  }),

  /* Antes del evento: el pase sellado con la cuenta regresiva (filmar con --at anterior a revealAt). */
  sealed: (cam) => ({
    setup: {
      theme: 'dark', story: 'cuenta-buyerticketswallet--pase-sellado', skin: SKIN, camera: cam('empty'),
      ready: (page) => page.waitForSelector('.ticket-sealed', { timeout: 60_000 }),
    },
    async run({ page, mark }) {
      await mark('start', page.locator('.ticket-sealed').first())
      await pause(page, 4500)
    },
  }),

  /* Al entrar: el QR se apaga (no confundir con `used`, la ficha del puesto). */
  spent: (cam) => ({
    setup: {
      theme: 'dark', story: 'cuenta-buyerticketswallet--entrada-usada', skin: SKIN, camera: cam('empty'),
      ready: (page) => page.waitForSelector('.buyer-tickets-wallet__spent', { timeout: 60_000 }),
    },
    async run({ page, mark }) {
      await mark('start', page.locator('.buyer-tickets-wallet__spent').first())
      await pause(page, 4500)
    },
  }),

  /* Entrenador: dos QR; el pase dice dónde mostrar cada uno. */
  coach: (cam) => ({
    setup: {
      theme: 'dark', story: 'cuenta-buyerticketswallet--entrenador-dos-credenciales', skin: SKIN, camera: cam('empty'),
      who: 'Tomás Gómez',
      ready: (page) => page.waitForSelector('.buyer-tickets-wallet__stage', { timeout: 60_000 }),
    },
    async run({ page, mark, tap }) {
      await pause(page, 600)
      const door = page.getByRole('button', { name: 'Mostrar en la puerta', exact: true }).first()
      await door.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await pause(page, 400)
      await tap('door', door, 300)
      await mark('doorOpen')
      await pause(page, 2600)
      await page.keyboard.press('ArrowRight')
      await mark('swipe')
      await pause(page, 2600)
    },
  }),

  /* Atleta: el pase en vivo (anillo que gira, hora con segundos). */
  athletePass: (cam) => ({
    setup: {
      theme: 'dark', story: 'ui-credentialdoorpass--listo', skin: SKIN, camera: cam('empty'),
      ready: (page) => page.waitForSelector('.door-pass__live-time', { timeout: 60_000 }),
    },
    async run({ page, mark }) {
      await mark('start')
      await pause(page, 6000)
    },
  }),

  /* Puerta general, entrada de Lucía: azul → confirmar → verde. */
  gate: (cam) => ({
    setup: station(GATE, cam('spectator', 2.2)),
    async run({ page, mark, tap }) {
      await mark('start')
      await confirmBtn(page).waitFor({ timeout: 25_000 })
      await mark('identified')
      await pause(page, 2600)
      await tap('confirm', confirmBtn(page), 0)
      await outcome(page, 'checked_in')
      await mark('checkedIn')
      await pause(page, 2600)
    },
  }),

  /* Puerta general, atleta: la ficha trae foto (cotejar la cara). */
  athlete: (cam) => ({
    setup: station(GATE, cam('athlete', 1.6)),
    async run({ page, mark, tap }) {
      await mark('start')
      await confirmBtn(page).waitFor({ timeout: 25_000 })
      await mark('identified', page.locator('.station-result__portrait'))
      await pause(page, 3000)
      await tap('confirm', confirmBtn(page), 0)
      await outcome(page, 'checked_in')
      await mark('checkedIn')
      await pause(page, 2200)
    },
  }),

  /* La misma entrada otra vez: ya ingresó, con hora y puerta. */
  used: (cam) => ({
    setup: station(GATE, cam('spectator', 1.2), {
      spectator: { at: new Date(now().getTime() - 23 * 60_000).toISOString(), gate: 'Puerta general' },
    }),
    async run({ page, mark }) {
      await mark('start')
      await outcome(page, 'already_used')
      await mark('alreadyUsed')
      await pause(page, 3000)
    },
  }),

  /* Entrada general en la entrada en calor: no abre esta zona. */
  zone: (cam) => ({
    setup: station(WARMUP, cam('spectator', 1.2)),
    async run({ page, mark, tap }) {
      await mark('start')
      await confirmBtn(page).waitFor({ timeout: 25_000 })
      await mark('identified')
      await pause(page, 1600)
      await tap('confirm', confirmBtn(page), 0)
      await outcome(page, 'wrong_zone')
      await mark('wrongZone')
      await pause(page, 2800)
    },
  }),

  /* Entrenador que muestra el QR Espectador en la entrada en calor. */
  zoneCoach: (cam) => ({
    setup: station(WARMUP, cam('coachGate', 1.6)),
    async run({ page, mark, tap }) {
      await mark('start')
      await confirmBtn(page).waitFor({ timeout: 25_000 })
      await mark('identified')
      await pause(page, 1600)
      await tap('confirm', confirmBtn(page), 0)
      await outcome(page, 'wrong_zone')
      await mark('wrongZone')
      await pause(page, 2800)
    },
  }),

  /* Sin QR: el código XXX-XXX da la misma ficha; uno que no existe, rojo. */
  code: (cam) => ({
    setup: station(GATE, cam('empty')),
    async run({ page, mark, tap }) {
      await mark('start')
      await pause(page, 700)
      await tap('codeTab', codeTab(page), 400)
      const input = page.locator('#admin-checkin-manual')
      await tap('input', input, 200)
      await mark('typing')
      await input.pressSequentially('R8T2WX', { delay: 120 })
      await pause(page, 500)
      await tap('verify', page.getByRole('button', { name: /^verificar$/i }), 0)
      await confirmBtn(page).waitFor({ timeout: 15_000 })
      await mark('identified')
      await pause(page, 2200)
      await tap('confirm', confirmBtn(page), 0)
      await outcome(page, 'checked_in')
      await mark('checkedIn')
      await pause(page, 2000)
    },
  }),

  notFound: (cam) => ({
    setup: station(GATE, cam('empty')),
    async run({ page, mark, tap }) {
      await pause(page, 500)
      await tap('codeTab', codeTab(page), 300)
      const input = page.locator('#admin-checkin-manual')
      await tap('input', input, 200)
      await input.pressSequentially('H3N6VB', { delay: 110 })
      await pause(page, 400)
      await tap('verify', page.getByRole('button', { name: /^verificar$/i }), 0)
      await outcome(page, 'not_found')
      await mark('notFound')
      await pause(page, 2800)
    },
  }),

  /* Sin señal: el puesto sigue con la lista del teléfono; verde punteado. */
  offline: (cam) => ({
    setup: station(GATE, cam('athlete', 4.2)),
    async run({ page, context, mark, tap }) {
      await mark('start')
      await context.setOffline(true)
      await page.evaluate(() => window.dispatchEvent(new Event('offline')))
      await page.locator('.door-pending-sync__chip').waitFor({ timeout: 15_000 }).catch(() => {})
      await mark('offline', page.locator('.door-pending-sync__chip'))
      await confirmBtn(page).waitFor({ timeout: 30_000 })
      await mark('identified')
      await pause(page, 1600)
      await tap('confirm', confirmBtn(page), 0)
      await outcome(page, 'queued_offline').catch(() => {})
      await mark('queued', page.locator('.door-pending-sync__chip'))
      await pause(page, 2400)
      await context.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await page.locator('.door-pending-sync').waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
      await mark('synced')
      await pause(page, 1800)
    },
  }),
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  const dir = mkdtempSync(path.join(tmpdir(), 'reel-cam-'))
  try {
    const cam = await buildCamera(dir)
    for (const [name, make] of Object.entries(TAKES)) {
      if (ONLY && !ONLY.has(name)) continue
      const { setup, run } = make(cam)
      await take(name, { ...(await open(setup)), ...setup }, run)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
