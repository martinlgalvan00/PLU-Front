/**
 * Grabación de los tutoriales públicos de ingreso: "Cómo usar tu entrada"
 * (record-ticket-tutorial.mjs) y "Cómo entrar a competir"
 * (record-athlete-tutorial.mjs). Cuentan la puerta desde la fila, así que
 * algunos capítulos pasan del teléfono de la persona al puesto de Seguridad:
 * cada pantalla es una escena con su propio navegador (el puesto necesita la
 * cámara simulada) y las escenas se unen detrás de una portada, sin corte.
 *
 * El puesto corre con su API simulada acá mismo: personas, tokens y códigos
 * ficticios, y nada sale a una base. Es una copia acotada de la del tutorial
 * de Seguridad (record-station-tutorial.mjs), que no se toca desde acá.
 */
import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'
import QRCode from 'qrcode'
import { DOOR_PRIVACY_VERSION, doorPrivacySalt, hashDoorToken } from '../../shared/doorPrivacy.js'
import { OVERLAY, encode, focus, joinCaptures, pause, startScreencast } from './tutorialRecorder.mjs'
import { SKIN, cover, loadBrandFonts } from './tutorialSkin.mjs'

// 405×720 es 9:16; a escala 2 sale 810×1440: nítido en el reproductor y
// liviano para bajar con datos.
export const SIZE = { width: 405, height: 720 }
export const SCALE = 2
export const EVENT_SLUG = 'pitbull-classic-2026'
export const GATE = 'gate_tickets'
export const WARMUP = 'athletes_coaches'
const STATION_STORY = {
  [GATE]: 'demo-puestoseguridad--puesto-puerta-general',
  [WARMUP]: 'demo-puestoseguridad--puesto',
}

export function parseArgs(defaultStorybook) {
  const args = Object.fromEntries(
    process.argv.slice(2).map((arg) => {
      const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
      return [key, value]
    }),
  )
  return {
    storybook: args.storybook ?? defaultStorybook,
    only: args.only ? new Set(args.only.split(',')) : null,
  }
}

/* ── Personas ficticias ──────────────────────────────────────────────────
 * Los mismos tokens y códigos que las stories de demo: el QR de la pantalla
 * de la persona es el que lee el puesto. Códigos sin I, L, O, 0 ni 1. */
const TOKENS = {
  athlete: 'd4444444-4444-4444-8444-444444444444',
  spectator: 'e7777777-7777-4777-8777-777777777777',
  coach: 'c6666666-6666-4666-8666-666666666666',
  coachGate: 'c5555555-5555-4555-8555-555555555555',
}
export const ATHLETE_DOOR_CODE = 'N7H4RC'
const PORTRAIT_TOKEN = 'demo-portrait'
const PEOPLE = {
  athlete: {
    kind: 'athlete',
    name: 'Martina Rivas',
    credential: null,
    detail: 'Raw · Open',
    warmup: { allowed: true, reason: 'competes' },
    portrait: PORTRAIT_TOKEN,
  },
  // El mismo atleta otro día del torneo: la entrada en calor no le abre.
  athleteOtherDay: {
    kind: 'athlete',
    name: 'Martina Rivas',
    credential: null,
    detail: 'Raw · Open',
    warmup: { allowed: false, reason: 'not_today' },
    portrait: PORTRAIT_TOKEN,
  },
  spectator: {
    kind: 'ticket',
    name: 'Lucía Ferraro',
    credential: 'Entrada general',
    detail: 'PÚBLICO GENERAL 2 DÍAS',
    warmup: { allowed: false, reason: 'not_included' },
    portrait: null,
    scopes: [GATE],
  },
  spectatorUsed: {
    kind: 'ticket',
    name: 'Martín Ferraro',
    credential: 'Entrada general',
    detail: 'PÚBLICO GENERAL 2 DÍAS',
    warmup: { allowed: false, reason: 'not_included' },
    portrait: null,
    scopes: [GATE],
  },
  coach: {
    kind: 'ticket',
    name: 'Tomás Gómez',
    credential: 'ENTRENADOR',
    detail: 'ENTRENADOR 1 DÍA',
    warmup: { allowed: true, reason: 'credential' },
    portrait: null,
    scopes: [WARMUP],
  },
  coachGate: {
    kind: 'ticket',
    name: 'Tomás Gómez',
    credential: 'Espectador',
    detail: 'ENTRENADOR 1 DÍA',
    warmup: { allowed: false, reason: 'not_included' },
    portrait: null,
    scopes: [GATE],
  },
}
// H3N6VB no es de nadie: el puesto lo rechaza.
const CODES = {
  [ATHLETE_DOOR_CODE]: 'athlete',
  R8T2WX: 'spectator',
  H6N4KV: 'spectatorUsed',
  K4M7QP: 'coach',
  P9R3XT: 'coachGate',
}
// Ya ingresó hace un rato por la puerta general.
const USED = new Set(['spectatorUsed'])

