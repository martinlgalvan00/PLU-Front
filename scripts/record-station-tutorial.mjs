#!/usr/bin/env node
/**
 * Graba el tutorial del puesto de Seguridad (botón Tutorial de
 * SecurityStationPage) sobre la pantalla real, con personas ficticias.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6007 --no-open
 *   2. Grabar:              node scripts/record-station-tutorial.mjs
 *
 * Sale a public/tutorials/seguridad/:
 * - <capítulo>.webm + <capítulo>.jpg (póster): scan, manual, reject, offline.
 * - credencial-atleta.jpg y credencial-entrada.jpg: lo que muestra la gente
 *   en la fila (sección "Cómo se ven las credenciales").
 * Requiere ffmpeg en el PATH (cámara falsa con un QR y el póster).
 *
 * Nada sale a una base: la story `Demo/PuestoSeguridad` monta el puesto sin
 * API y este script simula con `page.route` lo que el puesto pide (estado,
 * lista sin señal, escaneo con preview/commit y sincronización).
 *
 * Opciones: --only=scan,manual,credentials  --storybook=http://localhost:6007
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import QRCode from 'qrcode'
import { DOOR_PRIVACY_VERSION, doorPrivacySalt, hashDoorToken } from '../shared/doorPrivacy.js'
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
const OUT_DIR = path.join(ROOT, 'public', 'tutorials', 'seguridad')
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

/* ── Personas ficticias (las mismas que las stories del puesto) ─────────── */
const ATHLETE_TOKEN = 'd4444444-4444-4444-8444-444444444444'
const PEOPLE = {
  athlete: {
    kind: 'athlete',
    name: 'Martina Rivas',
    detail: 'Raw · Open',
    warmup: { allowed: true, reason: 'competes' },
    portrait: null,
  },
  coach: {
    kind: 'ticket',
    name: 'Coach Gómez',
    credential: 'ENTRENADOR',
    detail: 'Entrenadores',
    warmup: { allowed: true, reason: 'credential' },
    portrait: null,
  },
  spectator: {
    kind: 'ticket',
    name: 'Lucía Ferraro',
    credential: 'GENERAL',
    detail: 'Entrada general',
    warmup: { allowed: false, reason: 'not_included' },
    portrait: null,
  },
}
// Códigos dictados ficticios, sin I, L, O, 0 ni 1.
const CODES = { K4M7QP: 'coach', R8T2WX: 'spectator' }

function personFor(code) {
  const raw = String(code ?? '')
  if (raw.includes(ATHLETE_TOKEN)) return 'athlete'
  return CODES[raw.toUpperCase().replace(/[^A-Z0-9]/g, '')] ?? null
}

const json = (route, body, status = 200, headers = {}) =>
  route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) })

/** La puerta de la entrada en calor: atletas y entrenadores sí; público, no. */
async function mockStationApi(page, zoneScope) {
  const salt = doorPrivacySalt(EVENT_SLUG)
  const allowlist = {
    privacy: { version: DOOR_PRIVACY_VERSION, salt },
    tickets: [],
    registrations: [
      {
        registrationId: 'demo-reg-1',
        credentialHash: await hashDoorToken(salt, ATHLETE_TOKEN),
        athleteName: PEOPLE.athlete.name,
        category: 'Raw',
        division: 'Open',
        status: 'confirmada',
      },
    ],
    competitorDoorWindow: null,
    serverNow: new Date().toISOString(),
  }
  const snapshot = () => ({ closesAt: '2099-12-07T03:00:00.000Z', serverNow: new Date().toISOString() })

  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const p = url.pathname
    if (p === `/api/tickets/checkin/station/${EVENT_SLUG}`) {
      return json(route, { ...snapshot(), zoneScope })
    }
    if (p === `/api/tickets/checkin/station/${EVENT_SLUG}/allowlist`) {
      return json(route, { ...allowlist, serverNow: new Date().toISOString() }, 200, { ETag: '"demo-1"' })
    }
    if (p === '/api/tickets/checkin/station/sync') {
      return json(route, { checkIn: { id: 'demo-sync' }, serverNow: new Date().toISOString() })
    }
    if (p === '/api/tickets/checkin/station' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}')
      const who = personFor(body.code)
      if (!who) return json(route, { outcome: 'not_found', ...snapshot() })
      const person = PEOPLE[who]
      if (who === 'spectator') return json(route, { outcome: 'wrong_zone', person, ...snapshot() })
      const outcome = body.mode === 'preview' ? 'identified' : 'checked_in'
      return json(route, { outcome, person, ...snapshot() })
    }
    // El resto (marcas de UI, telemetría) no hace falta para el puesto.
    return json(route, {})
  })
}

