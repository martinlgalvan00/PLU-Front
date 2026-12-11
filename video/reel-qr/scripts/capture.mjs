#!/usr/bin/env node
/**
 * Filma las pantallas reales del reel de venta (tema oscuro, 390×844 a 2×):
 *   compra  → story Demo/ReelVenta: /entradas del Pitbull con los tipos y precios
 *             publicados, elegir 1 día, datos precargados, pago por
 *             transferencia, alias, comprobante enviado.
 *   wallet  → Mis entradas: el pase con el QR y «Mostrar en la puerta».
 *   athletePass → la credencial del atleta en vivo (14 s, el reloj corre).
 * Las tomas del puesto (gate, athlete, used, offline) son las de video/entrada-flujo. Datos ficticios (Lucía Ferraro); ninguna API real: los
 * medios de pago salen de availability.mjs vía `page.route`.
 *
 *   1. Storybook propio:  npx storybook dev -p 6093 --no-open --ci   (desde la raíz)
 *   2. Capturar:          node video/reel-qr/scripts/capture.mjs [--only=compra]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { encode, pause, startScreencast } from '../../../scripts/lib/tutorialRecorder.mjs'
import { SKIN, loadBrandFonts } from '../../../scripts/lib/tutorialSkin.mjs'
import { AVAILABILITY } from './availability.mjs'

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
const SHIFT = args.at ? new Date(args.at).getTime() - Date.now() : 0
const STORYBOOK = args.storybook ?? 'http://localhost:6093'
const ONLY = args.only ? new Set(args.only.split(',')) : null

// La story de la billetera trae la sede y el nombre de otra persona.
const SWAP = `
  (() => {
    const swap = [[/Maximal Strength Club/g, 'La Troupé, Banfield'], [/Agust[ií]n Di [Ss]anto/g, 'Lucía Ferraro'], [/30111222/g, '30000000']]
    const fix = (node) => {
      if (!node) return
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
const CLEAN = `
  addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style')
    s.textContent = '::-webkit-scrollbar{display:none} *{caret-color:transparent !important; scrollbar-width:none}'
    document.head.append(s)
  })
`

/** Desplazamiento con inercia, como un dedo que suelta. */
const glide = (page, to, ms) => page.evaluate(([y, d]) => new Promise((done) => {
  const el = document.scrollingElement
  const from = el.scrollTop
  const t0 = performance.now()
  const ease = (t) => 1 - Math.pow(1 - t, 4)
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / d)
    el.scrollTop = from + (y - from) * ease(p)
    if (p < 1) requestAnimationFrame(tick)
    else done()
  }
  requestAnimationFrame(tick)
}), [to, ms])

/** Lleva `locator` a `y` css desde arriba de la pantalla, deslizando. */
async function bring(page, locator, y, ms = 700) {
  const box = await locator.boundingBox()
  const top = await page.evaluate(() => document.scrollingElement.scrollTop)
  await glide(page, Math.max(0, top + box.y - y), ms)
}

async function open({ story }) {
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: SIZE, deviceScaleFactor: SCALE, locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires', colorScheme: 'dark', hasTouch: false,
  })
  await context.addInitScript(SKIN)
  await context.addInitScript(SWAP)
  await context.addInitScript(CLEAN)
  await context.addInitScript(() => {
    window.localStorage.setItem('plu-motion-preference', 'aesthetic')
    window.localStorage.setItem('plu-cookie-consent', JSON.stringify({ necessary: true, analytics: false }))
  })
  const page = await context.newPage()
  if (args.at) await page.clock.setSystemTime(new Date(Date.now() + SHIFT))
  await page.routeWebSocket(/.*/, (ws) => ws.close())
  await page.route('**/api/tickets/availability/**', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AVAILABILITY) }))
  page.on('pageerror', (e) => { if (!/WebSocket/.test(e.message)) console.error('pageerror', e.message) })
  return { browser, page, url: `${STORYBOOK}/iframe.html?viewMode=story&id=${story}&globals=theme:dark` }
}

async function take(name, setup, run) {
  const { browser, page, url } = await open(setup)
  try {
    await page.goto(url, { waitUntil: 'commit' })
    await setup.ready(page)
    await loadBrandFonts(page)
    await pause(page, 1200)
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
    await run({ page, mark, tap })
    const capture = await stop()
    const out = path.join(OUT, `${name}.mp4`)
    encode(capture, out, SIZE, { scale: SCALE, codec: 'h264', crf: 16 })
    const all = existsSync(MARKS_FILE) ? JSON.parse(readFileSync(MARKS_FILE, 'utf8')) : {}
    all[name] = marks
    writeFileSync(MARKS_FILE, JSON.stringify(all, null, 2))
    console.log(`✓ ${name}`, JSON.stringify(marks))
  } catch (error) {
    await page.screenshot({ path: path.join(tmpdir(), `reel-venta-${name}-error.png`) }).catch(() => {})
    throw error
  } finally {
    await browser.close()
  }
}

const RECEIPT = path.join(tmpdir(), 'comprobante-transferencia.png')

