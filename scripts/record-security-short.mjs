#!/usr/bin/env node
/**
 * La puerta en 30 segundos: versión corta del reel de Seguridad
 * (record-security-reel.mjs) para mandar al grupo. Tres cosas y un cierre:
 * registrar el ingreso (escanear y confirmar), habilitar a quien ya compró
 * («Aprobar QRs») y vender en puerta («Entrada»).
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6007 --no-open
 *   2. Grabar:              node scripts/record-security-short.mjs
 *
 * Pantallas reales (stories) con personas ficticias. El escaneo sale del
 * capítulo ya grabado (public/tutorials/seguridad/scan.mp4), acelerado.
 * Sale a artifacts/videos/seguridad-puerta-30s.mp4: 1080×1920, H.264 + AAC
 * mudo (WhatsApp lo trata como video). Requiere ffmpeg.
 *
 * Opciones: --storybook=http://localhost:6007
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { OVERLAY, SCALE, encode, focus, joinCaptures, pause, startScreencast, step, tap } from './lib/tutorialRecorder.mjs'
import { PLU_EMBLEM, STATION_SKIN, brandFoot, cover, loadBrandFonts } from './lib/tutorialSkin.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'artifacts', 'videos', 'seguridad-puerta-30s.mp4')
const SIZE = { width: 390, height: 760 }
const SCAN_CHAPTER = path.join(ROOT, 'public', 'tutorials', 'seguridad', 'scan.mp4')
// Del capítulo de escaneo: de «Apuntá la cámara» al verde, al doble de velocidad.
const SCAN_FROM = 7.6
const SCAN_TO = 18.8
const SCAN_SPEED = 2

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)
const STORYBOOK = args.storybook ?? 'http://localhost:6007'
const FOOT = brandFoot('Puerta · Pitbull Classic', PLU_EMBLEM)

const OPENING_HOLD = 2400
const OPENING = `
  <span class="k">Seguridad · en 30 segundos</span>
  <h1 class="t">La puerta, paso a paso</h1>
  <span class="r"></span>
  <ul class="legend is-steps">
    <li><i class="num">1</i><b>Registrar</b><span>Escaneás y confirmás.</span></li>
    <li><i class="num">2</i><b>Habilitar</b><span>Ya compró: «Aprobar QRs».</span></li>
    <li><i class="num">3</i><b>Vender</b><span>No tiene entrada: «Entrada».</span></li>
  </ul>
  ${FOOT}`
const CLOSING = `
  <span class="k">También desde «Entrada»</span>
  <h1 class="t is-rule">Sin verde, no pasa</h1>
  <ul class="legend">
    <li><i class="dot" style="--c:#194f91"></i><b>Entrenador sin cargo</b><span>Entrenador → Sin cargo → Habilitar.</span></li>
    <li><i class="dot" style="--c:#1f8a4c"></i><b>Atleta</b><span>Atleta → buscalo por DNI → habilitar.</span></li>
    <li><i class="dot" style="--c:#b45309"></i><b>Dudas</b><span>Llamá al coordinador.</span></li>
  </ul>
  ${FOOT}`

// Lo que tarda la portada en irse: el corte después de la apertura cae ahí.
const HIDE_MS = 400

const sheet = (page) => page.getByRole('dialog').first()

/** Toca la tarjeta de una opción y confirma que quedó elegida. */
async function choose(page, radio) {
  await tap(page, radio.locator('xpath=..'), { after: 250 })
  if (!(await radio.isChecked())) throw new Error('La opción no quedó elegida')
}

/** Tipeo rápido: el texto de una vez (el reel largo tipea letra a letra). */
async function fill(page, locator, text, { touch = false } = {}) {
  if (touch) await tap(page, locator, { after: 100 })
  await locator.fill(text)
  await pause(page, 260)
}

const PARTS = [
  {
    story: 'admin-doorqueuesheet--con-compras',
    ready: '[role="dialog"] li',
    async run(page) {
      const dialog = sheet(page)
      const chapter = { steps: 2, context: '2 · Ya compró: Aprobar QRs' }
      const row = dialog.getByRole('button', { name: /Camila Rearte/ })
      await step(page, chapter, 1, 'Buscalo por DNI o nombre y tocá su compra.', row, { hold: 1300 })
      await focus(page, null)
      await tap(page, row, { after: 450 })
      const approve = dialog.getByRole('button', { name: 'Aprobar y enviar QR' })
      await step(page, chapter, 2, 'Mirá el comprobante y aprobá: el QR le llega por mail.', approve, { hold: 1500 })
      await focus(page, null)
      await tap(page, approve, { after: 1300 })
    },
  },
  {
    story: 'admin-doorsalesheet--vacia',
    ready: '[role="dialog"] input[type="radio"]',
    async run(page) {
      const dialog = sheet(page)
      const chapter = { steps: 3, context: '3 · No tiene entrada: Entrada' }
      await step(page, chapter, 1, 'Público, 1 o 2 días, y sus datos.', dialog.getByRole('region', { name: 'Entrada' }), { hold: 1100 })
      await focus(page, null)
      await choose(page, dialog.getByRole('radio', { name: /^PÚBLICO GENERAL 2 DÍAS/ }))
      await fill(page, dialog.getByLabel('DNI'), '30111222', { touch: true })
      await fill(page, dialog.getByLabel('Nombre y apellido'), 'Juana Pérez')
      await fill(page, dialog.getByLabel('Email'), 'juana@gmail.com')
      await step(page, chapter, 2, 'Cobrás: efectivo, o mirá la transferencia en su celular.', dialog.getByRole('region', { name: 'Cobro' }), { hold: 1300 })
      await focus(page, null)
      await choose(page, dialog.getByRole('radio', { name: /^Efectivo/ }))
      const enable = dialog.getByRole('button', { name: /Habilitar entrada/ })
      await step(page, chapter, 3, 'Habilitar entrada: el QR sale acá y por mail.', enable, { hold: 900 })
      await focus(page, null)
      await tap(page, enable, { after: 1800 })
    },
  },
]

