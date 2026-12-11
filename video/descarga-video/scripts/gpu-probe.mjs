// Mide cuánto tarda el modal en armar el video según las banderas de Chrome.
import { chromium } from 'playwright'
const SB = process.env.SB ?? 'http://localhost:6091'
const modes = {

  gpu: { headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-accelerated-video-encode', '--enable-features=PlatformHEVCEncoderSupport'] },
}
for (const [name, opts] of Object.entries(modes)) {
  const browser = await chromium.launch({ channel: 'chrome', ...opts })
  const ctx = await browser.newContext({ viewport: { width: 390, height: 764 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' })
  const page = await ctx.newPage()
  await page.routeWebSocket(/.*/, (ws) => ws.close())
  await page.goto(`${SB}/iframe.html?id=demo-tutorialatleta--credencial&viewMode=story`, { waitUntil: 'commit' })
  await page.locator('.account-qr').first().waitFor({ timeout: 120000 })
  const gpu = await page.evaluate(() => { const c = document.createElement('canvas').getContext('webgl'); const d = c && c.getExtension('WEBGL_debug_renderer_info'); return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'none' })
  await page.getByRole('button', { name: /Compartir en redes/ }).click()
  const t0 = Date.now()
  await page.getByRole('dialog').locator('video.share-story__video').first().waitFor({ timeout: 180000 })
  console.log(name, gpu, ((Date.now() - t0) / 1000).toFixed(1) + ' s')
  await browser.close()
}
