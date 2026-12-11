// Recortes de la app real (stories con datos ficticios) para el reel.
import { chromium } from 'file:///C:/Users/agusd/OneDrive/Escritorio/Hobbie/PLU-Front/node_modules/@playwright/test/index.mjs'

const OUT = 'C:/Users/agusd/OneDrive/Escritorio/Hobbie/PLU-Front/video/reel-entrada/assets/ui'
const SB = 'http://localhost:6041/iframe.html?viewMode=story&globals=theme:dark&id='
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 390, height: 1600 }, deviceScaleFactor: 3 })
await page.routeWebSocket(/.*/, (ws) => ws.close())
// Fuentes de marca: Storybook no carga las de index.html.
await page.addInitScript(() => {
  const add = () => {
    const l = document.createElement('link')
    l.rel = 'stylesheet'
    l.href = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Poppins:wght@400;500;600;700&display=swap'
    document.head.append(l)
  }
  if (document.head) add(); else addEventListener('DOMContentLoaded', add)
})


// Personas ficticias del reel (nunca el nombre real que traen las stories): ?reelName= en la URL.
await page.addInitScript(() => {
  const to = new URLSearchParams(location.search).get('reelName')
  if (!to) return
  const swap = [[/Agust[ií]n Di [Ss]anto/g, to], [/30111222/g, '30000000']]
  const fix = (node) => {
    if (!node) return
    const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      let v = t.nodeValue
      for (const [re, r] of swap) v = v.replace(re, r)
      if (v !== t.nodeValue) t.nodeValue = v
    }
  }
  new MutationObserver((list) => list.forEach((m) => {
    if (m.type === 'characterData') fix(m.target.parentNode ?? m.target)
    m.addedNodes.forEach((n) => fix(n.nodeType === 3 ? n.parentNode : n))
  })).observe(document, { subtree: true, childList: true, characterData: true })
})

async function open(id, name = 'Lucía Ferraro') {
  await page.goto(SB + id + '&reelName=' + encodeURIComponent(name), { waitUntil: 'commit' })
  await page.waitForSelector('#storybook-root > *', { timeout: 60000 })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(2600)
}
async function shot(selector, name, opts = {}) {
  const el = page.locator(selector).first()
  await el.screenshot({ path: `${OUT}/${name}.png`, omitBackground: true, ...opts })
  console.log('ok', name)
}

await open('cuenta-buyerticketswallet--pase-sellado')
await shot('.ticket-sealed', 'sealed')

await open('cuenta-buyerticketswallet--con-beneficios')
await shot('[data-pass-capture]', 'pass-live')
await shot('.ticket-perks', 'perks')
await shot('.buyer-tickets-wallet__actions', 'actions')
await page.getByRole('button', { name: 'Mostrar en la puerta' }).click()
await page.waitForTimeout(2600)
await shot('.door-pass__inner', 'door')

await open('cuenta-buyerticketswallet--entrenador-dos-credenciales', 'Tomás Gómez')
await page.getByRole('button', { name: 'Mostrar en la puerta' }).click()
await page.waitForTimeout(2600)
await shot('.door-pass__inner', 'door-coach')
await page.getByRole('button', { name: 'Entrada siguiente' }).click()
await page.waitForTimeout(1600)
await shot('.door-pass__inner', 'door-coach-2')

await open('cuenta-buyerticketswallet--entrada-usada')
await shot('.buyer-tickets-wallet__spent', 'used')

await browser.close()
