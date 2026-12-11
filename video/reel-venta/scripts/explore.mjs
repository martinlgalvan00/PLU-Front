#!/usr/bin/env node
/**
 * Recorre la story Demo/ReelVenta y saca una foto de cada paso, para decidir
 * qué filmar. No graba video. `node video/reel-venta/scripts/explore.mjs <carpeta>`
 */
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { SKIN, loadBrandFonts } from '../../../scripts/lib/tutorialSkin.mjs'
import { AVAILABILITY } from './availability.mjs'

const OUT = process.argv[2]
mkdirSync(OUT, { recursive: true })
const SB = process.env.SB ?? 'http://localhost:6093'
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'es-AR',
  timezoneId: 'America/Argentina/Buenos_Aires', colorScheme: 'dark',
})
await ctx.addInitScript(SKIN)
const page = await ctx.newPage()
await page.routeWebSocket(/.*/, (ws) => ws.close())
await page.route('**/api/tickets/availability/**', (r) =>
  r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AVAILABILITY) }))
await page.route('**/api/**', (r) => r.fallback())
page.on('pageerror', (e) => console.error('pageerror', e.message))
await page.goto(`${SB}/iframe.html?viewMode=story&id=demo-reelventa--compra&globals=theme:dark`, { waitUntil: 'commit' })
await page.waitForSelector('.ticket-flow-steps', { timeout: 120_000 })
await loadBrandFonts(page)
await page.waitForTimeout(1500)
let n = 0
const shot = async (name) => {
  await page.screenshot({ path: path.join(OUT, `${String(++n).padStart(2, '0')}-${name}.png`) })
  console.log('shot', name)
}
await shot('top')
const buttons = () => page.evaluate(() => [...document.querySelectorAll('button,input[type=radio],label')]
  .filter((b) => b.offsetParent)
  .map((b) => (b.getAttribute('aria-label') || b.innerText || b.value || '').trim().replace(/\s+/g, ' '))
  .filter(Boolean).slice(0, 80).join(' | '))
const steps = (process.env.STEPS ?? '').split(';').filter(Boolean)
for (const s of steps) {
  const [kind, arg] = s.split('=')
  if (kind === 'click') await page.getByRole('button', { name: new RegExp(arg, 'i') }).first().click()
  if (kind === 'text') await page.getByText(new RegExp(arg, 'i')).first().click()
  if (kind === 'scroll') await page.evaluate((y) => scrollBy(0, Number(y)), arg)
  if (kind === 'file') await page.locator('input[type=file]').first().setInputFiles(arg)
  await page.waitForTimeout(1200)
  await shot(s.replace(/[^a-z0-9]+/gi, '_').slice(0, 30))
}
console.log(await buttons())
await browser.close()
