#!/usr/bin/env node
/**
 * Hoja de QR TRAMPA para probar el puesto de Seguridad (PDF A4, vectorial).
 *
 *   node scripts/generate-door-trap-sheet.mjs [--out=<carpeta>]
 *
 * Diez QR y códigos que NO tienen que abrir la puerta (scripts/door-traps.mjs):
 * texto suelto, links ajenos, wifi, entradas inventadas, un QR firmado
 * falsificado, una práctica adulterada, una inyección y un código de puerta
 * inventado. Al lado de cada uno, lo que el puesto tiene que mostrar con señal
 * y sin señal. tests/api.stationTraps.test.js y tests/stationTrapsOffline.test.js
 * prueban la misma lista contra el código: si la hoja dice "rojo", el test lo
 * exige.
 *
 * No la publica la app: es para el responsable y para el ensayo. Sale a
 * .tmp/hoja-trampas-qr.pdf salvo que se pase --out.
 */
import { readFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import QRCode from 'qrcode'
import es from '../src/i18n/locales/es.js'
import adminEs from '../src/i18n/locales/admin.es.js'
import { stationRejection, stationScanFormat } from '../src/services/stationRejection.js'
import { DOOR_TRAPS } from './door-traps.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)
const OUT_DIR = path.resolve(args.out ?? path.join(ROOT, '.tmp'))
const OUT_FILE = path.join(OUT_DIR, 'hoja-trampas-qr.pdf')

const station = es.securityGate.station
const outcome = adminEs.checkin.scanner.outcome
// Lo que dice la pantalla del puesto en cada resultado, en las palabras de la app.
// Los estados propios del puesto se ven como título corto en la banda y la
// indicación debajo (securityGate.station.brief / briefNext).
const brief = (key) =>
  station.brief?.[key] ? `${station.brief[key]}. ${station.briefNext?.[key] ?? ''}`.trim() : station[key]
const SCREEN = {
  invalid: ['Rojo', outcome.invalid],
  not_found: ['Rojo', outcome.not_found],
  offline_not_found: ['Ámbar', brief('offline_not_found')],
  offline_credential_invalid: ['Rojo', brief('offline_credential_invalid')],
  offline_door_code: ['Ámbar', brief('offline_door_code')],
}

const escape = (value) =>
  String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

async function qrSvg(text) {
  return QRCode.toString(text, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#05070a', light: '#ffffff' } })
}

// Sin ficha, el puesto dice qué fue según lo escaneado (services/stationRejection.js):
// con señal ofrece buscar por DNI o nombre; sin señal, deriva a la mesa.
function screenLine(key, trap, { online }) {
  const [tone, fallback] = SCREEN[key] ?? ['', key]
  const rejection = stationRejection({ outcome: key, format: stationScanFormat(trap.text) })
  const copy = rejection ? station.rejection[rejection] : null
  const text = copy ? `${copy.title}. ${online ? copy.next : copy.nextDesk}` : fallback
  return `<span class="tone tone--${tone === 'Rojo' ? 'red' : 'amber'}">${tone}</span> ${escape(text)}`
}

function offlineLines(trap) {
  const keys = [trap.offline].flat()
  const line = (key) => screenLine(key, trap, { online: false })
  if (keys.length === 1) return line(keys[0])
  return keys.map((key, index) => `${index ? '<br /><em>o, sin la lista firmada:</em> ' : ''}${line(key)}`).join('')
}

async function cell(trap, index) {
  const visual = trap.typed
    ? `<div class="typed"><span>Tipeá en <strong>Código</strong></span><strong class="typed__code">${escape(trap.text)}</strong></div>`
    : `<div class="cell__qr">${await qrSvg(trap.text)}</div>`
  return `
    <article class="cell">
      ${visual}
      <div class="cell__text">
        <span class="cell__kicker">Trampa ${String(index + 1).padStart(2, '0')}</span>
        <h2>${escape(trap.title)}</h2>
        <p class="why">${escape(trap.why)}</p>
        <dl>
          <div><dt>Con señal</dt><dd>${screenLine(trap.online, trap, { online: true })}</dd></div>
          <div><dt>Sin señal</dt><dd>${offlineLines(trap)}</dd></div>
        </dl>
      </div>
    </article>`
}

const cells = []
for (const [index, trap] of DOOR_TRAPS.entries()) cells.push(await cell(trap, index))
const pages = [cells.slice(0, 5), cells.slice(5)]

const emblem = `data:image/png;base64,${readFileSync(path.join(ROOT, 'src/assets/brand/plu-argentina-emblem-ui.png')).toString('base64')}`

const header = (title, lead) => `
    <div class="band"></div>
    <div class="top">
      <img src="${emblem}" alt="" />
      <p class="top__org"><strong>Powerlifting United Argentina</strong>Puesto de Seguridad</p>
      <span class="stamp">Trampas</span>
    </div>
    <h1>${title}</h1>
    <p class="lead">${lead}</p>`

const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=JetBrains+Mono:wght@500;600&family=Poppins:wght@400;500;600;700&display=block" rel="stylesheet" />
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  :root { --ink: #05070a; --steel: #52667d; --rule: #d6dee8; --accent: #1f5fa8; --celeste: #75bfea; --red: #b42318; --amber: #b54708; }
  html, body { margin: 0; color: var(--ink); font-family: 'Poppins', system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { width: 210mm; height: 297mm; padding: 13mm 14mm 11mm; display: flex; flex-direction: column; page-break-after: always; position: relative; overflow: hidden; }
  .page:last-child { page-break-after: auto; }
  .band { position: absolute; inset: 0 0 auto 0; height: 4mm; background: var(--ink); }
  .band::after { content: ''; position: absolute; left: 14mm; bottom: -1.2mm; width: 18mm; height: 1.2mm; background: var(--red); }
  .top { display: flex; align-items: center; gap: 4mm; margin-top: 4mm; }
  .top img { width: 13mm; height: 13mm; }
  .top__org { font-size: 8.5pt; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--steel); line-height: 1.35; margin: 0; }
  .top__org strong { display: block; color: var(--ink); letter-spacing: .1em; }
  .stamp { margin-left: auto; border: 1.2pt solid var(--red); color: var(--red); border-radius: 99px; padding: 1.6mm 4mm; font-size: 8pt; font-weight: 700; letter-spacing: .18em; text-transform: uppercase; }
  h1 { font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; font-weight: 700; text-transform: uppercase; font-size: 28pt; line-height: .95; margin: 5mm 0 2.5mm; }
  .lead { font-size: 9.5pt; line-height: 1.5; color: #1d2733; margin: 0 0 4mm; max-width: 170mm; }
  .grid { display: grid; grid-template-rows: repeat(5, 1fr); flex: 1; min-height: 0; border-top: .8pt solid var(--rule); }
  .cell { display: grid; grid-template-columns: 38mm 1fr; gap: 6mm; align-items: center; padding: 3mm 0; border-bottom: .8pt solid var(--rule); min-height: 0; }
  .cell__qr { width: 36mm; height: 36mm; }
  .cell__qr svg { width: 100%; height: 100%; display: block; }
  .typed { width: 36mm; height: 36mm; border: 1pt dashed var(--steel); border-radius: 2mm; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2mm; font-size: 7.5pt; color: var(--steel); text-align: center; }
  .typed__code { font-family: 'JetBrains Mono', monospace; font-size: 14pt; color: var(--ink); letter-spacing: .08em; }
  .cell__kicker { font-size: 7pt; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--red); }
  .cell h2 { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; text-transform: uppercase; font-size: 17pt; line-height: 1; margin: .8mm 0 1mm; }
  .why { font-size: 8.4pt; color: #1d2733; margin: 0 0 2mm; }
  dl { margin: 0; display: grid; gap: 1.4mm; }
  dl div { display: grid; grid-template-columns: 19mm 1fr; gap: 2mm; }
  dt { font-size: 6.8pt; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; color: var(--steel); padding-top: .4mm; }
  dd { margin: 0; font-size: 8.2pt; line-height: 1.35; }
  dd em { font-style: normal; color: var(--steel); font-size: 7.4pt; }
  .tone { font-weight: 700; }
  .tone--red { color: var(--red); }
  .tone--amber { color: var(--amber); }
  .foot { margin-top: 4mm; padding-top: 3mm; border-top: .8pt solid var(--rule); display: flex; justify-content: space-between; gap: 6mm; font-size: 7.6pt; color: var(--steel); line-height: 1.45; }
  .foot strong { color: var(--ink); }
  .foot span:last-child { white-space: nowrap; }
</style></head>
<body>
  <section class="page">
    ${header('QR trampa · página 1', 'Ninguno de estos QR tiene que abrir la puerta. Escanealos con el puesto abierto: si alguno sale <strong>verde</strong> o muestra el nombre de una persona, sacá captura y avisá. Probá cada uno con señal y en modo avión.')}
    <div class="grid">${pages[0].join('')}</div>
    <footer class="foot"><span><strong>No registra nada:</strong> ninguna trampa deja un ingreso ni datos de nadie. Cada intento queda en el informe de escaneos.</span><span>Sigue en la página 2.</span></footer>
  </section>
  <section class="page">
    ${header('QR trampa · página 2', 'Incluye un QR firmado <strong>falsificado</strong>: tiene la forma exacta de un QR nuevo del Pitbull, pero la firma es inventada. El servidor lo rechaza sin buscar a nadie.')}
    <div class="grid">${pages[1].join('')}</div>
    <footer class="foot"><span><strong>Uso interno de Seguridad.</strong> Hoja de prueba: no la repartas en la fila.</span><span>Generada desde scripts/door-traps.mjs</span></footer>
  </section>
</body></html>`

mkdirSync(OUT_DIR, { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.setContent(html, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.pdf({ path: OUT_FILE, format: 'A4', printBackground: true, preferCSSPageSize: true })
} finally {
  await browser.close()
}
console.log(`Hoja de trampas: ${OUT_FILE}`)
