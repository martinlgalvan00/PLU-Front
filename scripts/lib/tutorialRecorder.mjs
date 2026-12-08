/**
 * Piezas comunes de los grabadores de tutoriales (puerta del panel y puesto
 * de Seguridad): la capa que solo existe en el video (portada, banda de
 * texto, foco y toques), los gestos con tiempos de lectura, y la captura por
 * screencast de CDP con su codificación a FPS constantes.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/* ── Capa de grabación (solo en el video) ────────────────────────────────
 * Portada, foco, banda de texto y toque. La banda vive debajo de la app
 * (el body reserva su alto), así nunca tapa lo que se está explicando.
 *
 * Transiciones (todas transform/opacity, una sola vez, sin loops):
 * - Portada que entra: el panel aparece y sus piezas suben en cascada; la
 *   regla se dibuja de izquierda a derecha.
 * - Portada que cambia por otra: las piezas viejas salen hacia arriba y las
 *   nuevas entran desde abajo, sobre el mismo panel (no hay corte).
 * - Portada que sale: las piezas suben y se apagan, el panel se disuelve y la
 *   pantalla de la app asienta desde abajo: el ojo cae donde empieza el paso.
 * - Foco: la ventana viaja de un elemento al siguiente con una curva suave y,
 *   cuando aparece de cero, se cierra sobre el elemento (como enfocar).
 *   Durante un scroll sigue al elemento sin retraso.
 * - Banda: la frase sale hacia arriba y la nueva entra desde abajo; la barra
 *   de pasos se llena en vez de cambiar de color de golpe. */