async function openStation(page, chapter, index, startCapture) {
  // La portada tapa la carga de Storybook: el video arranca limpio.
  await page.goto(
    `${STORYBOOK}/iframe.html?viewMode=story&id=demo-puestoseguridad--puesto&globals=theme:light`,
  )
  await page.evaluate(
    (c) => window.__tut.card(c),
    { kicker: `${index} de ${CHAPTER_COUNT}`, title: chapter.title, text: chapter.summary },
  )
  await startCapture()
  await page.waitForSelector('.station-result[data-outcome="ready"]', { timeout: 60_000 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await pause(page, 2600)
}

const verdict = (page) => page.locator('.station-result__verdict')
const ficha = (page) => page.locator('.station-result__body')
const confirmButton = (page) => page.getByRole('button', { name: /confirmar ingreso/i })
const rejectButton = (page) => page.getByRole('button', { name: /^no pasa$/i })
const codeTab = (page) =>
  page.locator('.segmented-switch--checkin').getByRole('button', { name: /código|manual/i }).or(
    page.locator('.segmented-switch--checkin [role="radio"], .segmented-switch--checkin [role="tab"]').filter({ hasText: /código|manual/i }),
  ).first()
const codeInput = (page) => page.locator('#admin-checkin-manual')
const verifyButton = (page) => page.getByRole('button', { name: /^verificar$/i })

/* ── Capítulos: una idea por paso, el foco en un solo lugar ──────────────── */
const CHAPTERS = {
  scan: {
    title: 'Escanear y confirmar',
    summary: 'Leer el QR no deja pasar a nadie: entra cuando vos confirmás.',
    rule: 'Azul: cotejá. Verde: entró.',
    steps: 4,
    camera: 'withQr',
    async run(page) {
      await step(page, this, 1, 'Apuntá la cámara al QR.', page.locator('.admin-checkin-scanner__viewport-wrap'), { hold: 400 })
      await confirmButton(page).waitFor({ timeout: 25_000 })
      await step(page, this, 2, 'Azul: se leyó, pero todavía no entró.', verdict(page))
      await step(page, this, 3, 'Mirá la foto, el nombre y la credencial.', ficha(page))
      await step(page, this, 4, 'Si coincide, tocá Confirmar ingreso.', confirmButton(page), { hold: 1500 })
      await tap(page, confirmButton(page), { after: 800 })
      await page.locator('.station-result[data-outcome="checked_in"]').waitFor({ timeout: 10_000 })
      await step(page, this, 4, 'Verde: entró. El QR sigue en cámara y no se vuelve a leer.', verdict(page), { hold: 3200 })
      if (await confirmButton(page).isVisible().catch(() => false)) {
        throw new Error('El mismo QR reabrió la ficha después de confirmar')
      }
    },
  },

  manual: {
    title: 'Cuando el QR no se lee',
    summary: 'Pedile el código de seis caracteres que figura debajo del QR.',
    rule: 'Código o QR: la misma ficha, la misma confirmación.',
    steps: 4,
    camera: 'empty',
    async run(page) {
      await step(page, this, 1, 'Tocá Código.', codeTab(page), { hold: 1400 })
      await tap(page, codeTab(page), { after: 400 })
      await step(page, this, 2, 'Escribí el código. El guion se pone solo.', codeInput(page))
      await type(page, codeInput(page), 'K4M7QP')
      await step(page, this, 3, 'Tocá Verificar.', verifyButton(page), { hold: 1200 })
      await tap(page, verifyButton(page), { after: 800 })
      await step(page, this, 3, 'Aparece la misma ficha que con el QR.', ficha(page))
      await step(page, this, 4, 'Confirmá el ingreso.', confirmButton(page), { hold: 1300 })
      await tap(page, confirmButton(page), { after: 800 })
      await step(page, this, 4, 'Listo: entró.', verdict(page), { hold: 2200 })
    },
  },

  reject: {
    title: 'Cuando algo no coincide',
    summary: 'Si la cara o el nombre no son los de la persona, no pasa.',
    rule: 'Ante la duda, No pasa: no se registra nada.',
    steps: 4,
    camera: 'withQr',
    async run(page) {
      await confirmButton(page).waitFor({ timeout: 25_000 })
      await step(page, this, 1, 'La ficha muestra a otra persona.', ficha(page))
      await step(page, this, 2, 'Tocá No pasa.', rejectButton(page), { hold: 1400 })
      await tap(page, rejectButton(page), { after: 700 })
      await step(page, this, 2, 'No se registró nada.', verdict(page), { hold: 2200 })
      await focus(page, null)
      await tap(page, codeTab(page), { after: 400 })
      await type(page, codeInput(page), 'R8T2WX')
      await tap(page, verifyButton(page), { after: 900 })
      await step(page, this, 3, 'Si la credencial no abre tu puerta, el puesto la rechaza solo.', verdict(page), { hold: 3000 })
      await step(page, this, 4, 'Derivá a la mesa de acreditación.', ficha(page), { hold: 2400 })
    },
  },

  offline: {
    title: 'Trabajar sin señal',
    summary: 'El puesto sigue con la lista guardada en el teléfono.',
    rule: 'Sin señal se sigue. Al volver, se envía solo.',
    steps: 4,
    // El QR entra a cuadro recién cuando el teléfono ya está sin señal.
    camera: 'withQrLate',
    // La entrada en calor no admite ingresos sin señal (pide conexión): el
    // capítulo se graba en la puerta general, donde la lista sí decide.
    zoneScope: 'gate_tickets',
    async run(page, context) {
      await context.setOffline(true)
      await page.evaluate(() => window.dispatchEvent(new Event('offline')))
      await pause(page, 600)
      await step(page, this, 1, 'Se corta la señal: el puesto usa la lista del teléfono.', page.locator('.checkin-app__station-sync'))
      await focus(page, null)
      await step(page, this, 2, 'Escaneá el QR como siempre.', page.locator('.admin-checkin-scanner__viewport-wrap'), { hold: 400 })
      await confirmButton(page).waitFor({ timeout: 30_000 })
      await step(page, this, 2, 'La ficha sale de la lista guardada.', ficha(page))
      await step(page, this, 3, 'Confirmá: queda guardado en el teléfono.', confirmButton(page), { hold: 1500 })
      await tap(page, confirmButton(page), { after: 900 })
      await step(page, this, 3, 'Pasa. Falta enviarlo.', verdict(page), { hold: 2400 })
      await context.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await step(page, this, 4, 'Al volver la señal, se envía solo.', verdict(page), { hold: 2800 })
    },
  },
}
const CHAPTER_COUNT = Object.keys(CHAPTERS).length

/* ── Cámara falsa: fondo neutro y el QR del atleta ───────────────────────── */
async function buildFakeCamera(dir) {
  const qr = path.join(dir, 'qr.png')
  await QRCode.toFile(qr, `https://www.pluarg.com/?credencial=${ATHLETE_TOKEN}`, {
    margin: 2,
    width: 260,
    color: { dark: '#111111', light: '#ffffff' },
  })
  const withQrAt = (seconds, name) => {
    const file = path.join(dir, name)
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=0x2b2e33:s=480x480:d=60:r=15',
      '-i', qr,
      '-filter_complex', `[0][1]overlay=(W-w)/2:(H-h)/2:enable='gte(t,${seconds})'`,
      '-pix_fmt', 'yuv420p', file,
    ])
    return file
  }
  const empty = path.join(dir, 'camera-empty.y4m')
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x2b2e33:s=480x480:d=4:r=15',
    '-pix_fmt', 'yuv420p', empty,
  ])
  return { withQr: withQrAt(6, 'camera-qr.y4m'), withQrLate: withQrAt(14, 'camera-qr-late.y4m'), empty }
}

