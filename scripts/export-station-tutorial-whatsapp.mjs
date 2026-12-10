#!/usr/bin/env node
/**
 * Arma la carpeta del tutorial del puesto de Seguridad para mandar por
 * WhatsApp, a partir de los videos que graba `scripts/record-station-tutorial.mjs`.
 *
 *   node scripts/export-station-tutorial-whatsapp.mjs [--out=<carpeta>]
 *
 * Sale (por defecto en tmp/tutoriales-seguridad-whatsapp, fuera de git):
 * - "01 - Tu turno, de principio a fin.mp4" … uno por capítulo, en el orden del puesto.
 *   H.264 + AAC con faststart: WhatsApp los muestra como video (no documento)
 *   y se ven en Android y iPhone.
 * - "00 - Tutorial completo.mp4": todos seguidos, para mandar un solo archivo.
 * - "Qué hacer en el puesto.png": el turno en 5 pasos y cada pantalla (cuándo
 *   aparece y qué hacés), vertical para leer en el teléfono.
 * - "Hoja de QR de práctica.pdf" y "Mensaje para WhatsApp.txt" (para pegar).
 *
 * Los textos salen de la guía del puesto (es.js → securityGate.station.guide),
 * los mismos que se leen en la app.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import es from '../src/i18n/locales/es.js'
import { PLU_EMBLEM } from './lib/tutorialSkin.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = path.join(ROOT, 'public', 'tutorials', 'seguridad')
const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)
const OUT_DIR = path.resolve(args.out ?? path.join(ROOT, 'tmp', 'tutoriales-seguridad-whatsapp'))

const GUIDE = es.securityGate.station.guide
// El mismo orden que STATION_TUTORIAL en SecurityStationPage.jsx.
const CHAPTERS = ['shift', 'scan', 'athlete', 'coach', 'spectator', 'manual', 'reject', 'states', 'offline']
// Las pantallas de la hoja de colores, en el orden del tutorial de la app.
const SCREENS = [
  ['identified', 'brand'],
  ['checkin_ok', 'success'],
  ['queued_offline', 'offline'],
  ['wrong_zone', 'warning'],
  ['offline_not_found', 'warning'],
  ['already_used', 'danger'],
  ['not_ready', 'danger'],
  ['expired', 'danger'],
  ['other_event', 'danger'],
  ['not_found', 'danger'],
]
// Los tonos del puesto en tema claro (themes/light.css → --admin-*).
const TONE = { brand: '#194f91', success: '#1f7a4c', offline: '#1f7a4c', warning: '#b45309', danger: '#991b1b' }

/** Un nombre que Windows, Android y iPhone aceptan (sin ":" ni "/"). */
const fileName = (text) => text.replace(/[:/\\?*"<>|]/g, ' -').replace(/\s+/g, ' ').trim()
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const two = (n) => String(n).padStart(2, '0')
const seconds = (file) =>
  Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim())
const hasAudio = (file) =>
  execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file])
    .toString()
    .trim() !== ''
const duration = (s) => `${Math.floor(s / 60)}:${two(Math.round(s % 60))}`

/** Copia; si OneDrive tiene tomado el archivo, espera y reintenta. */
function copyRetrying(from, to) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      copyFileSync(from, to)
      return
    } catch (error) {
      if (attempt >= 8) throw error
      console.warn(`  ${path.basename(to)} ocupado (${error.code}); reintento ${attempt}…`)
      execFileSync(process.execPath, ['-e', `setTimeout(() => {}, ${1500 * attempt})`])
    }
  }
}

/** Lo que dejó una exportación anterior (los números y nombres pueden cambiar). */
function clearPrevious() {
  if (!existsSync(OUT_DIR)) return
  const ours = /^(\d\d - .+\.mp4|Qué .+\.png|Mensaje para WhatsApp\.txt|Hoja de QR de práctica\.pdf)$/
  for (const file of readdirSync(OUT_DIR)) if (ours.test(file)) rmSync(path.join(OUT_DIR, file), { force: true })
}

