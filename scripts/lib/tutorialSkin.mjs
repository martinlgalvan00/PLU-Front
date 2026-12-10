/**
 * Pieles de marca para la capa del grabador (OVERLAY de tutorialRecorder.mjs):
 * - SKIN: videos públicos (Pitbull, "Cómo usar tu entrada"). Obsidiana,
 *   celeste como único acento y titulares en Barlow Condensed.
 * - STATION_SKIN: tutorial del puesto de Seguridad. Claro, como el puesto;
 *   Poppins sola (es una superficie operativa), azul nacional como único
 *   acento y una ficha "Qué abre / Qué mirar" para cada tipo de QR.
 * Las dos corren después de OVERLAY y le ganan por especificidad.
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
// El sello: el logo de letras es blanco y en el puesto claro no se vería.
export const PLU_EMBLEM = dataUri('plu-argentina-emblem-ui.png')

// Storybook no carga las fuentes de index.html: sin esto, la app grabada sale
// en la fuente del sistema y no en Poppins como en producción.
const FONTS_HREF =
  'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Poppins:wght@400;500;600;700&display=swap'

const skinScript = (rules) => `
  (() => {
    const fonts = document.createElement('link')
    fonts.rel = 'stylesheet'
    fonts.href = '${FONTS_HREF}'
    const css = document.createElement('style')
    css.textContent = \`${rules}\`
    const add = () => document.head.append(fonts, css)
    if (document.head) add(); else addEventListener('DOMContentLoaded', add)
  })()
`

/* ── Piel pública (oscura) ────────────────────────────────────────────────
 * Una sola luz estática arriba a la izquierda, donde arranca la lectura. */
export const SKIN = skinScript(`
  html body #tut-card { background: radial-gradient(110% 60% at 0% 0%, #101e30 0%, #05070a 64%);
    color: #f5faff; gap: 0; padding: 0 30px 40px; justify-content: center;
    font-family: Poppins, system-ui, sans-serif; }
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
    align-items: center; justify-content: space-between; font-size: 12px; color: #a8b7c8; letter-spacing: .04em; }
  html body #tut-card .foot img { height: 26px; width: auto; }
  html body #tut-band { background: #0c1118; border-top: 1px solid rgba(220,231,240,.1); color: #f5faff; gap: 10px; }
  html body #tut-band .bar i { background: rgba(220,231,240,.12); }
  html body #tut-band .bar b { background: #75bfea; }
  html body #tut-band .meta { color: #a8b7c8; }
  html body #tut-band .meta .lbl { color: #dce7f0; }
  html body #tut-band p { font-size: 18px; line-height: 1.35; letter-spacing: -.005em; text-wrap: pretty; }
  html body #tut-spot { border-radius: 16px;
    box-shadow: 0 0 0 1.5px rgba(117,191,234,.9), 0 0 0 200vmax rgba(5,7,10,.66); }
  html body #tut-dot { background: rgba(245,250,255,.28); border-color: #f5faff; }
  html body .tut-ring { border-color: #75bfea; }
`)

/* ── Piel del puesto (clara) ──────────────────────────────────────────────
 * Papel hielo, tinta midnight, azul nacional como único acento. La jerarquía
 * la hacen la escala y las reglas finas, no el color. */
