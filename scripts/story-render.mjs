#!/usr/bin/env node
/**
 * story-render.mjs — PLU ARG
 *
 * Renderiza la historia "Compito en" (Gala) sin pasar por el modal, con el
 * mismo código que la app: la escena y los cuadros de storyCardService y, para
 * el video entero, el exportador de la app (renderStoryVideo: WebCodecs +
 * Mediabunny). Corre en Chrome (Playwright) contra un Vite del checkout
 * elegido: lo levanta y lo apaga solo, o usa uno ya levantado con --base.
 *
 *   node scripts/story-render.mjs [opciones]
 *
 * Qué genera (--render):
 *   export  (por defecto) el MP4 de producción: renderStoryVideo tal cual.
 *   lab     el mismo motor y el mismo codificador, para pruebas internas:
 *           un tramo (--from/--to, o --intro = los primeros 4 s), --fps y
 *           --scale (resolución de prueba: se dibuja a 1080×1920 y se codifica
 *           reducido). Mide aparte preparación, dibujo y codificación.
 *   frames  PNG de cuadros puntuales: --at=0,1.4,2.6 (segundos).
 *   still   la imagen fija de la app (renderStoryCard) y cuántos píxeles
 *           difieren del último cuadro del video (deberían ser 0).
 *
 * Datos (sintéticos, con la forma que arma QrCredentialSection y los textos
 * reales de es.js; nada de producción):
 *   --athlete="Agustín Di Santo"   --duration=15|20   --photo=none|<archivo>|/src/…
 *   --event=pitbull|sin-escudo     --days=<n>|hoy|manana|sin   (cuenta regresiva)
 *   --style --intensity --mode     (por defecto, los del modal)
 *   --fixture=<json>               reemplaza los datos enteros
 * La semilla del motor sale de los datos (tipo + nombre del atleta): con los
 * mismos datos, los mismos píxeles. No hay otra semilla que configurar.
 *
 * Checkout y navegador:
 *   --root=<carpeta>   el checkout a servir (por defecto, este repo)
 *   --base=<url>       usar un Vite ya levantado (no levanta otro)
 *   --channel=chrome   (por defecto; H.264 necesita Chrome, no Chromium)
 *
 * Salida: --out=<carpeta> (por defecto una temporal) con el MP4 o los PNG y
 * report.json (configuración, commit, tiempos, tamaño). --qa corre
 * scripts/video-qa.mjs (probe, jumps y sheet) sobre el MP4 y lo suma al reporte.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

const flags = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, ...value] = arg.replace(/^--/, '').split('=')
    return [key, value.length ? value.join('=') : 'true']
  }),
)

function fail(message) {
  console.error(message)
  process.exit(1)
}

const RENDERS = ['export', 'lab', 'frames', 'still']
const render = flags.render ?? 'export'
if (!RENDERS.includes(render)) fail(`--render: uno de ${RENDERS.join(', ')}`)
const root = path.resolve(flags.root ?? path.join(here, '..'))
if (!existsSync(path.join(root, 'src/services/storyCardService.js'))) {
  fail(`${root} no parece un checkout de PLU (falta src/services/storyCardService.js)`)
}
const out = path.resolve(flags.out ?? mkdtempSync(path.join(tmpdir(), 'story-render-')))
mkdirSync(out, { recursive: true })

const config = {
  render,
  athlete: flags.athlete ?? 'Agustín Di Santo',
  duration: Number(flags.duration ?? 15),
  event: flags.event ?? 'pitbull',
  days: flags.days ?? '3',
  style: flags.style ?? null,
  intensity: flags.intensity ?? null,
  mode: flags.mode ?? null,
  fps: Number(flags.fps ?? 30),
  scale: Number(flags.scale ?? 1),
  from: flags.intro ? 0 : Number(flags.from ?? 0),
  to: flags.intro ? 4 : flags.to != null ? Number(flags.to) : null,
  at: flags.at ? flags.at.split(',').map(Number) : [],
  photo: null,
  fixture: null,
}
if (!(config.scale > 0 && config.scale <= 1)) fail('--scale: entre 0 y 1')

// La foto: una ruta servida por Vite (/src/…) se pide en la página; un archivo
// del disco viaja como data URL (no hace falta que esté en el repo).
if (flags.photo && flags.photo !== 'none') {
  if (flags.photo.startsWith('/src/')) config.photo = { url: flags.photo }
  else {
    const file = path.resolve(flags.photo)
    const ext = path.extname(file).slice(1).toLowerCase()
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
    config.photo = { dataUrl: `data:${mime};base64,${readFileSync(file).toString('base64')}` }
  }
}
if (flags.fixture) config.fixture = JSON.parse(readFileSync(path.resolve(flags.fixture), 'utf8'))

function git(args) {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

function freePort(start) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(freePort(start + 1)))
    server.listen(start, '127.0.0.1', () => server.close(() => resolve(start)))
  })
}

/** Espera a que Vite responda; si el proceso se cae antes, devuelve su salida. */
async function waitFor(url, ms, logFile) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    try {
      const response = await fetch(url)
      if (response.ok) return null
    } catch {
      // todavía arrancando
    }
    if (vite?.exitCode != null) return readFileSync(logFile, 'utf8')
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  fail(`Vite no respondió en ${url} (ver ${logFile})`)
}

