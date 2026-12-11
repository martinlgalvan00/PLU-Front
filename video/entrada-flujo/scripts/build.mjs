#!/usr/bin/env node
/**
 * Arma index.html y compositions/*.html del reel a partir de SHOTS (abajo) y de
 * assets/capturas/marks.json. Los tiempos de cada ficha, toque y sonido salen
 * de las marcas de la captura: si se vuelve a capturar, `npm run build` deja
 * todo sincronizado otra vez. Para cambiar textos o cortes, editar este archivo
 * (las composiciones se regeneran enteras).
 *
 *   node scripts/build.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROJECT = path.resolve(HERE, '..')
const ROOT = path.resolve(PROJECT, '..', '..')
const MARKS = JSON.parse(readFileSync(path.join(PROJECT, 'assets', 'capturas', 'marks.json'), 'utf8'))
const FPS = 30
const FRAME = 1 / FPS
const r3 = (n) => Math.round(n * 1000) / 1000

/* ── Geometría del teléfono ──────────────────────────────────────────────
 * Captura 390×844 css a 2× (780×1688) → pantalla a 0,86 = 671×1452.
 * Marco de 15 px; arriba en y 500, centrado. Un punto css (x, y) de la
 * captura cae en el cuadro en SCREEN + (x, y) · K. */
const K = 1.72
const SCREEN = { x: 205, y: 515, w: 671, h: 1452 }

/* ── Colores ─────────────────────────────────────────────────────────── */
const C = {
  blue: '#1b4c8c', green: '#217a45', red: '#a11d1d', sky: '#75bfea', navy: '#194f91',
}

/* ── Las tomas ───────────────────────────────────────────────────────────
 * clips: tramos de una captura (from/to en segundos de la captura).
 * texts: at/until en segundos de la escena, o { clip, mark, d } para anclar a
 *        una marca de la captura. title: palabras; '|' corta línea.
 * cams:  movimientos de cámara: a los `at` s, en `dur`, el punto css (px, py)
 *        de la pantalla queda en (fx, fy) del cuadro con escala s.
 * sounds: [clip, marca, sonido]: suena un cuadro después de la marca.
 * taps:  [clip, marca]: el dedo en el punto real del toque. */