function exportVideos() {
  const files = []
  for (const [index, id] of CHAPTERS.entries()) {
    const source = path.join(SOURCE, `${id}.mp4`)
    if (!existsSync(source)) throw new Error(`Falta ${source}: grabalo con scripts/record-station-tutorial.mjs`)
    if (!hasAudio(source)) console.warn(`! ${id}.mp4 no tiene sonido: regrabalo para que lleve los pitidos del puesto`)
    const name = `${two(index + 1)} - ${fileName(GUIDE.chapters[id].title)}.mp4`
    const out = path.join(OUT_DIR, name)
    // Ya vienen en H.264 + AAC con faststart: se copian tal cual.
    copyRetrying(source, out)
    files.push({ id, name, out, length: seconds(out) })
    console.log(`✓ ${name} (${duration(seconds(out))})`)
  }
  return files
}

/** Todos los capítulos en un solo video (cada uno ya abre con su portada). */
function exportFull(files) {
  const out = path.join(OUT_DIR, '00 - Tutorial completo.mp4')
  const inputs = files.flatMap((file) => ['-i', file.out])
  const audio = files.every((file) => hasAudio(file.out))
  const streams = files.map((_, i) => `[${i}:v]${audio ? `[${i}:a]` : ''}`).join('')
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', ...inputs,
    '-filter_complex', `${streams}concat=n=${files.length}:v=1:a=${audio ? 1 : 0}[v]${audio ? '[a]' : ''}`,
    '-map', '[v]', ...(audio ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '96k'] : []),
    '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '30', '-tune', 'animation', '-level', '4.1',
    '-x264-params', 'keyint=300', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out,
  ])
  const mb = (statSync(out).size / 1024 / 1024).toFixed(1)
  console.log(`✓ 00 - Tutorial completo.mp4 (${duration(seconds(out))}, ${mb} MB)`)
  return out
}