function personFor(code) {
  const raw = String(code ?? '')
  const byToken = Object.keys(TOKENS).find((who) => raw.includes(TOKENS[who]))
  if (byToken) return byToken
  return CODES[raw.toUpperCase().replace(/[^A-Z0-9]/g, '')] ?? null
}

// Una silueta, no una foto: muestra dónde va la cara sin usar la de nadie.
const PORTRAIT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <rect width="96" height="96" fill="#d5dde5"/>
  <circle cx="48" cy="38" r="17" fill="#6d7c8a"/>
  <path d="M13 96c2-20 16-31 35-31s33 11 35 31z" fill="#6d7c8a"/>
</svg>`

const json = (route, body, status = 200, headers = {}) =>
  route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) })

/**
 * El veredicto del puesto de `zoneScope`: preview identifica sin registrar,
 * deny no registra nada y commit abre según la credencial (una entrada, solo
 * sus zonas; un atleta, la entrada en calor solo si su `warmup` lo permite).
 * `athlete` en el puesto de calor puede ser el atleta de otro día.
 */
function stationVerdict(body, zoneScope, { athleteOtherDay = false } = {}) {
  let who = personFor(body.code)
  if (!who) return { outcome: 'not_found' }
  if (who === 'athlete' && athleteOtherDay) who = 'athleteOtherDay'
  const { scopes, ...person } = PEOPLE[who]
  if (USED.has(who)) {
    const at = new Date(Date.now() - 22 * 60_000).toISOString()
    return { outcome: 'already_used', person, previous: { at, gate: 'Puerta general' } }
  }
  if (body.mode === 'deny') return { outcome: 'denied_by_staff' }
  if (body.mode === 'preview') return { outcome: 'identified', person }
  const opens = person.kind === 'ticket' ? scopes.includes(zoneScope) : zoneScope !== WARMUP || person.warmup.allowed
  return { outcome: opens ? 'checked_in' : 'wrong_zone', person }
}

/** API simulada de la escena: el puesto, si lo hay, y el código del atleta. */
async function mockApi(page, scene) {
  const zoneScope = scene.station
  const salt = doorPrivacySalt(EVENT_SLUG)
  const allowlist = zoneScope
    ? {
        privacy: { version: DOOR_PRIVACY_VERSION, salt },
        tickets: [],
        registrations: [
          {
            registrationId: 'demo-reg-1',
            credentialHash: await hashDoorToken(salt, TOKENS.athlete),
            athleteName: PEOPLE.athlete.name,
            documentLast4: '4821',
            category: 'Raw',
            division: 'Open',
            status: 'confirmada',
          },
        ],
        competitorDoorWindow: null,
      }
    : null
  const snapshot = () => ({ closesAt: '2099-12-07T03:00:00.000Z', serverNow: new Date().toISOString() })

  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const p = new URL(request.url()).pathname
    if (p === '/api/athletes/me/door-code') return json(route, { gateCode: ATHLETE_DOOR_CODE })
    if (p === '/api/tickets/checkin/station/portrait') {
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PORTRAIT_SVG })
    }
    if (zoneScope && p === `/api/tickets/checkin/station/${EVENT_SLUG}`) {
      return json(route, { ...snapshot(), zoneScope })
    }
    if (zoneScope && p === `/api/tickets/checkin/station/${EVENT_SLUG}/allowlist`) {
      return json(route, { ...allowlist, serverNow: new Date().toISOString() }, 200, { ETag: '"demo-1"' })
    }
    if (p === '/api/tickets/checkin/station/sync') {
      return json(route, { checkIn: { id: 'demo-sync' }, serverNow: new Date().toISOString() })
    }
    if (zoneScope && p === '/api/tickets/checkin/station' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}')
      return json(route, { ...stationVerdict(body, zoneScope, scene), ...snapshot() })
    }
    return json(route, {})
  })
}

/* ── Cámara simulada del puesto ──────────────────────────────────────────
 * Fondo neutro y, a los `qrAt` segundos, el QR de la persona en el centro. */
const CAMERA_LEAD = 0.6
export async function buildCameras(dir) {
  const qr = {}
  const empty = path.join(dir, 'camera-empty.y4m')
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x2b2e33:s=480x480:d=4:r=15',
    '-pix_fmt', 'yuv420p', empty,
  ])
  const made = new Map()
  return async (who, qrAt) => {
    if (!who) return empty
    if (!qr[who]) {
      // El pase del atleta lleva la URL de su credencial; una entrada, su token.
      const text = who === 'athlete' ? `https://www.pluarg.com/?credencial=${TOKENS.athlete}` : TOKENS[who]
      qr[who] = path.join(dir, `qr-${who}.png`)
      await QRCode.toFile(qr[who], text, { margin: 2, width: 260, color: { dark: '#111111', light: '#ffffff' } })
    }
    const seconds = qrAt.toFixed(1)
    const key = `${who}@${seconds}`
    if (!made.has(key)) {
      const file = path.join(dir, `camera-${who}-${seconds.replace('.', '_')}.y4m`)
      execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=0x2b2e33:s=480x480:d=60:r=15',
        '-i', qr[who],
        '-filter_complex', `[0][1]overlay=(W-w)/2:(H-h)/2:enable='gte(t,${seconds})'`,
        '-pix_fmt', 'yuv420p', file,
      ])
      made.set(key, file)
    }
    return made.get(key)
  }
}