export const OVERLAY = `
  (() => {
    const BAND = 108
    const EASE = 'cubic-bezier(.16,1,.3,1)'
    const EASE_EXIT = 'cubic-bezier(.4,0,1,1)'
    const css = \`
      .app-shell { padding: 0 !important; }
      body { padding-bottom: \${BAND}px !important; }
      #tut-card { position: fixed; inset: 0; z-index: 2147483647; display: flex;
        flex-direction: column; justify-content: center; gap: 14px; padding: 0 34px 60px;
        background: #fafafa; color: #111; font-family: Poppins, system-ui, sans-serif; }
      #tut-card.is-off { opacity: 0; visibility: hidden; pointer-events: none; }
      #tut-card .k { font-size: 13px; font-weight: 600; color: #6b6b6b; letter-spacing: .02em; }
      #tut-card .t { font-size: 31px; line-height: 1.12; font-weight: 700; letter-spacing: -.015em; margin: 0; }
      #tut-card .s { font-size: 17px; line-height: 1.45; color: #4a4a4a; margin: 0; max-width: 26ch; }
      #tut-card .r { display: block; width: 36px; height: 3px; border-radius: 2px; background: #111; transform-origin: left center; }
      #tut-band { position: fixed; left: 0; right: 0; bottom: 0; height: \${BAND}px; z-index: 2147483646;
        display: flex; flex-direction: column; justify-content: center; gap: 9px; padding: 0 22px;
        background: #fff; border-top: 1px solid #e7e7e7; color: #111;
        font-family: Poppins, system-ui, sans-serif; pointer-events: none;
        transform: translateY(100%); transition: transform .7s \${EASE}; }
      #tut-band.is-on { transform: none; }
      #tut-band .bar { position: absolute; left: 0; right: 0; top: -1px; display: flex; gap: 3px; height: 3px; }
      #tut-band .bar i { flex: 1; background: #e7e7e7; overflow: hidden; }
      #tut-band .bar b { display: block; height: 100%; background: #111; transform: scaleX(0);
        transform-origin: left center; transition: transform .6s \${EASE}; }
      #tut-band .bar i.on b { transform: none; }
      #tut-band .meta { display: flex; justify-content: space-between; gap: 12px; align-items: baseline;
        font-size: 11px; line-height: 1; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: #6b6b6b; }
      #tut-band .meta .lbl { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #tut-band .meta .n { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
      #tut-band p { margin: 0; font-size: 17px; line-height: 1.35; font-weight: 600; min-height: 2.7em;
        display: flex; align-items: center; }
      #tut-spot { position: fixed; left: 0; top: 0; z-index: 2147483640; pointer-events: none; border-radius: 14px;
        box-shadow: 0 0 0 200vmax rgba(17,17,17,.46); opacity: 0; transition: opacity .4s ease; }
      #tut-spot.is-on { opacity: 1; }
      #tut-dot { position: fixed; z-index: 2147483645; width: 22px; height: 22px; margin: -11px 0 0 -11px;
        border-radius: 50%; pointer-events: none; background: rgba(17,17,17,.32);
        border: 2px solid rgba(255,255,255,.95); opacity: 0; transition: opacity .2s ease, transform .12s ease; }
      #tut-dot.is-on { opacity: 1; }
      #tut-dot.is-down { transform: scale(.8); }
      .tut-ring { position: fixed; z-index: 2147483645; width: 46px; height: 46px; margin: -23px 0 0 -23px;
        border-radius: 50%; border: 2px solid #111; pointer-events: none; }
    \`
    let spotEl = null, hideDot = 0, cur = null, travelUntil = 0, swap = 0, captionRun = 0
    const $ = (id) => document.getElementById(id)
    const app = () => document.getElementById('storybook-root') || document.querySelector('.app-shell')
    const pieces = (card) => Array.from(card.children).filter((el) => !el.classList.contains('foot'))
    /* Entrada de las piezas de una portada: en cascada, desde abajo. */
    const enter = (card, delay = 90) => {
      pieces(card).forEach((el, i) => {
        const rule = el.classList.contains('r')
        el.animate(rule
          ? [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }]
          : [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }],
        { duration: rule ? 700 : 620, delay: delay + i * 75, easing: EASE, fill: 'backwards' })
      })
    }
    /* Salida de las piezas: hacia arriba, rápidas, la primera adelante. Al
     * cambiar de portada el pie se queda (es el mismo); al salir, se va. */
    const leave = (card, { all = false } = {}) => {
      const list = all ? Array.from(card.children) : pieces(card)
      list.forEach((el, i) => el.animate(
        [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-12px)' }],
        { duration: 220, delay: i * 30, easing: EASE_EXIT, fill: 'forwards' }))
      return 220 + list.length * 30
    }
    const mount = () => {
      if ($('tut-band')) return
      const style = document.createElement('style'); style.textContent = css
      document.head.append(style)
      const card = document.createElement('div'); card.id = 'tut-card'; card.className = 'is-off'
      const band = document.createElement('div'); band.id = 'tut-band'
      band.innerHTML = '<div class="bar"></div><div class="meta"><span class="lbl"></span><span class="n"></span></div><p></p>'
      const spot = document.createElement('div'); spot.id = 'tut-spot'
      const dot = document.createElement('div'); dot.id = 'tut-dot'
      document.body.append(spot, dot, band, card)
      addEventListener('mousemove', (e) => {
        dot.style.left = e.clientX + 'px'; dot.style.top = e.clientY + 'px'
        dot.classList.add('is-on'); clearTimeout(hideDot)
        hideDot = setTimeout(() => dot.classList.remove('is-on'), 900)
      }, true)
      addEventListener('mousedown', (e) => {
        dot.classList.add('is-down')
        const ring = document.createElement('div'); ring.className = 'tut-ring'
        ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px'
        document.body.append(ring)
        ring.animate([{ transform: 'scale(.5)', opacity: .7 }, { transform: 'scale(1.5)', opacity: 0 }],
          { duration: 560, easing: EASE }).finished.then(() => ring.remove())
      }, true)
      addEventListener('mouseup', () => dot.classList.remove('is-down'), true)
      /* La ventana del foco: viaja con suavidad entre elementos y, una vez
       * llegada, sigue al elemento cuadro a cuadro (scroll incluido). */
      const follow = (now) => {
        if (spotEl && spotEl.isConnected) {
          const r = spotEl.getBoundingClientRect(), pad = 6
          const t = { x: r.left - pad, y: r.top - pad, w: r.width + pad * 2, h: r.height + pad * 2 }
          if (!cur) cur = { x: t.x - 16, y: t.y - 16, w: t.w + 32, h: t.h + 32 }
          const k = now < travelUntil ? 0.14 : 0.55
          for (const key of ['x', 'y', 'w', 'h']) cur[key] += (t[key] - cur[key]) * k
          spot.style.transform = 'translate(' + cur.x.toFixed(2) + 'px,' + cur.y.toFixed(2) + 'px)'
          spot.style.width = cur.w.toFixed(2) + 'px'; spot.style.height = cur.h.toFixed(2) + 'px'
          spot.classList.add('is-on')
        } else spot.classList.remove('is-on')
        requestAnimationFrame(follow)
      }
      requestAnimationFrame(follow)
    }
    if (document.body) mount(); else addEventListener('DOMContentLoaded', mount)

    /* Muestra una portada. Si ya había otra en pantalla, la reemplaza sobre
     * el mismo panel; si es la misma, repite solo la entrada de las piezas.
     * instant: sin animación (la portada que continúa la del video anterior). */
    function show(markup, { instant = false } = {}) {
      mount()
      const card = $('tut-card')
      const run = ++swap
      card.getAnimations().forEach((a) => a.cancel())
      const wasOn = !card.classList.contains('is-off')
      const same = wasOn && card.dataset.markup === markup
      const put = () => {
        if (run !== swap) return
        card.innerHTML = markup
        card.dataset.markup = markup
        if (!instant) enter(card, wasOn ? 40 : 160)
      }
      card.classList.remove('is-off')
      if (instant) return put()
      if (!wasOn) {
        card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: EASE })
        return put()
      }
      if (same || !card.children.length) return put()
      setTimeout(put, leave(card))
    }
    function hide() {
      const card = $('tut-card')
      if (card.classList.contains('is-off')) return
      const run = ++swap
      const wait = leave(card, { all: true })
      setTimeout(() => {
        if (run !== swap) return
        card.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 460, easing: 'ease-out' })
          .finished.then(() => { if (run === swap) card.classList.add('is-off') })
        const root = app()
        if (root) root.animate([{ transform: 'translateY(16px)' }, { transform: 'none' }],
          { duration: 640, easing: EASE })
        // La banda sube cuando el panel ya se está yendo, no a través de él.
        setTimeout(() => $('tut-band').classList.add('is-on'), 180)
      }, Math.max(0, wait - 120))
    }
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

    window.__tut = {
      card({ kicker, title, text, rule }, options) {
        show((kicker ? '<span class="k">' + esc(kicker) + '</span>' : '')
          + '<h1 class="t">' + esc(title) + '</h1>'
          + (rule ? '<span class="r"></span>' : '')
          + (text ? '<p class="s">' + esc(text) + '</p>' : ''), options)
      },
      cover(markup, options) { show(markup, options) },
      hideCard: hide,
      /** Qué se está mirando (tipo de QR, puerta): queda arriba de la frase. */
      context(label, total) {
        mount()
        const band = $('tut-band')
        band.querySelector('.lbl').textContent = label || ''
        if (total) {
          band.querySelector('.bar').innerHTML = '<i><b></b></i>'.repeat(total)
          band.querySelector('.n').textContent = ''
          band.querySelector('p').textContent = ''
        }
      },
      caption(step, total, text, label) {
        mount()
        const band = $('tut-band'), p = band.querySelector('p'), bar = band.querySelector('.bar')
        band.classList.add('is-on')
        if (label !== undefined) band.querySelector('.lbl').textContent = label || ''
        if (bar.children.length !== total) bar.innerHTML = '<i><b></b></i>'.repeat(total)
        Array.from(bar.children).forEach((seg, i) => seg.classList.toggle('on', i < step))
        band.querySelector('.n').textContent = 'Paso ' + step + ' de ' + total
        if (p.textContent === text) return
        const run = ++captionRun
        const swapIn = () => {
          if (run !== captionRun) return
          p.getAnimations().forEach((a) => a.cancel())
          p.textContent = text
          p.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
            { duration: 420, easing: EASE })
        }
        if (!p.textContent) return swapIn()
        p.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-8px)' }],
          { duration: 170, easing: EASE_EXIT, fill: 'forwards' }).finished.then(swapIn)
      },
      focus(el) {
        if (el !== spotEl) travelUntil = performance.now() + 650
        if (!el) cur = null
        spotEl = el || null
        if (!el) return
        const r = el.getBoundingClientRect()
        const visible = innerHeight - BAND
        const delta = r.top + r.height / 2 - visible / 2
        if (r.top < 8 || r.bottom > visible - 8) scrollBy({ top: delta, behavior: 'smooth' })
      },
    }
  })()
`