let vite = null
function stopVite() {
  if (!vite || vite.exitCode != null) return
  // En Windows, kill() no baja los procesos hijos (esbuild): se baja el árbol.
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(vite.pid), '/T', '/F'])
  else vite.kill('SIGTERM')
}
process.on('exit', stopVite)
process.on('SIGINT', () => process.exit(130))

let base = flags.base
if (!base) {
  const port = await freePort(5440)
  const bin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!existsSync(bin)) fail(`No está Vite en ${bin} (¿npm install?)`)
  // Su salida queda en la carpeta del render (vite.log), por si no arranca.
  const log = openSync(path.join(out, 'vite.log'), 'w')
  vite = spawn(process.execPath, [bin, '--port', String(port), '--strictPort'], {
    cwd: root,
    stdio: ['ignore', log, log],
  })
  base = `http://localhost:${port}`
  const crashed = await waitFor(`${base}/`, 60_000, path.join(out, 'vite.log'))
  if (crashed) {
    // Vite no deja levantar dos servidores del mismo proyecto: si ya hay uno
    // (el de desarrollo), se usa ese, que sirve el mismo checkout.
    const running = crashed.match(/Found another Vite dev process for this project at (\S+?)\/? \(/)
    if (!running) fail(`Vite no arrancó:\n${crashed}`)
    base = running[1].replace(/\/$/, '')
    console.log(`Ya hay un Vite de este checkout en ${base}: se usa ese.`)
  }
}

const { chromium } = require('playwright')
let browser
try {
  browser = await chromium.launch({ channel: flags.channel ?? 'chrome' })
} catch (error) {
  console.warn(`Sin Chrome (${error.message.split('\n')[0]}): Chromium de Playwright, sin H.264.`)
  browser = await chromium.launch()
}
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const pageErrors = []
page.on('pageerror', (error) => pageErrors.push(error.message))
page.on('console', (message) => {
  // Sin API local, la app pide datos y recibe 502: no es del video.
  if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
    pageErrors.push(message.text())
  }
})
await page.goto(`${base}/`, { waitUntil: 'networkidle' })