const SHOTS = [
  {
    id: 'hook', world: 'dark',
    clips: [{ src: 'wallet', from: 0, to: 2.6 }],
    texts: [{ at: 0, until: 'end', instant: true, kicker: 'Pitbull Classic 2026 · Tu entrada',
      title: '¿Qué pasa con tu|QR en la puerta?' }],
    cams: [{ at: 0, dur: 2.6, s: 1.035, px: 195, py: 350, fx: 540, fy: 1117, ease: 'none' }],
  },
  {
    id: 'cliente', world: 'dark',
    clips: [
      { src: 'wallet', from: 2.6, to: 6.4 },
      { src: 'wallet', from: 7.0, to: 11.4 },
    ],
    texts: [
      { at: 0.15, until: { clip: 0, t: 6.25 }, kicker: 'Mis entradas',
        title: 'QR, código|y beneficios', sub: 'Tus beneficios: por canjear o canjeado.' },
      { at: { clip: 1, t: 7.05 }, until: { clip: 1, mark: 'doorOpen', d: 0.2 }, kicker: 'En la fila',
        title: 'Mostrar en|la puerta' },
      { at: { clip: 1, mark: 'doorOpen', d: 0.35 }, until: 'end', kicker: 'Pantalla completa',
        title: 'Subí el brillo|y acercalo', sub: 'Si no lee, se dicta el código de abajo.' },
    ],
    taps: [[1, 'door']],
    cams: [
      { at: { clip: 1, mark: 'doorOpen', d: 1.6 }, dur: 0.7, s: 1.18, px: 195, py: 470, fx: 540, fy: 1220 },
      // Al final, el QR crece hasta llenar el cuadro: se vuelve el visor de Seguridad.
      { at: 'end-0.55', dur: 0.55, s: 4.2, px: 195, py: 340, fx: 540, fy: 960, ease: 'power2.in' },
    ],
    flashOut: true,
  },
  {
    id: 'puerta', world: 'light',
    clips: [{ src: 'gate', from: 1.75, to: 7.9 }],
    flashIn: true,
    cams: [
      { at: 0, dur: 0, s: 3.2, px: 195, py: 330, fx: 540, fy: 960 },
      { at: 0.05, dur: 0.6, s: 1, px: 0, py: 0, fx: SCREEN.x, fy: SCREEN.y, ease: 'power3.out' },
      { at: { clip: 0, mark: 'identified', d: 1.3 }, dur: 0.6, s: 1.3, px: 195, py: 230, fx: 540, fy: 1000 },
      { at: { clip: 0, mark: 'confirm', d: -0.9 }, dur: 0.5, s: 1, px: 0, py: 0, fx: SCREEN.x, fy: SCREEN.y },
    ],
    texts: [
      { at: { clip: 0, mark: 'identified', d: 0.05 }, until: { clip: 0, mark: 'confirm', d: -0.1 },
        kicker: 'Seguridad escanea · Leer no es entrar', title: 'Azul: todavía|no entró', color: C.blue,
        colorWords: [0], sub: 'Coteja el nombre de la entrada.' },
      { at: { clip: 0, mark: 'checkedIn', d: 0.05 }, until: 'end', kicker: 'Confirmar ingreso',
        title: 'Verde:|entró', color: C.green, colorWords: [0] },
    ],
    taps: [[0, 'confirm']],
    sounds: [[0, 'identified', 'notice'], [0, 'checkedIn', 'checkin_ok']],
  },
  {
    id: 'vivo', world: 'dark',
    clips: [{ src: 'athletePass', from: 0.4, to: 4.6 }],
    cams: [{ at: 0, dur: 0, s: 1, px: 195, py: 430, fx: 540, fy: 1060 },
      { at: 0.2, dur: 3.8, s: 1.08, px: 195, py: 560, fx: 540, fy: 1190, ease: 'none' }],
    texts: [{ at: 0.1, until: 'end', kicker: 'Atleta · Credencial de la cuenta',
      title: 'Un QR|en vivo', sub: 'La hora corre. Una captura queda quieta.' }],
  },
  {
    id: 'identidad', world: 'light',
    clips: [{ src: 'athlete', from: 1.45, to: 6.7 }],
    cams: [
      { at: { clip: 0, mark: 'identified', d: 0.35 }, dur: 0.6, s: 1.75, px: 111, py: 270, fx: 400, fy: 1040 },
      { at: { clip: 0, mark: 'confirm', d: -0.75 }, dur: 0.5, s: 1, px: 0, py: 0, fx: SCREEN.x, fy: SCREEN.y },
    ],
    texts: [
      { at: 0.1, until: { clip: 0, mark: 'confirm', d: -0.1 }, kicker: 'Competidor: la ficha trae su foto',
        title: 'La cara,|la de la foto', sub: 'Si no es la misma persona: No pasa.' },
      { at: { clip: 0, mark: 'checkedIn', d: 0.05 }, until: 'end', kicker: 'Es la misma persona',
        title: 'Verde:|entró', color: C.green, colorWords: [0] },
    ],
    taps: [[0, 'confirm']],
    sounds: [[0, 'identified', 'notice'], [0, 'checkedIn', 'checkin_ok']],
  },
  {
    id: 'ysi', world: 'light',
    clips: [
      { src: 'used', from: 0.95, to: 4.4 },
      { src: 'zone', from: 2.55, to: 5.85 },
      { src: 'code', from: 0.55, to: 4.9 },
      { src: 'notFound', from: 2.3, to: 5.2 },
      { src: 'offline', from: 3.95, to: 9.3 },
    ],
    cams: [
      { at: { clip: 0, t: 0.95 }, dur: 0, s: 1.22, px: 195, py: 200, fx: 540, fy: 900 },
      { at: { clip: 1, t: 2.55 }, dur: 0, s: 1, px: 0, py: 0, fx: SCREEN.x, fy: SCREEN.y },
      { at: { clip: 1, mark: 'wrongZone', d: 0.1 }, dur: 0.5, s: 1.22, px: 195, py: 200, fx: 540, fy: 900 },
      { at: { clip: 2, t: 0.55 }, dur: 0, s: 1.3, px: 195, py: 300, fx: 540, fy: 980 },
      { at: { clip: 2, mark: 'verify', d: 0.05 }, dur: 0.45, s: 1.12, px: 195, py: 250, fx: 540, fy: 940 },
      { at: { clip: 3, t: 2.3 }, dur: 0, s: 1.3, px: 195, py: 300, fx: 540, fy: 980 },
      { at: { clip: 4, t: 3.95 }, dur: 0, s: 1, px: 0, py: 0, fx: SCREEN.x, fy: SCREEN.y },
      { at: { clip: 4, mark: 'queued', d: 0.1 }, dur: 0.5, s: 1.2, px: 195, py: 200, fx: 540, fy: 900 },
    ],
    texts: [
      { at: 0.05, until: { clip: 0, t: 4.35 }, kicker: '¿Y si ya entró?', title: 'Rojo:|ya ingresó',
        color: C.red, colorWords: [0], sub: 'Muestra hora y puerta. No pasa.' },
      { at: { clip: 1, t: 2.6 }, until: { clip: 1, t: 5.8 }, kicker: '¿Y si es otra puerta?',
        title: 'No abre|esta zona', color: C.red, colorWords: [], sub: 'Entrada general en la entrada en calor.' },
      { at: { clip: 2, t: 0.6 }, until: { clip: 2, t: 4.85 }, kicker: '¿Y si el QR no lee?',
        title: 'Se dicta|el código', sub: 'Seis caracteres: la misma ficha.' },
      { at: { clip: 3, t: 2.35 }, until: { clip: 3, t: 5.15 }, kicker: '¿Y si no es de este evento?',
        title: 'Rojo:|a la mesa', color: C.red, colorWords: [0], sub: 'El puesto lo rechaza solo.' },
      { at: { clip: 4, t: 4.0 }, until: 'end', kicker: '¿Y si se corta la señal?',
        title: 'El puesto|sigue', sub: 'Verde punteado: se envía al volver la señal.' },
    ],
    taps: [[1, 'confirm'], [2, 'codeTab'], [2, 'verify'], [3, 'verify'], [4, 'confirm']],
    sounds: [
      [0, 'alreadyUsed', 'error'], [1, 'wrongZone', 'warning'], [2, 'identified', 'notice'],
      [3, 'notFound', 'error'], [4, 'identified', 'notice'], [4, 'queued', 'offline'],
    ],
  },
  { id: 'sonidos', world: 'dark', kind: 'sounds', duration: 7.0 },
  { id: 'cierre', world: 'dark', kind: 'close', duration: 5.0 },
]