/* ── El puesto en pantalla ─────────────────────────────────────────────── */
export const station = {
  scanner: (page) => page.locator('.admin-checkin-scanner__viewport-wrap'),
  verdict: (page) => page.locator('.station-result__verdict'),
  ficha: (page) => page.locator('.station-result__body'),
  person: (page) => page.locator('.station-result__person'),
  name: (page) => page.locator('.station-result__who'),
  warmup: (page) => page.locator('.station-result__fact[data-allowed]'),
  confirm: (page) => page.getByRole('button', { name: /confirmar ingreso/i }),
  reject: (page) => page.getByRole('button', { name: /^no pasa$/i }),
  codeTab: (page) =>
    page.locator('.segmented-switch--checkin [role="radio"], .segmented-switch--checkin [role="tab"], .segmented-switch--checkin button')
      .filter({ hasText: /código|manual/i })
      .first(),
  codeInput: (page) => page.locator('#admin-checkin-manual'),
  verify: (page) => page.getByRole('button', { name: /^verificar$/i }),
  outcome: (page, value) => page.locator(`.station-result[data-outcome="${value}"]`).waitFor({ timeout: 15_000 }),
}

/* ── Grabación por escenas ───────────────────────────────────────────────
 * Capítulo: { title, steps, opening, closing, closingHold?, scenes }.
 * Escena: { story, theme, ready, run(page, context), station?: zona,
 *   camera?: persona cuyo QR muestra la cámara, qrDelay?, cover?: portada con
 *   la que entra (desde la segunda), athleteOtherDay? }. */
const HOLD = { opening: 3200, sceneOut: 1300, sceneIn: 2200, closing: 3000 }

