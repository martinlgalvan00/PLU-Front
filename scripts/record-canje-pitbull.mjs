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
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { OVERLAY, encode, focus, joinCaptures, pause, startScreencast, step, tap } from './lib/tutorialRecorder.mjs'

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

const dataUri = (file) =>
  `data:image/png;base64,${readFileSync(path.join(ROOT, 'src', 'assets', 'brand', file)).toString('base64')}`
const PITBULL_MARK = dataUri('logo-pitbullclassic2.png')
const PLU_LOGO = dataUri('plu-official-logo-ui.png')

/* ── Piel del video ───────────────────────────────────────────────────────
 * La misma capa del grabador (portada, banda, foco y toque), vestida con la
 * marca para una pieza pública: obsidiana, celeste como único acento, titular
 * en Barlow Condensed. Corre después de OVERLAY y le gana por especificidad. */
const SKIN = `
  (() => {
    const fonts = document.createElement('link')
    fonts.rel = 'stylesheet'
    fonts.href = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Poppins:wght@400;500;600;700&display=swap'
    const css = document.createElement('style')
    css.textContent = \`
      html body #tut-card { background: radial-gradient(120% 70% at 50% 0%, #101e30 0%, #05070a 62%);
        color: #f5faff; gap: 0; padding: 0 30px 40px; justify-content: center;
        font-family: Poppins, system-ui, sans-serif; transition: opacity .4s cubic-bezier(.2,.8,.2,1); }
      html body #tut-card > * { animation: canje-in .48s cubic-bezier(.2,.8,.2,1) both; }
      html body #tut-card > *:nth-child(2) { animation-delay: .06s; }
      html body #tut-card > *:nth-child(3) { animation-delay: .12s; }
      html body #tut-card > *:nth-child(4) { animation-delay: .18s; }
      html body #tut-card > *:nth-child(5) { animation-delay: .24s; }
      @keyframes canje-in { from { opacity: 0; transform: translateY(12px); } }
      html body #tut-card .k { font-size: 12px; font-weight: 600; color: #75bfea;
        letter-spacing: .16em; text-transform: uppercase; margin-bottom: 14px; }
      html body #tut-card .r { display: block; width: 40px; height: 3px; border-radius: 2px; background: #75bfea; margin: 20px 0 0; }
      html body #tut-card .t { margin: 0; font-family: 'Barlow Condensed', Poppins, sans-serif; font-weight: 700;
        font-size: 54px; line-height: .94; letter-spacing: 0; text-transform: uppercase; max-width: 9ch; }
      html body #tut-card .s { font-size: 16px; line-height: 1.5; color: #a8b7c8; margin: 18px 0 0; max-width: 28ch; text-wrap: pretty; }
      html body #tut-card .mark { width: 104px; height: 104px; border-radius: 50%; margin-bottom: 30px;
        box-shadow: 0 0 0 1px rgba(117,191,234,.35), 0 18px 40px rgba(0,0,0,.45); }
      html body #tut-card .meta { display: grid; gap: 4px; margin-top: 22px; font-size: 15px; line-height: 1.45; color: #dce7f0; }
      html body #tut-card .meta span + span { color: #a8b7c8; }
      html body #tut-card .list { list-style: none; margin: 26px 0 0; padding: 0; display: grid; }
      html body #tut-card .list li { padding: 15px 0; border-top: 1px solid rgba(220,231,240,.12);
        font-size: 17px; line-height: 1.4; font-weight: 500; text-wrap: pretty; }
      html body #tut-card .list li:last-child { border-bottom: 1px solid rgba(220,231,240,.12); }
      html body #tut-card .list b { display: block; font-weight: 600; color: #75bfea; font-size: 12px;
        letter-spacing: .14em; text-transform: uppercase; margin-bottom: 3px; }
      html body #tut-card .foot { position: absolute; left: 30px; right: 30px; bottom: 34px; display: flex;
        align-items: center; justify-content: space-between; font-size: 12px; color: #a8b7c8; letter-spacing: .04em;
        animation: none; }
      html body #tut-card .foot img { height: 26px; width: auto; }
      html body #tut-band { background: #0c1118; border-top: 1px solid rgba(220,231,240,.1); color: #f5faff; gap: 12px; }
      html body #tut-band .dots i { background: rgba(220,231,240,.16); width: 22px; }
      html body #tut-band .dots i.on { background: #75bfea; }
      html body #tut-band p { font-size: 18px; line-height: 1.35; letter-spacing: -.005em; text-wrap: pretty; }
      html body #tut-spot { border-radius: 16px;
        box-shadow: 0 0 0 1.5px rgba(117,191,234,.9), 0 0 0 200vmax rgba(5,7,10,.66); }
      html body #tut-dot { background: rgba(245,250,255,.28); border-color: #f5faff; }
      html body .tut-ring { border-color: #75bfea; }
      @media (prefers-reduced-motion: reduce) { html body #tut-card > * { animation: none; } }
    \`
    const add = () => document.head.append(fonts, css)
    if (document.head) add(); else addEventListener('DOMContentLoaded', add)
  })()
`

/** Portada con contenido propio (marca, lista): el mismo nodo que la del grabador. */
async function cover(page, html, hold) {
  await page.evaluate((markup) => {
    window.__tut.card({ title: '' })
    document.getElementById('tut-card').innerHTML = markup
  }, html)
  if (hold) await pause(page, hold)
}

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