const started = Date.now()
const result = await page.evaluate(async (cfg) => {
  const now = () => performance.now()
  const card = await import('/src/services/storyCardService.js')
  const es = (await import('/src/i18n/locales/es.js')).default
  const t = (key, vars = {}) => {
    const value = key.split('.').reduce((node, part) => node?.[part], es)
    return String(value ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) => vars[name] ?? '')
  }
  const toDataUrl = async (url) => {
    const blob = await (await fetch(url)).blob()
    return new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.readAsDataURL(blob)
    })
  }
  const toBase64 = async (blob) => (await toDataUrl(URL.createObjectURL(blob))).split(',')[1]

  // ---- Datos ---------------------------------------------------------------------
  const EVENTS = {
    pitbull: {
      slug: 'pitbull-classic-2026',
      title: 'Pitbull Classic 2026',
      startsAt: '2026-12-12T12:00:00Z',
      endsAt: '2026-12-13T22:00:00Z',
      place: 'La Troupe · Banfield',
      slot: {
        day: 'sáb 12 dic',
        time: '10:30',
        session: 'Tanda A',
        platform: 'Plataforma 1',
        date: '2026-12-12',
      },
    },
    // Un torneo sin escudo propio en el bundle: la pieza va solo con el de PLU.
    'sin-escudo': {
      slug: 'copa-prueba-2027',
      title: 'Copa de Prueba 2027',
      startsAt: '2027-03-20T12:00:00Z',
      endsAt: null,
      place: 'Sede de prueba',
      slot: null,
    },
  }
  let data = cfg.fixture
  if (!data) {
    const event = EVENTS[cfg.event]
    if (!event) throw new Error(`--event: uno de ${Object.keys(EVENTS).join(', ')}`)
    const day = 86_400_000
    const countdown =
      cfg.days === 'sin'
        ? null
        : cfg.days === 'hoy'
          ? { text: t('shareStory.competeToday'), value: '' }
          : cfg.days === 'manana'
            ? { text: t('shareStory.competeTomorrow'), value: '' }
            : card.storyCountdown(event.startsAt, event.endsAt, {
                t,
                now: Date.parse(event.startsAt) - Number(cfg.days) * day,
              })
    data = {
      kind: 'event',
      athleteName: cfg.athlete,
      eventSlug: event.slug,
      event: {
        title: event.title,
        dateLine: card.formatStoryDateRange(event.startsAt, event.endsAt, 'es'),
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        place: event.place,
        detail: 'Open · −82,5 kg',
        weightClass: '−82,5 kg',
        slot: event.slot,
        countdown,
      },
      labels: {
        brandTop: t('shareStory.brandTop'),
        brandBottom: t('shareStory.brandBottom'),
        season: t('shareStory.season', { year: 2026 }),
        footerLeft: t('shareStory.footerLeft'),
        footerRight: t('shareStory.footerRight'),
        eyebrow: t('shareStory.eventEyebrow'),
      },
    }
  }
  // Lo que agrega el modal (pieceData): estilo, pieza, intensidad, modo y foto.
  data = {
    ...data,
    style: cfg.style ?? data.style ?? card.STORY_STYLES?.[0] ?? 'atlantico',
    design: data.design ?? card.STORY_DESIGNS?.[0] ?? 'gala',
    intensity: cfg.intensity ?? data.intensity ?? card.STORY_DEFAULT_INTENSITY ?? 'cinematico',
    mode: cfg.mode ?? data.mode ?? card.STORY_DEFAULT_MODE ?? 'estetico',
    locale: 'es',
    photoDataUrl: cfg.photo
      ? (cfg.photo.dataUrl ?? (await toDataUrl(cfg.photo.url)))
      : (data.photoDataUrl ?? null),
  }
  const { photoDataUrl, ...shown } = data
  const report = { data: { ...shown, photo: Boolean(photoDataUrl) } }
  const { width, height } = card.STORY_SIZE

  // ---- Export: el exportador de la app, sin tocar --------------------------------
  if (cfg.render === 'export') {
    const video = await import('/src/services/storyVideoService.js')
    const marks = []
    const t0 = now()
    const { blob, extension } = await video.renderStoryVideo(data, {
      duration: cfg.duration,
      onProgress: () => marks.push(now()),
    })
    const t1 = now()
    // Desde la llamada hasta el primer cuadro: escena + codificador + 1 cuadro.
    const steps = marks.slice(1).map((mark, index) => mark - marks[index])
    // Los cuadros más lentos (índice del cuadro): dónde mirar si algo tarda.
    const slowest = steps
      .map((ms, index) => ({ frame: index + 1, ms: Number(ms.toFixed(1)) }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 5)
    steps.sort((a, b) => a - b)
    const median = steps[Math.floor(steps.length / 2)] ?? 0
    report.timings = {
      totalMs: Math.round(t1 - t0),
      untilFirstFrameMs: Math.round(marks[0] - t0),
      framesMs: Math.round(marks.at(-1) - marks[0]),
      perFrameMedianMs: Number(median.toFixed(2)),
      perFrameMaxMs: Number((steps.at(-1) ?? 0).toFixed(2)),
      finalizeMs: Math.round(t1 - marks.at(-1)),
      frames: marks.length,
      slowest,
    }
    report.file = { extension, bytes: blob.size, base64: await toBase64(blob) }
    return report
  }

  const tp = now()
  const scene = await card.prepareStoryScene(data, { duration: cfg.duration })
  report.timings = { prepareMs: Math.round(now() - tp) }
  report.timeline = scene.timeline ?? null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')

  // ---- Frames: PNG de cuadros puntuales ------------------------------------------
  if (cfg.render === 'frames') {
    report.frames = []
    for (const at of cfg.at) {
      card.drawStoryFrame(ctx, scene, at, cfg.duration)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      report.frames.push({ at, base64: await toBase64(blob) })
    }
    return report
  }

  // ---- Still: la imagen fija contra el último cuadro -----------------------------
  if (cfg.render === 'still') {
    const read = async (source) => {
      const c = document.createElement('canvas')
      c.width = width
      c.height = height
      const x = c.getContext('2d', { willReadFrequently: true })
      x.drawImage(source, 0, 0)
      return x.getImageData(0, 0, width, height).data
    }
    const png = await card.renderStoryCard(data)
    const still = await read(await createImageBitmap(png))
    // El camino del video: todos los cuadros en un lienzo común, leídos como
    // VideoFrame (así el navegador elige GPU o CPU igual que al exportar).
    const total = Math.round(30 * cfg.duration)
    for (let frame = 0; frame < total; frame += 1) {
      card.drawStoryFrame(ctx, scene, frame / 30, cfg.duration)
      new VideoFrame(canvas, { timestamp: frame * 33_333 }).close()
    }
    const last = await read(canvas)
    let differing = 0
    let max = 0
    for (let i = 0; i < still.length; i += 4) {
      const d = Math.max(
        Math.abs(still[i] - last[i]),
        Math.abs(still[i + 1] - last[i + 1]),
        Math.abs(still[i + 2] - last[i + 2]),
      )
      max = Math.max(max, d)
      if (d > 2) differing += 1
    }
    report.still = { differingPixels: differing, maxDelta: max, threshold: 2 }
    report.file = { extension: 'png', bytes: png.size, base64: await toBase64(png) }
    return report
  }

  // ---- Lab: mismo motor y mismo codificador, con tramo, fps y escala -------------
  const {
    BufferTarget,
    CanvasSource,
    Mp4OutputFormat,
    Output,
    WebMOutputFormat,
    getFirstEncodableVideoCodec,
  } = await import('/@id/mediabunny')
  const w = Math.round((width * cfg.scale) / 2) * 2
  const h = Math.round((height * cfg.scale) / 2) * 2
  // La tasa de la app (7 Mbps a 1080×1920 y 30 fps), proporcional a píxeles por segundo.
  const bitrate = Math.round(7_000_000 * ((w * h) / (width * height)) * (cfg.fps / 30))
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9'], { width: w, height: h, bitrate })
  if (!codec) throw new Error('Este navegador no codifica H.264 ni VP9')
  let target = canvas
  let tctx = null
  if (cfg.scale < 1) {
    target = document.createElement('canvas')
    target.width = w
    target.height = h
    tctx = target.getContext('2d')
    tctx.imageSmoothingQuality = 'high'
  }
  const output = new Output({
    format:
      codec === 'avc' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
    target: new BufferTarget(),
  })
  const source = new CanvasSource(target, { codec, bitrate, keyFrameInterval: 2 })
  output.addVideoTrack(source, { frameRate: cfg.fps })
  await output.start()
  const end = card.storyStillTime ? card.storyStillTime(cfg.duration) : cfg.duration
  const first = Math.max(0, Math.round(cfg.from * cfg.fps))
  const stop = Math.min(
    Math.round(cfg.fps * cfg.duration),
    Math.round((cfg.to ?? cfg.duration) * cfg.fps),
  )
  // Los cuadros clave de la app: en cada golpe del guion.
  const cuts = new Set(
    [scene.script?.drop, ...(scene.script?.hits ?? [])]
      .filter((value) => Number.isFinite(value))
      .map((value) => Math.round(value * cfg.fps)),
  )
  let draw = 0
  let encode = 0
  for (let frame = first; frame < stop; frame += 1) {
    const time = frame / cfg.fps
    const a = now()
    card.drawStoryFrame(ctx, scene, Math.min(time, end), cfg.duration)
    if (tctx) tctx.drawImage(canvas, 0, 0, w, h)
    const b = now()
    await source.add(
      (frame - first) / cfg.fps,
      1 / cfg.fps,
      cuts.has(frame) ? { keyFrame: true } : undefined,
    )
    encode += now() - b
    draw += b - a
  }
  const f0 = now()
  source.close()
  await output.finalize()
  const frames = stop - first
  Object.assign(report.timings, {
    // El dibujo cuenta lo que tarda en encolarse (el navegador lo termina en la
    // GPU); la codificación incluye leer el lienzo y la espera del codificador.
    drawMs: Math.round(draw),
    encodeMs: Math.round(encode),
    finalizeMs: Math.round(now() - f0),
    perFrameDrawMs: Number((draw / Math.max(1, frames)).toFixed(2)),
    perFrameEncodeMs: Number((encode / Math.max(1, frames)).toFixed(2)),
    frames,
  })
  report.encoder = { codec, width: w, height: h, fps: cfg.fps, bitrate }
  const buffer = output.target.buffer
  const blob = new Blob([buffer], { type: output.format.mimeType })
  report.file = {
    extension: output.format.fileExtension.replace(/^\./, ''),
    bytes: blob.size,
    base64: await toBase64(blob),
  }
  return report
}, config)
const wallMs = Date.now() - started