async function recordScene(chapter, scene, cameras, storybook, opening, closing) {
  const launchArgs = []
  if (scene.station) {
    const qrAt = CAMERA_LEAD + opening.hold / 1000 + 0.7 + (scene.qrDelay ?? 2.4)
    const camera = await cameras(scene.camera ?? null, qrAt)
    launchArgs.push(
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${camera}`,
    )
  }
  const browser = await chromium.launch({ args: launchArgs })
  const theme = scene.theme ?? 'dark'
  try {
    const context = await browser.newContext({
      viewport: SIZE,
      deviceScaleFactor: SCALE,
      locale: 'es-AR',
      timezoneId: 'America/Argentina/Buenos_Aires',
      colorScheme: theme,
      permissions: scene.station ? ['camera'] : [],
      hasTouch: false,
    })
    await context.addInitScript(OVERLAY)
    await context.addInitScript(SKIN)
    // El aviso de primera vez del puesto no es parte de lo que se explica.
    await context.addInitScript(() => {
      window.localStorage.setItem('plu:station-tutorial:watched', '["scan"]')
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error('pageerror', error.message))
    // Sin HMR: otra sesión editando el repo no recarga la story en medio de la toma.
    await page.routeWebSocket(/.*/, (ws) => ws.close())
    await mockApi(page, scene)
    const story = scene.station ? STATION_STORY[scene.station] : scene.story
    await page.goto(`${storybook}/iframe.html?viewMode=story&id=${story}&globals=theme:${theme}`)
    await page.waitForFunction(() => window.__tut && document.body)
    // Un panel tapa la carga; la escena que continúa otra arranca con la
    // portada quieta con la que cerró la anterior.
    await cover(page, opening.continued ? opening.html : '', 0, { instant: true })
    const ready = scene.station ? '.admin-checkin-scanner__viewport-wrap, .admin-checkin-scanner__manual' : scene.ready
    await page.waitForSelector(ready, { timeout: 60_000 })
    await loadBrandFonts(page)
    await page.evaluate(() => window.scrollTo(0, 0))
    const stop = await startScreencast(page, SIZE, { scale: SCALE })
    if (!opening.continued) await cover(page, opening.html)
    await pause(page, opening.hold)
    await page.evaluate(([label, total]) => window.__tut.context(label, total), [chapter.title, chapter.steps])
    await page.evaluate(() => window.__tut.hideCard())
    await pause(page, 700)
    await scene.run(page, context)
    await focus(page, null)
    await pause(page, 300)
    await cover(page, closing.html, closing.hold)
    return stop()
  } finally {
    // Siempre cerrar: un Chromium vivo deja tomados los archivos de la cámara.
    await browser.close()
  }
}

export async function recordChapter(chapter, { cameras, storybook }) {
  const captures = []
  for (const [i, scene] of chapter.scenes.entries()) {
    const next = chapter.scenes[i + 1]
    const opening =
      i === 0
        ? { html: chapter.opening, hold: HOLD.opening }
        : { html: scene.cover, hold: HOLD.sceneIn, continued: true }
    const closing = next
      ? { html: next.cover, hold: HOLD.sceneOut }
      : { html: chapter.closing, hold: chapter.closingHold ?? HOLD.closing }
    captures.push(await recordScene(chapter, scene, cameras, storybook, opening, closing))
  }
  return joinCaptures(captures)
}

/** MP4 H.264 (lo reproduce cualquier teléfono) y su póster. */
export function writeVideo(capture, outDir, file) {
  const mp4 = path.join(outDir, `${file}.mp4`)
  encode(capture, mp4, SIZE, { scale: SCALE, codec: 'h264' })
  // Póster: la portada ya asentada (las piezas terminan de entrar a ~1,4 s).
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-ss', '2', '-i', mp4,
    '-frames:v', '1', '-vf', 'scale=540:-2', '-c:v', 'libwebp', '-quality', '75',
    path.join(outDir, `${file}.webp`),
  ])
  const kb = Math.round(statSync(mp4).size / 1024)
  console.log(`✓ ${path.relative(process.cwd(), mp4)} (${capture.frames.length} cuadros, ${kb} KB)`)
}