/* ── Sonidos del puesto (las mismas secuencias que la app) ──────────────── */
const fbSource = readFileSync(path.join(ROOT, 'src', 'lib', 'checkinFeedback.js'), 'utf8')
const SEQUENCES = Function(`return (${fbSource.match(/const SOUND_SEQUENCES = (\{[\s\S]*?\n\})/)[1]})`)()
const soundLength = (name) => Math.max(...SEQUENCES[name].map((t) => (t.delay ?? 0) + t.duration + 20)) / 1000 + 0.05

const SOUND_ROWS = [
  { sound: 'notice', color: C.blue, name: 'Azul', text: 'Se leyó. Todavía no entró.' },
  { sound: 'checkin_ok', color: C.green, name: 'Verde', text: 'Entró.' },
  { sound: 'offline', color: C.green, dashed: true, name: 'Verde punteado', text: 'Pasa. Se envía al volver la señal.' },
  { sound: 'warning', color: C.red, name: 'Otra zona', text: 'Revisá: no es esta puerta.' },
  { sound: 'error', color: C.red, name: 'Rojo', text: 'No pasa.' },
]

/* ── Resolución de tiempos ───────────────────────────────────────────────── */
function layout(shot) {
  let t = 0
  shot.clips = (shot.clips ?? []).map((clip) => {
    const placed = { ...clip, start: r3(t), length: r3(clip.to - clip.from), marks: MARKS[clip.src] }
    t += clip.to - clip.from
    return placed
  })
  shot.duration = r3(shot.duration ?? t)
  const resolve = (v) => {
    if (typeof v === 'number') return v
    if (v === 'end') return shot.duration
    if (typeof v === 'string' && v.startsWith('end-')) return shot.duration - Number(v.slice(4))
    const clip = shot.clips[v.clip]
    const media = v.mark ? clip.marks[v.mark].t : v.t
    return clip.start + (media - clip.from) + (v.d ?? 0)
  }
  shot.resolve = (v) => r3(resolve(v))
  return shot
}

let cursor = 0
for (const shot of SHOTS) {
  layout(shot)
  shot.start = r3(cursor)
  cursor += shot.duration
}
const TOTAL = r3(cursor)

