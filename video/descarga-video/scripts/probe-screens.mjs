import { chromium } from 'playwright'
const OUT = process.argv[2]
const SB = 'http://localhost:6091'
const NAME = 'Agustín Di Santo'
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ viewport: { width: 390, height: 764 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' })
const page = await ctx.newPage()
await page.routeWebSocket(/.*/, (ws) => ws.close())
async function open(id) {
  await page.goto(`${SB}/iframe.html?id=${id}&viewMode=story`, { waitUntil: 'commit' })
  await page.waitForFunction(() => document.querySelector('#storybook-root')?.children.length > 0, null, { timeout: 120000 })
  await page.waitForTimeout(2500)
}
async function setArgs(id, updatedArgs) {
  await page.evaluate(([storyId, a]) => window.__STORYBOOK_ADDONS_CHANNEL__.emit('updateStoryArgs', { storyId, updatedArgs: a }), [id, updatedArgs])
  await page.waitForTimeout(1500)
}
await open('demo-tutorialdescarga--ingreso')
await page.screenshot({ path: `${OUT}/s-login.png`, fullPage: true })
const id = 'pages-account-athleteprofilepage--inicio'
await open(id)
const athlete = await page.evaluate(() => null)
await setArgs(id, { athlete: { id: 'ath-story-profile', fullName: NAME, division: 'Open', category: 'Raw', photoUrl: null, emailVerified: true, credentialToken: 'PLU-ARG-2026-001' }, session: { role: 'athlete_plu', athleteId: 'ath-story-profile', name: NAME } })
await page.screenshot({ path: `${OUT}/s-home.png`, fullPage: true })
console.log((await page.locator('button, a[role=tab], [role=tab]').evaluateAll((b) => b.map((x) => x.textContent.trim()).filter(Boolean))).slice(0, 40).join(' | '))
await browser.close()
