#!/usr/bin/env node
/**
 * Reel "Así funciona tu QR" (~50 s), estilo creador de contenido: tu cara a
 * pantalla completa todo el tiempo, con un corte de zoom en cada frase; la
 * grabación real de la app aparece arriba como una tarjeta mientras la
 * explicás y se va; subtítulos grandes palabra por palabra. Todo sale de BLOCKS:
 *
 *   node scripts/build.mjs
 *
 * escribe index.html + compositions/*.html (el reel), guion/GUION.md (qué
 * decir) y guion/teleprompter.html (para leer mientras grabás).
 *
 * Tiempos:
 * - Sin toma: cada bloque dura lo que tarda en decirse (palabras / 2,75 por s).
 * - Con raw/toma.mp4 (o .mov) y transcript.json (`npm run transcribe`): cada
 *   bloque usa el tramo de la toma donde lo dijiste (sin los silencios del
 *   medio), y los subtítulos son tus palabras con sus tiempos reales.
 *   raw/cortes.json ([[inicio, fin], …] en segundos de la toma, uno por
 *   bloque) pisa la detección automática si repetiste algún bloque.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROJECT = path.resolve(HERE, '..')
const ROOT = path.resolve(PROJECT, '..', '..')
const MARKS = JSON.parse(readFileSync(path.join(PROJECT, 'assets', 'capturas', 'marks.json'), 'utf8'))
const FPS = 30
const FRAME = 1 / FPS
const r3 = (n) => Math.round(n * 1000) / 1000

/* ── Geometría ─────────────────────────────────────────────────────────────
 * Arriba (0–1090) la escena; 1090–1210 la franja de subtítulos; abajo la cara.
 * El teléfono: captura 390×844 css → pantalla 671×1452 en (205, 515); un punto
 * css (x, y) cae en el cuadro en SCREEN + (x, y) · K antes de la cámara. Se ve
 * por la ventana 300–1090. */
const K = 1.72
const SCREEN = { x: 205, y: 515, w: 671, h: 1452 }
// Ventana por donde se ve el teléfono según el modo del bloque:
// - split: la escena arriba (0–1210) y tu cara abajo.
// - step: la escena ocupa todo el cuadro. Lo que se lee cae entre y 310 y
//   1330 (debajo, la interfaz de Instagram tapa); el subtítulo va en una
//   cápsula en 1365, sobre el teléfono que sigue hasta abajo. La cámara nunca
//   deja ver el borde del teléfono dentro del cuadro (ver camTween).
// `focus`: la y del centro de lo que se lee. Los `fy` de las cámaras están
// escritos para la partida (700) y se corren solos.
const GEO = {
  split: { top: 312, bottom: 1090, stage: 1210, focus: 700 },
  step: { top: 300, bottom: 1920, stage: 1920, focus: 930, floor: 1460 },
}
// - pop: la grabación de la app grande (x 60–1020, y 70–1250) sobre fondo claro;
//   tu cara en un círculo abajo. Un recuadro amarillo marca qué mirar (spots).
GEO.pop = { top: 70, bottom: 1250, stage: 1920, focus: 660, left: 60, right: 1020, card: true }
// Escala de la grabación dentro de la tarjeta: llena el ancho (recorta 23 px por lado).
const CARD_S = 1.5
// Cuánto queda quieto cada paso después de explicarlo, para leerlo.
const STEP_PAD = 1.0
const SCENE_MODES = new Set(['split', 'step', 'pop'])
const C = { green: '#217a45', red: '#a11d1d', blue: '#1b4c8c', sky: '#75bfea', navy: '#194f91' }
// Dónde queda tu cara en la toma (y del centro de la cara, en 1080×1920).
// Si en la pantalla partida se ve muy arriba o muy abajo, cambiá FACE_Y.
const FACE_Y = 760
const SPLIT_FACE_CENTER = 1565

/* ── El guion y lo que pasa arriba ─────────────────────────────────────────
 * text: lo que decís (el subtítulo sale de acá o de tu toma).
 * clips/cams/taps/sounds/texts: como en video/reel-venta (from/to en segundos
 * de cada captura; marcas de assets/capturas/marks.json). */