/* ── HTML común ──────────────────────────────────────────────────────── */
const GROUND = {
  dark: 'radial-gradient(110% 60% at 0% 0%, #101e30 0%, #05070a 64%)',
  light: 'radial-gradient(110% 60% at 0% 0%, #ffffff 0%, #e6eef6 70%)',
}
const INK = { dark: { ink: '#f5faff', soft: '#a8b7c8', kick: C.sky }, light: { ink: '#101e30', soft: '#52667d', kick: C.navy } }
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

const baseCss = (world) => `
    @font-face { font-family: "Barlow Condensed"; src: url("assets/fonts/barlow-condensed-700.woff2") format("woff2"); font-weight: 700; }
    #root { position: absolute; inset: 0; overflow: hidden; font-family: "Poppins", sans-serif; color: ${INK[world].ink}; }
    .ground, .band { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; background: ${GROUND[world]}; }
    .band { height: 560px; z-index: 5; -webkit-mask-image: linear-gradient(#000 0 476px, transparent 540px); mask-image: linear-gradient(#000 0 476px, transparent 540px); }
    .cam { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; z-index: 2; }
    .phone { position: absolute; left: ${SCREEN.x - 15}px; top: ${SCREEN.y - 15}px; width: ${SCREEN.w + 30}px; height: ${SCREEN.h + 30}px;
      border-radius: 64px; background: #0b0f14; box-shadow: 0 0 0 1px rgba(220,231,240,.18), ${world === 'dark' ? '0 40px 80px rgba(0,0,0,.5)' : '0 30px 60px rgba(16,30,48,.18)'}; }
    .screen { position: absolute; left: 15px; top: 15px; width: ${SCREEN.w}px; height: ${SCREEN.h}px; border-radius: 50px; overflow: hidden; background: ${world === 'dark' ? '#05070a' : '#f5faff'}; }
    .screen video { position: absolute; left: 0; top: 0; width: 100%; height: 100%; object-fit: cover; }
    .tap { position: absolute; width: 64px; height: 64px; margin: -32px 0 0 -32px; border-radius: 50%; opacity: 0;
      ${world === 'dark' ? 'background: rgba(255,255,255,.3); border: 3px solid rgba(255,255,255,.85);' : 'background: rgba(16,30,48,.18); border: 3px solid rgba(16,30,48,.7);'} }
    .txt { position: absolute; left: 90px; top: 180px; width: 900px; z-index: 6; }
    .k { font-size: 28px; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: ${INK[world].kick}; margin: 0 0 18px; }
    .t { margin: 0; font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: 96px; line-height: .94; text-transform: uppercase; }
    .t .l { display: block; }
    .t .w { display: inline-block; overflow: hidden; vertical-align: top; padding-bottom: 4px; margin-bottom: -4px; }
    .t .w > span { display: inline-block; }
    .s { font-size: 30px; line-height: 1.3; font-weight: 500; color: ${INK[world].soft}; margin: 18px 0 0; max-width: 860px; white-space: nowrap; }
    .flash { position: absolute; inset: 0; z-index: 9; background: #f5faff; opacity: 0; }
`

function titleHtml(text, color, colorWords = []) {
  let index = 0
  return text.split('|').map((line) => `<span class="l">${line.split(' ').map((word) => {
    const tinted = color && colorWords.includes(index)
    index += 1
    return `<span class="w"><span${tinted ? ` style="color:${color}"` : ''}>${esc(word)}</span></span>`
  }).join(' ')}</span>`).join('')
}

