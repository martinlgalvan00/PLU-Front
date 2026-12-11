#!/usr/bin/env node
/**
 * Arma index.html y compositions/*.html del reel de venta a partir de SHOTS
 * (abajo) y de assets/capturas/marks.json. Los tiempos de cada toque y sonido
 * salen de las marcas de la captura: si se vuelve a capturar, `npm run build`
 * deja todo sincronizado. Base: video/entrada-flujo/scripts/build.mjs.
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
 * Un punto css (x, y) de la captura cae en el cuadro en SCREEN + (x, y) · K. */
const K = 1.72
const SCREEN = { x: 205, y: 515, w: 671, h: 1452 }

const C = { green: '#217a45', sky: '#75bfea', navy: '#194f91', blue: '#1b4c8c' }

/* ── Las tomas ───────────────────────────────────────────────────────────
 * clips: tramos de una captura (from/to en segundos de la captura).
 * texts: at/until en segundos de la escena, o { clip, mark|t, d }.
 * cams:  a los `at` s, en `dur`, el punto css (px, py) queda en (fx, fy) con escala s.
 * sounds: [clip, marca, sonido]: sonido del puesto, un cuadro después de la marca.
 * taps:  [clip, marca]: el dedo (y un toque suave) en el punto real del toque. */
const SHOTS = [
  {
    id: 'hook', world: 'dark',
    clips: [{ src: 'compra', from: 0, to: 2.0 }],
    texts: [{ at: 0, until: 'end', instant: true, kicker: 'Pitbull Classic · 12 y 13 dic',
      title: 'Sacá tu entrada|desde el celu' }],
    cams: [
      { at: 0, dur: 0, s: 1.25, px: 195, py: 250, fx: 540, fy: 665 },
      { at: 0, dur: 1.5, s: 1.3, px: 195, py: 255, fx: 540, fy: 665, ease: 'none' },
    ],
    taps: [[0, 'comprar']],
  },
  {
    id: 'elegir', world: 'dark',
    clips: [{ src: 'compra', from: 2.1, to: 5.1 }],
    texts: [{ at: 0.05, until: 'end', kicker: '1 · Entradas', title: 'Elegís|tu entrada',
      sub: '1 día $17.000 · 2 días $24.000' }],
    cams: [
      { at: 0, dur: 0, s: 1.12, px: 195, py: 600, fx: 540, fy: 980 },
      { at: { clip: 0, mark: 'sumar', d: -0.35 }, dur: 0.6, s: 1.2, px: 195, py: 680, fx: 540, fy: 1000 },
    ],
    taps: [[0, 'sumar'], [0, 'continuar']],
  },
  {
    id: 'pago', world: 'dark',
    clips: [{ src: 'compra', from: 6.75, to: 9.2 }],
    texts: [{ at: 0.05, until: 'end', kicker: '2 · Pago', title: 'Transferencia|o efectivo',
      sub: 'El efectivo se paga en la sede.' }],
    cams: [
      { at: 0, dur: 0, s: 1.12, px: 195, py: 640, fx: 540, fy: 960 },
      { at: 0.1, dur: 1.9, s: 1.18, px: 195, py: 660, fx: 540, fy: 960, ease: 'none' },
    ],
    taps: [[0, 'reservar']],
  },
  {
    id: 'transferir', world: 'dark',
    clips: [
      { src: 'compra', from: 10.3, to: 12.6 },
      { src: 'compra', from: 13.35, to: 17.95 },
    ],
    texts: [
      { at: 0.05, until: { clip: 1, mark: 'enviado', d: -0.05 }, kicker: '3 · Transferís',
        title: 'Transferís y|subís el comprobante', sub: 'Desde la misma pantalla.' },
      { at: { clip: 1, mark: 'enviado', d: 0.1 }, until: 'end', kicker: 'Comprobante enviado',
        title: 'Te habilitamos|el QR', sub: 'Y te avisamos por mail.' },
    ],
    cams: [
      { at: 0, dur: 0, s: 1.0, px: 195, py: 300, fx: 540, fy: 1000 },
      // El alias abajo del cuadro: arriba se lee el plazo; el titular queda fuera.
      { at: { clip: 0, mark: 'alias', d: -0.45 }, dur: 0.6, s: 1.75, px: 116, py: 310, fx: 330, fy: 1240 },
      { at: { clip: 1, t: 13.35 }, dur: 0, s: 1.25, px: 195, py: 485, fx: 540, fy: 760 },
      { at: { clip: 1, mark: 'enviado', d: 0.05 }, dur: 0.5, s: 1.35, px: 195, py: 439, fx: 540, fy: 1040 },
    ],
    taps: [[1, 'adjuntar'], [1, 'enviar']],
    // Debajo del alias la demo dice "Titular: Solicitar a administración": no se filma.
    floor: { at: 0, until: { clip: 0, t: 12.6 } },
  },
  {
    id: 'qr', world: 'dark',
    clips: [{ src: 'wallet', from: 0, to: 6.9 }],
    texts: [
      { at: 0.05, until: { clip: 0, mark: 'door', d: -0.1 }, kicker: 'Mis entradas',
        title: 'Tu QR,|con tu nombre', sub: 'Y un código, por si no lee.' },
      { at: { clip: 0, mark: 'doorOpen', d: 0.25 }, until: 'end', kicker: 'En la puerta',
        title: 'Lo mostrás|así' },
    ],
    cams: [
      { at: 0, dur: 0, s: 1.1, px: 195, py: 330, fx: 540, fy: 1020 },
      { at: { clip: 0, mark: 'door', d: -0.8 }, dur: 0.6, s: 1.1, px: 195, py: 540, fx: 540, fy: 1050 },
      { at: { clip: 0, mark: 'doorOpen', d: 0.1 }, dur: 0.6, s: 1.08, px: 195, py: 350, fx: 540, fy: 1040 },
      // El QR crece hasta llenar el cuadro: se vuelve el visor del puesto.
      { at: 'end-0.55', dur: 0.55, s: 4.2, px: 195, py: 350, fx: 540, fy: 960, ease: 'power2.in' },
    ],
    taps: [[0, 'door']],
    flashOut: true,
  },
  {
    id: 'puerta', world: 'light',
    clips: [{ src: 'gate', from: 1.75, to: 7.8 }],
    flashIn: true,
    cams: [
      { at: 0, dur: 0, s: 3.2, px: 195, py: 330, fx: 540, fy: 960 },
      { at: 0.05, dur: 0.6, s: 1, px: 0, py: 0, fx: SCREEN.x, fy: SCREEN.y, ease: 'power3.out' },
      { at: { clip: 0, mark: 'identified', d: 1.0 }, dur: 0.6, s: 1.3, px: 195, py: 230, fx: 540, fy: 1000 },
      { at: { clip: 0, mark: 'confirm', d: -0.9 }, dur: 0.5, s: 1, px: 0, py: 0, fx: SCREEN.x, fy: SCREEN.y },
    ],
    texts: [
      { at: { clip: 0, mark: 'identified', d: 0.05 }, until: { clip: 0, mark: 'confirm', d: -0.1 },
        kicker: 'Seguridad lee tu QR', title: 'Confirma|tu nombre' },
      { at: { clip: 0, mark: 'checkedIn', d: 0.05 }, until: 'end', kicker: 'Ingreso registrado',
        title: 'Y entrás.', color: C.green, colorWords: [1] },
    ],
    taps: [[0, 'confirm']],
    sounds: [[0, 'identified', 'notice'], [0, 'checkedIn', 'checkin_ok']],
  },
  { id: 'cierre', world: 'dark', kind: 'close', duration: 4.2 },
]

