/**
 * Piel de marca para los videos públicos (Pitbull, "Cómo usar tu entrada"):
 * viste la capa del grabador (OVERLAY de tutorialRecorder.mjs) con obsidiana,
 * celeste como único acento y titulares en Barlow Condensed.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pause } from './tutorialRecorder.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export const dataUri = (file) =>
  `data:image/png;base64,${readFileSync(path.join(ROOT, 'src', 'assets', 'brand', file)).toString('base64')}`
export const PITBULL_MARK = dataUri('logo-pitbullclassic2.png')
export const PLU_LOGO = dataUri('plu-official-logo-ui.png')

/* ── Piel del video ───────────────────────────────────────────────────────
 * La misma capa del grabador (portada, banda, foco y toque), vestida con la
 * marca para una pieza pública: obsidiana, celeste como único acento, titular
 * en Barlow Condensed. Corre después de OVERLAY y le gana por especificidad. */
export const SKIN = `
  (() => {
    const fonts = document.createElement('link')
    fonts.rel = 'stylesheet'
    fonts.href = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Poppins:wght@400;500;600;700&display=swap'
    const css = document.createElement('style')
    css.textContent = \`
      html body #tut-card { background: radial-gradient(120% 70% at 50% 0%, #101e30 0%, #05070a 62%);
        color: #f5faff; gap: 0; padding: 0 30px 40px; justify-content: center;
        font-family: Poppins, system-ui, sans-serif; transition: opacity .4s cubic-bezier(.2,.8,.2,1); }
      html body #tut-card > * { animation: canje-in .48s cubic-bezier(.2,.8,.2,1) both; }
      html body #tut-card > *:nth-child(2) { animation-delay: .06s; }
      html body #tut-card > *:nth-child(3) { animation-delay: .12s; }
      html body #tut-card > *:nth-child(4) { animation-delay: .18s; }
      html body #tut-card > *:nth-child(5) { animation-delay: .24s; }
      @keyframes canje-in { from { opacity: 0; transform: translateY(12px); } }
      html body #tut-card .k { font-size: 12px; font-weight: 600; color: #75bfea;
        letter-spacing: .16em; text-transform: uppercase; margin-bottom: 14px; }
      html body #tut-card .r { display: block; width: 40px; height: 3px; border-radius: 2px; background: #75bfea; margin: 20px 0 0; }
      html body #tut-card .t { margin: 0; font-family: 'Barlow Condensed', Poppins, sans-serif; font-weight: 700;
        font-size: 54px; line-height: .94; letter-spacing: 0; text-transform: uppercase; max-width: 9ch; }
      html body #tut-card .s { font-size: 16px; line-height: 1.5; color: #a8b7c8; margin: 18px 0 0; max-width: 28ch; text-wrap: pretty; }
      html body #tut-card .mark { width: 104px; height: 104px; border-radius: 50%; margin-bottom: 30px;
        box-shadow: 0 0 0 1px rgba(117,191,234,.35), 0 18px 40px rgba(0,0,0,.45); }
      html body #tut-card .meta { display: grid; gap: 4px; margin-top: 22px; font-size: 15px; line-height: 1.45; color: #dce7f0; }
      html body #tut-card .meta span + span { color: #a8b7c8; }
      html body #tut-card .list { list-style: none; margin: 26px 0 0; padding: 0; display: grid; }
      html body #tut-card .list li { padding: 15px 0; border-top: 1px solid rgba(220,231,240,.12);
        font-size: 17px; line-height: 1.4; font-weight: 500; text-wrap: pretty; }
      html body #tut-card .list li:last-child { border-bottom: 1px solid rgba(220,231,240,.12); }
      html body #tut-card .list b { display: block; font-weight: 600; color: #75bfea; font-size: 12px;
        letter-spacing: .14em; text-transform: uppercase; margin-bottom: 3px; }
      html body #tut-card .foot { position: absolute; left: 30px; right: 30px; bottom: 34px; display: flex;
        align-items: center; justify-content: space-between; font-size: 12px; color: #a8b7c8; letter-spacing: .04em;
        animation: none; }
      html body #tut-card .foot img { height: 26px; width: auto; }
      html body #tut-band { background: #0c1118; border-top: 1px solid rgba(220,231,240,.1); color: #f5faff; gap: 12px; }
      html body #tut-band .dots i { background: rgba(220,231,240,.16); width: 22px; }
      html body #tut-band .dots i.on { background: #75bfea; }
      html body #tut-band p { font-size: 18px; line-height: 1.35; letter-spacing: -.005em; text-wrap: pretty; }
      html body #tut-spot { border-radius: 16px;
        box-shadow: 0 0 0 1.5px rgba(117,191,234,.9), 0 0 0 200vmax rgba(5,7,10,.66); }
      html body #tut-dot { background: rgba(245,250,255,.28); border-color: #f5faff; }
      html body .tut-ring { border-color: #75bfea; }
      @media (prefers-reduced-motion: reduce) { html body #tut-card > * { animation: none; } }
    \`
    const add = () => document.head.append(fonts, css)
    if (document.head) add(); else addEventListener('DOMContentLoaded', add)
  })()
`

/** Portada con contenido propio (marca, lista): el mismo nodo que la del grabador. */
export async function cover(page, html, hold) {
  await page.evaluate((markup) => {
    window.__tut.card({ title: '' })
    document.getElementById('tut-card').innerHTML = markup
  }, html)
  if (hold) await pause(page, hold)
}

/** Pie de las portadas: el nombre a la izquierda, el logo de PLU a la derecha. */
export const brandFoot = (label) =>
  `<div class="foot"><span>${label}</span><img src="${PLU_LOGO}" alt=""></div>`

/** Portada de capítulo: rótulo, titular, regla y bajada. */
export const chapterCover = (kicker, title, text, foot = '') => `
  <span class="k">${kicker}</span>
  <h1 class="t">${title}</h1>
  <span class="r"></span>
  ${text ? `<p class="s">${text}</p>` : ''}
  ${foot}`

/** Fuentes de la marca cargadas antes de grabar. */
export function loadBrandFonts(page) {
  return page.evaluate(() =>
    Promise.all([
      document.fonts.load('700 54px "Barlow Condensed"'),
      document.fonts.load('600 18px Poppins'),
      document.fonts.load('400 16px Poppins'),
    ]),
  )
}