function phoneShot(shot) {
  const id = shot.id
  const ink = INK[shot.world]
  const videos = shot.clips.map((clip, i) => `
          <video id="${id}-v${i}" class="clip" src="assets/capturas/${clip.src}.mp4" muted playsinline
            data-start="${clip.start}" data-duration="${clip.length}" data-media-start="${clip.from}"></video>`).join('')
  const taps = (shot.taps ?? []).map(([ci, mark], i) => {
    const m = shot.clips[ci].marks[mark]
    return { id: `${id}-tap${i}`, t: shot.resolve({ clip: ci, mark }), x: r3(m.x * K), y: r3(m.y * K) }
  })
  const texts = (shot.texts ?? []).map((tx, i) => ({
    ...tx, id: `${id}-t${i}`, start: shot.resolve(tx.at), end: shot.resolve(tx.until),
  }))
  const cams = (shot.cams ?? []).map((c) => ({ ...c, start: shot.resolve(c.at) }))

  const camTween = (c) => {
    const P = { x: SCREEN.x + c.px * K, y: SCREEN.y + c.py * K }
    const to = { x: r3(c.fx - c.s * P.x), y: r3(c.fy - c.s * P.y), scale: c.s }
    if (!c.dur) return `tl.set("#${id}-cam", ${JSON.stringify(to)}, ${c.start});`
    return `tl.to("#${id}-cam", { ...${JSON.stringify(to)}, duration: ${c.dur}, ease: "${c.ease ?? 'power2.inOut'}" }, ${c.start});`
  }
  const textTweens = texts.map((tx) => {
    const lines = []
    const sel = `#${tx.id}`
    if (!tx.instant) {
      lines.push(`tl.fromTo("${sel} .w > span", { yPercent: 105 }, { yPercent: 0, duration: 0.47, ease: "power3.out", stagger: 0.1 }, ${tx.start});`)
      lines.push(`tl.fromTo("${sel} .k", { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power1.out" }, ${tx.start});`)
      if (tx.sub) lines.push(`tl.fromTo("${sel} .s", { opacity: 0 }, { opacity: 1, duration: 0.35, ease: "power1.out" }, ${r3(tx.start + 0.35)});`)
    }
    if (tx.end < shot.duration - 0.01) {
      lines.push(`tl.to("${sel} .in", { opacity: 0, duration: 0.2, ease: "power2.in" }, ${r3(tx.end - 0.2)});`)
    }
    return lines.join('\n    ')
  })
  const tapTweens = taps.map((tp) => `tl.fromTo("#${tp.id}", { opacity: 0, scale: 1.25 }, { opacity: 1, scale: 1, duration: 0.18, ease: "power2.out" }, ${r3(tp.t - 0.25)});
    tl.to("#${tp.id}", { scale: 0.82, duration: 0.08, ease: "power1.inOut", yoyo: true, repeat: 1 }, ${r3(tp.t)});
    tl.to("#${tp.id}", { opacity: 0, duration: 0.2, ease: "power2.in" }, ${r3(tp.t + 0.3)});`)

  const flashes = []
  if (shot.flashOut) flashes.push(`tl.fromTo("#${id}-flash", { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power2.in" }, ${r3(shot.duration - 0.3)});`)
  if (shot.flashIn) flashes.push(`tl.fromTo("#${id}-flash", { opacity: 1 }, { opacity: 0, duration: 0.35, ease: "power2.out" }, 0);`)

  return `<template>
  <style>${baseCss(shot.world)}
  </style>
  <div id="root" data-composition-id="${id}" data-width="1080" data-height="1920">
    <div class="ground"></div>
    <div id="${id}-cam" class="cam">
      <div class="phone">
        <div class="screen">${videos}
${taps.map((tp) => `          <div id="${tp.id}" class="tap" style="left:${tp.x}px;top:${tp.y}px"></div>`).join('\n')}
        </div>
      </div>
    </div>
    <div class="band"></div>
${texts.map((tx) => `    <div id="${tx.id}" class="txt clip" data-start="${tx.start}" data-duration="${r3(tx.end - tx.start)}">
      <div class="in">
        <p class="k">${esc(tx.kicker)}</p>
        <h2 class="t">${titleHtml(tx.title, tx.color, tx.colorWords ?? [0, 1, 2])}</h2>${tx.sub ? `
        <p class="s">${esc(tx.sub)}</p>` : ''}
      </div>
    </div>`).join('\n')}
${shot.flashOut || shot.flashIn ? `    <div id="${id}-flash" class="flash"></div>` : ''}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    gsap.set("#${id}-cam", { transformOrigin: "0 0", x: 0, y: 0, scale: 1 });
    ${cams.map(camTween).join('\n    ')}
    ${textTweens.join('\n    ')}
    ${tapTweens.join('\n    ')}
    ${flashes.join('\n    ')}
    tl.set({}, {}, ${shot.duration});
    window.__timelines["${id}"] = tl;
  </script>
</template>
`
}

