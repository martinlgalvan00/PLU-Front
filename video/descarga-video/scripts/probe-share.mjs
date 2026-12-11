// Prueba: ¿el video «Compito en» sale sin cuenta regresiva si el reloj de la
// página pasa al 15/12 justo antes de abrir la credencial?
import { chromium } from 'playwright'
import { ARGS } from './persona.mjs'
const OUT = process.argv[2]
const SB = 'http://localhost:6091'
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ viewport: { width: 390, height: 764 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' })
const page = await ctx.newPage()
await page.routeWebSocket(/.*/, (ws) => ws.close())
const id = 'pages-account-athleteprofilepage--inicio'
await page.goto(`${SB}/iframe.html?id=${id}&viewMode=story`, { waitUntil: 'commit' })
await page.waitForFunction(() => document.querySelector('#storybook-root')?.children.length > 0, null, { timeout: 120000 })
await page.waitForTimeout(1500)
await page.evaluate(([storyId, a]) => window.__STORYBOOK_ADDONS_CHANNEL__.emit('updateStoryArgs', { storyId, updatedArgs: a }), [id, ARGS])
await page.waitForTimeout(1500)
await page.getByRole('tab', { name: /Credencial/ }).first().click()
await page.waitForTimeout(2000)
await page.evaluate(([storyId, a]) => {
  // Reloj de la página al 15/12 (el video no muestra cuenta regresiva) y la
  // inscripción fechada adelante para que la credencial la siga mostrando.
  const Real = Date, OFF = new Real('2026-12-15T12:00:00-03:00').getTime() - Real.now()
  class D extends Real { constructor(...x) { x.length ? super(...x) : super(Real.now() + OFF) } static now() { return Real.now() + OFF } }
  D.UTC = Real.UTC; D.parse = Real.parse; window.Date = D
  const regs = a.registrations.map((r) => ({ ...r, eventStartsAt: '2027-12-12T09:00:00-03:00' }))
  window.__STORYBOOK_ADDONS_CHANNEL__.emit('updateStoryArgs', { storyId, updatedArgs: { registrations: regs, events: a.events.map((e) => ({ ...e })) } })
}, [id, ARGS])
await page.waitForTimeout(1500)
await page.screenshot({ path: `${OUT}/p-cred.png` })
console.log('competencia visible:', await page.getByText('Ronda 2.B').count())
await page.getByRole('button', { name: /Compartir en redes/ }).click()
const dialog = page.getByRole('dialog')
await dialog.locator('video.share-story__video').first().waitFor({ timeout: 180000 })
const dl = page.waitForEvent('download', { timeout: 60000 })
await dialog.getByRole('button', { name: /Guardar en la galer/ }).click()
await (await dl).saveAs(`${OUT}/historia-probe.mp4`)
await browser.close()