const BLOCKS = [
  {
    id: 'abre', mode: 'full',
    text: '¿Vas al Pitbull y no sabés cómo funciona el QR? Te lo explico rápido.',
  },
  {
    id: 'compra', mode: 'pop', world: 'dark',
    labels: [{ at: 0, text: 'Comprás y pagás' }, { at: { clip: 3, t: 0 }, text: 'Te llega tu QR' }],
    text: 'Comprás la entrada en la web, pagás, y cuando se acredita te aparece el QR en Mis entradas y en tu mail.',
    clips: [
      // Desde la lista: el paso del héroe a la lista pasa por negro (fundido de la app).
      { src: 'compra', from: 2.3, to: 4.0 },
      { src: 'compra', from: 7.35, to: 9.2 },
      { src: 'compra', from: 14.05, to: 15.85 },
      { src: 'wallet', from: 0, to: 3.1 },
    ],
    // Recuadros en px css de la captura (390×844), medidos sobre los cuadros.
    spots: [
      { at: 0, x: 62, y: 484, w: 266, h: 284 },
      { at: { clip: 1, t: 7.35 }, x: 56, y: 542, w: 278, h: 206 },
      { at: { clip: 1, t: 8.35 }, x: 148, y: 758, w: 184, h: 82 },
      { at: { clip: 2, t: 14.05 }, off: true },
      { at: { clip: 2, mark: 'enviado' }, x: 60, y: 396, w: 270, h: 86 },
      { at: { clip: 3, t: 0 }, x: 60, y: 86, w: 298, h: 360 },
    ],
    taps: [[0, 'sumar'], [1, 'reservar'], [2, 'enviar']],
  },
  {
    // Cómo se vende en la puerta: el mostrador cobra en efectivo y emite el QR en el acto.
    id: 'venta', mode: 'pop', world: 'dark',
    labels: [{ at: 0, text: 'En la puerta: efectivo y QR al toque' }],
    text: '¿No la compraste antes? En la puerta pagás en efectivo y te dan el QR al toque.',
    clips: [{ src: 'mostrador', from: 3.6, to: 5.0 }, { src: 'mostrador', from: 7.6, to: 12.4 }],
    spots: [
      { at: 0, x: 14, y: 160, w: 362, h: 254 },
      { at: { clip: 0, mark: 'tipo', d: 0.25 }, x: 22, y: 358, w: 346, h: 46 },
      { at: { clip: 1, t: 7.6 }, x: 8, y: 720, w: 374, h: 112 },
      { at: { clip: 1, mark: 'emitida', d: 0.1 }, x: 10, y: 140, w: 370, h: 232 },
    ],
    taps: [[1, 'cobrar']],
  },
  {
    // Entrenador: un solo pase con dos QRs (entrada en calor y puerta), válidos juntos el mismo día.
    id: 'calor', mode: 'pop', world: 'dark',
    labels: [{ at: 0, text: 'Entrenador: dos QRs, mismo día' }],
    text: 'Si sacás entrada de entrenador, te llegan dos QRs: entrada en calor y puerta. Valen juntos, el mismo día.',
    clips: [{ src: 'coach', from: 0.2, to: 6.75 }],
    spots: [
      { at: 0, x: 40, y: 46, w: 244, h: 50 },
      { at: { clip: 0, mark: 'doorOpen', d: 0.1 }, x: 60, y: 80, w: 270, h: 122 },
    ],
    taps: [[0, 'door']],
  },
  {
    id: 'atleta', mode: 'pop', world: 'dark',
    labels: [{ at: 0, text: 'Si competís: credencial en vivo' }],
    text: 'Si competís, tu QR es tu credencial: dice «En vivo» con la hora corriendo, así que una captura no sirve.',
    clips: [{ src: 'athletePass', from: 3.6, to: 14.0 }],
    spots: [
      { at: 0, x: 16, y: 78, w: 358, h: 226 },
      { at: { clip: 0, t: 7.6 }, x: 64, y: 720, w: 262, h: 74 },
    ],
  },
  {
    id: 'mostrar', mode: 'pop', world: 'dark',
    labels: [{ at: 0, text: 'En la puerta: mostrás el QR' }, { at: { clip: 0, mark: 'doorOpen', d: 1.8 }, text: 'Si no lee: dictás el código' }],
    text: 'En la puerta tocás «Mostrar en la puerta» y subís el brillo. Si no lo lee, dictás el código.',
    clips: [{ src: 'wallet', from: 3.0, to: 8.7 }],
    spots: [
      { at: 0, x: 42, y: 555, w: 334, h: 54 },
      { at: { clip: 0, mark: 'doorOpen', d: 0.15 }, x: 18, y: 174, w: 356, h: 354 },
      { at: { clip: 0, mark: 'doorOpen', d: 1.8 }, x: 48, y: 553, w: 304, h: 56 },
    ],
    taps: [[0, 'door']],
  },
  {
    id: 'seguridad', mode: 'pop', world: 'light',
    labels: [{ at: 0, text: 'Seguridad ve tu ficha' }],
    text: 'Seguridad escanea y ve tu nombre, tu entrada y, si competís, tu foto.',
    clips: [{ src: 'gate', from: 1.75, to: 4.9 }, { src: 'athlete', from: 1.45, to: 4.95 }],
    spots: [
      { at: 0, off: true },
      { at: { clip: 0, mark: 'identified' }, x: 40, y: 108, w: 310, h: 314 },
      { at: { clip: 1, t: 1.45 }, off: true },
      { at: { clip: 1, mark: 'identified' }, x: 40, y: 238, w: 310, h: 174 },
    ],
    sounds: [[0, 'identified', 'notice']],
  },
  {
    id: 'verde', mode: 'pop', world: 'light',
    labels: [{ at: 0, text: 'Verde: pasás' }],
    text: 'Te confirman, se pone en verde y pasaste.',
    clips: [{ src: 'athlete', from: 4.3, to: 7.36 }],
    spots: [
      { at: 0, x: 40, y: 422, w: 310, h: 68 },
      { at: { clip: 0, mark: 'checkedIn', d: 0.1 }, x: 40, y: 124, w: 310, h: 312 },
    ],
    taps: [[0, 'confirm']],
    sounds: [[0, 'checkedIn', 'checkin_ok']],
  },
  {
    id: 'rojo', mode: 'pop', world: 'light',
    labels: [{ at: 0, text: 'Rojo: no pasa' }, { at: { clip: 1, t: 3.95 }, text: 'Sin internet: sigue andando' }],
    text: 'Si sale rojo, algo no da, como un QR ya usado. Y aunque se corte internet, el puesto sigue.',
    clips: [{ src: 'used', from: 1.25, to: 4.46 }, { src: 'offline', from: 3.95, to: 10.6 }],
    spots: [
      { at: 0, off: true },
      { at: { clip: 0, mark: 'alreadyUsed', d: 0.05 }, x: 40, y: 124, w: 310, h: 342 },
      { at: { clip: 1, t: 3.95 }, off: true },
      { at: { clip: 1, mark: 'identified' }, x: 40, y: 154, w: 310, h: 326 },
      { at: { clip: 1, mark: 'queued', d: 0.1 }, x: 40, y: 156, w: 310, h: 308 },
    ],
    taps: [[1, 'confirm']],
    sounds: [[0, 'alreadyUsed', 'error'], [1, 'queued', 'offline']],
  },
  {
    id: 'cierre', mode: 'full', close: true,
    text: 'Así que ya sabés: brillo alto, DNI a mano, ¡y nos vemos en el Pitbull!',
  },
]

/* ── Sonidos ───────────────────────────────────────────────────────────── */
const fbSource = readFileSync(path.join(ROOT, 'src', 'lib', 'checkinFeedback.js'), 'utf8')
const SEQUENCES = Function(`return (${fbSource.match(/const SOUND_SEQUENCES = (\{[\s\S]*?\n\})/)[1]})`)()
const soundLength = (name) => Math.max(...SEQUENCES[name].map((t) => (t.delay ?? 0) + t.duration + 20)) / 1000 + 0.05
// Con voz, el puesto va debajo (−8 dB aprox.) y los toques casi no se oyen.
const DOOR_VOLUME = 0.4
const UI = {
  tap: { length: 0.1, volume: 0.12 },
  'whoosh-in': { length: 0.34, volume: 0.12 },
  'whoosh-out': { length: 0.34, volume: 0.12 },
}

/* ── La toma ───────────────────────────────────────────────────────────── */
const TAKE = ['raw/toma.mp4', 'raw/toma.mov'].find((f) => existsSync(path.join(PROJECT, f))) ?? null
const words = (s) => s.replace(/[«»"]/g, '').split(/\s+/).filter(Boolean)
const norm = (w) => w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ]/g, '')

function loadTranscript() {
  const file = ['transcript.json', 'assets/transcript.json'].map((f) => path.join(PROJECT, f)).find((f) => existsSync(f))
  if (!TAKE || !file) return null
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const list = Array.isArray(raw) ? raw : raw.words ?? raw.segments?.flatMap((s) => s.words ?? []) ?? []
  return list.map((w) => ({ text: String(w.text ?? w.word ?? '').trim(), start: +w.start, end: +(w.end ?? w.start) }))
    .filter((w) => w.text && Number.isFinite(w.start))
}

/** Tramos de la toma por bloque: el primer y último dicho de cada bloque, en orden. */
function takeWindows(tw) {
  const manual = path.join(PROJECT, 'raw', 'cortes.json')
  if (existsSync(manual)) return JSON.parse(readFileSync(manual, 'utf8')).map(([a, b]) => ({ in: a, out: b }))
  let cursor = 0
  return BLOCKS.map((block) => {
    const want = words(block.text).map(norm).filter(Boolean)
    const first = want[0]
    const last = want[want.length - 1]
    let i = cursor
    while (i < tw.length && norm(tw[i].text) !== first) i += 1
    if (i >= tw.length) i = cursor
    let j = i
    const limit = Math.min(tw.length - 1, i + want.length + 12)
    for (let k = i; k <= limit; k += 1) if (norm(tw[k].text) === last) j = k
    if (j === i) j = Math.min(tw.length - 1, i + want.length - 1)
    cursor = j + 1
    return { in: Math.max(0, tw[i].start - 0.15), out: tw[j].end + 0.25, words: tw.slice(i, j + 1) }
  })
}

const transcript = loadTranscript()
const windows = transcript ? takeWindows(transcript) : null
BLOCKS.forEach((block, i) => {
  const pad = block.mode === 'pop' ? STEP_PAD : 0
  const estimate = r3(0.35 + words(block.text).length / 2.75 + 0.3 + pad)
  const gap = windows?.[i + 1] ? windows[i + 1].in - windows[i].out : 1
  block.duration = windows ? r3(windows[i].out - windows[i].in + Math.max(0, Math.min(pad, gap - 0.05))) : estimate
  block.take = windows?.[i] ?? null
})
let cursor = 0
for (const block of BLOCKS) {
  block.start = r3(cursor)
  cursor += block.duration
}
const TOTAL = r3(cursor)

/* ── Tomas de la app dentro de cada bloque ───────────────────────────────── */
const mediaLength = {}
const probe = (src) => (mediaLength[src] ??= Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
  '-of', 'csv=p=0', path.join(PROJECT, 'assets', 'capturas', `${src}.mp4`)]).toString().trim()))