/* ── Escena de sonidos: cada color dibuja sus notas reales mientras suena ── */
const ROW = { top: 540, step: 170, svgX: 640, svgW: 340, svgH: 96 }
const pitchY = (f) => {
  // 250 Hz abajo, 1400 Hz arriba, en escala logarítmica (como se oye).
  const lo = Math.log2(250), hi = Math.log2(1400)
  return r3(ROW.svgH - 10 - ((Math.log2(f) - lo) / (hi - lo)) * (ROW.svgH - 20))
}
function soundsShot(shot) {
  const id = shot.id
  const rowAt = (i) => r3(0.9 + i * 0.95)
  shot.soundCues = SOUND_ROWS.map((row, i) => [rowAt(i) + 0.12, row.sound])
  const pxPerMs = ROW.svgW / 520
  const rows = SOUND_ROWS.map((row, i) => {
    const notes = SEQUENCES[row.sound].map((n, j) => {
      const x0 = r3((n.delay ?? 0) * pxPerMs + 4)
      const x1 = r3(((n.delay ?? 0) + n.duration) * pxPerMs + 4)
      return `<line id="${id}-n${i}-${j}" x1="${x0}" y1="${pitchY(n.frequency)}" x2="${x1}" y2="${pitchY(n.to ?? n.frequency)}" pathLength="1" />`
    }).join('')
    return `
      <div id="${id}-r${i}" class="row" style="top:${ROW.top + i * ROW.step}px">
        <i class="sw${row.dashed ? ' dashed' : ''}" style="--c:${row.color}"></i>
        <div class="lab"><b style="color:${row.color === C.blue ? '#7fb0ee' : row.color === C.green ? '#5fcf8f' : '#ff7a6e'}">${esc(row.name)}</b><span>${esc(row.text)}</span></div>
        <svg viewBox="0 0 ${ROW.svgW + 8} ${ROW.svgH}" width="${ROW.svgW + 8}" height="${ROW.svgH}" style="left:${ROW.svgX}px">${notes}</svg>
      </div>`
  }).join('')
  const tweens = SOUND_ROWS.map((row, i) => {
    const t = rowAt(i)
    const lines = [`tl.fromTo("#${id}-r${i}", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.35, ease: "power3.out" }, ${t});`]
    SEQUENCES[row.sound].forEach((n, j) => {
      lines.push(`tl.fromTo("#${id}-n${i}-${j}", { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: ${r3(n.duration / 1000)}, ease: "none" }, ${r3(t + 0.12 + (n.delay ?? 0) / 1000)});`)
    })
    return lines.join('\n    ')
  })
  return `<template>
  <style>${baseCss('dark')}
    .row { position: absolute; left: 90px; width: 900px; height: 120px; }
    .row .sw { position: absolute; left: 0; top: 12px; width: 14px; height: 96px; border-radius: 7px; background: var(--c); }
    .row .sw.dashed { background: transparent; border: 3px dashed var(--c); width: 8px; height: 90px; }
    .row .lab { position: absolute; left: 44px; top: 6px; width: 560px; }
    .row .lab b { display: block; font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: 64px; line-height: 1; text-transform: uppercase; }
    .row .lab span { display: block; font-size: 30px; line-height: 1.3; color: #a8b7c8; margin-top: 8px; font-weight: 500; }
    .row svg { position: absolute; top: 12px; overflow: visible; }
    .row line { stroke: #f5faff; stroke-width: 14; stroke-linecap: round; stroke-dasharray: 1; }
  </style>
  <div id="root" data-composition-id="${id}" data-width="1080" data-height="1920">
    <div class="ground"></div>
    <div id="${id}-t0" class="txt clip" data-start="0" data-duration="${shot.duration}">
      <div class="in">
        <p class="k">Cada estado, su sonido</p>
        <h2 class="t">${titleHtml('Pasa: sube.|No pasa: baja.', null)}</h2>
      </div>
    </div>${rows}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#${id}-t0 .w > span", { yPercent: 105 }, { yPercent: 0, duration: 0.47, ease: "power3.out", stagger: 0.1 }, 0.1);
    tl.fromTo("#${id}-t0 .k", { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0.1);
    ${tweens.join('\n    ')}
    tl.set({}, {}, ${shot.duration});
    window.__timelines["${id}"] = tl;
  </script>
</template>
`
}