/** `intro`: portada al empezar (o null para arrancar en la pantalla). */
async function recordPart(part, { intro, introHold = 0, outro, outroHold }) {
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: SIZE,
    deviceScaleFactor: SCALE,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    colorScheme: 'light',
  })
  await context.addInitScript(OVERLAY)
  await context.addInitScript(STATION_SKIN)
  try {
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error('pageerror', error.message))
    await page.goto(`${STORYBOOK}/iframe.html?viewMode=story&id=${part.story}&globals=theme:light`)
    await page.waitForFunction(() => window.__tut && document.body)
    // La portada tapa la carga de la story; sin intro se saca antes de grabar.
    await cover(page, intro ?? OPENING, 0, { instant: true })
    await page.waitForSelector(part.ready, { timeout: 60_000 })
    await loadBrandFonts(page)
    await pause(page, 1500)
    if (!intro) {
      await page.evaluate(() => window.__tut.hideCard())
      await pause(page, 700)
    }
    const stop = await startScreencast(page, SIZE, { scale: SCALE })
    if (intro) {
      await pause(page, introHold)
      await page.evaluate(() => window.__tut.hideCard())
      await pause(page, HIDE_MS)
    }
    await part.run(page)
    await focus(page, null)
    if (outro) await cover(page, outro, outroHold)
    return stop()
  } finally {
    await browser.close()
  }
}

const ffmpeg = (argv) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...argv])

async function main() {
  mkdirSync(path.dirname(OUT), { recursive: true })
  const workDir = mkdtempSync(path.join(tmpdir(), 'reel-seguridad-30s-'))
  try {
    // Parte 1: apertura + «Aprobar QRs». Parte 2: venta y el cierre.
    const approve = await recordPart(PARTS[0], { intro: OPENING, introHold: OPENING_HOLD, outro: null })
    const sell = await recordPart(PARTS[1], { intro: null, outro: CLOSING, outroHold: 3600 })
    const clips = [approve, sell].map((capture, i) => {
      const webm = path.join(workDir, `part-${i}.webm`)
      encode(joinCaptures([capture]), webm, SIZE, { scale: SCALE })
      return webm
    })

    // Apertura | escaneo acelerado | Aprobar QRs | venta. La primera parte se
    // corta cuando la portada de apertura ya se fue.
    const norm = ['-vf', 'scale=780:1520,fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-an']
    const opening = path.join(workDir, 'opening.mp4')
    const afterOpening = path.join(workDir, 'approve.mp4')
    const cut = String(OPENING_HOLD / 1000)
    ffmpeg(['-i', clips[0], '-t', cut, ...norm, opening])
    ffmpeg(['-ss', String((OPENING_HOLD + HIDE_MS) / 1000), '-i', clips[0], ...norm, afterOpening])
    const scan = path.join(workDir, 'scan.mp4')
    ffmpeg([
      '-ss', String(SCAN_FROM), '-to', String(SCAN_TO), '-i', SCAN_CHAPTER,
      '-vf', `setpts=PTS/${SCAN_SPEED},scale=780:1520,fps=30,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-an', scan,
    ])
    const sellClip = path.join(workDir, 'sell.mp4')
    ffmpeg(['-i', clips[1], ...norm, sellClip])
    const list = path.join(workDir, 'list.txt')
    writeFileSync(list, [opening, scan, afterOpening, sellClip].map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'))
    const joined = path.join(workDir, 'joined.mp4')
    ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined])

    ffmpeg([
      '-i', joined, '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-vf', 'scale=-2:1920:flags=lanczos,pad=1080:1920:(ow-iw)/2:0:color=0xf5faff,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-c:a', 'aac', '-b:a', '64k', '-shortest',
      '-movflags', '+faststart', OUT,
    ])
    console.log(`✓ ${path.relative(ROOT, OUT)}`)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