/** La hoja de colores: cada pantalla con cuándo aparece y qué hacés. */
async function exportSheet() {
  const rows = SCREENS.map(([outcome, tone]) => {
    const [label, when, action] = GUIDE.sounds[outcome]
    return `<li style="--c:${TONE[tone]}" class="${tone === 'offline' ? 'is-dashed' : ''}">
      <h2>${esc(label)}</h2>
      <p><b>Cuándo:</b> ${esc(when)}</p>
      <p class="do"><b>Qué hacés:</b> ${esc(action)}</p>
    </li>`
  }).join('')
  const steps = GUIDE.checklist
    .map(([title, text], i) => `<li><i>${i + 1}</i><b>${esc(title)}</b><span>${esc(text)}</span></li>`)
    .join('')
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap">
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; width: 540px; background: #f5faff; color: #101e30; font-family: Poppins, system-ui, sans-serif; }
      main { padding: 34px 26px 30px; }
      header { display: flex; align-items: center; gap: 14px; margin-bottom: 8px; }
      header img { width: 44px; height: 44px; }
      .k { margin: 0; font-size: 11.5px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: #194f91; }
      h1 { margin: 2px 0 0; font-size: 27px; line-height: 1.1; letter-spacing: -.02em; }
      .lead { margin: 14px 0 18px; font-size: 14.5px; line-height: 1.45; color: #2a3b52; }
      .lead b { color: #101e30; }
      ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 9px; }
      li { background: #fff; border: 1px solid rgba(16,30,48,.12); border-left: 6px solid var(--c); border-radius: 12px; padding: 11px 14px 12px; }
      li.is-dashed { border-left-style: dashed; }
      h2 { margin: 0 0 4px; font-size: 16px; line-height: 1.25; color: var(--c); }
      p { margin: 0; font-size: 13px; line-height: 1.4; color: #2a3b52; }
      p b { color: #101e30; font-weight: 600; }
      p.do { margin-top: 3px; color: #101e30; font-weight: 500; }
      .turno { margin: 0 0 22px; padding: 14px 16px 6px; background: #fff; border: 1px solid rgba(16,30,48,.12); border-radius: 14px; }
      .turno h2 { margin: 0 0 8px; color: #101e30; font-size: 17px; }
      .turno ol { list-style: none; margin: 0; padding: 0; display: grid; }
      .turno li { display: grid; grid-template-columns: 28px 1fr; column-gap: 12px; padding: 9px 0; border-top: 1px solid rgba(16,30,48,.08);
        background: none; border: 0; border-top: 1px solid rgba(16,30,48,.08); border-radius: 0; }
      .turno li:first-child { border-top: 0; }
      .turno li i { grid-row: span 2; align-self: center; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%;
        background: #194f91; color: #fff; font-style: normal; font-size: 13px; font-weight: 700; }
      .turno li b { font-size: 14.5px; }
      .turno li span { font-size: 13px; line-height: 1.4; color: #2a3b52; }
      .h-pantallas { margin: 0 0 10px; font-size: 17px; }
      footer { margin-top: 18px; padding-top: 12px; border-top: 1px solid rgba(16,30,48,.12); font-size: 12px; color: #52667d; line-height: 1.45; }
    </style></head><body><main>
      <header><img src="${PLU_EMBLEM}" alt=""><div>
        <p class="k">Puesto de Seguridad</p>
        <h1>Qué hacer en el puesto</h1>
      </div></header>
      <p class="lead"><b>Leer el QR no deja pasar a nadie:</b> entra cuando vos tocás Confirmar ingreso. Ante la duda, <b>No pasa</b> y a la mesa: no se registra nada.</p>
      <section class="turno"><h2>Tu turno en 5 pasos</h2><ol>${steps}</ol></section>
      <h2 class="h-pantallas">Qué significa cada pantalla</h2>
      <ul>${rows}</ul>
      <footer>Sin señal el puesto sigue andando: guarda cada ingreso en el teléfono y lo envía solo cuando vuelve internet. No salgas del puesto hasta que desaparezca el número de arriba a la derecha.</footer>
    </main></body></html>`
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2 })
    await page.setContent(html, { waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready)
    const out = path.join(OUT_DIR, 'Qué hacer en el puesto.png')
    await page.screenshot({ path: out, fullPage: true })
    console.log('✓ Qué hacer en el puesto.png')
  } finally {
    await browser.close()
  }
}

function exportMessage(files, full) {
  const list = files.map((file, i) => `${two(i + 1)}. ${GUIDE.chapters[file.id].title} (${duration(file.length)})`).join('\n')
  const text = `Hola! Te paso los tutoriales del puesto de Seguridad. Son videos cortos con la pantalla real del puesto y sus sonidos.

👉 Empezá por el 01 (Tu turno, de principio a fin): en un minuto, todo lo que hacés en el puesto. Leer el QR no deja pasar a nadie: entra cuando vos tocás Confirmar ingreso.

${list}

Si preferís uno solo: "00 - Tutorial completo" (${duration(seconds(full))}).

La imagen "Qué hacer en el puesto" resume el turno en 5 pasos y cada pantalla del puesto: cuándo aparece y qué hacés. Guardala en el teléfono.

Para practicar antes del torneo: imprimí la "Hoja de QR de práctica" y escaneala en el puesto. Muestra la ficha real con la franja Práctica y no registra nada.

Ante la duda: No pasa y a la mesa. No se registra nada.

El mismo tutorial está en el puesto, en el botón Tutorial (arriba a la derecha).
`
  writeFileSync(path.join(OUT_DIR, 'Mensaje para WhatsApp.txt'), text, 'utf8')
  console.log('✓ Mensaje para WhatsApp.txt')
}

async function main() {
  clearPrevious()
  mkdirSync(OUT_DIR, { recursive: true })
  const files = exportVideos()
  const full = exportFull(files)
  await exportSheet()
  const sheet = path.join(SOURCE, 'hoja-practica-qr.pdf')
  if (existsSync(sheet)) copyRetrying(sheet, path.join(OUT_DIR, 'Hoja de QR de práctica.pdf'))
  exportMessage(files, full)
  console.log(`\nCarpeta: ${OUT_DIR}`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
