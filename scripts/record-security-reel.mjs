#!/usr/bin/env node
/**
 * Reel para el equipo de Seguridad: todo lo que se hace desde el puesto,
 * en un solo video vertical para mandar por WhatsApp la noche anterior.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6007 --no-open
 *   2. Grabar:              node scripts/record-security-reel.mjs
 *
 * Capítulos: escanear (el capítulo `scan` del tutorial del puesto, ya grabado
 * en public/tutorials/seguridad/scan.mp4), «Aprobar QRs» (quien ya compró),
 * vender en puerta, alta sin cargo de entrenador, atleta, y las reglas del
 * día 2. Pantallas reales (stories de DoorQueueSheet y DoorSaleSheet) con
 * personas ficticias: nada sale a una base.
 *
 * Sale a artifacts/videos/seguridad-puerta.mp4: H.264 + AAC (pista muda, para
 * que WhatsApp lo trate como video), 1080×1920. Requiere ffmpeg.
 *
 * Opciones: --storybook=http://localhost:6007  --title="Domingo 13"
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { OVERLAY, SCALE, encode, focus, joinCaptures, pause, startScreencast, step, tap, type } from './lib/tutorialRecorder.mjs'
import { PLU_EMBLEM, STATION_SKIN, brandFoot, chapterCover, cover, loadBrandFonts } from './lib/tutorialSkin.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'artifacts', 'videos')
const NAME = 'seguridad-puerta'
// El mismo cuadro que el tutorial del puesto (780×1520 a 2x): se pega con su
// capítulo de escaneo sin reescalar.
const SIZE = { width: 390, height: 760 }
const SCAN_CHAPTER = path.join(ROOT, 'public', 'tutorials', 'seguridad', 'scan.mp4')

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)
const STORYBOOK = args.storybook ?? 'http://localhost:6007'
const DAY = args.title ?? 'Domingo 13'

const FOOT = brandFoot('Puerta · Pitbull Classic', PLU_EMBLEM)

const OPENING = `
  <span class="k">Seguridad · ${DAY}</span>
  <h1 class="t">Todo lo que hacés desde el puesto</h1>
  <span class="r"></span>
  <ul class="legend is-steps">
    <li><i class="num">1</i><b>Escanear</b><span>Verde pasa. Ámbar mirá. Rojo no pasa.</span></li>
    <li><i class="num">2</i><b>Ya compró</b><span>«Aprobar QRs»: buscalo y aprobá.</span></li>
    <li><i class="num">3</i><b>Vender</b><span>«Entrada»: cobrás y le llega el QR.</span></li>
    <li><i class="num">4</i><b>Dar de alta</b><span>Entrenador sin cargo o atleta.</span></li>
    <li><i class="num">5</i><b>No le llegó</b><span>Reenviá el mail o pasale la entrada por WhatsApp.</span></li>
    <li><i class="num">6</i><b>Buscar</b><span>«Entradas»: nombre, mail o DNI, y resolvés desde la fila.</span></li>
  </ul>
  ${FOOT}`

const SCAN = chapterCover(
  '1 · Lo básico',
  'Escanear y confirmar',
  'Leer el QR no deja pasar a nadie: entra cuando vos confirmás.',
  FOOT,
)
const BOUGHT = chapterCover(
  '2 · Ya compró por la página',
  'Aprobar QRs',
  'Tocá <b>«Aprobar QRs»</b> en el puesto. Buscalo por DNI, nombre, mail o código de compra.',
  FOOT,
)
const CASH = chapterCover(
  '2 · Reservó para pagar en efectivo',
  'Cobrás y aprobás',
  'En la misma hoja, filtro <b>Efectivo</b>. Cobrás en mano y aprobás: el QR sale por mail.',
  FOOT,
)
const SELL = chapterCover(
  '3 · No tiene entrada',
  'Vender en puerta',
  'Tocá <b>«Entrada»</b>. Elegís la entrada, cargás sus datos y cobrás.',
  FOOT,
)
const COACH = chapterCover(
  '4 · Entrenador sin cargo',
  'Dar de alta',
  'En <b>«Entrada»</b>: Entrenador y <b>Sin cargo</b>. Recibe dos QR: público y entrada en calor.',
  FOOT,
)
const ATHLETE = chapterCover(
  '4 · Atleta',
  'Su QR es el de competidor',
  'En <b>«Entrada»</b>: Atleta. Si está observado, lo habilitás con un motivo y le llega su QR.',
  FOOT,
)
const RESEND = chapterCover(
  '5 · No le llegó el QR',
  'Reenviar o compartir',
  'En <b>«Aprobar QRs»</b> abrí su compra aprobada: reenviá el mail o pasale la entrada por WhatsApp.',
  FOOT,
)
const LIST = chapterCover(
  '6 · Buscar a cualquiera',
  'Lista de accesos',
  'Pestaña <b>«Entradas»</b>: buscá por nombre, mail o DNI y resolvé desde la fila.',
  FOOT,
)
const CLOSING = `
  <span class="k">Para el ${DAY.toLowerCase()}</span>
  <h1 class="t is-rule">Lo que no puede fallar</h1>
  <ul class="legend">
    <li><i class="dot" style="--c:#c0392b"></i><b>Pase de 1 día usado el sábado</b><span>Dice «Ya se usó el sáb…». No pasa con ese QR: si quiere entrar, se le vende una entrada nueva.</span></li>
    <li><i class="dot" style="--c:#1f8a4c"></i><b>Pesaje</b><span>«Atleta · ya ingresó hoy» está bien: entró por la puerta y va a pesarse.</span></li>
    <li><i class="dot" style="--c:#6b46c1"></i><b>No le llegó el mail</b><span>Buscalo en «Entradas», tocá «Compartir» y mandásela por WhatsApp a esa persona.</span></li>
    <li><i class="dot" style="--c:#194f91"></i><b>Sin señal</b><span>El puesto sigue escaneando y sincroniza solo cuando vuelve.</span></li>
    <li><i class="dot" style="--c:#b45309"></i><b>Dudas</b><span>Nadie pasa sin verde: llamá al coordinador.</span></li>
  </ul>
  ${FOOT}`

// Videos cortos por tema (--topic=vender | aprobar | altas | no-le-llego |
// buscar | all): las mismas partes, sin la apertura, con su propio cierre.
const TOPICS = {
  vender: { parts: [2], end: ['Vender en puerta', 'Si el mail está mal escrito, la hoja te avisa antes de habilitar. El QR también aparece en pantalla: la persona puede entrar ya.'] },
  aprobar: { parts: [0, 1], end: ['Aprobar QRs', 'Si el comprobante no coincide (monto, fecha o destino), no apruebes: «Rechazar» y explicale qué falta.'] },
  altas: { parts: [3, 4], end: ['Altas sin cargo', 'Solo entrenadores y atletas del torneo. Ante la duda, llamá al coordinador.'] },
  'no-le-llego': { parts: [5], end: ['No le llegó el QR', 'Que revise spam. Si el mail está mal, corregilo y reenviá. Si no tiene mail, «Compartir» por WhatsApp a esa persona.'] },
  buscar: { parts: [6], end: ['Lista de accesos', 'Buscá por nombre, mail o DNI completo. Si no aparece, no compró: vendele desde «Entrada».'] },
}
const topicEnd = ([title, text]) => chapterCover('Para recordar', title, text, FOOT)

const sheet = (page) => page.getByRole('dialog').first()

/** Toca la tarjeta de una opción y confirma que quedó elegida. */
async function choose(page, radio) {
  await tap(page, radio.locator('xpath=..'), { after: 500 })
  if (!(await radio.isChecked())) throw new Error('La opción no quedó elegida')
}

