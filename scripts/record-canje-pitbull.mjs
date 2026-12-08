#!/usr/bin/env node
/**
 * Graba el video "Cómo entrar al Pitbull Classic" para quienes compraron
 * entradas o están inscriptos: dónde está el QR, cómo mostrarlo en la puerta y
 * qué hacer si no se lee. Pantallas reales en tema oscuro, personas ficticias.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6007 --no-open
 *   2. Grabar:              node scripts/record-canje-pitbull.mjs
 *
 * Sale a artifacts/videos/pitbull-classic-2026.mp4: vertical 9:16 a 1080×1920,
 * H.264, sin audio (lo que reproducen WhatsApp, Instagram y cualquier
 * teléfono). Requiere ffmpeg y red para las fuentes de la marca.
 *
 * Nada sale a una base: las pantallas son las stories `Demo/CanjePitbull`
 * (fecha y sede reales del evento, sin cronograma inventado).
 *
 * Opciones: --storybook=http://localhost:6007
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { OVERLAY, encode, focus, joinCaptures, pause, startScreencast, step, tap } from './lib/tutorialRecorder.mjs'
import { PITBULL_MARK, PLU_LOGO, SKIN, cover } from './lib/tutorialSkin.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// No lo usa ninguna pantalla: es una pieza para mandar, no un asset del sitio.
const OUT_DIR = path.join(ROOT, 'artifacts', 'videos')
const NAME = 'pitbull-classic-2026'
// 405×720 es 9:16; a 8/3 sale exacto a 1080×1920, el formato de historias.
const SIZE = { width: 405, height: 720 }
const SCALE = 8 / 3

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)
const STORYBOOK = args.storybook ?? 'http://localhost:6007'

const FOOT = `<div class="foot"><span>Pitbull Classic 2026</span><img src="${PLU_LOGO}" alt=""></div>`

const OPENING = `
  <img class="mark" src="${PITBULL_MARK}" alt="">
  <span class="k">Pitbull Classic 2026</span>
  <h1 class="t">Cómo entrar al torneo</h1>
  <span class="r"></span>
  <div class="meta"><span>Sábado 12 y domingo 13 de diciembre</span><span>La Troupe Multiespacio · Gallo 148, Banfield</span></div>
  ${FOOT}`

const chapterCover = (kicker, title, text) => `
  <span class="k">${kicker}</span>
  <h1 class="t">${title}</h1>
  <span class="r"></span>
  <p class="s">${text}</p>
  ${FOOT}`

const BUYER = chapterCover(
  'Si compraste entrada',
  'Tu entrada es un QR',
  'Está en el mail de la compra y en Mi cuenta → Mis entradas.',
)
const ATHLETE = chapterCover(
  'Si competís',
  'Tu QR está en tu cuenta',
  'Mi cuenta → Mi QR. Es uno solo para todos tus torneos.',
)

const CLOSING = `
  <span class="k">Antes de salir</span>
  <h1 class="t">Tres cosas</h1>
  <ul class="list">
    <li><b>Sin señal</b>Abrí tu QR antes de llegar o llevalo en PDF.</li>
    <li><b>Brillo</b>Al máximo, sin tapar el código con el dedo.</li>
    <li><b>DNI</b>A mano: seguridad puede pedírtelo.</li>
  </ul>
  ${FOOT}`

const doorDialog = (page) => page.getByRole('dialog')

async function closeDoor(page) {
  const close = doorDialog(page).getByRole('button', { name: /cerrar/i }).first()
  if (await close.isVisible().catch(() => false)) await tap(page, close, { after: 300 })
  else await page.keyboard.press('Escape')
  await doorDialog(page).waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
  await pause(page, 350)
}

const PARTS = [
  {
    story: 'demo-canjepitbull--entrada-publico',
    ready: '.buyer-tickets-wallet__stage',
    intro: [
      [OPENING, 3400],
      [BUYER, 2800],
    ],
    async run(page) {
      const chapter = { steps: 5 }
      await step(page, chapter, 1, 'Cada persona tiene la suya: tocá su nombre.', page.locator('.buyer-tickets-wallet__switcher'), { hold: 600 })
      await tap(page, page.getByRole('button', { name: 'Martín Ferraro', exact: true }), { after: 800 })
      await tap(page, page.getByRole('button', { name: 'Lucía Ferraro', exact: true }), { after: 500 })
      await step(page, chapter, 2, 'Este QR es el que se escanea en la puerta.', page.locator('.ticket-pass-preview__qr'), { hold: 1900 })
      await step(page, chapter, 3, '¿No se lee? Decile este código a seguridad.', page.locator('.buyer-tickets-wallet__gate'), { hold: 2100 })
      const door = page.getByRole('button', { name: 'Mostrar en la puerta', exact: true })
      await step(page, chapter, 4, 'En la fila, tocá «Mostrar en la puerta».', door, { hold: 1200 })
      await focus(page, null)
      await tap(page, door, { after: 700 })
      await step(page, chapter, 5, 'Subí el brillo y acercá el teléfono al lector.', null, { hold: 2300 })
      await closeDoor(page)
    },
  },
  {
    story: 'demo-canjepitbull--credencial-competidor',
    ready: '.account-qr__door',
    intro: [[ATHLETE, 2800]],
    async run(page) {
      const chapter = { steps: 3 }
      const door = page.locator('.account-qr__door')
      await step(page, chapter, 1, 'En la puerta, tocá «Mostrar en la puerta».', door, { hold: 1300 })
      await focus(page, null)
      await tap(page, door, { after: 900 })
      await step(page, chapter, 2, 'Seguridad lo escanea y ve tu foto y tus datos.', null, { hold: 2300 })
      await closeDoor(page)
      await step(
        page,
        chapter,
        3,
        '¿No se lee? Cantá estos cuatro números.',
        page.getByText(/Si no se puede escanear el QR/).locator('xpath=..'),
        { hold: 2100 },
      )
    },
  },
]

async function recordPart(part, outro, { first }) {
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: SIZE,
    deviceScaleFactor: SCALE,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    colorScheme: 'dark',
    hasTouch: false,
  })
  await context.addInitScript(OVERLAY)
  await context.addInitScript(SKIN)
  try {
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error('pageerror', error.message))
    await page.goto(`${STORYBOOK}/iframe.html?viewMode=story&id=${part.story}&globals=theme:dark`)
    // La portada tapa la carga: las fuentes y la story asientan antes de grabar.
    const [[firstCover, firstHold], ...rest] = part.intro
    await page.waitForFunction(() => window.__tut && document.body)
    await cover(page, firstCover)
    await page.waitForSelector(part.ready, { timeout: 60_000 })
    await page.evaluate(() =>
      Promise.all([
        document.fonts.load('700 54px "Barlow Condensed"'),
        document.fonts.load('600 18px Poppins'),
        document.fonts.load('400 16px Poppins'),
      ]),
    )
    // La apertura entra en cámara; entre partes la portada ya estaba quieta.
    if (first) await cover(page, firstCover)
    const stop = await startScreencast(page, SIZE, { scale: SCALE })
    await pause(page, firstHold)
    for (const [html, hold] of rest) await cover(page, html, hold)
    await page.evaluate(() => window.__tut.hideCard())
    await pause(page, 450)
    await part.run(page)
    await focus(page, null)
    await cover(page, outro.html, outro.hold)
    return stop()
  } finally {
    await browser.close()
  }
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const captures = []
  for (const [i, part] of PARTS.entries()) {
    const next = PARTS[i + 1]
    // Entre partes, la portada de la siguiente cierra esta captura: el corte no se ve.
    const outro = next ? { html: next.intro[0][0], hold: 700 } : { html: CLOSING, hold: 4600 }
    captures.push(await recordPart(part, outro, { first: i === 0 }))
  }
  const capture = joinCaptures(captures)
  const workDir = mkdtempSync(path.join(tmpdir(), 'canje-pitbull-'))
  try {
    const webm = path.join(workDir, `${NAME}.webm`)
    encode(capture, webm, SIZE, { scale: SCALE })
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error', '-i', webm,
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', '-an', path.join(OUT_DIR, `${NAME}.mp4`),
    ])
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
  console.log(`✓ artifacts/videos/${NAME}.mp4 (${capture.frames.length} cuadros)`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