export const STATION_SKIN = skinScript(`
  html body #tut-card { background: #f5faff; color: #101e30; gap: 0; padding: 0 28px 70px;
    justify-content: center; font-family: Poppins, system-ui, sans-serif; }
  html body #tut-card .k { font-size: 11.5px; font-weight: 600; color: #194f91; letter-spacing: .14em;
    text-transform: uppercase; margin-bottom: 16px; }
  html body #tut-card .t { margin: 0; font-size: 40px; line-height: 1.04; font-weight: 700;
    letter-spacing: -.03em; max-width: 11ch; text-wrap: balance; }
  html body #tut-card .t.is-rule { font-size: 30px; line-height: 1.14; letter-spacing: -.022em; max-width: 13ch; }
  html body #tut-card .r { display: block; width: 40px; height: 2px; border-radius: 1px; background: #101e30; margin: 22px 0 0; }
  html body #tut-card .s { font-size: 16px; line-height: 1.5; color: #2a3b52; margin: 18px 0 0; max-width: 30ch; text-wrap: pretty; }
  html body #tut-card .route { display: flex; align-items: center; gap: 10px; margin: 0 0 18px;
    font-size: 13px; font-weight: 600; color: #52667d; }
  html body #tut-card .route b { color: #101e30; font-weight: 700; }
  html body #tut-card .route i { font-style: normal; color: #194f91; }
  html body #tut-card .spec { display: grid; grid-template-columns: 104px 1fr; gap: 18px; margin-top: 28px; align-items: start; }
  html body #tut-card .spec img { display: block; width: 104px; height: 203px; object-fit: cover; object-position: top;
    border-radius: 14px; box-shadow: 0 0 0 1px rgba(16,30,48,.14), 0 14px 30px rgba(16,30,48,.14); }
  html body #tut-card .spec dl { margin: 0; display: grid; }
  html body #tut-card .spec dl > div { padding: 12px 0 13px; border-top: 1px solid rgba(16,30,48,.12); }
  html body #tut-card .spec dl > div:first-child { padding-top: 0; border-top: 0; }
  html body #tut-card .spec dt { font-size: 10.5px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase;
    color: #52667d; margin: 0 0 5px; }
  html body #tut-card .spec dd { margin: 0; font-size: 14.5px; line-height: 1.45; font-weight: 500; text-wrap: pretty; }
  html body #tut-card .k .dot { display: inline-block; width: 11px; height: 11px; border-radius: 50%;
    margin: 0 9px 0 0; vertical-align: -1px; }
  html body #tut-card .s b { font-weight: 600; color: #101e30; }
  html body #tut-card .legend { list-style: none; margin: 4px 0 0; padding: 0; display: grid; }
  html body #tut-card .legend li { display: grid; grid-template-columns: 16px 1fr; column-gap: 14px; row-gap: 2px;
    padding: 12px 0; border-top: 1px solid rgba(16,30,48,.12); }
  html body #tut-card .legend li:last-child { border-bottom: 1px solid rgba(16,30,48,.12); }
  html body #tut-card .legend .dot { grid-row: span 2; align-self: center; width: 16px; height: 16px;
    border-radius: 50%; background: var(--c); box-sizing: border-box; }
  html body #tut-card .legend .dot.is-dashed { background: transparent; border: 3px dashed var(--c); }
  html body #tut-card .legend.is-steps li { grid-template-columns: 26px 1fr; }
  html body #tut-card .legend .num { grid-row: span 2; align-self: center; display: grid; place-items: center;
    width: 26px; height: 26px; border-radius: 50%; background: #194f91; color: #fff; font-style: normal;
    font-size: 13px; font-weight: 700; }
  html body #tut-card .legend b { font-size: 17px; line-height: 1.25; font-weight: 700; letter-spacing: -.01em; }
  html body #tut-card .legend span { grid-column: 2; font-size: 14.5px; line-height: 1.4; color: #2a3b52; text-wrap: pretty; }
  html body #tut-card .foot { position: absolute; left: 28px; right: 28px; bottom: 30px; display: flex;
    align-items: center; justify-content: space-between; padding-top: 14px; border-top: 1px solid rgba(16,30,48,.1);
    font-size: 11.5px; font-weight: 500; color: #52667d; letter-spacing: .04em; }
  html body #tut-card .foot img { height: 28px; width: 28px; }
  html body #tut-band { background: #fff; border-top: 1px solid rgba(16,30,48,.1); color: #101e30; }
  html body #tut-band .bar i { background: rgba(16,30,48,.1); }
  html body #tut-band .bar b { background: #194f91; }
  html body #tut-band .meta { color: #52667d; }
  html body #tut-band .meta .lbl { color: #101e30; }
  html body #tut-band p { font-size: 17px; letter-spacing: -.005em; text-wrap: pretty; }
  html body #tut-spot { border-radius: 16px;
    box-shadow: 0 0 0 2px #194f91, 0 0 0 200vmax rgba(16,30,48,.5); }
  html body #tut-dot { background: rgba(16,30,48,.28); border-color: #fff; }
  html body .tut-ring { border-color: #194f91; }
`)

/**
 * Portada con contenido propio (marca, lista, ficha). Si ya hay una en
 * pantalla, la reemplaza sobre el mismo panel. `instant`: sin animación.
 */
export async function cover(page, html, hold, options) {
  await page.evaluate(([markup, o]) => window.__tut.cover(markup, o), [html, options])
  if (hold) await pause(page, hold)
}

/** Pie de las portadas: el nombre a la izquierda, el logo de PLU a la derecha. */
export const brandFoot = (label, logo = PLU_LOGO) =>
  `<div class="foot"><span>${label}</span><img src="${logo}" alt=""></div>`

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
      document.fonts.load('700 40px Poppins'),
      document.fonts.load('600 18px Poppins'),
      document.fonts.load('500 15px Poppins'),
      document.fonts.load('400 16px Poppins'),
    ]),
  )
}