const PARTS = [
  {
    story: 'admin-doorqueuesheet--con-compras',
    ready: '[role="dialog"] li',
    intro: [[BOUGHT, 3600]],
    async run(page) {
      const dialog = sheet(page)
      const chapter = { steps: 4, context: 'Aprobar QRs' }
      await step(page, chapter, 1, 'Buscalo por DNI, nombre, mail o código.', dialog.getByRole('searchbox'), { hold: 2200 })
      await step(page, chapter, 2, 'Arriba, lo más nuevo. Tocá la compra.', dialog.getByRole('button', { name: /Camila Rearte/ }), { hold: 1600 })
      await focus(page, null)
      await tap(page, dialog.getByRole('button', { name: /Camila Rearte/ }), { after: 900 })
      await step(page, chapter, 3, 'Mirá el comprobante: monto, fecha y destino.', dialog.getByRole('img', { name: /Comprobante/ }).first(), { hold: 2600 })
      const approve = dialog.getByRole('button', { name: 'Aprobar y enviar QR' })
      await step(page, chapter, 4, 'Coincide: aprobá. El QR le llega por mail y ya pasa.', approve, { hold: 1500 })
      await focus(page, null)
      await tap(page, approve, { after: 2600 })
    },
  },
  {
    story: 'admin-doorqueuesheet--con-compras',
    ready: '[role="dialog"] li',
    intro: [[CASH, 3200]],
    async run(page) {
      const dialog = sheet(page)
      const chapter = { steps: 2, context: 'Aprobar QRs · Efectivo' }
      const filter = dialog.getByRole('button', { name: /^Efectivo/ })
      await step(page, chapter, 1, 'Filtrá «Efectivo» y tocá su compra.', filter, { hold: 1500 })
      await focus(page, null)
      await tap(page, filter, { after: 600 })
      await tap(page, dialog.getByRole('button', { name: /Sofía Benítez/ }), { after: 900 })
      const cobre = dialog.getByRole('button', { name: /^Cobré .* · aprobar$/ })
      await step(page, chapter, 2, 'Cobrá el monto exacto y tocá «Cobré».', cobre, { hold: 2000 })
      await focus(page, null)
      await tap(page, cobre, { after: 2600 })
    },
  },
  {
    story: 'admin-doorsalesheet--vacia',
    ready: '[role="dialog"] input[type="radio"]',
    intro: [[SELL, 3200]],
    async run(page) {
      const dialog = sheet(page)
      const chapter = { steps: 4, context: 'Entrada · Venta' }
      const ticket = dialog.getByRole('radio', { name: /^PÚBLICO GENERAL 2 DÍAS/ })
      await step(page, chapter, 1, '¿Quién entra? Público. Elegí 1 o 2 días.', dialog.getByRole('region', { name: 'Entrada' }), { hold: 1800 })
      await focus(page, null)
      await choose(page, ticket)
      await step(page, chapter, 2, 'DNI, nombre y mail: ahí le llega el QR.', dialog.getByRole('region', { name: 'Persona' }), { hold: 1500 })
      await focus(page, null)
      await type(page, dialog.getByLabel('DNI'), '30111222')
      await type(page, dialog.getByLabel('Nombre y apellido'), 'Juana Pérez')
      await type(page, dialog.getByLabel('Email'), 'juana@gmail.com')
      const cash = dialog.getByRole('radio', { name: /^Efectivo/ })
      await step(page, chapter, 3, 'Efectivo, o transferencia: mirala en su celular. La foto es opcional.', dialog.getByRole('region', { name: 'Cobro' }), { hold: 2600 })
      await focus(page, null)
      await choose(page, cash)
      const enable = dialog.getByRole('button', { name: /Habilitar entrada/ })
      await step(page, chapter, 4, 'Habilitá: el QR aparece acá y le llega por mail.', enable, { hold: 1500 })
      await focus(page, null)
      await tap(page, enable, { after: 3400 })
    },
  },
  {
    story: 'admin-doorsalesheet--entrenador',
    ready: '[role="dialog"] input[type="radio"]',
    intro: [[COACH, 3600]],
    async run(page) {
      const dialog = sheet(page)
      const chapter = { steps: 3, context: 'Entrada · Alta sin cargo' }
      await step(page, chapter, 1, 'Entrenador y su entrada de 1 o 2 días.', dialog.getByRole('region', { name: 'Entrada' }), { hold: 1600 })
      await focus(page, null)
      await choose(page, dialog.getByRole('radio', { name: /^ENTRENADOR 2 DÍAS/ }))
      await type(page, dialog.getByLabel('Nombre y apellido'), 'Sofía Entrenadora')
      await type(page, dialog.getByLabel('DNI'), '28444555')
      const free = dialog.getByRole('radio', { name: /Sin cargo/ })
      await step(page, chapter, 2, '«Sin cargo»: no se cobra ni pide comprobante.', free.locator('xpath=..'), { hold: 1800 })
      await focus(page, null)
      await choose(page, free)
      const enable = dialog.getByRole('button', { name: /Habilitar entrada/ })
      await tap(page, enable, { after: 1600 })
      await step(page, chapter, 3, 'Dos QR: Espectador para entrar y ENTRENADOR para la entrada en calor.', null, { hold: 3200 })
    },
  },
  {
    story: 'admin-doorsalesheet--atleta',
    ready: '[role="dialog"] input[type="search"], [role="dialog"] [role="searchbox"]',
    intro: [[ATHLETE, 3600]],
    async run(page) {
      const dialog = sheet(page)
      const chapter = { steps: 3, context: 'Entrada · Atleta' }
      await step(page, chapter, 1, 'Buscalo por DNI o nombre.', dialog.getByRole('searchbox', { name: 'DNI o nombre' }), { hold: 1700 })
      await step(page, chapter, 2, 'Confirmada: ya tiene su QR. Observada: se habilita acá.', dialog.getByRole('button', { name: /Valentín Funes/ }), { hold: 2600 })
      await focus(page, null)
      await type(page, dialog.getByLabel('Motivo'), 'Pagó la inscripción en la mesa')
      const enable = dialog.getByRole('button', { name: 'Habilitar y mandar QR' })
      await step(page, chapter, 3, 'Escribí el motivo y habilitá: el QR le llega por mail.', enable, { hold: 1500 })
      await focus(page, null)
      await tap(page, enable, { after: 2600 })
    },
  },  {
    story: 'admin-doorqueuesheet--compartir-para-tutorial',
    ready: '[role="dialog"] li',
    intro: [[RESEND, 3600]],
    async run(page) {
      const dialog = sheet(page)
      const chapter = { steps: 4, context: 'Aprobar QRs · No le llegó' }
      const search = dialog.getByRole('searchbox')
      await step(page, chapter, 1, 'Buscalo y abrí su compra aprobada.', search, { hold: 1500 })
      await focus(page, null)
      await type(page, search, 'pablo')
      await tap(page, dialog.getByRole('button', { name: /Pablo Insaurralde/ }), { after: 900 })
      await step(page, chapter, 2, '«Reenviar QR» le manda el mail de nuevo. Si el mail está mal, corregilo acá.', dialog.getByRole('button', { name: 'Reenviar QR' }), { hold: 3000 })
      const share = dialog.getByRole('button', { name: 'Compartir entrada' })
      await step(page, chapter, 3, '¿Sin mail? «Compartir entrada» la arma para WhatsApp.', share, { hold: 1800 })
      await focus(page, null)
      await tap(page, share, { after: 400 })
      const send = dialog.getByRole('button', { name: 'Enviar por WhatsApp' })
      await send.waitFor({ state: 'visible', timeout: 20_000 })
      await step(page, chapter, 4, 'Lista: «Enviar por WhatsApp» y elegí su chat. Sale como imagen.', send, { hold: 2400 })
      await focus(page, null)
      await tap(page, send, { after: 1600 })
    },
  },
  {
    story: 'pages-checkinapppage--resolver-compras-para-tutorial',
    ready: '.checkin-app__tab',
    intro: [[LIST, 3600]],
    async run(page) {
      const chapter = { steps: 4, context: 'Lista de accesos' }
      const tab = page.locator('.checkin-app__tab', { hasText: 'Entradas' })
      await step(page, chapter, 1, 'Tocá la pestaña «Entradas».', tab, { hold: 1500 })
      await focus(page, null)
      await tap(page, tab, { after: 900 })
      const approve = page.getByRole('button', { name: 'Aprobar su compra' }).first()
      await step(page, chapter, 2, 'Sin pagar: «Aprobar su compra». Mirás el comprobante y habilitás.', approve, { hold: 2800 })
      const shareRow = page.getByRole('button', { name: /^Compartir la entrada de / }).first()
      await step(page, chapter, 3, 'Ya pagó: «Reenviar» el mail o «Compartir» por WhatsApp.', shareRow.locator('xpath=..'), { hold: 2800 })
      await focus(page, null)
      const search = page.getByRole('searchbox')
      await search.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await pause(page, 500)
      await step(page, chapter, 4, 'Buscá por nombre, mail o DNI. Sin acentos y en cualquier orden.', search, { hold: 1600 })
      await focus(page, null)
      await type(page, search, 'ferrer lucia')
      await pause(page, 2200)
    },
  },
]