function still(src, at) {
  const name = `${src}-${at.toFixed(2)}.png`
  const out = path.join(PROJECT, 'assets', 'stills', name)
  if (!existsSync(out)) {
    mkdirSync(path.dirname(out), { recursive: true })
    const t = Math.max(0, Math.min(at, probe(src)) - FRAME)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', path.join(PROJECT, 'assets', 'capturas', `${src}.mp4`),
      '-frames:v', '1', out])
  }
  return `assets/stills/${name}`
}

// En los pasos, primero hablás vos solo (LEAD) y recién ahí aparece la app.
const LEAD = 0.35
function layout(block) {
  if (!SCENE_MODES.has(block.mode)) return block
  block.lead = block.enterKind === 'first' ? LEAD : 0
  let t = block.lead
  const placed = []
  for (const clip of block.clips) {
    const length = clip.to - clip.from
    if (t >= block.duration) break
    const take = Math.min(length, block.duration - t)
    placed.push({ ...clip, start: r3(t), length: r3(take), marks: MARKS[clip.src] })
    t += take
  }
  // Si el bloque dura más que las tomas, el último cuadro queda quieto.
  if (t < block.duration - 0.01) {
    const last = placed[placed.length - 1]
    block.hold = { src: still(last.src, last.from + last.length), start: r3(t), length: r3(block.duration - t) }
  }
  block.clips = placed
  const resolve = (v) => {
    if (typeof v === 'number') return v
    if (v === 'end') return block.duration
    if (typeof v === 'string' && v.startsWith('end-')) return block.duration - Number(v.slice(4))
    const clip = block.clips[v.clip]
    if (!clip) return Infinity
    const media = v.mark ? clip.marks[v.mark].t : v.t
    return clip.start + (media - clip.from) + (v.d ?? 0)
  }
  block.resolve = (v) => r3(resolve(v))
  return block
}
// Cómo entra y sale cada paso: el primero sube mientras tu cara se achica;
// entre pasos del mismo lado la pantalla se desliza (como pasar de pantalla);
// del público a Seguridad la tarjeta gira (el otro lado); el último se aleja.
BLOCKS.forEach((block, i) => {
  if (block.mode !== 'pop') return
  const prev = BLOCKS[i - 1]
  const next = BLOCKS[i + 1]
  block.enterKind = prev?.mode !== 'pop' ? 'first' : prev.world !== block.world ? 'flip' : 'swipe'
  block.exitKind = next?.mode !== 'pop' ? 'last' : next.world !== block.world ? 'flip' : 'swipe'
})
let labelNumber = 0
for (const block of BLOCKS) for (const lb of block.labels ?? []) lb.n = ++labelNumber
BLOCKS.forEach(layout)
// Entre dos pasos del mismo lado, el teléfono sale hacia arriba y el próximo
// entra desde abajo (como pasar de historia); el cambio de lado lo hace el QR.
BLOCKS.forEach((block, i) => {
  const prev = BLOCKS[i - 1]
  const next = BLOCKS[i + 1]
  if (block.mode !== 'step') return
  block.pushIn = prev?.mode === 'step' && prev.world === block.world
  block.pushOut = next?.mode === 'step' && next.world === block.world
})

/* ── HTML común ────────────────────────────────────────────────────────── */
const GROUND = {
  dark: 'radial-gradient(110% 60% at 0% 0%, #101e30 0%, #05070a 64%)',
  light: 'radial-gradient(110% 60% at 0% 0%, #ffffff 0%, #e6eef6 70%)',
}
const INK = { dark: { ink: '#f5faff', soft: '#a8b7c8', kick: C.sky }, light: { ink: '#101e30', soft: '#52667d', kick: C.navy } }
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const FONT = '@font-face { font-family: "Barlow Condensed"; src: url("assets/fonts/barlow-condensed-700.woff2") format("woff2"); font-weight: 700; }'

function titleHtml(text, color, colorWords = []) {
  let index = 0
  return text.split('|').map((line) => `<span class="l">${line.split(' ').map((word) => {
    const tinted = color && colorWords.includes(index)
    index += 1
    return `<span class="w"><span${tinted ? ` style="color:${color}"` : ''}>${esc(word)}</span></span>`
  }).join(' ')}</span>`).join('')
}

const TITLE_CSS = `
    .t .l { display: block; }
    .t .w { display: inline-block; overflow: hidden; vertical-align: top; padding-bottom: 4px; margin-bottom: -4px; }
    .t .w > span { display: inline-block; }`