export const pause = (page, ms) => page.waitForTimeout(ms)
// Tiempo de lectura: ~240 ms por palabra, entre 1,6 y 3,3 s (la frase tarda
// ~0,4 s en asentar).
export const readTime = (text) => Math.min(3300, Math.max(1600, 1000 + text.split(/\s+/).length * 240))

export async function focus(page, locator) {
  if (!locator) return page.evaluate(() => window.__tut.focus(null))
  await locator.waitFor({ state: 'visible', timeout: 20_000 })
  // Los chips viven en un carril horizontal: traerlos a la vista antes del foco.
  await locator.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'center' }))
  await locator.evaluate((el) => window.__tut.focus(el))
  await pause(page, 450)
}

/**
 * Un paso: la frase y el foco a la vez, y tiempo para leerla. Si el capítulo
 * trae `context` (qué QR, qué puerta), queda como rótulo arriba de la frase.
 */
export async function step(page, chapter, n, text, locator, { hold } = {}) {
  await page.evaluate(([s, t, x, c]) => window.__tut.caption(s, t, x, c), [n, chapter.steps, text, chapter.context])
  await focus(page, locator)
  await pause(page, hold ?? readTime(text))
}

export async function card(page, content, hold, options) {
  await page.evaluate(([c, o]) => window.__tut.card(c, o), [content, options])
  await pause(page, hold)
}

export async function tap(page, locator, { after = 700 } = {}) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Elemento sin caja para tocar')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 20 })
  await pause(page, 260)
  await page.mouse.down()
  await pause(page, 110)
  await page.mouse.up()
  await pause(page, after)
}