async function recordPart(part, outro, { first }) {
  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: SIZE,
    deviceScaleFactor: SCALE,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    colorScheme: 'light',
    hasTouch: false,
  })
  await context.addInitScript(OVERLAY)
  await context.addInitScript(STATION_SKIN)
  try {
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error('pageerror', error.message))
    await page.goto(`${STORYBOOK}/iframe.html?viewMode=story&id=${part.story}&globals=theme:light`)
    const [[firstCover, firstHold], ...rest] = part.intro
    await page.waitForFunction(() => window.__tut && document.body)
    await cover(page, first ? OPENING : firstCover, 0, { instant: true })
    await page.waitForSelector(part.ready, { timeout: 60_000 })
    await loadBrandFonts(page)
    // Las historias con `play` terminan de moverse antes de grabar.
    await pause(page, 1500)
    const stop = await startScreencast(page, SIZE, { scale: SCALE })
    if (first) {
      await pause(page, 5200)
      await cover(page, SCAN, 3400)
      await cover(page, firstCover, firstHold)
    } else {
      await pause(page, firstHold)
    }
    for (const [html, hold] of rest) await cover(page, html, hold)
    await page.evaluate(() => window.__tut.hideCard())
    await pause(page, 450)
    await part.run(page)
    await focus(page, null)
    await cover(page, outro.html, outro.hold)
    return stop()
  } finally {
    await browser.close()
  }
}