async function launch(cameraFile) {
  const browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${cameraFile}`,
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
  return { browser, context }
}

async function record(name, chapter, index, camera) {
  const { browser, context } = await launch(camera[chapter.camera])
  await context.addInitScript(OVERLAY)
  // El aviso de primera vez no es parte del flujo que se explica.
  await context.addInitScript(() => {
    window.localStorage.setItem('plu:station-tutorial:watched', '["scan"]')
  })
  let capture
  let posterAt = 0
  try {
    const page = await context.newPage()
    await mockStationApi(page, chapter.zoneScope ?? 'athletes_coaches')
    page.on('pageerror', (error) => console.error('pageerror', error.message))
    let stop = null
    let startedAt = 0
    await openStation(page, chapter, index, async () => {
      stop = await startScreencast(page, SIZE)
      startedAt = Date.now()
    })
    posterAt = Math.max(0, (Date.now() - startedAt) / 1000 - 0.6)
    await page.evaluate(() => window.__tut.hideCard())
    await pause(page, 500)
    await chapter.run(page, context).catch(async (error) => {
      // Lo que se veía cuando el capítulo se trabó, para no adivinar.
      const shot = path.join(tmpdir(), `station-tutorial-${name}-error.png`)
      await page.screenshot({ path: shot }).catch(() => {})
      console.error(`Captura del error: ${shot}`)
      throw error
    })
    await focus(page, null)
    await card(page, { kicker: 'Para recordar', title: chapter.rule, rule: true }, 3400)
    capture = await stop()
  } finally {
    // Siempre cerrar: un Chromium vivo deja tomados los archivos de la cámara.
    await browser.close()
  }
  const webm = path.join(OUT_DIR, `${name}.webm`)
  encode(capture, webm, SIZE)
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-ss', posterAt.toFixed(2), '-i', webm,
    '-frames:v', '1', '-q:v', '3', path.join(OUT_DIR, `${name}.jpg`),
  ])
  console.log(`✓ ${name}: public/tutorials/seguridad/${name}.webm (${capture.frames.length} cuadros)`)
}

/** Lo que muestra la gente en la fila: las pantallas reales, en un teléfono. */
async function captureCredentials(camera) {
  const shots = [
    ['credencial-atleta', 'ui-credentialdoorpass--listo', 'dark'],
    ['credencial-entrada', 'demo-puestoseguridad--credencial-entrada', 'light'],
  ]
  const { browser, context } = await launch(camera.empty)
  try {
    for (const [file, id, theme] of shots) {
      const page = await context.newPage()
      await page.goto(`${STORYBOOK}/iframe.html?viewMode=story&id=${id}&globals=theme:${theme}`)
      await page.waitForSelector('img[src^="data:image"]', { timeout: 60_000 })
      // Que el reloj en vivo y el anillo ya estén andando, y las entradas asentadas.
      await pause(page, 2500)
      await page.screenshot({ path: path.join(OUT_DIR, `${file}.jpg`), type: 'jpeg', quality: 82 })
      await page.close()
      console.log(`✓ ${file}: public/tutorials/seguridad/${file}.jpg`)
    }
  } finally {
    await browser.close()
  }
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const workDir = mkdtempSync(path.join(tmpdir(), 'station-tutorial-'))
  try {
    const camera = await buildFakeCamera(workDir)
    for (const [index, name] of Object.keys(CHAPTERS).entries()) {
      if (ONLY && !ONLY.has(name)) continue
      await record(name, CHAPTERS[name], index + 1, camera)
    }
    if (!ONLY || ONLY.has('credentials')) await captureCredentials(camera)
  } finally {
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