function splitScene(block) {
  const id = block.id
  const world = block.world
  const ink = INK[world]
  const g = GEO[block.mode]
  const WIN = g
  const STAGE_H = g.stage
  const shift = g.focus - GEO.split.focus
  const left = g.left ?? 0
  const videos = block.clips.map((clip, i) => `
            <video id="${id}-v${i}" class="clip" src="assets/capturas/${clip.src}.mp4" muted playsinline
              data-start="${clip.start}" data-duration="${clip.length}" data-media-start="${clip.from}"></video>`).join('')
  const hold = block.hold ? `
            <img id="${id}-hold" class="clip" src="${block.hold.src}" alt="" data-start="${block.hold.start}" data-duration="${block.hold.length}">` : ''
  const taps = (block.taps ?? []).map(([ci, mark], i) => {
    const m = block.clips[ci]?.marks[mark]
    return m && { id: `${id}-tap${i}`, t: block.resolve({ clip: ci, mark }), x: r3(m.x * K), y: r3(m.y * K) }
  }).filter((tp) => tp && tp.t < block.duration - 0.1)
  block.tapTimes = taps.map((tp) => tp.t)
  const texts = (block.texts ?? []).map((tx, i) => ({
    ...tx, id: `${id}-t${i}`, start: block.resolve(tx.at), end: Math.min(block.duration, block.resolve(tx.until)),
  })).filter((tx) => tx.start < tx.end - 0.2)
  const labels = (block.labels ?? []).map((lb, i, all) => ({
    ...lb, id: `${id}-l${i}`, start: block.resolve(lb.at),
    end: i < all.length - 1 ? block.resolve(all[i + 1].at) : block.duration,
  })).filter((lb) => lb.start < block.duration)
  const spots = (block.spots ?? []).map((sp, i, all) => ({
    ...sp, id: `${id}-s${i}`, start: block.resolve(sp.at),
    end: i < all.length - 1 ? block.resolve(all[i + 1].at) : block.duration,
  })).filter((sp) => sp.start < block.duration)
  // La cámara sigue a cada recuadro (lo centra en la tarjeta).
  const aimed = spots.filter((sp) => !sp.off)
  const camFor = (sp, i) => ({ at: sp.start, start: i ? r3(Math.max(0, sp.start - 0.15)) : 0, dur: i ? 0.55 : 0, s: CARD_S,
    px: 195, py: sp.y + sp.h / 2, fx: 540, fy: 700 })
  const cams = block.spots ? aimed.map(camFor)
    : (block.cams ?? []).map((c) => ({ ...c, start: block.resolve(c.at) })).filter((c) => c.start < block.duration)

  const camTween = (c) => {
    const P = { x: SCREEN.x + c.px * K, y: SCREEN.y + c.py * K }
    let y = c.fy + shift - c.s * P.y
    let x = c.fx - c.s * P.x
    // Tarjeta: la grabación siempre la llena (nunca se ve su borde adentro).
    if (g.card) {
      const sTop = SCREEN.y
      const sBottom = SCREEN.y + SCREEN.h
      y = Math.min(g.top - c.s * sTop, Math.max(g.bottom - c.s * sBottom, y))
      x = r3((g.left + g.right) / 2 - c.s * (SCREEN.x + SCREEN.w / 2))
    }
    // Paso a paso: el teléfono llena el cuadro; su borde de abajo no sube de
    // g.floor ni el de arriba baja de la ventana (si el zoom lo permite).
    if (g.floor) {
      const bottom = SCREEN.y + SCREEN.h + 15
      const top = SCREEN.y - 15
      y = Math.max(y, g.floor - c.s * bottom)
      y = Math.min(y, Math.max(g.top - c.s * top, g.floor - c.s * bottom))
    }
    const to = { x: r3(x), y: r3(y), scale: c.s }
    if (!c.dur) return `tl.set("#${id}-cam", ${JSON.stringify(to)}, ${c.start});`
    return `tl.to("#${id}-cam", { ...${JSON.stringify(to)}, duration: ${c.dur}, ease: "${c.ease ?? 'power2.inOut'}" }, ${c.start});`
  }
  const textTweens = texts.map((tx) => {
    const sel = `#${tx.id}`
    const lines = [
      `tl.fromTo("${sel} .w > span", { yPercent: 105 }, { yPercent: 0, duration: 0.45, ease: "power3.out", stagger: 0.08 }, ${tx.start});`,
      `tl.fromTo("${sel} .k", { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power1.out" }, ${tx.start});`,
    ]
    if (tx.end < block.duration - 0.01) lines.push(`tl.to("${sel} .in", { opacity: 0, duration: 0.2, ease: "power2.in" }, ${r3(tx.end - 0.2)});`)
    return lines.join('\n    ')
  })
  const tapTweens = taps.map((tp) => `tl.fromTo("#${tp.id}", { opacity: 0, scale: 1.25 }, { opacity: 1, scale: 1, duration: 0.18, ease: "power2.out" }, ${r3(Math.max(0, tp.t - 0.25))});
    tl.to("#${tp.id}", { scale: 0.82, duration: 0.08, ease: "power1.inOut", yoyo: true, repeat: 1 }, ${tp.t});
    tl.to("#${tp.id}", { opacity: 0, duration: 0.2, ease: "power2.in" }, ${r3(Math.min(block.duration - 0.2, tp.t + 0.3))});`)
  const extra = []
  if (block.hold) extra.push(`tl.fromTo("#${id}-drift", { scale: 1 }, { scale: 1.05, duration: ${block.hold.length}, ease: "none" }, ${block.hold.start});`)
  // En la partida la escena baja desde arriba; en el paso a paso sube sobre la cara.
  if (block.enter) extra.push(block.mode === 'step'
    ? `tl.fromTo("#${id}-stage", { y: ${STAGE_H} }, { y: 0, duration: 0.6, ease: "power3.out" }, 0);`
    : `tl.fromTo("#${id}-stage", { y: -${STAGE_H} }, { y: 0, duration: 0.5, ease: "power3.out" }, 0);`)
  if (g.card) {
    // La tarjeta entra con la frase y se va antes del corte.
    const W = `#${id}-win`
    extra.push(`gsap.set("${W}", { transformPerspective: 2200, transformOrigin: "50% 50%" });`)
    if (block.enterKind === 'first') extra.push(`tl.fromTo("${W}", { opacity: 0, y: 140, scale: 0.92 }, { opacity: 1, y: 0, scale: 1, duration: 0.7, ease: "power3.out" }, 0.1);`)
    if (block.enterKind === 'swipe') extra.push(`tl.fromTo("${W}", { x: 1040 }, { x: 0, duration: 0.5, ease: "power3.out" }, 0);`)
    if (block.enterKind === 'flip') extra.push(`tl.fromTo("${W}", { rotationY: -90, scale: 0.96 }, { rotationY: 0, scale: 1, duration: 0.45, ease: "power2.out" }, 0);`)
    if (block.exitKind === 'swipe') extra.push(`tl.to("${W}", { x: -1040, duration: 0.36, ease: "power2.in" }, ${r3(block.duration - 0.36)});`)
    if (block.exitKind === 'flip') extra.push(`tl.to("${W}", { rotationY: 90, scale: 0.96, duration: 0.36, ease: "power2.in" }, ${r3(block.duration - 0.36)});`)
    if (block.exitKind === 'last') extra.push(`tl.to("${W}", { opacity: 0, scale: 0.9, y: -40, duration: 0.45, ease: "power2.in" }, ${r3(block.duration - 0.45)});`)
    // Un solo recuadro por paso: se desliza de una cosa a la siguiente con la cámara.
    let shown = false
    const box = (sp) => ({ left: r3(sp.x * K), top: r3(sp.y * K), width: r3(sp.w * K), height: r3(sp.h * K) })
    for (const sp of spots) {
      if (sp.off) {
        if (shown) extra.push(`tl.to("#${id}-spot", { opacity: 0, duration: 0.18 }, ${r3(sp.start)});`)
        shown = false
        continue
      }
      if (!shown) {
        const t = r3(Math.max(sp.start, block.lead) + 0.3)
        extra.push(`tl.set("#${id}-spot", ${JSON.stringify(box(sp))}, ${t});`)
        extra.push(`tl.fromTo("#${id}-spot", { opacity: 0, scale: 1.05 }, { opacity: 1, scale: 1, duration: 0.35, ease: "power2.out" }, ${t});`)
        shown = true
      } else {
        extra.push(`tl.to("#${id}-spot", { ...${JSON.stringify(box(sp))}, duration: 0.55, ease: "power3.inOut" }, ${r3(Math.max(0, sp.start - 0.15))});`)
      }
    }
    if (shown) extra.push(`tl.to("#${id}-spot", { opacity: 0, duration: 0.2 }, ${r3(block.duration - 0.42)});`)
    for (const lb of labels) {
      const t0 = r3(Math.max(lb.start, block.lead) + 0.25)
      extra.push(`tl.fromTo("#${lb.id}", { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.35, ease: "power3.out" }, ${t0});`)
      extra.push(`tl.to("#${lb.id}", { opacity: 0, y: -12, duration: 0.2, ease: "power2.in" }, ${r3(Math.min(lb.end, block.duration - 0.25) - 0.22)});`)
    }
  }
  if (block.pushIn) extra.push(`tl.fromTo("#${id}-win", { y: 220, opacity: 0 }, { y: 0, opacity: 1, duration: 0.55, ease: "power3.out" }, 0);`)
  if (block.pushOut) {
    extra.push(`tl.to("#${id}-win", { y: -160, opacity: 0, duration: 0.34, ease: "power2.in" }, ${r3(block.duration - 0.34)});`)
    for (const tx of texts.filter((t) => t.end >= block.duration - 0.01)) {
      extra.push(`tl.to("#${tx.id} .w > span", { yPercent: -105, duration: 0.28, ease: "power2.in", stagger: 0.03 }, ${r3(block.duration - 0.32)});`)
      extra.push(`tl.to("#${tx.id} .k", { opacity: 0, duration: 0.25 }, ${r3(block.duration - 0.3)});`)
    }
  }
  if (block.exit) extra.push(`tl.to("#${id}-stage", { y: -${STAGE_H}, duration: 0.45, ease: "power2.in" }, ${r3(block.duration - 0.45)});`)
  if (block.flashOut) extra.push(`tl.fromTo("#${id}-flash > i", { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power2.in" }, ${r3(block.duration - 0.3)});`)
  if (block.flashIn) extra.push(`tl.fromTo("#${id}-flash > i", { opacity: 1 }, { opacity: 0, duration: 0.35, ease: "power2.out" }, 0);`)
  // A la placa final: la escena se apaga a negro (la placa arranca oscura).
  if (block.darkOut) extra.push(`tl.fromTo("#${id}-dark > i", { opacity: 0 }, { opacity: 1, duration: 0.4, ease: "power1.in" }, ${r3(block.duration - 0.4)});`)
  const flash = block.flashOut
    ? `<div id="${id}-flash" class="flash clip" data-start="${r3(block.duration - 0.3)}" data-duration="0.3"><i></i></div>`
    : block.flashIn ? `<div id="${id}-flash" class="flash clip" data-start="0" data-duration="0.35"><i></i></div>` : ''
  const dark = block.darkOut
    ? `<div id="${id}-dark" class="flash dark clip" data-start="${r3(block.duration - 0.4)}" data-duration="0.4"><i></i></div>` : ''

  return `<template>
  <style>
    ${FONT}
    #root { position: absolute; inset: 0; overflow: hidden; font-family: "Poppins", sans-serif; color: ${ink.ink}; }
    .stage { position: absolute; left: 0; top: 0; width: 1080px; height: ${STAGE_H}px; overflow: hidden; background: ${g.card ? 'radial-gradient(120% 70% at 50% 30%, #f7f9fc 0%, #dfe6ee 100%)' : GROUND[world]}; }
    .win { position: absolute; left: 0; top: ${WIN.top}px; width: 1080px; height: ${WIN.bottom - WIN.top}px; overflow: hidden;
      -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 56px); mask-image: linear-gradient(to bottom, transparent 0, #000 56px); }
    .drift { position: absolute; left: 0; top: 0; width: 1080px; height: ${WIN.bottom - WIN.top}px; }
    .cam { position: absolute; left: -${left}px; top: -${WIN.top}px; width: 1080px; height: 1920px; }${g.card ? `
    .win { left: ${g.left}px; width: ${g.right - g.left}px; border-radius: 34px; -webkit-mask-image: none; mask-image: none;
      transform-origin: 50% 100%; box-shadow: 0 0 0 1px rgba(16,30,48,.14), 0 30px 70px rgba(16,30,48,.3); }
    .spot { position: absolute; left: 0; top: 0; width: 10px; height: 10px; border-radius: 14px; border: 3px solid #ffd84d; opacity: 0; transform-origin: 50% 50%;
      box-shadow: 0 0 0 3px rgba(5,7,10,.35), 0 0 0 4000px rgba(5,7,10,.5); }${world === 'dark' ? `
    .screen video, .screen img { filter: brightness(1.18); }` : ''}
    .phone { background: transparent; box-shadow: none; border-radius: 0; }
    .lbl { position: absolute; left: 0; right: 0; margin: 0 auto; width: max-content; top: ${g.bottom + 18}px; opacity: 0;
      display: flex; align-items: center; gap: 16px; padding: 12px 30px 12px 12px; border-radius: 999px; background: #ffffff;
      color: #0b111a; font: 700 38px/1.1 "Poppins", sans-serif; box-shadow: 0 0 0 1px rgba(16,30,48,.1), 0 12px 28px rgba(16,30,48,.22); }
    .lbl b { display: grid; place-items: center; width: 54px; height: 54px; border-radius: 50%; background: #ffd84d; font-size: 32px; }
    .screen { border-radius: 0; }` : ''}
    .phone { position: absolute; left: ${SCREEN.x - 15}px; top: ${SCREEN.y - 15}px; width: ${SCREEN.w + 30}px; height: ${SCREEN.h + 30}px;
      border-radius: 64px; background: #0b0f14; box-shadow: 0 0 0 1px rgba(220,231,240,.18), ${world === 'dark' ? '0 40px 80px rgba(0,0,0,.5)' : '0 30px 60px rgba(16,30,48,.18)'}; }
    .screen { position: absolute; left: 15px; top: 15px; width: ${SCREEN.w}px; height: ${SCREEN.h}px; border-radius: 50px; overflow: hidden; background: ${world === 'dark' ? '#05070a' : '#f5faff'}; }
    .screen video, .screen img { position: absolute; left: 0; top: 0; width: 100%; height: 100%; object-fit: cover; }
    .tap { position: absolute; width: 64px; height: 64px; margin: -32px 0 0 -32px; border-radius: 50%; opacity: 0;
      ${world === 'dark' ? 'background: rgba(255,255,255,.3); border: 3px solid rgba(255,255,255,.85);' : 'background: rgba(16,30,48,.18); border: 3px solid rgba(16,30,48,.7);'} }
    .txt { position: absolute; left: 72px; top: 168px; width: ${block.mode === 'step' ? 660 : 936}px; }
    .k { margin: 0 0 12px; font-size: 28px; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: ${ink.kick}; }
    .t { margin: 0; font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: ${block.mode === 'step' ? 70 : 76}px; line-height: .95; text-transform: uppercase; white-space: nowrap; }${TITLE_CSS}
    .seam { position: absolute; left: 0; top: ${WIN.bottom}px; width: 1080px; height: ${STAGE_H - WIN.bottom}px; background: #05070a; box-shadow: 0 -1px 0 rgba(220,231,240,.14); }
    .flash { position: absolute; left: 0; top: 0; width: 1080px; height: ${STAGE_H}px; }
    .flash > i { position: absolute; inset: 0; background: #f5faff; opacity: 0; }
    .flash.dark > i { background: #05070a; }
  </style>
  <div id="root" data-composition-id="${id}" data-width="1080" data-height="1920">
    <div id="${id}-stage" class="stage">
      <div id="${id}-win" class="win">
        <div id="${id}-drift" class="drift">
        <div id="${id}-cam" class="cam">
          <div class="phone">
            <div class="screen">${videos}${hold}
${aimed.length ? `              <div id="${id}-spot" class="spot"></div>` : ''}
${taps.map((tp) => `              <div id="${tp.id}" class="tap" style="left:${tp.x}px;top:${tp.y}px"></div>`).join('\n')}
            </div>
          </div>
        </div>
        </div>
      </div>
${labels.map((lb) => `      <div id="${lb.id}" class="lbl"><b>${lb.n}</b>${esc(lb.text)}</div>`).join('\n')}
${(g.card ? [] : texts).map((tx) => `      <div id="${tx.id}" class="txt clip" data-layout-allow-occlusion data-start="${tx.start}" data-duration="${r3(tx.end - tx.start)}">
        <div class="in">
          <p class="k">${esc(tx.kicker)}</p>
          <h2 class="t">${titleHtml(tx.title, tx.color, tx.colorWords ?? [])}</h2>
        </div>
      </div>`).join('\n')}
      ${block.mode === 'split' ? '<div class="seam"></div>' : ''}
      ${flash}${dark}
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    gsap.set("#${id}-cam", { transformOrigin: "0 0", x: 0, y: 0, scale: 1 });
    gsap.set("#${id}-drift", { transformOrigin: "50% 45%" });
    ${cams.map(camTween).join('\n    ')}
    ${g.card ? '' : textTweens.join('\n    ')}
    ${tapTweens.join('\n    ')}
    ${extra.join('\n    ')}
    tl.set({}, {}, ${block.duration});
    window.__timelines["${id}"] = tl;
  </script>
</template>
`
}

/** Apertura y cierre: tu cara entera, con el título arriba (el cuadro 0 es la miniatura). */
function fullScene(block) {
  const id = block.id
  const card = block.mode === 'card'
  const marks = block.close || card ? `
    <div id="${id}-marks" class="marks">
      <img class="plu" src="assets/marcas/plu-official-logo-ui.png" alt="Powerlifting United Argentina">
      <span class="x">×</span>
      <img class="pit" src="assets/marcas/logo-pitbullclassic2.png" alt="Pitbull Classic">
    </div>` : ''
  return `<template>
  <style>
    ${FONT}
    #root { position: absolute; inset: 0; overflow: hidden; font-family: "Poppins", sans-serif; color: #f5faff; }
    .scrim { position: absolute; left: 0; top: 0; width: 1080px; height: 760px; background: linear-gradient(rgba(5,7,10,.88) 0%, rgba(5,7,10,.62) 55%, rgba(5,7,10,0) 100%); }
    .txt { position: absolute; left: 72px; top: 190px; width: 936px; }
    .k { margin: 0 0 16px; font-size: 28px; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: ${C.sky}; }
    .t { margin: 0; font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: 132px; line-height: .92; text-transform: uppercase; }${TITLE_CSS}
    .marks { position: absolute; left: 0; width: 1080px; justify-content: center; top: ${block.title ? 1290 : 170}px; display: flex; align-items: center; gap: 26px; }
    .marks .plu { height: 64px; width: auto; }
    .marks .x { font-size: 34px; color: #a8b7c8; }
    .marks .pit { width: 112px; height: 112px; border-radius: 50%; box-shadow: 0 0 0 2px rgba(117,191,234,.35); }
    .black { position: absolute; inset: 0; background: #05070a; }
    .ground { position: absolute; inset: 0; background: radial-gradient(90% 55% at 30% 30%, #12263d 0%, #05070a 70%); }
    .rule { position: absolute; left: 72px; top: 960px; width: 160px; height: 3px; background: ${C.sky}; transform-origin: 0 50%; }${card ? `
    .txt { top: 560px; }
    .t { font-size: 150px; }
    .marks { top: 1010px; }` : ''}
  </style>
  <div id="root" data-composition-id="${id}" data-width="1080" data-height="1920">
    ${card ? '<div class="ground"></div><div class="rule"></div>' : block.title ? '<div class="scrim"></div>' : ''}

    ${block.title ? `<div id="${id}-t" class="txt">
      <p class="k">${esc(block.kicker)}</p>
      <h2 class="t">${titleHtml(block.title, null)}</h2>
    </div>` : ''}${marks}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    ${card ? `tl.fromTo("#${id}-t .w > span", { yPercent: 105 }, { yPercent: 0, duration: 0.55, ease: "power3.out", stagger: 0.09 }, 0.15);
    tl.fromTo("#${id}-t .k", { opacity: 0 }, { opacity: 1, duration: 0.35 }, 0.1);
    tl.fromTo(".rule", { scaleX: 0 }, { scaleX: 1, duration: 0.6, ease: "power3.inOut" }, 0.5);
    tl.fromTo("#${id}-marks", { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }, 0.8);
    tl.fromTo(".ground", { scale: 1.06 }, { scale: 1, duration: ${block.duration}, ease: "none" }, 0);` : ''}
    ${!block.close && !card && block.title ? `tl.to("#${id}-t .w > span", { yPercent: -105, duration: 0.32, ease: "power2.in", stagger: 0.04 }, ${r3(block.duration - 0.42)});
    tl.to("#${id}-t .k", { opacity: 0, duration: 0.25 }, ${r3(block.duration - 0.4)});
    tl.to(".scrim", { opacity: 0, duration: 0.4 }, ${r3(block.duration - 0.4)});` : ''}
    ${block.close && !block.title ? `tl.fromTo("#${id}-marks", { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, ${r3(Math.max(0.3, block.duration - 2.4))});` : ''}
    ${block.close && block.title ? `tl.fromTo("#${id}-t .w > span", { yPercent: 105 }, { yPercent: 0, duration: 0.5, ease: "power3.out", stagger: 0.08 }, 0.45);
    tl.fromTo("#${id}-t .k", { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0.45);
    tl.fromTo("#${id}-marks", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.45, ease: "power3.out" }, 1.0);
    tl.fromTo(".scrim", { opacity: 0 }, { opacity: 1, duration: 0.45 }, 0.2);` : ''}
    tl.set({}, {}, ${block.duration});
    window.__timelines["${id}"] = tl;
  </script>
</template>
`
}

/* ── Subtítulos: frases cortas, una línea; posición según el bloque ────── */
const MAX_CHARS = 32
const MAX_WORDS = 6
// Una frase no termina en artículo, preposición ni conector: "tu QR es tu" se lee cortado.
const WEAK = new Set(['a', 'al', 'con', 'cuando', 'de', 'del', 'el', 'en', 'es', 'la', 'las', 'lo', 'los', 'mi', 'no',
  'o', 'para', 'por', 'que', 'qué', 'se', 'si', 'sos', 'su', 'tu', 'tus', 'un', 'una', 'y', 'ya', 've', 'muestra', 'mis'])
function chunk(list) {
  const out = []
  let cur = []
  const len = (ws) => ws.map((w) => w.text).join(' ').length
  const bare = (w) => w.text.toLowerCase().replace(/[^a-záéíóúñü]/g, '')
  const flush = () => {
    if (!cur.length) return
    // Si la frase termina en palabra débil, esa palabra pasa a la siguiente.
    const carry = []
    while (cur.length > 1 && WEAK.has(bare(cur[cur.length - 1])) && !/[.,:;?!…]$/.test(cur[cur.length - 1].text)) carry.unshift(cur.pop())
    out.push(cur)
    cur = carry
  }
  list.forEach((w, i) => {
    const prev = list[i - 1]
    if (cur.length && prev?.end != null && w.t - prev.end >= 0.15) flush()
    // La última palabra de una oración no queda sola: entra aunque se pase un poco.
    const closes = /[.?!…]$/.test(w.text) && len([...cur, w]) <= MAX_CHARS + 6
    if (cur.length && !closes && (len([...cur, w]) > MAX_CHARS || cur.length >= MAX_WORDS)) flush()
    cur.push(w)
    if (/[.,:;?!…]$/.test(w.text) && (len(cur) >= 10 || /[.?!…]$/.test(w.text))) flush()
  })
  if (cur.length) out.push(cur)
  return out
}
function captions() {
  const groups = []
  for (const block of BLOCKS) {
    // Sin toma no hay subtítulos: nunca se inventan; salen de lo que digas.
    if (!block.take?.words?.length) continue
    let list
    if (block.take?.words?.length) {
      list = block.take.words.map((w) => ({ text: w.text, t: block.start + (w.start - block.take.in), end: block.start + (w.end - block.take.in) }))
    } else {
      // Sin toma: reparto por letras dentro del tramo hablado del bloque.
      const ws = words(block.text)
      const total = ws.reduce((n, w) => n + w.length + 1, 0)
      const speak0 = block.start + 0.35
      const speak = block.duration - 0.65
      let acc = 0
      list = ws.map((w) => {
        const t = speak0 + (acc / total) * speak
        acc += w.length + 1
        return { text: w, t }
      })
    }
    const parts = chunk(list)
    parts.forEach((part, i) => {
      const start = r3(Math.max(block.start, part[0].t - 0.05))
      const end = r3(i < parts.length - 1 ? parts[i + 1][0].t - 0.05 : block.start + block.duration - (block.exit ? 0.45 : 0.1))
      groups.push({ words: part.map((w) => ({ text: w.text, t: r3(Math.max(start, w.t - 0.03)) })), start, end, mode: block.mode })
    })
  }
  return groups
}

/* ── Escribir ──────────────────────────────────────────────────────────── */
const cues = []
for (const block of BLOCKS) {
  const html = SCENE_MODES.has(block.mode) ? splitScene(block) : fullScene(block)
  writeFileSync(path.join(PROJECT, 'compositions', `${block.id}.html`), html)
  for (const [ci, mark, sound] of block.sounds ?? []) {
    const t = block.resolve({ clip: ci, mark })
    if (t < block.duration) cues.push({ t: r3(block.start + t + FRAME), sound, door: true })
  }
  for (const t of block.tapTimes ?? []) cues.push({ t: r3(block.start + t + 0.06), sound: 'tap' })
  if (block.flashOut) {
    cues.push({ t: r3(block.start + block.duration - 0.34), sound: 'whoosh-in' })
    cues.push({ t: r3(block.start + block.duration), sound: 'whoosh-out' })
  }
}
cues.sort((a, b) => a.t - b.t)

const caps = captions()
let wordIndex = 0
const capHtml = []
const capTweens = []
caps.forEach((c, i) => {
  const spans = c.words.map((w) => {
    const wid = `w${wordIndex++}`
    return `<span id="${wid}" class="wd">${esc(w.text)}</span>`
  })
  capHtml.push(`    <p id="cap-${i}" class="cap clip" data-start="${c.start}" data-duration="${r3(c.end - c.start)}">${spans.join(' ')}</p>`)
  capTweens.push(`tl.fromTo("#cap-${i}", { opacity: 0 }, { opacity: 1, duration: 0.12, ease: "power1.out" }, ${c.start});`)
})
writeFileSync(path.join(PROJECT, 'compositions', 'subtitulos.html'), `<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; font-family: "Poppins", sans-serif; }
    .cap { position: absolute; left: 110px; top: 1470px; width: 860px; margin: 0; text-align: center;
      font-size: 44px; line-height: 1.25; font-weight: 600; color: #ffffff;
      text-shadow: 0 1px 2px rgba(0,0,0,.7), 0 4px 16px rgba(0,0,0,.5); }
    .wd { display: inline; }
  </style>
  <div id="root" data-composition-id="subtitulos" data-width="1080" data-height="1920">
${capHtml.join('\n')}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    ${capTweens.join('\n    ')}
    tl.set({}, {}, ${TOTAL});
    window.__timelines["subtitulos"] = tl;
  </script>
</template>
`)

// La cara: la toma entera abajo de todo; en la pantalla partida baja para que
// se vea por debajo de la escena. Sin toma, un lugar marcado "TU CÁMARA".
const splitShift = SPLIT_FACE_CENTER - FACE_Y
const faceMoves = []
BLOCKS.forEach((block, i) => {
  const prev = BLOCKS[i - 1]
  if (block.mode === 'split' && prev?.mode === 'full') faceMoves.push(`tl.to("#face-move", { y: ${splitShift}, duration: 0.5, ease: "power3.out" }, ${block.start});`)
  if (block.mode === 'full' && prev?.mode === 'split') faceMoves.push(`tl.to("#face-move", { y: 0, duration: 0.45, ease: "power2.in" }, ${r3(block.start - 0.45)});`)
})
const faceMedia = TAKE
  ? BLOCKS.map((block, i) => `        <video id="face-${i}" class="clip" src="${TAKE}" playsinline data-has-audio="true"
          data-start="${block.start}" data-duration="${block.duration}" data-media-start="${r3(block.take?.in ?? block.start)}"></video>`).join('\n')
  : `        <div class="face-placeholder"><i></i><b data-layout-allow-occlusion>TU CÁMARA</b></div>`

/* Tu cara (#cam, una sola capa): pantalla completa al abrir y al cerrar; en
 * el paso a paso se achica a un círculo abajo (la app ocupa casi todo). */
const CIRCLE = { left: 410, top: 1370, width: 260, height: 260, borderRadius: 130 }
const CIRCLE_FACE = { x: r3(130 - 540 * 0.55), y: r3(130 - FACE_Y * 0.55), scale: 0.55 }
const FULL = { left: 0, top: 0, width: 1080, height: 1920, borderRadius: 0 }
const MORPH = 0.75
const zoomOnFace = (k) => ({ x: r3(540 * (1 - k)), y: r3(FACE_Y * (1 - k)), scale: k })
const pops = BLOCKS.filter((block) => block.mode === 'pop')
BLOCKS.forEach((block) => {
  if (block.mode !== 'full') return
  // Acercamiento lento mientras hablás a cámara.
  const from = block.close ? MORPH : 0
  faceMoves.push(`tl.to("#face-move", { ...${JSON.stringify(zoomOnFace(1.045))}, duration: ${r3(block.duration - from)}, ease: "none" }, ${r3(block.start + from)});`)
})
if (pops.length) {
  const first = pops[0]
  const last = pops[pops.length - 1]
  const lastEnd = r3(last.start + last.duration)
  faceMoves.push(`tl.to("#cam", { ...${JSON.stringify(CIRCLE)}, boxShadow: "0 0 0 6px #ffffff, 0 18px 40px rgba(16,30,48,.35)", duration: ${MORPH}, ease: "power3.inOut" }, ${first.start});`)
  faceMoves.push(`tl.to("#face-move", { ...${JSON.stringify(CIRCLE_FACE)}, duration: ${MORPH}, ease: "power3.inOut" }, ${first.start});`)
  faceMoves.push(`tl.to("#cam", { ...${JSON.stringify(FULL)}, boxShadow: "0 0 0 0px #ffffff, 0 0 0 rgba(16,30,48,0)", duration: ${MORPH}, ease: "power3.inOut" }, ${lastEnd});`)
  faceMoves.push(`tl.to("#face-move", { x: 0, y: 0, scale: 1, duration: ${MORPH}, ease: "power3.inOut" }, ${lastEnd});`)
}

const hosts = BLOCKS.map((block, i) => `      <div id="${block.id}" data-composition-id="${block.id}" data-composition-src="compositions/${block.id}.html"
        data-start="${block.start}" data-duration="${block.duration}" data-track-index="${1 + (i % 2)}" data-track-kind="graphics"
        data-width="1080" data-height="1920" style="z-index: ${block.mode === 'full' || block.mode === 'card' ? 80 + i : 10 + i}"></div>`).join('\n')
const audios = cues.map((cue, i) => cue.door
  ? `      <audio id="sfx-${i}" src="assets/sfx/${cue.sound}.wav" data-start="${cue.t}" data-duration="${r3(soundLength(cue.sound))}" data-track-index="${4 + (i % 2)}" data-volume="${DOOR_VOLUME}"></audio>`
  : `      <audio id="sfx-${i}" src="assets/sfx-ui/${cue.sound}.wav" data-start="${cue.t}" data-duration="${UI[cue.sound].length}" data-track-index="${4 + (i % 2)}" data-volume="${UI[cue.sound].volume}"></audio>`).join('\n')

writeFileSync(path.join(PROJECT, 'index.html'), `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1080, height=1920" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { margin: 0; width: 1080px; height: 1920px; overflow: hidden; background: #05070a; }
      #root { width: 100%; height: 100%; position: relative; }
      #cam { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; overflow: hidden; z-index: 60; border-radius: 0;
        background: #0b111a; }
      #face-move { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; transform-origin: 0 0; }
      #face-move video { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; object-fit: cover; }
      .face-placeholder { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; background: radial-gradient(70% 45% at 50% ${FACE_Y}px, #22344a 0%, #0b111a 70%); }
      .face-placeholder i { position: absolute; left: 390px; top: ${FACE_Y - 250}px; width: 300px; height: 380px; border-radius: 150px; background: #2c425c; }
      .face-placeholder b { position: absolute; left: 0; top: ${FACE_Y + 170}px; width: 1080px; text-align: center; font: 600 34px/1 "Poppins", sans-serif; letter-spacing: .2em; color: #8397ab; }
    </style>
  </head>
  <body>
    <!-- Reel "Así funciona tu QR" (9:16, pantalla partida). Generado por scripts/build.mjs: editar ahí. Ver SPEC.md. -->
    <div id="root" data-composition-id="main" data-start="0" data-duration="${TOTAL}" data-width="1080" data-height="1920">
${hosts}
      <div id="cam">
        <div id="face-move">
${faceMedia}
        </div>
      </div>
      <div id="subtitulos" data-composition-id="subtitulos" data-composition-src="compositions/subtitulos.html"
        data-start="0" data-duration="${TOTAL}" data-track-index="3" data-track-kind="captions"
        data-width="1080" data-height="1920" style="z-index: 95"></div>
${audios}
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      const tl = gsap.timeline({ paused: true });
      gsap.set("#face-move", { x: 0, y: 0, scale: 1 });
      ${faceMoves.join('\n      ')}
      tl.set({}, {}, ${TOTAL});
      window.__timelines["main"] = tl;
    </script>
  </body>
</html>
`)

/* ── Guion y teleprompter (del mismo BLOCKS) ─────────────────────────────── */
const totalWords = BLOCKS.reduce((n, b) => n + words(b.text).length, 0)
writeFileSync(path.join(PROJECT, 'guion', 'GUION.md'), `# Guion — "Así funciona tu QR" (~50 s: tu cara y después el paso a paso)

> Generado por \`scripts/build.mjs\` desde el mismo guion que arma el video. Para cambiar una frase,
> cambiala ahí y volvé a correr \`npm run build\`: el video, este archivo y el teleprompter quedan iguales.

Grabás **una sola toma, a tu ritmo**, con el teleprompter (\`guion/teleprompter.html\`): muestra **una frase
por pantalla**; la leés, hacés **un segundo de silencio** (ahí corto) y pasás con espacio o un clic. Si te
trabás, volvé con ← y repetí la frase entera.

## Qué decís (${totalWords} palabras, ~${Math.round(TOTAL)} s)

${BLOCKS.map((b, i) => `${i + 1}. ${b.text}${b.mode === 'full' ? '  *(se ve tu cara)*' : ''}`).join('\n')}

## Cómo se ve

- **Bloque 1:** tu cara en pantalla completa, con el título arriba. Es el gancho.
- **Bloques 2 a ${BLOCKS.length - 1}:** el paso a paso a pantalla completa (la compra, tu QR, el pase del
  atleta y lo que ve Seguridad) con tu voz encima y los subtítulos. Tu cara no se ve.
- **Bloque ${BLOCKS.length}:** placa final con la fecha y las marcas; se oye tu despedida.

## Cómo grabar

- **Teléfono vertical**, 1080p a 30 fps, a la altura de los ojos, sobre un soporte.
- **Encuadre de pecho para arriba**, cara al centro y aire arriba de la cabeza (el título va arriba).
- Tu cara solo se ve en el bloque 1, pero grabá todo de corrido: la voz de toda la toma es la del video.
- **Luz de frente** (ventana o lámpara detrás de la cámara), fondo simple, lugar silencioso; micrófono
  corbatero si tenés, si no el teléfono a menos de 50 cm.
- 1 segundo de silencio al principio y al final.
- Dejá el archivo en \`video/reel-qr/raw/toma.mp4\` (o \`.mov\`) y avisame.

## Después (lo hago yo)

1. \`npm run transcribe\` (Whisper local, gratis) → \`transcript.json\` con tus palabras y sus tiempos.
2. \`npm run build\`: cada bloque usa el tramo donde lo dijiste, sin los silencios; los subtítulos son
   tus palabras. Si repetiste algún bloque y el corte automático agarra el intento malo, se fija a mano
   en \`raw/cortes.json\`.
3. Reviso cuadros, nivelo la voz y renderizo.

Las personas en pantalla son ficticias: Lucía Ferraro (entrada) y Martina Rivas (atleta).
`)

const promptLines = JSON.stringify(BLOCKS.map((b) => ({ text: b.text, face: true })))
writeFileSync(path.join(PROJECT, 'guion', 'teleprompter.html'), `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Teleprompter · Así funciona tu QR</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; background: #05070a; color: #f5faff;
      font-family: system-ui, "Segoe UI", sans-serif; cursor: pointer; user-select: none; }
    main { min-height: 100%; display: flex; flex-direction: column; padding: 6vh 8vw 5vh; }
    .count { font-size: 18px; letter-spacing: .14em; text-transform: uppercase; color: #75bfea; }
    .now { margin: 3vh 0 0; font-size: clamp(40px, 6.2vw, 96px); line-height: 1.22; font-weight: 650; max-width: 22ch; }
    .next { margin: 5vh 0 0; font-size: clamp(20px, 2.4vw, 34px); line-height: 1.3; color: #52667d; max-width: 40ch; }
    .foot { margin-top: auto; font-size: 17px; color: #a8b7c8; }
    .foot kbd { border: 1px solid #2c425c; border-radius: 6px; padding: 2px 8px; font: inherit; }
    .big { font-size: clamp(120px, 22vw, 320px); font-weight: 700; margin: 6vh 0 0; color: #75bfea; }
    .tag { display: inline-block; margin-left: 12px; padding: 2px 10px; border-radius: 99px; background: #101e30; color: #f5faff; letter-spacing: .06em; }
  </style>
</head>
<body>
  <main id="app" aria-live="polite"></main>
  <script>
    // Generado por video/reel-qr/scripts/build.mjs: el guion se edita ahí.
    // Una frase por pantalla. Espacio, flecha derecha o clic: siguiente. Flecha izquierda: anterior.
    const LINES = ${promptLines}
    const app = document.getElementById('app')
    let i = -1
    let counting = false
    const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
    function show() {
      if (i < 0) {
        app.innerHTML = '<p class="count">Teleprompter · ' + LINES.length + ' frases</p>'
          + '<p class="now">Tocá para empezar.</p>'
          + '<p class="next">Arranca con una cuenta de 3. Leé la frase, hacé una pausa de un segundo y pasá a la siguiente.</p>'
          + '<p class="foot"><kbd>Espacio</kbd> o clic: siguiente · <kbd>←</kbd> anterior</p>'
        return
      }
      if (i >= LINES.length) {
        app.innerHTML = '<p class="count">Listo</p><p class="now">¡Terminaste! Cortá la grabación.</p>'
          + '<p class="next">Dejá el archivo en video/reel-qr/raw/toma.mp4.</p>'
        return
      }
      const line = LINES[i]
      const next = LINES[i + 1]
      app.innerHTML = '<p class="count">' + (i + 1) + ' de ' + LINES.length
        + (line.face ? '<span class="tag">Mirá a la cámara</span>' : '') + '</p>'
        + '<p class="now">' + esc(line.text) + '</p>'
        + (next ? '<p class="next">Sigue: ' + esc(next.text) + '</p>' : '')
        + '<p class="foot"><kbd>Espacio</kbd> o clic: siguiente · <kbd>←</kbd> anterior</p>'
    }
    function countdown() {
      counting = true
      let n = 3
      const tick = () => {
        if (n === 0) { counting = false; i = 0; show(); return }
        app.innerHTML = '<p class="count">Empezamos en</p><p class="big">' + n + '</p>'
        n -= 1
        setTimeout(tick, 1000)
      }
      tick()
    }
    function forward() {
      if (counting) return
      if (i < 0) return countdown()
      if (i < LINES.length) { i += 1; show() }
    }
    function back() {
      if (counting || i <= 0) return
      i = Math.min(i, LINES.length) - 1
      show()
    }
    addEventListener('click', forward)
    addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === 'Enter') { e.preventDefault(); forward() }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === 'Backspace') { e.preventDefault(); back() }
    })
    show()
  </script>
</body>
</html>
`)

console.log(`total ${TOTAL} s · ${totalWords} palabras · ${TAKE ? `toma ${TAKE}${transcript ? ' + transcript' : ' (sin transcript: tiempos estimados)'}` : 'sin toma (tiempos estimados)'}`)
for (const block of BLOCKS) console.log(`${block.id.padEnd(10)} ${block.start.toFixed(2)} → ${(block.start + block.duration).toFixed(2)}${block.hold ? `  (quieto ${block.hold.length} s)` : ''}`)
console.log('sonidos', cues.map((c) => `${c.sound}@${c.t}`).join(' '))