const TAKES = {
  /* Venta en la puerta: el mostrador carga a quien paga en efectivo y le emite el QR en el acto. */
  mostrador: {
    story: 'demo-reelmostrador--mostrador',
    ready: (page) => page.waitForSelector('.admin-manual-ticket-sale__form', { timeout: 120_000 }),
    async run({ page, mark, tap }) {
      await mark('start')
      await pause(page, 900)
      const name = page.getByLabel('Nombre y apellido').first()
      await tap('nombre', name, 150)
      await page.keyboard.type('Martín Sosa', { delay: 70 })
      await pause(page, 300)
      await tap('dni', page.getByLabel('DNI').first(), 150)
      await page.keyboard.type('31000000', { delay: 60 })
      await pause(page, 300)
      const type = page.getByLabel('Tipo de entrada').first()
      await mark('tipo', type)
      await type.selectOption('pg1')
      await pause(page, 700)
      const email = page.getByLabel('Email').first()
      await bring(page, email, 420, 600)
      await tap('email', email, 150)
      await page.keyboard.type('martin.sosa@example.com', { delay: 40 })
      await pause(page, 500)
      await mark('efectivo', page.getByText(/efectivo/i).first())
      await pause(page, 700)
      await tap('cobrar', page.getByRole('button', { name: /Cobrar y emitir/ }).first(), 300)
      const done = page.locator('.admin-manual-ticket-sale__sold-ticket').first()
      await done.waitFor({ timeout: 10_000 })
      await mark('emitida', done)
      await page.locator('.admin-manual-ticket-sale__sold-ticket img').first().waitFor({ timeout: 10_000 }).catch(() => {})
      await pause(page, 3200)
    },
  },
  compra: {
    story: 'demo-reelventa--compra',
    ready: (page) => page.waitForSelector('.ticket-flow-steps', { timeout: 120_000 }),
    async run({ page, mark, tap }) {
      await mark('hero', page.getByText(/^Desde/).first())
      await pause(page, 1500)
      await tap('comprar', page.getByText(/^Comprar entradas/).first(), 1300)
      await mark('lista')
      const plus = page.getByRole('button', { name: 'Sumar Público General 1 Día' })
      await tap('sumar', plus, 900)
      await mark('total', page.locator('.ticket-purchase__summary, [class*="summary"]').last())
      await tap('continuar', page.getByRole('button', { name: /^Continuar/ }).first(), 1500)
      await mark('datos')
      await tap('alPago', page.getByRole('button', { name: /Continuar al pago/ }).first(), 1200)
      await mark('pago', page.getByText('Transferencia bancaria').first())
      await mark('efectivo', page.getByText('Efectivo en el lugar').first())
      await pause(page, 1400)
      await tap('reservar', page.getByRole('button', { name: /Reservar y ver/ }).first(), 1200)
      await mark('orden')
      const alias = page.getByText('maximal.plu').first()
      await bring(page, alias, 300, 800)
      await pause(page, 200)
      await mark('alias', alias)
      await pause(page, 1500)
      const drop = page.locator('.ticket-purchase__proof-dropzone').first()
      await bring(page, drop, 430, 800)
      await pause(page, 300)
      const chooser = page.waitForEvent('filechooser')
      await tap('adjuntar', drop, 0)
      await (await chooser).setFiles(RECEIPT)
      await pause(page, 900)
      await mark('adjunto', drop)
      await tap('enviar', page.getByRole('button', { name: /Enviar comprobante/ }).first(), 300)
      const ok = page.locator('.ticket-purchase__proof-success').first()
      await ok.waitFor({ timeout: 10_000 })
      await mark('enviado', ok)
      await pause(page, 2200)
    },
  },
  /* Atleta: el pase en vivo (anillo y hora con segundos), largo para no congelar el reloj. */
  athletePass: {
    story: 'ui-credentialdoorpass--listo',
    ready: (page) => page.waitForSelector('.door-pass__live-time', { timeout: 120_000 }),
    async run({ page, mark }) {
      await mark('start')
      await pause(page, 14_000)
    },
  },
  wallet: {
    story: 'cuenta-buyerticketswallet--con-beneficios',
    ready: (page) => page.waitForSelector('.buyer-tickets-wallet__stage', { timeout: 120_000 }),
    async run({ page, mark, tap }) {
      await mark('start')
      await mark('qr', page.locator('[data-pass-capture]').first())
      await pause(page, 3200)
      const door = page.getByRole('button', { name: 'Mostrar en la puerta', exact: true }).first()
      await bring(page, door, 560, 800)
      await pause(page, 500)
      await tap('door', door, 300)
      await mark('doorOpen')
      await pause(page, 3500)
    },
  },
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  if (!existsSync(RECEIPT)) {
    // Un PNG cualquiera: en pantalla sólo se ve el nombre del archivo y el peso.
    writeFileSync(RECEIPT, Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64'))
  }
  for (const [name, setup] of Object.entries(TAKES)) {
    if (ONLY && !ONLY.has(name)) continue
    await take(name, setup, setup.run)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
