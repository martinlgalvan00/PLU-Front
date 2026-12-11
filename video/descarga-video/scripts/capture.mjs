#!/usr/bin/env node
/**
 * Toma real del flujo "descargar tu video de competidor": credencial de la
 * story Demo/TutorialAtleta (persona ficticia) → Compartir en redes → modal
 * de historias (arma el video «Compito en» solo) → Guardar en la galería.
 * Android emulado (así el botón es «Guardar en la galería» y baja el mp4).
 *
 *   npx storybook dev -p 6091 --no-open      (desde la raíz del repo)
 *   node video/descarga-video/scripts/capture.mjs
 *
 * Sale a assets/app/flujo.mp4 (screencast CDP a 2x, 30 fps constantes),
 * assets/app/marks.json (toques y momentos, en segundos del mp4) y
 * assets/app/historia.mp4 (el video que se descargó, tal cual).
 */
import { mkdirSync, writeFileSync, renameSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { encode, startScreencast } from '../../../scripts/lib/tutorialRecorder.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.resolve(HERE, '..', 'assets', 'app')
mkdirSync(OUT, { recursive: true })
const SB = process.env.SB ?? 'http://localhost:6091'
const SIZE = { width: 390, height: 764 }
const SCALE = 2

const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({
  viewport: SIZE, deviceScaleFactor: SCALE, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  acceptDownloads: true, locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires',
})
const page = await ctx.newPage()
await page.routeWebSocket(/.*/, (ws) => ws.close())
await page.goto(`${SB}/iframe.html?id=demo-tutorialatleta--credencial&viewMode=story`, { waitUntil: 'commit' })
await page.locator('.account-qr').first().waitFor({ timeout: 90_000 })
// Sin barras de desplazamiento (en un teléfono no se ven).
await page.addStyleTag({ content: '::-webkit-scrollbar{display:none} *{scrollbar-width:none}' })
await page.waitForTimeout(2500)

/** Desplazamiento con inercia, como un dedo que suelta (ease-out). */
async function glide(target, to, ms) {
  await page.evaluate(([sel, y, d]) => new Promise((done) => {
    const el = sel ? document.querySelector(sel) : document.scrollingElement
    const from = el.scrollTop, t0 = performance.now()
    const ease = (t) => 1 - Math.pow(1 - t, 4)
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / d)
      el.scrollTop = from + (y - from) * ease(p)
      p < 1 ? requestAnimationFrame(tick) : done()
    }
    requestAnimationFrame(tick)
  }), [target, to, ms])
}

const marks = {}
let t0 = 0
const now = () => Date.now() / 1000 - t0
const mark = (name, extra = {}) => { marks[name] = { t: +now().toFixed(3), ...extra } }

async function touch(name, locator) {
  const box = await locator.boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  mark(name, { x: +(x / SIZE.width).toFixed(4), y: +(y / SIZE.height).toFixed(4) })
  await page.touchscreen.tap(x, y)
}

const stop = await startScreencast(page, SIZE, { scale: SCALE })
await page.waitForTimeout(400)
t0 = Date.now() / 1000
await page.mouse.move(1, 1) // nada
await page.waitForTimeout(1600)

// 1. Credencial → «Compartir en redes».
const share = page.getByRole('button', { name: /Compartir en redes/ })
const shareTop = await share.evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
mark('scroll1')
await glide(null, Math.max(0, shareTop - SIZE.height * 0.62), 1100)
await page.waitForTimeout(700)
await touch('tapShare', share)

// 2. El modal arma el video solo.
const dialog = page.getByRole('dialog')
await dialog.waitFor()
mark('modal')
await dialog.locator('.share-story__progress').first().waitFor({ timeout: 30_000 }).then(() => mark('progress')).catch(() => {})
await dialog.locator('video.share-story__video').first().waitFor({ timeout: 180_000 })
mark('ready')
await page.waitForTimeout(5200)

// 3. Bajar hasta «Guardar en la galería» y tocar.
const save = dialog.getByRole('button', { name: /Guardar en la galer/ })
const scroller = await dialog.evaluate((d) => {
  let el = d
  while (el && el.scrollHeight <= el.clientHeight + 2) el = el.parentElement
  if (!el) return null
  el.setAttribute('data-cap-scroller', '')
  return '[data-cap-scroller]'
})
const saveTop = await save.evaluate((el) => {
  const s = document.querySelector('[data-cap-scroller]')
  return el.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop
})
mark('scroll2')
await glide(scroller, saveTop - SIZE.height * 0.6, 1300)
await page.waitForTimeout(800)
const download = page.waitForEvent('download', { timeout: 60_000 })
await touch('tapSave', save)
const file = await download
mark('saved')
await file.saveAs(path.join(OUT, 'historia.mp4'))
await page.waitForTimeout(3200)
mark('end')

const capture = await stop()
await browser.close()
// El mp4 arranca en el primer cuadro del screencast: correr las marcas.
const lead = t0 - capture.frames[0].receivedAt
for (const m of Object.values(marks)) m.t = +(m.t + lead).toFixed(3)
writeFileSync(path.join(OUT, 'marks.json'), JSON.stringify({ size: SIZE, scale: SCALE, file: file.suggestedFilename(), marks }, null, 2))
encode(capture, path.join(OUT, 'flujo.mp4'), SIZE, { scale: SCALE, codec: 'h264', crf: 14 })
console.log(JSON.stringify(marks, null, 1))