/* ── Sonidos del puesto (las mismas secuencias que la app) ──────────────── */
const fbSource = readFileSync(path.join(ROOT, 'src', 'lib', 'checkinFeedback.js'), 'utf8')
const SEQUENCES = Function(`return (${fbSource.match(/const SOUND_SEQUENCES = (\{[\s\S]*?\n\})/)[1]})`)()
const soundLength = (name) => Math.max(...SEQUENCES[name].map((t) => (t.delay ?? 0) + t.duration + 20)) / 1000 + 0.05
// Sonidos de interfaz (video/reel-entrada/SOUND.md): debajo de los del puesto.
const UI = {
  tap: { length: 0.1, volume: 0.22 },
  'whoosh-in': { length: 0.34, volume: 0.18 },
  'whoosh-out': { length: 0.34, volume: 0.18 },
  hit: { length: 0.44, volume: 0.24 },
}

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
    .band { height: 620px; z-index: 5; -webkit-mask-image: linear-gradient(#000 0 540px, transparent 610px); mask-image: linear-gradient(#000 0 540px, transparent 610px); }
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
    .floor { position: absolute; left: 0; top: 1330px; width: 1080px; height: 590px; z-index: 4; }
    .floor > i { position: absolute; inset: 0; background: linear-gradient(rgba(5,7,10,0), #05070a 90px); }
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
  const videos = shot.clips.map((clip, i) => `
          <video id="${id}-v${i}" class="clip" src="assets/capturas/${clip.src}.mp4" muted playsinline
            data-start="${clip.start}" data-duration="${clip.length}" data-media-start="${clip.from}"></video>`).join('')
  const taps = (shot.taps ?? []).map(([ci, mark], i) => {
    const m = shot.clips[ci].marks[mark]
    return { id: `${id}-tap${i}`, t: shot.resolve({ clip: ci, mark }), x: r3(m.x * K), y: r3(m.y * K) }
  })
  shot.tapTimes = taps.map((tp) => tp.t)
  const texts = (shot.texts ?? []).map((tx, i) => ({
    ...tx, id: `${id}-t${i}`, start: shot.resolve(tx.at), end: shot.resolve(tx.until),
  }))
  const cams = (shot.cams ?? []).map((c) => ({ ...c, start: shot.resolve(c.at) }))
  const floor = shot.floor && { start: shot.resolve(shot.floor.at), end: shot.resolve(shot.floor.until) }
  if (floor) {
    // Desde el corte: tapa la parte de abajo de la orden en todo el tramo.
    shot.floorTween = `tl.set("#${id}-floor > i", { opacity: 1 }, ${floor.start});`
  }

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
  const tapTweens = taps.map((tp) => `tl.fromTo("#${tp.id}", { opacity: 0, scale: 1.25 }, { opacity: 1, scale: 1, duration: 0.18, ease: "power2.out" }, ${r3(Math.max(0, tp.t - 0.25))});
    tl.to("#${tp.id}", { scale: 0.82, duration: 0.08, ease: "power1.inOut", yoyo: true, repeat: 1 }, ${r3(tp.t)});
    tl.to("#${tp.id}", { opacity: 0, duration: 0.2, ease: "power2.in" }, ${r3(Math.min(shot.duration - 0.2, tp.t + 0.3))});`)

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
${texts.map((tx) => `    <div id="${tx.id}" class="txt clip" data-layout-allow-occlusion data-start="${tx.start}" data-duration="${r3(tx.end - tx.start)}">
      <div class="in">
        <p class="k">${esc(tx.kicker)}</p>
        <h2 class="t">${titleHtml(tx.title, tx.color, tx.colorWords ?? [0, 1, 2])}</h2>${tx.sub ? `
        <p class="s">${esc(tx.sub)}</p>` : ''}
      </div>
    </div>`).join('\n')}
${floor ? `    <div id="${id}-floor" class="floor clip" data-start="${floor.start}" data-duration="${r3(floor.end - floor.start)}"><i></i></div>\n` : ''}${shot.flashOut ? `    <div id="${id}-flash" class="flash clip" data-start="${r3(shot.duration - 0.3)}" data-duration="0.3"></div>` : ''}${shot.flashIn ? `    <div id="${id}-flash" class="flash clip" data-start="0" data-duration="0.35"></div>` : ''}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    gsap.set("#${id}-cam", { transformOrigin: "0 0", x: 0, y: 0, scale: 1 });
    ${cams.map(camTween).join('\n    ')}
    ${textTweens.join('\n    ')}
    ${tapTweens.join('\n    ')}
    ${flashes.join('\n    ')}
    ${shot.floorTween ?? ''}
    tl.set({}, {}, ${shot.duration});
    window.__timelines["${id}"] = tl;
  </script>
</template>
`
}

/* ── Cierre: qué, cuánto y dónde ─────────────────────────────────────────── */
function closeShot(shot) {
  const id = shot.id
  shot.uiCues = [[0.2, 'hit']]
  return `<template>
  <style>${baseCss('dark')}
    .rule { position: absolute; left: 90px; top: 250px; width: 40px; height: 3px; background: ${C.sky}; }
    .kc { position: absolute; left: 90px; top: 280px; }
    .claim { position: absolute; left: 90px; top: 340px; width: 900px; }
    .claim .t { font-size: 150px; }
    .price { position: absolute; left: 90px; top: 690px; font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: 84px; line-height: 1; text-transform: uppercase; color: #a8b7c8; }
    .price b { color: ${C.sky}; }
    .url { position: absolute; left: 90px; top: 820px; font-size: 44px; font-weight: 600; color: #f5faff; letter-spacing: -.01em; }
    .url span { display: block; font-size: 30px; font-weight: 500; color: #a8b7c8; margin-top: 14px; letter-spacing: 0; }
    .marks { position: absolute; left: 90px; top: 1080px; display: flex; align-items: center; gap: 34px; }
    .marks .plu { height: 86px; width: auto; }
    .marks .x { font-size: 40px; color: #a8b7c8; font-weight: 500; }
    .marks .pit { width: 150px; height: 150px; border-radius: 50%; box-shadow: 0 0 0 2px rgba(117,191,234,.35), 0 18px 40px rgba(0,0,0,.45); }
  </style>
  <div id="root" data-composition-id="${id}" data-width="1080" data-height="1920">
    <div class="ground"></div>
    <i id="${id}-rule" class="rule"></i>
    <p id="${id}-k" class="k kc">Pitbull Classic · 12 y 13 de diciembre · Banfield</p>
    <div class="claim">
      <h2 id="${id}-c1" class="t">${titleHtml('Sacá tu|entrada', null)}</h2>
    </div>
    <p id="${id}-price" class="price">Desde <b>$17.000</b></p>
    <p id="${id}-url" class="url">powerliftingunited.ar/entradas<span>Transferencia o efectivo · Cupo limitado</span></p>
    <div id="${id}-marks" class="marks">
      <img class="plu" src="assets/marcas/plu-official-logo-ui.png" alt="Powerlifting United Argentina">
      <span class="x">×</span>
      <img class="pit" src="assets/marcas/logo-pitbullclassic2.png" alt="Pitbull Classic">
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#${id}-rule", { scaleX: 0, transformOrigin: "0 50%" }, { scaleX: 1, duration: 0.4, ease: "power3.out" }, 0.05);
    tl.fromTo("#${id}-k", { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power1.out" }, 0.05);
    tl.fromTo("#${id}-c1 .w > span", { yPercent: 105 }, { yPercent: 0, duration: 0.5, ease: "power3.out", stagger: 0.1 }, 0.1);
    tl.fromTo("#${id}-price", { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.45, ease: "power3.out" }, 0.75);
    tl.fromTo("#${id}-url", { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.45, ease: "power3.out" }, 1.15);
    tl.fromTo("#${id}-marks", { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.5, ease: "power3.out" }, 1.6);
    tl.set({}, {}, ${shot.duration});
    window.__timelines["${id}"] = tl;
  </script>
</template>
`
}

/* ── Escribir ──────────────────────────────────────────────────────────── */
const cues = []
for (const shot of SHOTS) {
  const html = shot.kind === 'close' ? closeShot(shot) : phoneShot(shot)
  writeFileSync(path.join(PROJECT, 'compositions', `${shot.id}.html`), html)
  for (const [ci, mark, sound] of shot.sounds ?? []) {
    cues.push({ t: r3(shot.start + shot.resolve({ clip: ci, mark }) + FRAME), sound, door: true })
  }
  for (const t of shot.tapTimes ?? []) cues.push({ t: r3(shot.start + t + 0.06), sound: 'tap' })
  for (const [t, sound] of shot.uiCues ?? []) cues.push({ t: r3(shot.start + t), sound })
  // El QR que se vuelve visor: barrido que llega al corte y se aleja.
  if (shot.flashOut) {
    cues.push({ t: r3(shot.start + shot.duration - 0.34), sound: 'whoosh-in' })
    cues.push({ t: r3(shot.start + shot.duration), sound: 'whoosh-out' })
  }
}
cues.sort((a, b) => a.t - b.t)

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
const audios = cues.map((cue, i) => cue.door
  ? `      <audio id="sfx-${i}" src="assets/sfx/${cue.sound}.wav" data-start="${cue.t}" data-duration="${r3(soundLength(cue.sound))}" data-track-index="${2 + (i % 2)}" data-volume="0.85"></audio>`
  : `      <audio id="sfx-${i}" src="assets/sfx-ui/${cue.sound}.wav" data-start="${cue.t}" data-duration="${UI[cue.sound].length}" data-track-index="${2 + (i % 2)}" data-volume="${UI[cue.sound].volume}"></audio>`).join('\n')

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
    <!-- Reel de venta (vertical 9:16). Generado por scripts/build.mjs: editar ahí. Ver SPEC.md. -->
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
for (const shot of SHOTS) console.log(`${shot.id.padEnd(11)} ${shot.start.toFixed(2)} → ${(shot.start + shot.duration).toFixed(2)}`)
console.log('sonidos', cues.map((c) => `${c.sound}@${c.t}`).join(' '))
