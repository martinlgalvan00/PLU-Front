#!/usr/bin/env node
/**
 * Graba los tres videos de "Cómo usar tu entrada" (Mis entradas →
 * TicketHolderGuide): entrar con el QR, tandas y horarios, sin señal o en
 * papel. Pantallas reales en tema oscuro con la piel de marca, personas y
 * cronograma ficticios (stories `Demo/TutorialEntrada`). Nada sale a una base.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6036 --no-open
 *   2. Grabar:              node scripts/record-ticket-tutorial.mjs
 *
 * Sale a public/tutorials/entradas/<capítulo>.mp4 (9:16, 810×1440, H.264 sin
 * audio: lo reproduce cualquier teléfono) y <capítulo>.jpg (póster: la
 * portada del capítulo). Requiere ffmpeg y red para las fuentes de la marca.
 *
 * Opciones: --storybook=http://localhost:6036  --only=entrar,cronograma,sin-senal
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import {
  OVERLAY,
  encode,
  focus,
  pause,
  startScreencast,
  step,
  tap,
} from './lib/tutorialRecorder.mjs'
import { SKIN, brandFoot, chapterCover, cover, loadBrandFonts } from './lib/tutorialSkin.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'public', 'tutorials', 'entradas')
// 405×720 es 9:16; a escala 2 sale 810×1440: nítido en el reproductor (280px
// de ancho) y liviano para bajar con datos.
const SIZE = { width: 405, height: 720 }
const SCALE = 2

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)
const STORYBOOK = args.storybook ?? 'http://localhost:6036'
const ONLY = args.only ? new Set(args.only.split(',')) : null

const FOOT = brandFoot('Cómo usar tu entrada')
const kicker = (n) => `Video ${n} de 3`

const doorDialog = (page) => page.getByRole('dialog')

async function closeDoor(page) {
  const close = doorDialog(page)
    .getByRole('button', { name: /cerrar/i })
    .first()
  if (await close.isVisible().catch(() => false)) await tap(page, close, { after: 300 })
  else await page.keyboard.press('Escape')
  await doorDialog(page)
    .waitFor({ state: 'detached', timeout: 5_000 })
    .catch(() => {})
  await pause(page, 350)
}

const CHAPTERS = [
  {
    file: 'entrar',
    story: 'demo-tutorialentrada--entrada',
    ready: '.buyer-tickets-wallet__stage',
    opening: chapterCover(
      kicker(1),
      'Entrar con tu QR',
      'Está en Mi cuenta → Mis entradas y en el mail de la compra.',
      FOOT,
    ),
    closing: chapterCover(
      'En la puerta',
      'DNI a mano',
      'Seguridad puede pedírtelo junto con el QR.',
      FOOT,
    ),
    async run(page) {
      const chapter = { steps: 5 }
      await step(
        page,
        chapter,
        1,
        'Cada persona tiene su QR: tocá su nombre.',
        page.locator('.buyer-tickets-wallet__switcher'),
        { hold: 600 },
      )
      await tap(page, page.getByRole('button', { name: 'Martín Ferraro', exact: true }), {
        after: 800,
      })
      await tap(page, page.getByRole('button', { name: 'Lucía Ferraro', exact: true }), {
        after: 500,
      })
      await step(
        page,
        chapter,
        2,
        'Este es el QR que se escanea en la puerta.',
        page.locator('.ticket-pass-preview__qr'),
        { hold: 1900 },
      )
      await step(
        page,
        chapter,
        3,
        '¿No se lee? Decile este código a seguridad.',
        page.locator('.buyer-tickets-wallet__gate'),
        { hold: 2100 },
      )
      const door = page.getByRole('button', { name: 'Mostrar en la puerta', exact: true })
      await step(page, chapter, 4, 'En la fila, tocá «Mostrar en la puerta».', door, { hold: 1200 })
      await focus(page, null)
      await tap(page, door, { after: 700 })
      await step(page, chapter, 5, 'Subí el brillo y acercá el teléfono al lector.', null, {
        hold: 2300,
      })
      await closeDoor(page)
    },
  },
  {
    file: 'cronograma',
    story: 'demo-tutorialentrada--cronograma',
    ready: '.public-schedule__panels',
    opening: chapterCover(
      kicker(2),
      'Tandas y horarios',
      'Cuando se publica, está en la página del torneo. Lo que sigue es un ejemplo.',
      FOOT,
    ),
    closing: chapterCover(
      'El día del torneo',
      'Llegá antes',
      'Los horarios se pueden correr: no esperes a la hora justa de la tanda.',
      FOOT,
    ),
    async run(page) {
      const chapter = { steps: 4 }
      const days = page.locator('.public-schedule__days')
      await step(page, chapter, 1, 'Arriba, elegí el día.', days, { hold: 700 })
      await tap(page, page.getByRole('tab', { name: /Día 2/ }), { after: 1100 })
      await tap(page, page.getByRole('tab', { name: /Día 1/ }), { after: 500 })
      const focusTabs = page.locator('.public-schedule__focus')
      await step(page, chapter, 2, '¿Más de un tablado? Mirá uno solo.', focusTabs, { hold: 600 })
      await tap(page, page.getByRole('tab', { name: 'Tablado 1', exact: true }), { after: 1100 })
      await tap(page, page.getByRole('tab', { name: 'Todos', exact: true }), { after: 500 })
      const firstRow = page.locator('.public-schedule__table tbody tr').first()
      await step(page, chapter, 3, 'Cada tanda: hora, pesaje y cuántos compiten.', firstRow, {
        hold: 2300,
      })
      await step(
        page,
        chapter,
        4,
        'No lista nombres: buscá la categoría y el peso de quien venís a ver.',
        firstRow.locator('.public-schedule__session-profile'),
        { hold: 2800 },
      )
    },
  },
  {
    file: 'sin-senal',
    story: 'demo-tutorialentrada--sin-senal',
    ready: '.buyer-tickets-wallet__stage',
    opening: chapterCover(
      kicker(3),
      'Sin señal o en papel',
      'Tu entrada también es un PDF, con el mismo QR.',
      FOOT,
    ),
    closing: `
      <span class="k">Antes de salir</span>
      <h1 class="t">Tres cosas</h1>
      <ul class="list">
        <li><b>Sin señal</b>Abrí tu QR antes de llegar o llevalo en PDF.</li>
        <li><b>Brillo</b>Al máximo, sin tapar el código con el dedo.</li>
        <li><b>DNI</b>A mano: seguridad puede pedírtelo.</li>
      </ul>
      ${FOOT}`,
    closingHold: 4400,
    async run(page) {
      const chapter = { steps: 3 }
      const pdf = page.getByRole('button', { name: 'Descargar PDF', exact: true })
      await step(
        page,
        chapter,
        1,
        '«Descargar PDF»: tu entrada con el QR, para usar sin señal o impresa.',
        pdf,
        { hold: 3000 },
      )
      const trigger = page.getByRole('button', { name: 'Cambiar día', exact: true })
      await step(
        page,
        chapter,
        2,
        '¿Entrada de un día? Elegí el día acá.',
        page.locator('.ticket-day-change'),
        { hold: 900 },
      )
      await focus(page, null)
      await tap(page, trigger, { after: 900 })
      await step(
        page,
        chapter,
        3,
        'Si no elegís, lo fija tu primer ingreso.',
        page.locator('.ticket-day-change__help'),
        { hold: 2600 },
      )
      const cancel = page.getByRole('button', { name: 'Cancelar', exact: true })
      if (await cancel.isVisible().catch(() => false)) await tap(page, cancel, { after: 400 })
    },
  },
]

async function recordChapter(chapter) {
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
    // Sin HMR: otra sesión editando el repo no recarga la story en medio de la toma.
    await page.routeWebSocket(/.*/, (ws) => ws.close())
    await page.goto(
      `${STORYBOOK}/iframe.html?viewMode=story&id=${chapter.story}&globals=theme:dark`,
    )
    await page.waitForFunction(() => window.__tut && document.body)
    // La portada tapa la carga: la story y las fuentes asientan antes de grabar.
    await cover(page, chapter.opening)
    await page.waitForSelector(chapter.ready, { timeout: 60_000 })
    await loadBrandFonts(page)
    await cover(page, chapter.opening)
    const stop = await startScreencast(page, SIZE, { scale: SCALE })
    await pause(page, 2800)
    await page.evaluate(() => window.__tut.hideCard())
    await pause(page, 450)
    await chapter.run(page)
    await focus(page, null)
    await cover(page, chapter.closing, chapter.closingHold ?? 2600)
    return stop()
  } finally {
    await browser.close()
  }
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  for (const chapter of CHAPTERS) {
    if (ONLY && !ONLY.has(chapter.file)) continue
    const capture = await recordChapter(chapter)
    const workDir = mkdtempSync(path.join(tmpdir(), 'ticket-guide-'))
    try {
      const webm = path.join(workDir, `${chapter.file}.webm`)
      encode(capture, webm, SIZE, { scale: SCALE })
      const mp4 = path.join(OUT_DIR, `${chapter.file}.mp4`)
      execFileSync('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-i',
        webm,
        '-c:v',
        'libx264',
        '-preset',
        'slow',
        '-crf',
        '26',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        '-an',
        mp4,
      ])
      // Póster: la portada ya asentada (la animación de entrada dura ~0,7 s).
      execFileSync('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-ss',
        '1.6',
        '-i',
        mp4,
        '-frames:v',
        '1',
        '-vf',
        'scale=540:-2',
        '-q:v',
        '4',
        path.join(OUT_DIR, `${chapter.file}.jpg`),
      ])
      const kb = Math.round(statSync(mp4).size / 1024)
      console.log(
        `✓ public/tutorials/entradas/${chapter.file}.mp4 (${capture.frames.length} cuadros, ${kb} KB)`,
      )
    } finally {
      rmSync(workDir, { recursive: true, force: true })
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