const ffmpeg = (argv) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...argv])

const norm = ['-vf', 'scale=780:1520,fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-an']

/** 1080×1920 para WhatsApp, con pista de audio muda. */
function finish(joined, out) {
  ffmpeg([
    '-i', joined, '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-vf', 'scale=-2:1920:flags=lanczos,pad=1080:1920:(ow-iw)/2:0:color=0xf5faff,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-c:a', 'aac', '-b:a', '64k', '-shortest',
    '-movflags', '+faststart', out,
  ])
}

function concat(files, workDir, name) {
  const list = path.join(workDir, `${name}.txt`)
  writeFileSync(list, files.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'))
  const joined = path.join(workDir, `${name}.mp4`)
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined])
  return joined
}

async function recordTopic(name, workDir) {
  const topic = TOPICS[name]
  if (!topic) throw new Error(`Tema desconocido: ${name}`)
  const parts = topic.parts.map((i) => PARTS[i])
  const files = []
  for (const [i, part] of parts.entries()) {
    const next = parts[i + 1]
    const outro = next ? { html: next.intro[0][0], hold: 600 } : { html: topicEnd(topic.end), hold: 6500 }
    const capture = await recordPart(part, outro, { first: false })
    const webm = path.join(workDir, `${name}-${i}.webm`)
    encode(joinCaptures([capture]), webm, SIZE, { scale: SCALE })
    const mp4 = path.join(workDir, `${name}-${i}.mp4`)
    ffmpeg(['-i', webm, ...norm, mp4])
    files.push(mp4)
  }
  const out = path.join(OUT_DIR, `seguridad-${name}.mp4`)
  finish(concat(files, workDir, `${name}-joined`), out)
  console.log(`✓ ${path.relative(ROOT, out)}`)
}

