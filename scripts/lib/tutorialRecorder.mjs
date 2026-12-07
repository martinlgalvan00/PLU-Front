/**
 * Piezas comunes de los grabadores de tutoriales (puerta del panel y puesto
 * de Seguridad): la capa que solo existe en el video (portada, banda de
 * texto, foco y toques), los gestos con tiempos de lectura, y la captura por
 * screencast de CDP con su codificación a FPS constantes.
 */
import { execFileSync } from 'node:child_process'

/* ── Capa de grabación (solo en el video) ────────────────────────────────
 * Portada, foco, banda de texto y toque. La banda vive debajo de la app
 * (el body reserva su alto), así nunca tapa lo que se está explicando. */
export const OVERLAY = `
  (() => {
    const BAND = 108
    const css = \`
      .app-shell { padding: 0 !important; }
      body { padding-bottom: \${BAND}px !important; }
      #tut-card { position: fixed; inset: 0; z-index: 2147483647; display: flex;
        flex-direction: column; justify-content: center; gap: 14px; padding: 0 34px 60px;
        background: #fafafa; color: #111; font-family: Poppins, system-ui, sans-serif;
        transition: opacity .35s ease; }
      #tut-card.is-off { opacity: 0; pointer-events: none; }
      #tut-card .k { font-size: 13px; font-weight: 600; color: #6b6b6b; letter-spacing: .02em; }
      #tut-card .t { font-size: 31px; line-height: 1.12; font-weight: 700; letter-spacing: -.015em; margin: 0; }
      #tut-card .s { font-size: 17px; line-height: 1.45; color: #4a4a4a; margin: 0; max-width: 26ch; }
      #tut-card .r { width: 36px; height: 3px; border-radius: 2px; background: #111; }
      #tut-band { position: fixed; left: 0; right: 0; bottom: 0; height: \${BAND}px; z-index: 2147483646;
        display: flex; flex-direction: column; justify-content: center; gap: 10px; padding: 0 22px;
        background: #fff; border-top: 1px solid #e7e7e7; color: #111;
        font-family: Poppins, system-ui, sans-serif; pointer-events: none; }
      #tut-band .dots { display: flex; gap: 5px; }
      #tut-band .dots i { width: 18px; height: 3px; border-radius: 2px; background: #e2e2e2;
        transition: background .3s ease; }
      #tut-band .dots i.on { background: #111; }
      #tut-band p { margin: 0; font-size: 17px; line-height: 1.35; font-weight: 600;
        transition: opacity .22s ease, transform .22s ease; }
      #tut-band p.is-out { opacity: 0; transform: translateY(4px); }
      #tut-spot { position: fixed; z-index: 2147483640; pointer-events: none; border-radius: 14px;
        box-shadow: 0 0 0 200vmax rgba(17,17,17,.46); opacity: 0;
        transition: opacity .3s ease, left .4s cubic-bezier(.2,.8,.2,1), top .4s cubic-bezier(.2,.8,.2,1),
          width .4s cubic-bezier(.2,.8,.2,1), height .4s cubic-bezier(.2,.8,.2,1); }
      #tut-spot.is-on { opacity: 1; }
      #tut-dot { position: fixed; z-index: 2147483645; width: 22px; height: 22px; margin: -11px 0 0 -11px;
        border-radius: 50%; pointer-events: none; background: rgba(17,17,17,.32);
        border: 2px solid rgba(255,255,255,.95); opacity: 0; transition: opacity .2s ease, transform .12s ease; }
      #tut-dot.is-on { opacity: 1; }
      #tut-dot.is-down { transform: scale(.8); }
      .tut-ring { position: fixed; z-index: 2147483645; width: 46px; height: 46px; margin: -23px 0 0 -23px;
        border-radius: 50%; border: 2px solid #111; pointer-events: none; }
    \`
    let spotEl = null, hideDot = 0
    const $ = (id) => document.getElementById(id)
    const mount = () => {
      if ($('tut-band')) return
      const style = document.createElement('style'); style.textContent = css
      document.head.append(style)
      const card = document.createElement('div'); card.id = 'tut-card'
      const band = document.createElement('div'); band.id = 'tut-band'
      band.innerHTML = '<div class="dots"></div><p></p>'; band.style.visibility = 'hidden'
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
          { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' }).finished.then(() => ring.remove())
      }, true)
      addEventListener('mouseup', () => dot.classList.remove('is-down'), true)
      const follow = () => {
        if (spotEl && spotEl.isConnected) {
          const r = spotEl.getBoundingClientRect(), pad = 6
          Object.assign(spot.style, { left: r.left - pad + 'px', top: r.top - pad + 'px',
            width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' })
          spot.classList.add('is-on')
        } else spot.classList.remove('is-on')
        requestAnimationFrame(follow)
      }
      follow()
    }
    if (document.body) mount(); else addEventListener('DOMContentLoaded', mount)
    window.__tut = {
      card({ kicker, title, text, rule }) {
        mount()
        $('tut-card').innerHTML = (kicker ? '<span class="k"></span>' : '') + (rule ? '<span class="r"></span>' : '')
          + '<h1 class="t"></h1>' + (text ? '<p class="s"></p>' : '')
        if (kicker) $('tut-card').querySelector('.k').textContent = kicker
        $('tut-card').querySelector('.t').textContent = title
        if (text) $('tut-card').querySelector('.s').textContent = text
        $('tut-card').classList.remove('is-off')
      },
      hideCard() { $('tut-card').classList.add('is-off') },
      caption(step, total, text) {
        mount()
        const band = $('tut-band'), p = band.querySelector('p')
        band.style.visibility = 'visible'
        band.querySelector('.dots').innerHTML = Array.from({ length: total }, (_, i) => '<i class="' + (i < step ? 'on' : '') + '"></i>').join('')
        p.classList.add('is-out')
        setTimeout(() => { p.textContent = text; p.classList.remove('is-out') }, 180)
      },
      focus(el) {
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
// Tiempo de lectura: ~240 ms por palabra, entre 1,5 y 3,2 s.
export const readTime = (text) => Math.min(3200, Math.max(1500, 900 + text.split(/\s+/).length * 240))

export async function focus(page, locator) {
  if (!locator) return page.evaluate(() => window.__tut.focus(null))
  await locator.waitFor({ state: 'visible', timeout: 20_000 })
  // Los chips viven en un carril horizontal: traerlos a la vista antes del foco.
  await locator.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'center' }))
  await locator.evaluate((el) => window.__tut.focus(el))
  await pause(page, 450)
}

/** Un paso: la frase y el foco a la vez, y tiempo para leerla. */
export async function step(page, chapter, n, text, locator, { hold } = {}) {
  await page.evaluate(([s, t, x]) => window.__tut.caption(s, t, x), [n, chapter.steps, text])
  await focus(page, locator)
  await pause(page, hold ?? readTime(text))
}

export async function card(page, content, hold) {
  await page.evaluate((c) => window.__tut.card(c), content)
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

/** Arma un video a FPS constantes: en cada instante, el cuadro que estaba en pantalla. */
export function encode({ frames, endedAt }, webm, size, { scale = SCALE } = {}) {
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
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', `scale=${Math.round(size.width * scale)}:${Math.round(size.height * scale)}:flags=lanczos,format=yuv420p`,
    '-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0', '-row-mt', '1',
    '-deadline', 'good', '-cpu-used', '2', '-an', webm,
  ], { input: Buffer.concat(sequence), maxBuffer: 1024 * 1024 * 1024 })
}