// ---- Archivos y reporte ------------------------------------------------------------
const files = []
if (result.file) {
  const name =
    render === 'still'
      ? 'still.png'
      : `${render === 'lab' ? 'lab' : 'historia'}.${result.file.extension}`
  writeFileSync(path.join(out, name), Buffer.from(result.file.base64, 'base64'))
  files.push(path.join(out, name))
  delete result.file.base64
}
for (const frame of result.frames ?? []) {
  const name = `frame-${frame.at.toFixed(2)}s.png`
  writeFileSync(path.join(out, name), Buffer.from(frame.base64, 'base64'))
  files.push(path.join(out, name))
  delete frame.base64
}

const report = {
  ...result,
  config: { ...config, photo: config.photo ? (config.photo.url ?? 'archivo') : null },
  checkout: {
    root,
    commit: git(['rev-parse', '--short', 'HEAD']),
    branch: git(['branch', '--show-current']),
    // Cambios sin commitear en src: el render no corresponde a un commit exacto.
    dirtySrc: Boolean(git(['status', '--porcelain', '--', 'src'])),
  },
  browser: browser.version(),
  wallMs,
  pageErrors,
  files,
}

// QA con video-qa.mjs (si está al lado de este script).
const qaScript = path.join(here, 'video-qa.mjs')
const mp4 = files.find((file) => file.endsWith('.mp4'))
if (flags.qa && mp4 && existsSync(qaScript)) {
  const qa = (args) => {
    const r = spawnSync(process.execPath, [qaScript, ...args], { encoding: 'utf8' })
    return (r.stdout + r.stderr).trim()
  }
  report.qa = {}
  if (render === 'export') report.qa.probe = qa(['probe', mp4, `--duration=${config.duration}`])
  report.qa.jumps = qa(['jumps', mp4])
  report.qa.sheet = qa(['sheet', mp4, '--every=0.5', `--out=${path.join(out, 'sheet.jpg')}`])
}

writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
await browser.close()
stopVite()

const t = report.timings ?? {}
console.log(
  `${render} · ${report.checkout.branch ?? '?'}@${report.checkout.commit ?? '?'}${report.checkout.dirtySrc ? ' (+cambios)' : ''} · ${config.athlete} · ${config.duration} s`,
)
for (const file of files) console.log(`  ${file} (${(statSync(file).size / 1e6).toFixed(2)} MB)`)
console.log(`  tiempos: ${JSON.stringify(t)}`)
if (report.still) console.log(`  fija vs último cuadro: ${JSON.stringify(report.still)}`)
if (report.qa)
  for (const [name, text] of Object.entries(report.qa))
    console.log(`  qa ${name}:\n    ${text.split('\n').join('\n    ')}`)
if (pageErrors.length) console.log(`  errores de la página: ${pageErrors.length} (ver report.json)`)
console.log(`  reporte: ${path.join(out, 'report.json')}`)