async function main() {
  if (args.topic) {
    mkdirSync(OUT_DIR, { recursive: true })
    const workDir = mkdtempSync(path.join(tmpdir(), 'reel-seguridad-'))
    try {
      const names = args.topic === 'all' ? Object.keys(TOPICS) : args.topic.split(',')
      for (const name of names) await recordTopic(name, workDir)
    } finally {
      rmSync(workDir, { recursive: true, force: true })
    }
    return
  }
  const only = args.only?.split(',').map(Number)
  mkdirSync(OUT_DIR, { recursive: true })
  const workDir = mkdtempSync(path.join(tmpdir(), 'reel-seguridad-'))
  try {
    // 1) La portada y el índice van solos, antes del capítulo de escaneo.
    const parts = PARTS.filter((_, i) => !only || only.includes(i))
    const clips = []
    for (const [i, part] of parts.entries()) {
      const next = parts[i + 1]
      const outro = next ? { html: next.intro[0][0], hold: 600 } : { html: CLOSING, hold: 9000 }
      const capture = await recordPart(part, outro, { first: i === 0 })
      const webm = path.join(workDir, `part-${i}.webm`)
      encode(joinCaptures([capture]), webm, SIZE, { scale: SCALE })
      clips.push(webm)
      console.log(`✓ parte ${i + 1}/${parts.length} (${part.story})`)
    }

    // 2) Orden final: apertura+aprobar QRs … y el escaneo como capítulo 1.
    //    La primera parte arranca con la apertura: se corta ahí para meter el
    //    escaneo entre la apertura y «Aprobar QRs».
    // Apertura (5,2 s) + portada propia del escaneo (3,4 s, con su entrada).
    const OPENING_SECONDS = 8.9
    const opening = path.join(workDir, 'opening.mp4')
    const firstRest = path.join(workDir, 'first-rest.mp4')
    ffmpeg(['-i', clips[0], '-t', String(OPENING_SECONDS), ...norm, opening])
    ffmpeg(['-ss', String(OPENING_SECONDS), '-i', clips[0], ...norm, firstRest])
    const scan = path.join(workDir, 'scan.mp4')
    // El capítulo grabado arranca con su portada del tutorial («2 de 9»): se
    // saltea hasta la cámara, que entra a los 7,77 s.
    ffmpeg(['-ss', '7.77', '-i', SCAN_CHAPTER, ...norm, scan])
    const rest = clips.slice(1).map((clip, i) => {
      const out = path.join(workDir, `rest-${i}.mp4`)
      ffmpeg(['-i', clip, ...norm, out])
      return out
    })
    const sequence = only ? [opening, firstRest, ...rest] : [opening, scan, firstRest, ...rest]
    const list = path.join(workDir, 'list.txt')
    execFileSync(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(list)}, ${JSON.stringify(sequence.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'))})`])
    const joined = path.join(workDir, 'joined.mp4')
    ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined])

    // 3) 1080×1920 para historias y WhatsApp: el cuadro del puesto centrado
    //    sobre el papel de las portadas, con una pista de audio muda.
    const out = path.join(OUT_DIR, `${NAME}.mp4`)
    ffmpeg([
      '-i', joined, '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-vf', 'scale=-2:1920:flags=lanczos,pad=1080:1920:(ow-iw)/2:0:color=0xf5faff,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-c:a', 'aac', '-b:a', '64k', '-shortest',
      '-movflags', '+faststart', out,
    ])
    console.log(`✓ ${path.relative(ROOT, out)}`)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
