// Barrido de historias de credenciales/entradas/puerta/staff en Storybook.
// Uso: node sweep.mjs <outDir> <index.json> [combos]
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const [OUT, INDEX, COMBOS = 'mobile-dark,desktop-light'] = process.argv.slice(2)
const AXE = fs.readFileSync(path.resolve('node_modules/axe-core/axe.min.js'), 'utf8')
const RE = /credential|credencial|ticket|entrada|door|puerta|station|checkin|security|seguridad|staff|qr|pass|wallet|guest|pdf|canje/i
const SKIP = /Analytics|TicketTypesEditor|Traza de orden/i
const idx = JSON.parse(fs.readFileSync(INDEX, 'utf8'))
const stories = Object.values(idx.entries).filter(
  (e) => e.type === 'story' && (RE.test(e.title) || RE.test(e.importPath)) && !SKIP.test(e.title),
)
const VIEWPORTS = { mobile: { width: 390, height: 844 }, tablet: { width: 820, height: 1100 }, desktop: { width: 1280, height: 900 } }
const combos = COMBOS.split(',').map((c) => {
  const [vp, theme] = c.split('-')
  return { vp, theme, viewport: VIEWPORTS[vp] }
})
fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true })

const NOISE = /WebSocket|\[vite\]|Failed to send error to Vite|Download the React DevTools|favicon|ERR_CONNECTION_REFUSED|net::ERR|Failed to load resource/i

const browser = await chromium.launch()
const jobs = []
for (const story of stories) for (const combo of combos) jobs.push({ story, combo })
const results = []
let cursor = 0

async function worker() {
  const context = await browser.newContext({ deviceScaleFactor: 1 })
  await context.routeWebSocket(/.*/, (ws) => ws.close())
  while (cursor < jobs.length) {
    const { story, combo } = jobs[cursor++]
    const page = await context.newPage()
    await page.setViewportSize(combo.viewport)
    const errors = []
    page.on('pageerror', (e) => !NOISE.test(String(e)) && errors.push('pageerror: ' + String(e).slice(0, 240)))
    page.on('console', (m) => m.type() === 'error' && !NOISE.test(m.text()) && errors.push(m.text().slice(0, 240)))
    const label = `${story.id}__${combo.vp}-${combo.theme}`
    const result = { id: story.id, title: story.title, name: story.name, combo: `${combo.vp}-${combo.theme}`, errors }
    try {
      await page.goto(
        `http://localhost:6046/iframe.html?viewMode=story&id=${story.id}&globals=theme:${combo.theme}`,
        { waitUntil: 'commit', timeout: 60000 },
      )
      await page.waitForSelector('#storybook-root > *', { timeout: 45000 }).catch(() => errors.push('render: sin contenido'))
      await page.waitForTimeout(2200)
      Object.assign(
        result,
        await page.evaluate(() => {
          const vw = window.innerWidth
          const over = []
          for (const el of document.querySelectorAll('#storybook-root *')) {
            const r = el.getBoundingClientRect()
            if (r.width === 0 || r.height === 0) continue
            const cs = getComputedStyle(el)
            if (cs.position === 'fixed' && r.right <= vw + 1) continue
            if (r.right > vw + 2 || r.left < -2) {
              // Sólo cuenta si nadie lo recorta.
              let clipped = false
              for (let p = el.parentElement; p && p.id !== 'storybook-root'; p = p.parentElement) {
                const pcs = getComputedStyle(p)
                if (/hidden|clip|auto|scroll/.test(pcs.overflowX)) {
                  const pr = p.getBoundingClientRect()
                  if (pr.right <= vw + 2 && pr.left >= -2) { clipped = true; break }
                }
              }
              if (!clipped) over.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} [${Math.round(r.left)}→${Math.round(r.right)}]`)
            }
          }
          return {
            docOverflow: document.documentElement.scrollWidth - vw,
            overflow: [...new Set(over)].slice(0, 5),
          }
        }),
      )
      await page.addScriptTag({ content: AXE })
      result.axe = await page.evaluate(async () => {
        const r = await window.axe.run('#storybook-root', {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
          resultTypes: ['violations'],
        })
        return r.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          n: v.nodes.length,
          sample: v.nodes.slice(0, 2).map((n) => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\n').slice(1, 2).join('').slice(0, 160)),
        }))
      })
      await page.screenshot({ path: path.join(OUT, 'shots', `${label}.png`), fullPage: true })
    } catch (error) {
      errors.push('sweep: ' + String(error).slice(0, 200))
    }
    results.push(result)
    await page.close()
    if (results.length % 20 === 0) console.log(`${results.length}/${jobs.length}`)
  }
  await context.close()
}

await Promise.all(Array.from({ length: 6 }, worker))
await browser.close()
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2))
const bad = results.filter((r) => r.errors.length || r.docOverflow > 1 || r.overflow?.length || r.axe?.length)
console.log(`DONE ${results.length} cargas, ${bad.length} con hallazgos`)