export async function type(page, locator, text) {
  await tap(page, locator, { after: 250 })
  await locator.pressSequentially(text, { delay: 110 })
  await pause(page, 400)
}

/* ── Grabación ───────────────────────────────────────────────────────────
 * recordVideo de Playwright graba a 1x (a 2x deja la imagen en un rincón del
 * lienzo), así que se capturan los cuadros del navegador con el screencast de
 * CDP a 2x y ffmpeg arma el video con la duración real de cada cuadro. */
export const SCALE = 2
export const FPS = 30

export async function startScreencast(page, size, { scale = SCALE } = {}) {
  const cdp = await page.context().newCDPSession(page)
  const frames = []
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    // `at` es el reloj de Chrome (sirve entre cuadros); `receivedAt`, el de
    // Node, para medir el último contra el final de la grabación.
    frames.push({ data, at: metadata.timestamp, receivedAt: Date.now() / 1000 })
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', {
    format: 'jpeg', quality: 92,
    maxWidth: Math.round(size.width * scale), maxHeight: Math.round(size.height * scale),
  })
  return async () => {
    await cdp.send('Page.stopScreencast').catch(() => {})
    return { frames, endedAt: Date.now() / 1000 }
  }
}

/**
 * Une capturas grabadas una detrás de otra (un capítulo que pasa por dos
 * puestos) como si fueran una sola: cada una arranca donde terminó la anterior.
 */
export function joinCaptures(captures) {
  const frames = []
  let offset = 0
  for (const { frames: part, endedAt } of captures) {
    const start = part[0].at
    for (const frame of part) frames.push({ ...frame, at: frame.at - start + offset })
    offset += part.at(-1).at - start + (endedAt - part.at(-1).receivedAt)
  }
  return { frames, endedAt: captures.at(-1).endedAt }
}

/**
 * Arma un video a FPS constantes: en cada instante, el cuadro que estaba en
 * pantalla. VP9 (.webm) por defecto; `codec: 'h264'` sale directo a .mp4
 * (sin pasar por un VP9 intermedio que agregaba una generación de pérdida).
 */
export function encode({ frames, endedAt }, out, size, { scale = SCALE, codec = 'vp9', crf } = {}) {
  const start = frames[0].at
  const total = frames.at(-1).at - start + (endedAt - frames.at(-1).receivedAt)
  const decoded = new Map()
  const jpeg = (index) => {
    if (!decoded.has(index)) decoded.set(index, Buffer.from(frames[index].data, 'base64'))
    return decoded.get(index)
  }
  const sequence = []
  let index = 0
  for (let n = 0; n / FPS < total; n += 1) {
    while (index + 1 < frames.length && frames[index + 1].at - start <= n / FPS) index += 1
    sequence.push(jpeg(index))
  }
  const input = Buffer.concat(sequence)
  if (process.env.TUTORIAL_KEEP_MJPEG) writeFileSync(process.env.TUTORIAL_KEEP_MJPEG, input)
  const source = [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', `scale=${Math.round(size.width * scale)}:${Math.round(size.height * scale)}:flags=lanczos,format=yuv420p`,
    '-an',
  ]
  const run = (args) => execFileSync('ffmpeg', args, { input, maxBuffer: 1024 * 1024 * 1024 })
  if (codec === 'h264') {
    // veryslow + GOP de 10 s: una pantalla casi quieta no necesita un cuadro
    // completo por segundo. Nivel 4.1: lo decodifica cualquier teléfono. crf 30
    // deja el texto igual que el 24 y pesa la mitad; en 32 los fundidos ya
    // muestran bloques en los bordes del QR.
    run([...source, '-c:v', 'libx264', '-preset', 'veryslow', '-crf', String(crf ?? 30), '-tune', 'animation',
      '-level', '4.1', '-x264-params', 'keyint=300', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out])
    return
  }
  // Dos pasadas: la primera mide el video entero y la segunda reparte los bits
  // (con cuadros de referencia ocultos). Las transiciones cuestan menos y el
  // texto se ve igual. Por defecto crf 33 (el VP9 intermedio de
  // record-canje-pitbull se recodifica a H.264: ahí no conviene bajar).
  const dir = mkdtempSync(path.join(tmpdir(), 'tutorial-encode-'))
  const vp9 = ['-c:v', 'libvpx-vp9', '-crf', String(crf ?? 33), '-b:v', '0', '-row-mt', '1',
    '-auto-alt-ref', '1', '-lag-in-frames', '25', '-passlogfile', path.join(dir, 'pass')]
  try {
    run([...source, ...vp9, '-pass', '1', '-deadline', 'good', '-cpu-used', '4', '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null'])
    run([...source, ...vp9, '-pass', '2', '-deadline', 'good', '-cpu-used', '1', out])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
