#!/usr/bin/env node
/**
 * Hoja de práctica del puesto de Seguridad (PDF A4, vectorial).
 *
 *   node scripts/generate-practice-qr-sheet.mjs [--out=<carpeta>]
 *
 * Página 1: los tres QR de entrenamiento (atleta, entrenador y espectador), con
 * qué abre cada uno, qué mirar y el código para tipear si la cámara no lee.
 * Página 2: doce QR de repuesto (cuatro por tipo) para recortar y repartir.
 *
 * Los QR llevan `PLU-PRACTICA:<tipo>:<copia>` (src/lib/practiceQr.js). El
 * puesto los reconoce antes de pedir nada al servidor: muestra la ficha real
 * con la franja "Práctica" y no registra, no encola ni audita nada. Fuera del
 * puesto (mesa, servidor, otra app) no son una credencial.
 *
 * Los textos salen de la guía del puesto (es.js → securityGate.station.guide):
 * si cambia la guía, se vuelve a generar. Sale a
 * public/tutorials/seguridad/hoja-practica-qr.pdf (la enlaza el tutorial).
 * Chromium (Playwright) imprime el HTML: el QR y el texto quedan vectoriales.
 */
import { readFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import QRCode from 'qrcode'
import es from '../src/i18n/locales/es.js'
import { PRACTICE_DOOR_CODES, PRACTICE_KINDS, practiceQrText } from '../src/lib/practiceQr.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)
const OUT_DIR = path.resolve(args.out ?? path.join(ROOT, 'public', 'tutorials', 'seguridad'))
const OUT_FILE = path.join(OUT_DIR, 'hoja-practica-qr.pdf')

const guide = es.securityGate.station.guide
const practice = es.securityGate.station.practice
const TITLES = { athlete: 'Atleta', coach: 'Entrenador', spectator: 'Espectador' }
// Lo que dice la ficha de práctica al escanearlo: es lo que el guardia tiene que encontrar.
const FICHA = {
  athlete: `${practice.names.athlete} · Competidor · Entrada en calor: Sí`,
  coach: `${practice.names.coach} · ${practice.credentials.coach} · Entrada en calor: Sí`,
  spectator: `${practice.names.spectator} · ${practice.credentials.spectator} · Entrada en calor: No`,
}

const escape = (value) =>
  String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

async function qrSvg(text) {
  return QRCode.toString(text, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#05070a', light: '#ffffff' } })
}

const emblem = `data:image/png;base64,${readFileSync(path.join(ROOT, 'src/assets/brand/plu-argentina-emblem-ui.png')).toString('base64')}`

async function mainCard(kind) {
  const credential = guide.credentials?.[kind] ?? {}
  const checks = (credential.checks ?? []).slice(0, 1)
  return `
    <article class="card">
      <header class="card__head">
        <span class="card__kicker">QR de práctica</span>
        <h2>${escape(TITLES[kind])}</h2>
      </header>
      <div class="card__qr">${await qrSvg(practiceQrText(kind, 1))}</div>
      <p class="card__code"><span>Si no lee, tipeá</span><strong>${PRACTICE_DOOR_CODES[kind]}</strong></p>
      <dl class="card__facts">
        <div><dt>La ficha dice</dt><dd>${escape(FICHA[kind])}</dd></div>
        <div><dt>Abre</dt><dd>${escape(credential.opens)}</dd></div>
        ${checks.length ? `<div><dt>Qué mirar</dt><dd><ul>${checks.map((item) => `<li>${escape(item)}</li>`).join('')}</ul></dd></div>` : ''}
      </dl>
    </article>`
}

async function spareCell(kind, copy) {
  return `
    <article class="spare">
      <div class="spare__qr">${await qrSvg(practiceQrText(kind, copy))}</div>
      <div class="spare__text">
        <span class="spare__kicker">Práctica</span>
        <strong>${escape(TITLES[kind])}</strong>
        <span>Copia ${String(copy).padStart(2, '0')} · ${PRACTICE_DOOR_CODES[kind]}</span>
      </div>
    </article>`
}

const cards = []
for (const kind of PRACTICE_KINDS) cards.push(await mainCard(kind))
const spares = []
for (let copy = 2; copy <= 5; copy += 1) {
  for (const kind of PRACTICE_KINDS) spares.push(await spareCell(kind, copy))
}

const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=JetBrains+Mono:wght@500;600&family=Poppins:wght@400;500;600;700&display=block" rel="stylesheet" />
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  :root {
    --ink: #05070a; --steel: #52667d; --rule: #d6dee8; --accent: #1f5fa8; --celeste: #75bfea; --paper: #ffffff; --wash: #f3f7fb;
  }
  html, body { margin: 0; background: var(--paper); color: var(--ink); font-family: 'Poppins', system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { width: 210mm; height: 297mm; padding: 13mm 14mm 11mm; display: flex; flex-direction: column; page-break-after: always; position: relative; overflow: hidden; }
  .page:last-child { page-break-after: auto; }
  .band { position: absolute; inset: 0 0 auto 0; height: 4mm; background: var(--ink); }
  .band::after { content: ''; position: absolute; left: 14mm; bottom: -1.2mm; width: 18mm; height: 1.2mm; background: var(--celeste); }
  .top { display: flex; align-items: center; gap: 4mm; margin-top: 4mm; }
  .top img { width: 13mm; height: 13mm; }
  .top__org { font-size: 8.5pt; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--steel); line-height: 1.35; }
  .top__org strong { display: block; color: var(--ink); letter-spacing: .1em; }
  .stamp { margin-left: auto; border: 1.2pt solid var(--ink); border-radius: 99px; padding: 1.6mm 4mm; font-size: 8pt; font-weight: 700; letter-spacing: .18em; text-transform: uppercase; }
  h1 { font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; font-weight: 700; text-transform: uppercase; font-size: 34pt; line-height: .95; letter-spacing: .005em; margin: 6mm 0 3mm; }
  .lead { font-size: 10.5pt; line-height: 1.5; color: #1d2733; max-width: 165mm; margin: 0; }
  .steps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5mm; margin: 5mm 0 5mm; padding: 3.5mm 0; border-top: .8pt solid var(--rule); border-bottom: .8pt solid var(--rule); }
  .step { display: grid; grid-template-columns: 7mm 1fr; gap: 2mm; font-size: 8.8pt; line-height: 1.42; color: #1d2733; }
  .step b { font-family: 'Barlow Condensed', sans-serif; font-size: 18pt; line-height: 1; color: var(--accent); }
  .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5mm; flex: 1; min-height: 0; }
  .card { border: .8pt solid var(--rule); border-radius: 3mm; padding: 4.5mm 4.5mm; display: flex; flex-direction: column; }
  .card__kicker { font-size: 7pt; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--accent); }
  .card h2 { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; text-transform: uppercase; font-size: 22pt; line-height: 1; margin: 1mm 0 3.5mm; }
  .card__qr { width: 40mm; height: 40mm; margin: 0 auto; }
  .card__qr svg, .spare__qr svg { width: 100%; height: 100%; display: block; }
  .card__code { display: flex; flex-direction: column; align-items: center; gap: .6mm; margin: 3mm 0 3mm; }
  .card__code span { font-size: 7.5pt; color: var(--steel); }
  .card__code strong { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 15pt; letter-spacing: .14em; }
  .card__facts { margin: 0; display: grid; gap: 2.6mm; border-top: .8pt solid var(--rule); padding-top: 3mm; align-content: start; }
  .card__facts dt { font-size: 6.8pt; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--steel); margin-bottom: .6mm; }
  .card__facts dd { margin: 0; font-size: 8pt; line-height: 1.4; }
  .card__facts ul { margin: 0; padding-left: 0; list-style: none; }
  .card__facts li + li { margin-top: 1mm; }
  .foot { margin-top: 5mm; padding-top: 3.5mm; border-top: .8pt solid var(--rule); display: flex; justify-content: space-between; gap: 6mm; font-size: 7.8pt; color: var(--steel); line-height: 1.45; }
  .foot strong { color: var(--ink); }
  h1.small { font-size: 26pt; margin-top: 6mm; }
  .spares { display: grid; grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(4, 1fr); flex: 1; min-height: 0; margin-top: 5mm; border-top: .8pt dashed #9fb0c3; border-left: .8pt dashed #9fb0c3; }
  .spare { border-right: .8pt dashed #9fb0c3; border-bottom: .8pt dashed #9fb0c3; padding: 3mm; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3mm; }
  .spare__qr { width: 33mm; height: 33mm; }
  .spare__text { display: flex; flex-direction: column; align-items: center; gap: .4mm; text-align: center; }
  .spare__kicker { font-size: 6.6pt; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--accent); }
  .spare__text strong { font-family: 'Barlow Condensed', sans-serif; font-size: 15pt; text-transform: uppercase; line-height: 1; }
  .spare__text span:last-child { font-family: 'JetBrains Mono', monospace; font-size: 7.6pt; color: var(--steel); letter-spacing: .06em; }
</style></head>
<body>
  <section class="page">
    <div class="band"></div>
    <div class="top">
      <img src="${emblem}" alt="" />
      <p class="top__org"><strong>Powerlifting United Argentina</strong>Puesto de Seguridad</p>
      <span class="stamp">Práctica</span>
    </div>
    <h1>Hoja de práctica<br />del puesto</h1>
    <p class="lead">Tres QR de entrenamiento, uno por cada credencial que vas a ver en la fila. El puesto los reconoce: muestra la ficha real de ese tipo con la franja <strong>Práctica</strong> y no registra ningún ingreso. Escanealos todas las veces que quieras.</p>
    <div class="steps">
      <p class="step"><b>1</b><span>Entrá al puesto con tu link de acceso, como el día del torneo.</span></p>
      <p class="step"><b>2</b><span>Escaneá cada QR y leé la ficha: tipo de credencial, nombre y la línea Entrada en calor.</span></p>
      <p class="step"><b>3</b><span>Probá <strong>Confirmar</strong> y <strong>No pasa</strong>. Si la cámara no lee, tocá Código y tipeá el de abajo.</span></p>
    </div>
    <div class="cards">${cards.join('')}</div>
    <footer class="foot">
      <span><strong>No habilita el ingreso a nadie.</strong> Solo funciona en el puesto de Seguridad, como práctica. En la mesa dice "QR de práctica".</span>
      <span>Repuestos para recortar en la página 2.</span>
    </footer>
  </section>
  <section class="page">
    <div class="band"></div>
    <div class="top">
      <img src="${emblem}" alt="" />
      <p class="top__org"><strong>Powerlifting United Argentina</strong>Puesto de Seguridad</p>
      <span class="stamp">Práctica</span>
    </div>
    <h1 class="small">QR de repuesto · recortá por la línea</h1>
    <p class="lead">Cuatro copias de cada tipo para repartir entre los puestos. Todas funcionan igual: la copia solo cambia el número.</p>
    <div class="spares">${spares.join('')}</div>
    <footer class="foot">
      <span><strong>Práctica:</strong> ninguno de estos QR es una entrada ni una credencial.</span>
      <span>Atleta ${PRACTICE_DOOR_CODES.athlete} · Entrenador ${PRACTICE_DOOR_CODES.coach} · Espectador ${PRACTICE_DOOR_CODES.spectator}</span>
    </footer>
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
console.log(`Hoja de práctica: ${OUT_FILE}`)
