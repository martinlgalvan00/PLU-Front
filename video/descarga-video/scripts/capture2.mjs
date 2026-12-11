#!/usr/bin/env node
/**
 * Toma real v5 (24 s, con el nombre del usuario): ingreso → Inicio → Torneos
 * (inscripción confirmada) → Ver credencial → Compartir en redes → el modal
 * arma «Compito en» → Guardar en la galería. Android emulado, como capture.mjs.
 *
 *   npx storybook dev -p 6091 --no-open      (desde la raíz del repo)
 *   node video/descarga-video/scripts/capture2.mjs
 *
 * Sale a assets/app2/: ingreso.mp4, cuenta.mp4, marks.json, historia.mp4.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { encode, startScreencast } from '../../../scripts/lib/tutorialRecorder.mjs'
import { ARGS } from './persona.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.resolve(HERE, '..', 'assets', 'app2')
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

async function open(id) {
  await page.goto(`${SB}/iframe.html?id=${id}&viewMode=story`, { waitUntil: 'commit' })
  await page.waitForFunction(() => document.querySelector('#storybook-root')?.children.length > 0, null, { timeout: 120_000 })
  await page.addStyleTag({ content: '::-webkit-scrollbar{display:none} *{scrollbar-width:none}' })
}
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
const docTop = (loc) => loc.evaluate((el) => el.getBoundingClientRect().top + window.scrollY)

let marks = {}
let t0 = 0
const now = () => Date.now() / 1000 - t0
const mark = (name, extra = {}) => { marks[name] = { t: +now().toFixed(3), ...extra } }
async function touch(name, locator) {
  const box = await locator.boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  mark(name, { x: +(x / SIZE.width).toFixed(4), y: +(y / SIZE.height).toFixed(4), box: [box.x, box.y, box.width, box.height].map((v) => +v.toFixed(1)) })
  await page.touchscreen.tap(x, y)
}
async function record(name, fn) {
  marks = {}
  const stop = await startScreencast(page, SIZE, { scale: SCALE })
  await page.waitForTimeout(400)
  t0 = Date.now() / 1000
  await fn()
  const capture = await stop()
  const lead = t0 - capture.frames[0].receivedAt
  for (const m of Object.values(marks)) m.t = +(m.t + lead).toFixed(3)
  encode(capture, path.join(OUT, `${name}.mp4`), SIZE, { scale: SCALE, codec: 'h264', crf: 14 })
  return marks
}
const all = {}

// A. Ingreso.
await open('demo-tutorialdescarga--ingreso')
await page.waitForTimeout(2500)
all.ingreso = await record('ingreso', async () => {
  await page.waitForTimeout(900)
  await touch('tapEmail', page.getByLabel(/Email/i).first())
  await page.waitForTimeout(250)
  mark('typeEmail')
  await page.keyboard.type('agustin@ejemplo.com', { delay: 55 })
  await page.waitForTimeout(250)
  await touch('tapPass', page.getByLabel(/Contraseña/i).first())
  await page.waitForTimeout(200)
  mark('typePass')
  await page.keyboard.type('pitbull2026', { delay: 50 })
  await page.waitForTimeout(400)
  await touch('tapLogin', page.getByRole('button', { name: /^Ingresar/ }))
  await page.waitForTimeout(1200)
  mark('end')
})

// B. La cuenta.
const id = 'pages-account-athleteprofilepage--inicio'
await open(id)
await page.waitForTimeout(1500)
await page.evaluate(([storyId, a]) => window.__STORYBOOK_ADDONS_CHANNEL__.emit('updateStoryArgs', { storyId, updatedArgs: a }), [id, ARGS])
await page.locator('.account-page--design, main').first().waitFor()
await page.waitForTimeout(2500)
let file = null
all.cuenta = await record('cuenta', async () => {
  await page.waitForTimeout(1800)
  mark('home')
  // Torneos: la inscripción confirmada.
  await touch('tapTorneos', page.getByRole('tab', { name: /Torneos/ }).first())
  await page.waitForTimeout(900)
  const verCred = page.getByText('Ver credencial', { exact: true }).last()
  mark('scrollTorneos')
  await glide(null, Math.max(0, (await docTop(verCred)) - SIZE.height * 0.7), 1000)
  await page.waitForTimeout(1500)
  await touch('tapVerCred', verCred)
  await page.waitForTimeout(400)
  await glide(null, Math.max(0, (await docTop(page.locator('.account-qr').first())) - 90), 700)
  mark('cred')
  await page.waitForTimeout(1900)
  // Compartir en redes.
  const share = page.getByRole('button', { name: /Compartir en redes/ })
  mark('scrollShare')
  await glide(null, Math.max(0, (await docTop(share)) - SIZE.height * 0.62), 1100)
  await page.waitForTimeout(500)
  await page.evaluate(([storyId, a]) => {
    // El video sale sin cuenta regresiva (pedido del usuario): reloj de la
    // página al 15/12 y la inscripción fechada adelante para que la
    // credencial la siga mostrando. Fecha del cartel: la del torneo (12–13/12).
    const Real = Date, OFF = new Real('2026-12-15T12:00:00-03:00').getTime() - Real.now()
    class D extends Real { constructor(...x) { x.length ? super(...x) : super(Real.now() + OFF) } static now() { return Real.now() + OFF } }
    D.UTC = Real.UTC; D.parse = Real.parse; window.Date = D
    const regs = a.registrations.map((r) => ({ ...r, eventStartsAt: '2027-12-12T09:00:00-03:00' }))
    window.__STORYBOOK_ADDONS_CHANNEL__.emit('updateStoryArgs', { storyId, updatedArgs: { registrations: regs, events: a.events.map((e) => ({ ...e })) } })
  }, [id, ARGS])
  await page.waitForTimeout(500)
  await touch('tapShare', share)
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  mark('modal')
  await dialog.locator('.share-story__progress').first().waitFor({ timeout: 30_000 }).then(() => mark('progress')).catch(() => {})
  await dialog.locator('video.share-story__video').first().waitFor({ timeout: 180_000 })
  mark('ready')
  await page.waitForTimeout(4200)
  const save = dialog.getByRole('button', { name: /Guardar en la galer/ })
  await dialog.evaluate((d) => {
    let el = d
    while (el && el.scrollHeight <= el.clientHeight + 2) el = el.parentElement
    el?.setAttribute('data-cap-scroller', '')
  })
  const saveTop = await save.evaluate((el) => {
    const s = document.querySelector('[data-cap-scroller]')
    return el.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop
  })
  mark('scrollSave')
  await glide('[data-cap-scroller]', saveTop - SIZE.height * 0.6, 1300)
  await page.waitForTimeout(700)
  const download = page.waitForEvent('download', { timeout: 60_000 })
  await touch('tapSave', save)
  file = await download
  mark('saved')
  await file.saveAs(path.join(OUT, 'historia.mp4'))
  await page.waitForTimeout(2500)
  mark('end')
})
await browser.close()
writeFileSync(path.join(OUT, 'marks.json'), JSON.stringify({ size: SIZE, scale: SCALE, file: file.suggestedFilename(), ...all }, null, 2))
console.log(JSON.stringify(all, null, 1))
