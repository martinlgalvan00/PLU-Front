import { chromium } from 'playwright'
import { ARGS } from './persona.mjs'
const OUT = process.argv[2]
const SB = 'http://localhost:6091'
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ viewport: { width: 390, height: 764 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' })
const page = await ctx.newPage()
await page.routeWebSocket(/.*/, (ws) => ws.close())
page.on('request', (r) => { if (/\/api\//.test(r.url())) console.log('api', r.method(), r.url().replace(SB, '')) })
const id = 'pages-account-athleteprofilepage--inicio'
await page.goto(`${SB}/iframe.html?id=${id}&viewMode=story`, { waitUntil: 'commit' })
await page.waitForFunction(() => document.querySelector('#storybook-root')?.children.length > 0, null, { timeout: 120000 })
await page.waitForTimeout(2000)
await page.evaluate(([storyId, a]) => window.__STORYBOOK_ADDONS_CHANNEL__.emit('updateStoryArgs', { storyId, updatedArgs: a }), [id, ARGS])
await page.waitForTimeout(2000)
await page.screenshot({ path: `${OUT}/a-home.png` })
await page.getByRole('tab', { name: /Torneos/ }).first().click()
await page.waitForTimeout(1500)
await page.screenshot({ path: `${OUT}/a-torneos.png`, fullPage: true })
await page.getByRole('tab', { name: /Credencial/ }).first().click()
await page.waitForTimeout(2500)
await page.screenshot({ path: `${OUT}/a-cred.png`, fullPage: true })
await browser.close()