/* ── Cierre: la regla en una línea y las marcas ───────────────────────────── */
function closeShot(shot) {
  const id = shot.id
  return `<template>
  <style>${baseCss('dark')}
    .claim { position: absolute; left: 90px; top: 380px; width: 900px; }
    .claim .t { font-size: 150px; }
    .claim .s2 { font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: 72px; line-height: .98; text-transform: uppercase; color: #a8b7c8; margin-top: 34px; }
    .claim .s2 b { color: ${C.sky}; }
    .rule { position: absolute; left: 90px; top: 340px; width: 40px; height: 3px; background: ${C.sky}; }
    .marks { position: absolute; left: 90px; top: 1060px; display: flex; align-items: center; gap: 34px; }
    .marks .plu { height: 86px; width: auto; }
    .marks .x { font-size: 40px; color: #a8b7c8; font-weight: 500; }
    .marks .pit { width: 150px; height: 150px; border-radius: 50%; box-shadow: 0 0 0 2px rgba(117,191,234,.35), 0 18px 40px rgba(0,0,0,.45); }
  </style>
  <div id="root" data-composition-id="${id}" data-width="1080" data-height="1920">
    <div class="ground"></div>
    <i id="${id}-rule" class="rule"></i>
    <div class="claim">
      <h2 id="${id}-c1" class="t">${titleHtml('Leer|no es entrar', null)}</h2>
      <p id="${id}-c2" class="s2">Entra cuando <b>Seguridad</b><br>confirma</p>
    </div>
    <div id="${id}-marks" class="marks">
      <img class="plu" src="assets/marcas/plu-official-logo-ui.png" alt="Powerlifting United Argentina">
      <span class="x">×</span>
      <img class="pit" src="assets/marcas/logo-pitbullclassic2.png" alt="Pitbull Classic">
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#${id}-rule", { scaleX: 0, transformOrigin: "0 50%" }, { scaleX: 1, duration: 0.4, ease: "power3.out" }, 0.1);
    tl.fromTo("#${id}-c1 .w > span", { yPercent: 105 }, { yPercent: 0, duration: 0.5, ease: "power3.out", stagger: 0.1 }, 0.15);
    tl.fromTo("#${id}-c2", { opacity: 0 }, { opacity: 1, duration: 0.4, ease: "power1.out" }, 1.1);
    tl.fromTo("#${id}-marks", { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.5, ease: "power3.out" }, 2.1);
    tl.set({}, {}, ${shot.duration});
    window.__timelines["${id}"] = tl;
  </script>
</template>
`
}

/* ── Escribir ──────────────────────────────────────────────────────────── */
const cues = []
for (const shot of SHOTS) {
  const html = shot.kind === 'sounds' ? soundsShot(shot) : shot.kind === 'close' ? closeShot(shot) : phoneShot(shot)
  writeFileSync(path.join(PROJECT, 'compositions', `${shot.id}.html`), html)
  for (const [ci, mark, sound] of shot.sounds ?? []) {
    cues.push({ t: r3(shot.start + shot.resolve({ clip: ci, mark }) + FRAME), sound })
  }
  for (const [t, sound] of shot.soundCues ?? []) cues.push({ t: r3(shot.start + t), sound })
}

const hosts = SHOTS.map((shot, i) => `      <div
        id="${shot.id}"
        data-composition-id="${shot.id}"
        data-composition-src="compositions/${shot.id}.html"
        data-start="${shot.start}"
        data-duration="${shot.duration}"
        data-track-index="${i % 2}"
        data-track-kind="graphics"
        data-width="1080"
        data-height="1920"
        style="z-index: ${i + 1}"
      ></div>`).join('\n')
const audios = cues.map((cue, i) => `      <audio id="sfx-${i}" src="assets/sfx/${cue.sound}.wav" data-start="${cue.t}" data-duration="${r3(soundLength(cue.sound))}" data-track-index="${2 + (i % 2)}" data-volume="0.85"></audio>`).join('\n')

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
    </style>
  </head>
  <body>
    <!-- Reel "Flujo de la entrada" (vertical 9:16). Generado por scripts/build.mjs: editar ahí. Ver SPEC.md. -->
    <div id="root" data-composition-id="main" data-start="0" data-duration="${TOTAL}" data-width="1080" data-height="1920">
${hosts}
${audios}
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`)

console.log(`total ${TOTAL} s`)
for (const shot of SHOTS) console.log(`${shot.id.padEnd(10)} ${shot.start.toFixed(2)} → ${(shot.start + shot.duration).toFixed(2)}`)
console.log('sonidos', cues.map((c) => `${c.sound}@${c.t}`).join(' '))
