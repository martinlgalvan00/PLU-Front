/**
 * emailTemplates.js — PLU ARG
 *
 * Fallback HTML propio para cuando un tipo del catálogo todavía no tiene
 * cargado su template en el dashboard de Brevo. Antes, sin template ID el
 * email quedaba en `skipped` y no salía nunca: el atleta no recibía el link de
 * recuperación de contraseña ni el comprobante. Ahora sale igual, con la
 * identidad institucional, y el día que se carga el template en Brevo ese pasa
 * a tener prioridad automáticamente (ver `emailDispatcher.js`).
 *
 * Restricciones de email, distintas a las del sitio:
 *
 * - Layout con tablas y estilos inline. Gmail elimina `<style>` en varios
 *   clientes y Outlook/Word no soporta flex ni grid. El `<style>` del head
 *   sólo suma mejoras progresivas (mobile y modo oscuro): sin él, el mail se
 *   tiene que ver bien igual.
 * - Hex literales, no `var(--token)`: los clientes de correo no resuelven
 *   custom properties. Los valores salen de `src/styles/tokens/palette.css`
 *   (dirección "Argentine Strength") y se sincronizan a mano si la paleta cambia.
 * - Banda de marca grafito (el fondo del emblema) con el logo, la categoría en
 *   celeste y el titular condensado en mayúscula; cuerpo blanco. El fondo claro aguanta
 *   reenvíos y citas, y la banda oscura no depende de que el cliente respete
 *   el tema.
 * - Acción = azul nacional sólido, con botón VML para Outlook. El dorado queda
 *   como distinción (afiliación/credencial) y el rojo sólo para error real.
 * - Sin gradientes, sin sombras, sin emoji: la jerarquía la dan la tipografía,
 *   la proporción y las reglas finas.
 * - Modo oscuro: `color-scheme: light dark` + clases `em-*` que el `<style>`
 *   repinta con `prefers-color-scheme`. Los clientes que invierten por su cuenta
 *   (Gmail app, Outlook.com) parten de colores con contraste AA en claro.
 * - Logo: emblema circular croppeado (`/brand/plu-argentina-email.png`), servido
 *   siempre desde el dominio de producción (`EMAIL_PUBLIC_ASSET_BASE_URL`), nunca
 *   desde `APP_URL`: un preview de Vercel no es una URL estable para un cliente
 *   de correo, y Gmail/Outlook suelen bloquear imágenes `data:`.
 *
 * Previews abribles: `npm run email:previews` → `docs/email-previews/`.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getEmailDefinition } from './emailCatalog.js'

// Paleta — espejo de src/styles/tokens/palette.css ("Argentine Strength")
/**
 * Grafito de la banda de marca. No es un token de la paleta: es el fondo
 * opaco del PNG del emblema (`plu-argentina-email.png`, RGB sin alfa). Igualar
 * la banda a ese color hace que el emblema no muestre su cuadrado en ningún
 * cliente, incluido Outlook, que ignora `border-radius` en imágenes. Si el PNG
 * cambia de fondo, este valor cambia con él.
 */
const GRAPHITE = '#1a1c22'
/** --plu-carbon: cuerpo de la tarjeta en modo oscuro. */
const CARBON = '#0c1118'
/** --plu-obsidian / --plu-cool-750 / --plu-ink-800: superficies del modo oscuro. */
const OBSIDIAN = '#05070a'
const COOL_750 = '#111926'
const INK_800 = '#1c2b3e'
/** --plu-ink-900 (midnight): datos y titulares sobre blanco. */
const INK_900 = '#101e30'
/** --plu-ink-700: cuerpo de texto. 10:1 sobre blanco. */
const INK_700 = '#2c3d52'
/** --plu-steel: texto secundario. 5,9:1 sobre blanco, AA para 14px. */
const INK_500 = '#52667d'
/** --plu-titanium: secundario sobre fondos oscuros. */
const TITANIUM = '#a8b7c8'
/** --plu-national-blue: acción en claro (botón y links). 8:1 con blanco. */
const NATIONAL_BLUE = '#194f91'
/** --plu-argentina-sky: acento de marca. Sólo sobre oscuro o como regla. */
const ARGENTINA_SKY = '#75bfea'
/** --plu-gold-500: distinción (afiliación/credencial), nunca CTA. */
const GOLD_500 = '#f2b705'
/** --plu-red-500: sólo estados de error reales. */
const RED_500 = '#e10600'
/** --plu-paper-100 / --plu-ice-white / --plu-blue-50: lienzo, pie y paneles. */
const PAPER_100 = '#eaf3fb'
const ICE_WHITE = '#f5faff'
const BLUE_50 = '#f2f9ff'
const WHITE = '#ffffff'
/** --plu-platinum: reglas finas de fichas y separadores. */
const BORDER_NEUTRAL = '#dce7f0'

const FONT_STACK = "'Poppins',Helvetica,Arial,sans-serif"

/**
 * Titulares: Barlow Condensed en la web. En mail no se puede garantizar la
 * fuente (Gmail no carga web fonts), así que el fallback es Arial Narrow, que
 * traen Windows y macOS, y después Arial. En mayúscula y con poco tracking
 * cualquiera de las tres mantiene el carácter de cartel deportivo.
 */
const HEADLINE_STACK = "'Barlow Condensed','Arial Narrow',Arial,sans-serif"

/** Categoría del catálogo → rótulo de la banda de marca. */
const EYEBROW_BY_CATEGORY = {
  account: 'Cuenta y acceso',
  membership: 'Afiliación',
  billing: 'Pagos',
  event: 'Competencias',
  ops: 'Operaciones',
}

/**
 * Monoespaciada para credenciales. No es decorativo: en Poppins la `l`
 * minúscula, la `I` mayúscula y el `1` son casi idénticas, y una contraseña
 * temporal se transcribe a mano. `SFMono`/`Consolas` cubren macOS y Windows,
 * que es de donde se leen estos mails.
 */
const MONO_STACK = "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace"

/** Ruta pública del emblema circular PLU Argentina (header negro). */
export const EMAIL_LOGO_PATH = '/brand/plu-argentina-email.png'
export const EMAIL_PUBLIC_ASSET_BASE_URL = 'https://www.powerliftingunited.ar'

const EMAIL_LOGO_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'public',
  'brand',
  'plu-argentina-email.png',
)

/** Cache del data URI: el PNG es chico (~47 KB) y se reusa en cada render. */
let embeddedLogoDataUri = null

/** Escapa texto para interpolar en el cuerpo del HTML. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Sanea una URL antes de meterla en un `href`. Los links salen de datos de
 * negocio, pero un `javascript:` o `data:` filtrado desde un param sería un
 * vector de phishing con nuestro dominio de remitente.
 */
export function safeUrl(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return escapeHtml(parsed.toString())
  } catch {
    return ''
  }
}

/**
 * Embebe el PNG del logo como data URI. Los clientes de correo no pueden
 * pedir imágenes a localhost; sin esto el header muestra el ícono roto.
 */
export function loadEmbeddedEmailLogo() {
  if (embeddedLogoDataUri !== null) return embeddedLogoDataUri
  try {
    const bytes = readFileSync(EMAIL_LOGO_FILE)
    embeddedLogoDataUri = `data:image/png;base64,${bytes.toString('base64')}`
  } catch {
    embeddedLogoDataUri = ''
  }
  return embeddedLogoDataUri
}

/** Solo tests: limpia la cache del data URI. */
export function resetEmbeddedEmailLogoCache() {
  embeddedLogoDataUri = null
}

/**
 * Arma la URL del logo para el `<img>`.
 * Acepta http(s), rutas relativas (previews locales) o data:image como override
 * explícito (`logoUrl`); sin override, siempre usa el asset HTTPS de producción
 * — nunca `appUrl`, que en preview/dev no es una URL estable para un cliente
 * de correo.
 */
export function buildEmailLogoUrl(appUrl, logoUrl) {
  const override = String(logoUrl ?? '').trim()
  if (override) {
    if (override.startsWith('data:image/')) return override
    if (override.startsWith('/') || override.startsWith('./') || override.startsWith('../')) {
      return escapeHtml(override)
    }
    return safeUrl(override)
  }

  return safeUrl(new URL(EMAIL_LOGO_PATH, `${EMAIL_PUBLIC_ASSET_BASE_URL}/`).toString())
}

export function formatArs(amount) {
  const numeric = Number(amount)
  if (!Number.isFinite(numeric)) return String(amount ?? '')
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0,
  }).format(numeric)
}

export function formatDate(value, { withTime = false } = {}) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'long',
    ...(withTime ? { timeStyle: 'short' } : {}),
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(date)
}

// ---------------------------------------------------------------- fragmentos

function paragraph(html, { muted = false } = {}) {
  const color = muted ? INK_500 : INK_700
  const size = muted ? '14px' : '16px'
  const className = muted ? 'em-muted' : 'em-text'
  return `<p class="${className}" style="margin:0 0 20px;font-family:${FONT_STACK};font-size:${size};line-height:1.65;color:${color};">${html}</p>`
}

/**
 * Subtítulo de sección, para mails que reúnen varias piezas (comprobante +
 * afiliación + inscripción + entradas). Mismo lenguaje que el titular, a escala.
 */
function sectionHeading(text) {
  return `<h2 class="em-head em-h2" style="margin:36px 0 14px;font-family:${HEADLINE_STACK};font-size:21px;font-weight:700;line-height:1.2;letter-spacing:0.06em;text-transform:uppercase;color:${INK_900};">${escapeHtml(text)}</h2>`
}

/**
 * CTA principal: azul nacional sólido, texto blanco (8:1). Bulletproof: Outlook
 * de escritorio dibuja el `v:roundrect` (no respeta padding en `<a>`); el resto
 * de los clientes ve el `<a>` con padding. El ancho del VML se estima por el
 * largo del rótulo porque VML no se adapta al contenido.
 */
function button(url, label) {
  const href = safeUrl(url)
  if (!href) return ''
  const text = escapeHtml(label)
  const vmlWidth = Math.max(220, String(label ?? '').length * 11 + 64)
  return `
    <table role="presentation" class="em-btn-wrap" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 16px;">
      <tr>
        <td class="em-btn" align="center" bgcolor="${NATIONAL_BLUE}" style="background-color:${NATIONAL_BLUE};border-radius:4px;">
          <!--[if mso]>
          <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:52px;v-text-anchor:middle;width:${vmlWidth}px;" arcsize="8%" stroke="f" fillcolor="${NATIONAL_BLUE}">
            <w:anchorlock/>
            <center style="color:${WHITE};font-family:Arial,sans-serif;font-size:15px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;">${text}</center>
          </v:roundrect>
          <![endif]-->
          <!--[if !mso]><!-- -->
          <a class="em-btn-link" href="${href}" target="_blank" style="display:inline-block;padding:17px 32px;font-family:${HEADLINE_STACK};font-size:18px;font-weight:700;line-height:18px;letter-spacing:0.08em;text-transform:uppercase;color:${WHITE};text-decoration:none;border-radius:4px;">${text}</a>
          <!--<![endif]-->
        </td>
      </tr>
    </table>`
}

/** Link de respaldo debajo del botón: la URL completa, clickeable y copiable. */
function fallbackLink(url) {
  const href = safeUrl(url)
  if (!href) return ''
  return `<p class="em-muted" style="margin:0 0 28px;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:${INK_500};">¿El botón no abre? Copiá este enlace en el navegador:<br><a class="em-link" href="${href}" target="_blank" style="color:${NATIONAL_BLUE};text-decoration:underline;word-break:break-all;">${href}</a></p>`
}

/**
 * Ficha de datos: regla superior de 2px (tinta, o el acento del estado) y
 * filas con reglas finas, sin caja rellena. En mobile el rótulo pasa arriba
 * del valor para que montos y códigos largos no se partan.
 */
function dataPanel(rows, { accent = null } = {}) {
  const filtered = rows.filter(([, value]) => value !== undefined && value !== null && value !== '')
  if (!filtered.length) return ''
  const body = filtered
    .map(
      ([label, value]) => `
        <tr>
          <td class="em-dl em-rule em-muted" width="40%" style="padding:13px 16px 13px 0;border-bottom:1px solid ${BORDER_NEUTRAL};font-family:${FONT_STACK};font-size:11px;font-weight:600;line-height:22px;letter-spacing:0.12em;text-transform:uppercase;color:${INK_500};vertical-align:top;">${escapeHtml(label)}</td>
          <td class="em-dv em-rule em-head" style="padding:13px 0;border-bottom:1px solid ${BORDER_NEUTRAL};font-family:${FONT_STACK};font-size:15px;font-weight:600;line-height:22px;color:${INK_900};text-align:right;vertical-align:top;">${escapeHtml(value)}</td>
        </tr>`,
    )
    .join('')
  // El acento (dorado = distinción, rojo = error) reemplaza a la regla de tinta.
  const ruleColor = accent || INK_900
  const ruleClass = accent ? '' : ' class="em-rule-strong"'
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 28px;">
      <tr><td colspan="2" height="2"${ruleClass} style="height:2px;background-color:${ruleColor};font-size:0;line-height:0;">&nbsp;</td></tr>
      ${body}
    </table>`
}

/**
 * Panel de credencial: el dato que el destinatario tiene que copiar.
 *
 * Se separa de `dataPanel` porque ahí la contraseña quedaba como una fila más
 * entre "Usuario" y "Rol", con el mismo peso que datos que sólo se leen. Acá
 * la jerarquía la dan el tamaño, la monoespaciada y el aire; el filo azul
 * nacional lo marca como "esto se usa", sin competir con el botón.
 */
function credentialPanel({ label, value, meta = null, notes = [], caption = '' }) {
  if (!value) return ''
  // El usuario va adentro del mismo panel y no en una ficha aparte: son el par
  // que se copia junto, y separarlos dejaba una fila de datos suelta.
  const metaRow = meta?.value
    ? `
          <p class="em-text" style="margin:0 0 16px;font-family:${FONT_STACK};font-size:14px;line-height:1.5;color:${INK_700};">
            <span class="em-muted" style="color:${INK_500};">${escapeHtml(meta.label)}:</span> <strong class="em-head" style="color:${INK_900};">${escapeHtml(meta.value)}</strong>
          </p>`
    : ''

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 28px;">
      <tr>
        <td class="em-panel" style="background-color:${BLUE_50};border:1px solid ${BORDER_NEUTRAL};border-left:3px solid ${NATIONAL_BLUE};padding:20px 24px;">
          ${metaRow}
          <p class="em-muted" style="margin:0 0 8px;font-family:${FONT_STACK};font-size:11px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:${INK_500};">${escapeHtml(label)}</p>
          <p class="em-head" style="margin:0;font-family:${MONO_STACK};font-size:26px;font-weight:700;letter-spacing:0.08em;line-height:1.3;color:${INK_900};word-break:break-all;">${escapeHtml(value)}</p>
          ${(Array.isArray(notes) ? notes : [])
            .filter(Boolean)
            .map(
              (note) =>
                `<p class="em-text" style="margin:12px 0 0;font-family:${FONT_STACK};font-size:14px;line-height:1.5;color:${INK_700};">${escapeHtml(note)}</p>`,
            )
            .join('')}
          ${caption ? `<p class="em-muted" style="margin:12px 0 0;font-family:${FONT_STACK};font-size:13px;line-height:1.55;color:${INK_500};">${caption}</p>` : ''}
        </td>
      </tr>
    </table>`
}

/**
 * Bloque de instrucciones con rótulo: lo que el destinatario tiene que hacer
 * (cómo pagar, cómo retirar). Va en tinta y no en gris porque es operativo.
 * `html` ya tiene que venir escapado.
 */
function calloutPanel(label, html) {
  if (!html) return ''
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 28px;">
      <tr>
        <td class="em-panel" style="background-color:${BLUE_50};border:1px solid ${BORDER_NEUTRAL};border-left:3px solid ${NATIONAL_BLUE};padding:18px 24px;">
          <p class="em-muted" style="margin:0 0 6px;font-family:${FONT_STACK};font-size:11px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:${INK_500};">${escapeHtml(label)}</p>
          <p class="em-text" style="margin:0;font-family:${FONT_STACK};font-size:15px;line-height:1.6;color:${INK_700};">${html}</p>
        </td>
      </tr>
    </table>`
}

/**
 * Una ficha por credencial de la compra. El código de puerta es lo que se
 * canta si el PNG no escanea; el token del QR no entra acá.
 */
function ticketPassBlocks(passes) {
  if (!Array.isArray(passes) || passes.length === 0) return ''
  const whoOf = (pass) => [pass?.name, pass?.type].filter(Boolean).join(' · ')
  const withCode = passes
    .filter((pass) => pass?.gateCode)
    .map((pass) => {
      const who = whoOf(pass)
      return credentialPanel({
        label: 'Código de puerta',
        value: pass.gateCode,
        meta: who ? { label: 'Entrada', value: who } : null,
        // «La entrada dice qué vale»: qué días y, en un par, que es el mismo día.
        notes: pass.validity,
        caption:
          'Este ingreso es el PNG adjunto con este nombre. Si en la puerta no pueden escanearlo, decí este código.',
      })
    })
  // Las que todavía no tienen código (sin habilitar) van juntas en una ficha.
  const withoutCode = passes
    .filter((pass) => !pass?.gateCode)
    .map(whoOf)
    .filter(Boolean)
    .map((who) => ['Entrada', who])
  return withCode.join('') + dataPanel(withoutCode)
}

/** Aviso acotado (vencimientos, "si no fuiste vos"): filo celeste, sin caja. */
function noticePanel(html) {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;">
      <tr>
        <td class="em-muted" style="padding:2px 0 2px 16px;border-left:2px solid ${ARGENTINA_SKY};font-family:${FONT_STACK};font-size:14px;line-height:1.6;color:${INK_500};">${html}</td>
      </tr>
    </table>`
}

/**
 * Banda de marca: emblema + wordmark, rótulo de categoría en celeste y el
 * titular del mail condensado en mayúscula. Es lo primero que se lee, y
 * sobre carbón no depende de que el cliente respete el tema.
 */
function brandBand({ logoHref, eyebrow, title }) {
  const logoCell = logoHref
    ? `<img src="${logoHref}" alt="PLU Argentina" width="44" height="44" style="display:block;width:44px;height:44px;border:0;outline:none;text-decoration:none;">`
    : `<span style="display:inline-block;width:44px;height:44px;line-height:44px;text-align:center;font-family:${FONT_STACK};font-size:12px;font-weight:700;letter-spacing:0.08em;color:${WHITE};">PLU</span>`
  const eyebrowRow = eyebrow
    ? `<p style="margin:40px 0 12px;font-family:${FONT_STACK};font-size:12px;font-weight:600;line-height:1.4;letter-spacing:0.16em;text-transform:uppercase;color:${ARGENTINA_SKY};">${escapeHtml(eyebrow)}</p>`
    : ''

  return `
      <tr><td class="em-band em-pad" bgcolor="${GRAPHITE}" style="background-color:${GRAPHITE};padding:28px 40px 36px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td valign="middle" width="44" style="vertical-align:middle;padding:0 14px 0 0;">
              ${logoCell}
            </td>
            <td valign="middle" style="vertical-align:middle;">
              <span style="font-family:${FONT_STACK};font-size:12px;font-weight:600;color:${WHITE};letter-spacing:0.18em;text-transform:uppercase;">PLU Argentina</span>
            </td>
          </tr>
        </table>
        ${eyebrowRow}
        <h1 class="em-h1" style="margin:${eyebrow ? '0' : '36px 0 0'};font-family:${HEADLINE_STACK};font-size:42px;font-weight:700;line-height:1.04;letter-spacing:0.01em;text-transform:uppercase;color:${WHITE};">${escapeHtml(title)}</h1>
      </td></tr>
      <tr><td height="3" bgcolor="${ARGENTINA_SKY}" style="height:3px;background-color:${ARGENTINA_SKY};font-size:0;line-height:0;">&nbsp;</td></tr>`
}

/** Relleno del preheader: corta la vista previa antes de que asome el cuerpo. */
const PREHEADER_FILLER = '&#847;&zwnj;&nbsp;'.repeat(40)

/**
 * Mejoras progresivas. Lo crítico está inline; esto sólo reacomoda en mobile
 * y repinta superficies cuando el cliente pide modo oscuro (Apple Mail, iOS,
 * Outlook para Mac). El bloque `mso` evita que Outlook caiga a Times.
 */
const HEAD_STYLES = `
<style type="text/css">
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin:0 !important; padding:0 !important; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table, td { border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt; }
  img { -ms-interpolation-mode:bicubic; }
  a[x-apple-data-detectors] { color:inherit !important; text-decoration:none !important; }
  @media only screen and (max-width:480px) {
    .em-canvas-pad { padding:0 !important; }
    .em-card { border-radius:0 !important; }
    .em-pad { padding-left:24px !important; padding-right:24px !important; }
    .em-h1 { font-size:34px !important; line-height:1.06 !important; }
    .em-dl, .em-dv { display:block !important; width:auto !important; text-align:left !important; }
    .em-dl { border-bottom:0 !important; padding:14px 0 0 !important; }
    .em-dv { padding:0 0 14px !important; }
    .em-btn-wrap { width:100% !important; }
    .em-btn-link { display:block !important; padding-left:16px !important; padding-right:16px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .em-canvas { background-color:${OBSIDIAN} !important; }
    .em-card, .em-body { background-color:${CARBON} !important; }
    .em-text { color:${BORDER_NEUTRAL} !important; }
    .em-head { color:${WHITE} !important; }
    .em-muted { color:${TITANIUM} !important; }
    .em-rule { border-color:${INK_800} !important; }
    .em-rule-strong { background-color:${TITANIUM} !important; }
    .em-panel { background-color:${COOL_750} !important; border-color:${INK_800} !important; border-left-color:${ARGENTINA_SKY} !important; }
    .em-link { color:${ARGENTINA_SKY} !important; }
    .em-btn { background-color:${ARGENTINA_SKY} !important; }
    .em-btn-link { color:${OBSIDIAN} !important; }
    .em-foot { background-color:${COOL_750} !important; border-color:${INK_800} !important; }
  }
</style>
<!--[if mso]>
<noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript>
<style type="text/css">
  body, table, td, p, a, span, strong { font-family:Arial, sans-serif !important; }
  .em-h1, .em-h2, .em-btn-link { font-family:'Arial Narrow', Arial, sans-serif !important; }
</style>
<![endif]-->`

/**
 * Cascarón institucional. `preheader` es el texto de vista previa de la
 * bandeja: si no se define, el cliente muestra el primer texto que encuentra.
 * `eyebrow` es el rótulo de categoría de la banda; lo completa `renderEmail`.
 */
function layout({ title, preheader, body, footerNote = '', logoUrl = '', eyebrow = '' }) {
  const logoHref = logoUrl || ''
  const siteHref = safeUrl(EMAIL_PUBLIC_ASSET_BASE_URL)
  return `<!doctype html>
<html lang="es-AR" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(title)}</title>
<!--[if !mso]><!-->
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Poppins:wght@400;500;600&display=swap" rel="stylesheet">
<!--<![endif]-->${HEAD_STYLES}
</head>
<body class="em-canvas" style="margin:0;padding:0;background-color:${PAPER_100};color:${INK_900};font-family:${FONT_STACK};">
<div role="article" aria-roledescription="email" aria-label="${escapeHtml(title)}" lang="es-AR" class="em-canvas" style="background-color:${PAPER_100};">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader ?? title)}</div>
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${PREHEADER_FILLER}</div>
<table role="presentation" class="em-canvas" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER_100}" style="background-color:${PAPER_100};">
  <tr><td class="em-canvas-pad" align="center" style="padding:40px 16px;">
    <!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
    <table role="presentation" class="em-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:${WHITE};border-radius:6px;overflow:hidden;">

      ${brandBand({ logoHref, eyebrow, title })}

      <tr><td class="em-body em-pad" style="padding:40px 40px 12px;background-color:${WHITE};font-family:${FONT_STACK};">
        ${body}
      </td></tr>

      <tr><td class="em-foot em-pad" style="padding:28px 40px 32px;background-color:${ICE_WHITE};border-top:1px solid ${BORDER_NEUTRAL};">
        <p class="em-head" style="margin:0 0 6px;font-family:${FONT_STACK};font-size:11px;font-weight:600;line-height:1.5;letter-spacing:0.16em;text-transform:uppercase;color:${INK_900};">Powerlifting United Argentina</p>
        ${siteHref ? `<p style="margin:0;font-family:${FONT_STACK};font-size:12px;line-height:1.5;"><a class="em-link" href="${siteHref}" target="_blank" style="color:${NATIONAL_BLUE};text-decoration:none;">powerliftingunited.ar</a></p>` : ''}
        ${footerNote ? `<p class="em-muted" style="margin:14px 0 0;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:${INK_500};">${footerNote}</p>` : ''}
      </td></tr>

    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
</table>
</div>
</body>
</html>`
}

/** Versión texto plano. Mejora entregabilidad y cubre clientes sin HTML. */
function toPlainText(html) {
  return (
    html
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<head[\s\S]*?<\/head>/gi, '')
      // Comentarios condicionales de Outlook: el VML repite el rótulo del botón.
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/&#847;|&zwnj;/g, '')
      .replace(/<br\s*\/?>/gi, '\n')
      // Rótulo y valor de una ficha quedan en la misma línea ("Importe $ 45.000").
      .replace(/<\/td>\s*/gi, ' ')
      .replace(/<\/(p|tr|h1|h2|div)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\n{3,}/g, '\n\n')
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
  )
}

const greeting = (name) => (name ? `Hola ${escapeHtml(name)},` : 'Hola,')

// ------------------------------------------------------------- cuerpos

/** Recordatorios de la remera: el primer aviso usa el título general. */
const SHIRT_REMINDER_TITLES = {
  2: 'Todavía no elegiste tu talle',
  3: 'Último aviso para elegir tu talle',
}

const BODIES = {
  welcome: (p) => ({
    title: 'Tu cuenta está lista',
    preheader: 'Ya podés entrar a tu cuenta de PLU Argentina.',
    body: [
      paragraph(
        `${greeting(p.name)} te damos la bienvenida a PLU Argentina. Tu cuenta ya está creada y lista para usar.`,
      ),
      button(p.accountUrl, 'Entrar a mi cuenta'),
      fallbackLink(p.accountUrl),
      noticePanel('La afiliación es un trámite aparte: crear la cuenta no te afilia.'),
    ].join(''),
  }),

  email_verification: (p) => ({
    title: 'Confirmá tu correo',
    preheader: 'Un paso más: confirmá tu correo para afiliarte e inscribirte a torneos.',
    body: [
      paragraph(
        `${greeting(p.name)} te damos la bienvenida a PLU Argentina. Tu cuenta ya está creada: confirmá tu correo y vas a poder afiliarte e inscribirte a torneos.`,
      ),
      button(p.verificationUrl, 'Confirmar correo'),
      fallbackLink(p.verificationUrl),
      credentialPanel({
        label: 'Código de verificación',
        value: p.verificationCode,
        caption: 'Si el botón no abre, ingresá este código en Mi cuenta.',
      }),
      paragraph('Si no creaste esta cuenta, ignorá este correo.', { muted: true }),
    ].join(''),
  }),

  password_reset: (p) => ({
    title: 'Restablecé tu contraseña',
    preheader: `Elegí una contraseña nueva. El enlace vence en ${p.expiresInMinutes ?? 30} minutos.`,
    body: [
      paragraph(
        `${greeting(p.name)} recibimos tu pedido para restablecer la contraseña. Elegí una nueva desde este botón:`,
      ),
      button(p.resetUrl, 'Elegir nueva contraseña'),
      fallbackLink(p.resetUrl),
      noticePanel(
        `El enlace vence en ${escapeHtml(p.expiresInMinutes ?? 30)} minutos. Si no pediste este cambio, ignorá el correo: tu contraseña actual no cambia.`,
      ),
    ].join(''),
  }),

  login_code: (p) => ({
    title: 'Tu código para entrar',
    preheader: `Vence en ${p.expiresInMinutes ?? 10} minutos y sirve una sola vez.`,
    body: [
      paragraph(
        `${greeting(p.name)} pediste entrar a tu cuenta de PLU Argentina sin contraseña. Escribí este código en la pantalla de ingreso:`,
      ),
      credentialPanel({
        label: 'Código de ingreso',
        value: p.code,
        caption: `Vence en ${escapeHtml(p.expiresInMinutes ?? 10)} minutos y sirve una sola vez.`,
      }),
      noticePanel(
        'Si no lo pediste, ignorá este correo: nadie puede entrar sin este código y tu contraseña no cambia. No se lo pases a nadie: PLU nunca te lo va a pedir.',
      ),
    ].join(''),
  }),

  security_access: (p) => {
    const title = p.eventTitle
      ? `Bienvenido al sector de seguridad en ${p.eventTitle}`
      : 'Bienvenido al sector de seguridad'
    // Quien ya tiene cuenta de PLU (atleta con la casilla probada) entra con
    // SU mail y SU contraseña desde el link del evento: no hay clave nueva que
    // mandar, y decirlo evita que busque una en el mail.
    const accountBlock = p.accountPassword
      ? dataPanel([
          ['Evento', p.eventTitle],
          ['Usuario / Email', p.email],
          ['Contraseña', 'La misma de tu cuenta de PLU'],
          ['Rol', p.roleName],
        ])
      : ''
    const credentialBlock = accountBlock
      ? accountBlock
      : p.hasPassword && p.tempPassword
        ? credentialPanel({
            label: 'Contraseña temporal',
            value: p.tempPassword,
            meta: { label: 'Usuario / Email', value: p.email },
            caption: p.accessCode
              ? `También podés ingresar con el código de puerta: <strong>${escapeHtml(p.accessCode)}</strong>`
              : 'Usá este email y esta contraseña para iniciar sesión en tu puesto.',
          })
        : p.accessCode
          ? credentialPanel({
              label: 'Código de puerta',
              value: p.accessCode,
              meta: { label: 'Usuario / Email', value: p.email },
              caption: 'Ingresalo en el acceso del evento o entrá directo con el botón de abajo.',
            })
          : dataPanel([['Usuario / Email', p.email]])

    return {
      title,
      preheader: `Tu acceso temporal para ${p.eventTitle || 'el evento'}. Iniciá sesión con tus credenciales para empezar.`,
      body: [
        paragraph(
          `${greeting(p.name)} bienvenido al sector de seguridad${
            p.eventTitle ? ` en <strong>${escapeHtml(p.eventTitle)}</strong>` : ''
          }. ${
            p.accountPassword
              ? 'Entrás con el mismo mail y la misma contraseña con los que ingresás a tu cuenta de PLU: no hace falta una clave nueva.'
              : 'Ya tenés habilitado tu acceso temporal para empezar a operar.'
          }`,
        ),
        p.accountPassword && p.roleSummary ? paragraph(escapeHtml(p.roleSummary)) : '',
        // Con la cuenta de PLU, el evento va en la misma ficha que el acceso.
        accountBlock
          ? ''
          : dataPanel([
              ['Evento', p.eventTitle],
              ['Puesto asignado', p.zoneName],
              ['Vence (hora argentina)', formatDate(p.expiresAt, { withTime: true })],
            ]),
        credentialBlock,
        button(p.gateUrl, 'Ingresar al sector de seguridad'),
        fallbackLink(p.gateUrl),
        p.loginUrl && p.loginUrl !== p.gateUrl
          ? paragraph(
              `<a href="${escapeHtml(safeUrl(p.loginUrl))}">Ingresar con la contraseña o el código</a>`,
              { muted: true },
            )
          : '',
        p.accountPassword
          ? noticePanel(
              `Entrá siempre desde este link: tu contraseña de PLU abre el sector de seguridad solo desde la página de seguridad de ${
                p.eventTitle ? escapeHtml(p.eventTitle) : 'este evento'
              }. Si no la recordás, recuperala desde «Olvidé mi contraseña» al ingresar a tu cuenta.`,
            )
          : noticePanel(
              `Este acceso es temporal y exclusivo para ${
                p.eventTitle ? escapeHtml(p.eventTitle) : 'este evento'
              }: se desactiva automáticamente cuando finaliza.`,
            ),
      ].join(''),
    }
  },

  staff_invitation: (p) => ({
    title: 'Activá tu acceso al panel',
    preheader: `Elegí tu contraseña para entrar al panel${
      p.expiresInDays ? ` · el enlace vence en ${p.expiresInDays} días` : ''
    }.`,
    eyebrow: 'Panel',
    body: [
      paragraph(
        `${greeting(p.name)} te dimos de alta en el panel de PLU Argentina${
          p.roleName ? ` con el rol <strong>${escapeHtml(p.roleName)}</strong>` : ''
        }. Para entrar, elegí tu contraseña con este enlace personal:`,
      ),
      dataPanel([['Usuario', p.email], ...(p.roleName ? [['Rol', p.roleName]] : [])]),
      button(p.invitationUrl, 'Crear mi contraseña'),
      fallbackLink(p.invitationUrl),
      noticePanel(
        `El enlace es personal y se puede usar una sola vez${
          p.expiresInDays ? `; vence en ${escapeHtml(p.expiresInDays)} días` : ''
        }. Si no esperabas esta invitación, ignorá el correo.`,
      ),
    ].join(''),
  }),

  staff_email_change: (p) => ({
    title: 'Confirmá tu nuevo email',
    preheader: 'Confirmá el cambio para empezar a usar esta dirección.',
    eyebrow: 'Panel',
    body: [
      paragraph(
        `${greeting(p.name)} pediste usar <strong>${escapeHtml(p.newEmail)}</strong> como email de tu cuenta del panel.`,
      ),
      button(p.verificationUrl, 'Confirmar el cambio'),
      fallbackLink(p.verificationUrl),
      noticePanel(
        'El enlace vence en 24 horas. Hasta que lo confirmes seguís entrando con tu email anterior. Si no pediste este cambio, ignorá el correo.',
      ),
    ].join(''),
  }),

  staff_email_changed: (p) => ({
    title: 'Se cambió el email de tu cuenta',
    preheader: 'Aviso de seguridad de tu cuenta del panel.',
    eyebrow: 'Panel',
    body: [
      paragraph(
        `${greeting(p.name)} el email de tu cuenta del panel pasó a ser <strong>${escapeHtml(p.newEmail)}</strong>. A partir de ahora tenés que entrar con esa dirección.`,
      ),
      noticePanel(
        'Si no pediste este cambio, escribinos ahora mismo respondiendo este correo: tu cuenta puede estar comprometida.',
      ),
    ].join(''),
  }),

  affiliation_started: (p) => ({
    title: 'Tu afiliación está en proceso',
    preheader: 'Registramos tu pago y estamos procesando tu afiliación.',
    body: [
      paragraph(
        `${greeting(p.name)} registramos tu pago y ya estamos procesando tu afiliación a PLU Argentina.`,
      ),
      dataPanel([
        ['Referencia', p.reference],
        ['Estado', 'En procesamiento'],
      ]),
      button(p.accountUrl, 'Ver mi cuenta'),
    ].join(''),
  }),

  affiliation_approved: (p) => ({
    title: 'Tu afiliación está activa',
    preheader: 'Ya podés competir en las fechas oficiales.',
    body: [
      paragraph(
        `${greeting(p.name)} tu afiliación a PLU Argentina está activa. Ya podés competir en las fechas oficiales.`,
      ),
      dataPanel(
        [
          ['Número de socio', p.memberCode],
          ['Vigencia hasta', formatDate(p.expirationDate)],
        ],
        { accent: GOLD_500 },
      ),
      paragraph('En tu perfil ya está tu credencial, con el código QR asociado a tu afiliación.'),
      button(p.accountUrl, 'Ver mi credencial'),
    ].join(''),
  }),

  affiliation_cancelled: (p) => ({
    title: p.status === 'reembolsada' ? 'Afiliación reintegrada' : 'Afiliación cancelada',
    preheader: 'Hubo un cambio en el estado de tu afiliación.',
    body: [
      paragraph(`${greeting(p.name)} te avisamos que cambió el estado de tu afiliación.`),
      dataPanel([
        ['Número de socio', p.memberCode],
        ['Estado', p.status === 'reembolsada' ? 'Reintegrada' : 'Cancelada'],
      ]),
      p.accountUrl ? button(p.accountUrl, 'Ver mi cuenta') : '',
      paragraph('Si no reconocés este cambio, respondé este correo y lo revisamos.', {
        muted: true,
      }),
    ].join(''),
  }),

  membership_renewal: (p) => {
    const expiresToday = p.notificationKey === 'expires_in_0'
    return {
      title: expiresToday ? 'Tu afiliación vence hoy' : 'Tu afiliación está por vencer',
      preheader: expiresToday
        ? 'Renovala para mantener activa tu credencial.'
        : `Vence el ${formatDate(p.expirationDate)}. Renovala para mantener activa tu credencial.`,
      body: [
        paragraph(
          `${greeting(p.name)} ${
            expiresToday ? 'tu afiliación vence hoy.' : 'tu afiliación vence pronto.'
          } Renovala para mantener activa tu credencial.`,
        ),
        dataPanel(
          [
            ['Número de socio', p.memberCode],
            ['Vence el', formatDate(p.expirationDate)],
          ],
          { accent: GOLD_500 },
        ),
        button(p.renewalUrl, 'Renovar mi afiliación'),
        fallbackLink(p.renewalUrl),
      ].join(''),
      footerNote: 'Recibís este aviso porque tenés una afiliación activa.',
    }
  },

  membership_shirt_size: (p) => ({
    title: SHIRT_REMINDER_TITLES[p.stage] ?? 'Elegí el talle de tu remera',
    preheader: `Tu afiliación ${p.season} incluye una remera sin cargo.`,
    body: [
      paragraph(
        `${greeting(p.name)} ${
          p.stage > 1
            ? `todavía no elegiste el talle de la remera sin cargo que incluye tu afiliación ${p.season}. Completalo desde tu cuenta para poder recibirla.`
            : `tu afiliación ${p.season} incluye una remera sin cargo. Elegí tu talle desde tu cuenta.`
        }`,
      ),
      button(p.shirtUrl, 'Elegir mi talle'),
      paragraph('Podés cambiarlo hasta que te la entreguen.', { muted: true }),
      fallbackLink(p.shirtUrl),
    ].join(''),
    footerNote: 'Recibís este aviso porque tenés una afiliación activa.',
  }),

  payment_approved: (p) => ({
    title: 'Pago acreditado',
    preheader: `Acreditamos tu pago de ${formatArs(p.amount)}.`,
    body: [
      paragraph(`${greeting(p.name)} tu pago ya está acreditado. Este es el detalle:`),
      dataPanel([
        ['Concepto', p.concept],
        ['Importe', formatArs(p.amount)],
        ['Referencia', p.reference],
      ]),
    ].join(''),
  }),

  payment_receipt: (p) => ({
    title: 'Comprobante de pago',
    preheader: `Comprobante ${p.reference} · ${formatArs(p.amount)}.`,
    body: [
      paragraph(`${greeting(p.name)} acá tenés el comprobante de tu pago.`),
      dataPanel([
        ['Comprobante', p.reference],
        ['Concepto', p.concept],
        ['Importe', formatArs(p.amount)],
        ['Fecha', formatDate(p.paidAt)],
        ['Medio', p.paymentMethod],
      ]),
      p.receiptUrl ? button(p.receiptUrl, 'Descargar comprobante') : '',
      p.receiptUrl ? fallbackLink(p.receiptUrl) : '',
      paragraph('Este comprobante no es una factura electrónica AFIP.', { muted: true }),
    ].join(''),
  }),

  payment_confirmation: (p) => {
    const membershipSection = p.includesMembership
      ? [
          sectionHeading('Afiliación'),
          ...(p.memberCode
            ? [
                paragraph(
                  p.isFirstMembership
                    ? 'Te damos la bienvenida a PLU Argentina: tu afiliación ya está activa.'
                    : 'Tu afiliación ya está activa.',
                ),
                dataPanel(
                  [
                    ['Número de socio', p.memberCode],
                    ['Vigencia hasta', formatDate(p.expirationDate)],
                  ],
                  { accent: GOLD_500 },
                ),
                paragraph('Tu credencial con su código QR ya está en tu perfil.', { muted: true }),
                button(p.accountUrl, 'Ver mi credencial'),
              ]
            : [
                paragraph(
                  'El pago quedó acreditado y estamos terminando de activar tu afiliación.',
                ),
                p.accountUrl ? button(p.accountUrl, 'Ver estado') : '',
              ]),
        ].join('')
      : ''

    const registrationSection = p.includesRegistration
      ? [
          sectionHeading('Inscripción'),
          paragraph(
            p.registrationUnderReview
              ? 'El pago quedó acreditado, pero tu inscripción sigue en revisión por la organización: todavía no habilita el ingreso.'
              : 'Tu inscripción quedó confirmada. Para entrar usás el QR de tu credencial, el mismo de tu perfil.',
          ),
          dataPanel([
            ['Evento', p.eventTitle],
            ['Fecha', formatDate(p.eventDate)],
            ['Sede', p.venue],
            ['División', p.division],
            ['Categoría', p.category],
          ]),
          !p.includesMembership && p.accountUrl ? button(p.accountUrl, 'Ver mi credencial') : '',
          !p.includesMembership && p.accountUrl ? fallbackLink(p.accountUrl) : '',
        ].join('')
      : ''

    const ticketSection = p.includesTicket
      ? [
          sectionHeading('Entradas'),
          paragraph('Tus entradas ya están emitidas.'),
          dataPanel([
            ['Evento', p.eventTitle],
            ['Cantidad', p.ticketQuantity],
          ]),
          p.ticketUrl ? button(p.ticketUrl, 'Ver mis entradas') : '',
          p.ticketUrl ? fallbackLink(p.ticketUrl) : '',
          paragraph('El enlace abre tu QR. Si te lo pide, ingresá el mail con el que compraste.', {
            muted: true,
          }),
        ].join('')
      : ''

    return {
      title: 'Pago confirmado',
      preheader: `Acreditamos tu pago de ${formatArs(p.amount)}. Adentro, el comprobante y todo lo que incluye.`,
      body: [
        paragraph(
          `${greeting(p.name)} confirmamos tu pago. En este correo tenés el comprobante y el detalle de todo lo que incluye.`,
        ),
        dataPanel([
          ['Comprobante', p.reference],
          ['Concepto', p.concept],
          ['Importe', formatArs(p.amount)],
          ['Fecha', formatDate(p.paidAt)],
          ['Medio', p.paymentMethod],
        ]),
        membershipSection,
        registrationSection,
        ticketSection,
        paragraph('Este comprobante no es una factura electrónica AFIP.', { muted: true }),
      ].join(''),
    }
  },

  payment_refunded: (p) => ({
    title: 'Pago reintegrado',
    preheader: `Registramos el reintegro de ${formatArs(p.amount)}.`,
    body: [
      paragraph(`${greeting(p.name)} registramos el reintegro de tu pago.`),
      dataPanel([
        ['Concepto', p.concept],
        ['Importe', formatArs(p.amount)],
        ['Referencia', p.reference],
      ]),
      p.memberCode
        ? [
            paragraph('La afiliación asociada a este pago también cambió de estado.'),
            dataPanel([
              ['Número de socio', p.memberCode],
              ['Estado', p.membershipStatus === 'reembolsada' ? 'Reintegrada' : 'Cancelada'],
            ]),
            p.accountUrl ? button(p.accountUrl, 'Ver mi cuenta') : '',
          ].join('')
        : '',
      paragraph('La acreditación final del reintegro puede demorar según el medio de pago.', {
        muted: true,
      }),
    ].join(''),
  }),

  payment_pending: (p) => ({
    title: 'Pago pendiente',
    preheader: 'Registramos tu pago, pero todavía no se acreditó.',
    body: [
      paragraph(`${greeting(p.name)} registramos tu pago, pero todavía no se acreditó.`),
      dataPanel([
        ['Concepto', p.concept],
        ['Importe', formatArs(p.amount)],
        ['Referencia', p.reference],
      ]),
      paragraph('Algunos medios de pago tardan hasta 48 h hábiles en acreditarse.', {
        muted: true,
      }),
      button(p.accountUrl, 'Ver estado del pago'),
    ].join(''),
  }),

  payment_order_reminder: (p) => ({
    title: 'Tu pago vence pronto',
    preheader: p.expiresAt
      ? `Tenés hasta el ${formatDate(p.expiresAt)} para completarlo.`
      : 'Completalo antes de que venza.',
    body: [
      paragraph(
        `${greeting(p.name)} todavía no completaste el pago de ${escapeHtml(p.concept)}.${
          p.expiresAt ? ` Tenés tiempo hasta el ${escapeHtml(formatDate(p.expiresAt))}.` : ''
        }`,
      ),
      dataPanel([
        ['Concepto', p.concept],
        ['Referencia', p.reference],
        ['Vence el', formatDate(p.expiresAt)],
      ]),
      button(p.accountUrl, 'Completar el pago'),
      fallbackLink(p.accountUrl),
    ].join(''),
  }),

  payment_order_expired: (p) => ({
    title: 'Tu orden de pago venció',
    preheader: 'No registramos el pago a tiempo y la orden quedó cancelada.',
    body: [
      paragraph(
        `${greeting(p.name)} tu orden de ${escapeHtml(p.concept)} venció sin que registráramos el pago, así que la cancelamos. Si todavía querés hacerlo, podés iniciar un pago nuevo.`,
      ),
      dataPanel(
        [
          ['Concepto', p.concept],
          ['Referencia', p.reference],
        ],
        { accent: RED_500 },
      ),
      button(p.accountUrl, 'Iniciar un nuevo pago'),
      fallbackLink(p.accountUrl),
    ].join(''),
  }),

  payment_rejected: (p) => ({
    title: 'Tu pago fue rechazado',
    preheader: 'No se te cobró nada. Podés volver a intentarlo.',
    body: [
      paragraph(
        `${greeting(p.name)} no pudimos procesar tu pago. No se te cobró nada y podés volver a intentarlo.`,
      ),
      dataPanel(
        [
          ['Concepto', p.concept],
          ['Importe', formatArs(p.amount)],
          ['Motivo', p.reason],
        ],
        { accent: RED_500 },
      ),
      button(p.retryUrl, 'Reintentar el pago'),
      fallbackLink(p.retryUrl),
    ].join(''),
  }),

  registration_confirmed: (p) => ({
    title: 'Inscripción confirmada',
    preheader: `Tu lugar en ${p.eventTitle} está confirmado.`,
    body: [
      paragraph(
        `${greeting(p.name)} tu inscripción${
          p.eventTitle ? ` a <strong>${escapeHtml(p.eventTitle)}</strong>` : ''
        } quedó confirmada.`,
      ),
      dataPanel([
        ['Evento', p.eventTitle],
        ['Fecha', formatDate(p.eventDate)],
        ['Sede', p.venue],
        ['División', p.division],
        ['Categoría', p.category],
      ]),
      credentialPanel({
        label: 'Número de socio',
        value: p.memberCode,
        caption: 'Si no pueden escanear el QR, decí este número: es la misma credencial.',
      }),
      paragraph(
        'El ingreso usa el QR de tu credencial, el mismo de tu perfil. No adjuntamos otro: ya lo tenés en tu cuenta.',
      ),
      button(p.accountUrl || p.eventUrl, p.accountUrl ? 'Ver mi credencial' : 'Ver evento'),
      fallbackLink(p.accountUrl || p.eventUrl),
    ].join(''),
  }),

  event_credential: (p) => ({
    title: 'Tu credencial está lista',
    preheader: `Ya podés ingresar a ${p.eventTitle} con tu QR.`,
    body: [
      paragraph(
        `${greeting(p.name)} tu credencial${
          p.eventTitle ? ` para <strong>${escapeHtml(p.eventTitle)}</strong>` : ''
        } está lista.`,
      ),
      dataPanel([
        ['Evento', p.eventTitle],
        ['Fecha', formatDate(p.eventDate)],
        ['Sede', p.venue],
        ['División', p.division],
        ['Categoría', p.category],
      ]),
      credentialPanel({
        label: 'Número de socio',
        value: p.memberCode,
        caption: 'Si no pueden escanear el QR, decí este número: es la misma credencial.',
      }),
      paragraph(
        'Te adjuntamos tu QR en este mail: guardalo en el teléfono por si en la puerta no hay señal. ' +
          'También lo tenés siempre en tu perfil. En la puerta, mostralo con el brillo al máximo.',
      ),
      button(p.accountUrl, 'Ver mi credencial'),
      fallbackLink(p.accountUrl),
    ].join(''),
  }),

  registration_cancelled: (p) => ({
    title: 'Inscripción cancelada',
    preheader: `Tu inscripción a ${p.eventTitle} fue cancelada.`,
    body: [
      paragraph(
        `${greeting(p.name)} tu inscripción${
          p.eventTitle ? ` a <strong>${escapeHtml(p.eventTitle)}</strong>` : ''
        } fue cancelada.`,
      ),
      dataPanel([
        ['Evento', p.eventTitle],
        ['Motivo', p.reason],
      ]),
      p.eventUrl ? button(p.eventUrl, 'Volver a inscribirme') : '',
      p.eventUrl ? fallbackLink(p.eventUrl) : '',
      paragraph('Si tenés dudas sobre este cambio, respondé este correo.', { muted: true }),
    ].join(''),
  }),

  registration_reminder: (p) => ({
    title: 'Completá tu inscripción',
    preheader: `Tu lugar en ${p.eventTitle} te está esperando.`,
    body: [
      paragraph(
        `${greeting(p.name)} vimos que todavía no completaste tu inscripción. Tu lugar te está esperando.`,
      ),
      dataPanel([['Evento', p.eventTitle]]),
      p.eventUrl ? button(p.eventUrl, 'Completar inscripción') : '',
      p.eventUrl ? fallbackLink(p.eventUrl) : '',
    ].join(''),
    footerNote: p.unsubscribeUrl
      ? `Si no querés recibir estos recordatorios, <a class="em-link" href="${safeUrl(p.unsubscribeUrl)}" style="color:${NATIONAL_BLUE};">cancelá la suscripción</a>.`
      : '',
  }),

  shop_order_received: (p) => ({
    title: 'Recibimos tu pedido',
    preheader: `Pedido ${p.reference} · ${formatArs(p.amount)}.`,
    eyebrow: 'Tienda',
    body: [
      paragraph(
        `${greeting(p.name)} registramos tu pedido en la tienda de PLU. Este es el detalle:`,
      ),
      dataPanel([
        ['Pedido', p.reference],
        ['Detalle', p.items],
        ['Total', formatArs(p.amount)],
        ['Medio de pago', p.paymentMethod],
      ]),
      p.instructions ? calloutPanel('Cómo pagar', escapeHtml(p.instructions)) : '',
      p.orderUrl ? button(p.orderUrl, 'Ver mi pedido') : '',
      p.orderUrl ? fallbackLink(p.orderUrl) : '',
      p.expiresAt
        ? paragraph(`Guardamos tu pedido hasta el ${escapeHtml(formatDate(p.expiresAt))}.`, {
            muted: true,
          })
        : '',
    ].join(''),
  }),

  shop_order_confirmed: (p) => ({
    title: 'Tu pedido está pago',
    preheader: `Acreditamos el pago del pedido ${p.reference}.`,
    eyebrow: 'Tienda',
    body: [
      paragraph(`${greeting(p.name)} acreditamos el pago de tu pedido. Este es el resumen:`),
      dataPanel([
        ['Pedido', p.reference],
        ['Detalle', p.items],
        ['Total', formatArs(p.amount)],
      ]),
      p.fulfillmentNote ? calloutPanel('Entrega', escapeHtml(p.fulfillmentNote)) : '',
      p.orderUrl ? button(p.orderUrl, 'Ver mi pedido') : '',
      p.orderUrl ? fallbackLink(p.orderUrl) : '',
    ].join(''),
  }),

  ticket_confirmation: (p) => {
    const sealed = p.sealed === true || p.sealed === 'true'
    const pickOneDay = p.pickOneDay === true || p.pickOneDay === 'true'
    const pickOneDayNote = pickOneDay
      ? calloutPanel(
          'Entrada de 1 día a elección',
          'Elegís el día al ingresar: el primer ingreso de cada entrada fija ese día y esa entrada ya no vale para el otro. Cada persona entra con su propio QR.',
        )
      : ''
    const facts = dataPanel([
      ['Evento', p.eventTitle],
      ['Fecha', formatDate(p.eventDate)],
      ['Sede', p.venue],
      ['Tipo', p.ticketType],
      ['Cantidad', p.quantity],
      ['Código', p.reference],
    ])
    if (sealed) {
      const when = p.revealWhen ? escapeHtml(p.revealWhen) : ''
      return {
        title: 'Tu compra está confirmada',
        preheader: when
          ? `Tu entrada se habilita el ${p.revealWhen}.`
          : `Tu entrada para ${p.eventTitle} se habilita antes del evento.`,
        eyebrow: 'Entradas',
        body: [
          paragraph(
            `${greeting(p.name)} acreditamos tu pago para <strong>${escapeHtml(p.eventTitle)}</strong>.`,
          ),
          facts,
          ticketPassBlocks(p.passes),
          pickOneDayNote,
          calloutPanel(
            'Cuándo se habilita tu QR',
            when
              ? `El QR y el código de puerta se habilitan el ${when}. Hasta ese momento no van en este mail.`
              : 'El QR y el código de puerta se habilitan antes del evento. Te los mandamos cuando se puedan ver.',
          ),
          button(p.ticketUrl, 'Ver mis entradas'),
          fallbackLink(p.ticketUrl),
        ].join(''),
      }
    }
    return {
      title: 'Tu entrada está habilitada',
      preheader: `Ya podés ingresar a ${p.eventTitle} con tu QR.`,
      eyebrow: 'Entradas',
      body: [
        paragraph(
          `${greeting(p.name)} acreditamos tu pago. Tu QR de ingreso para <strong>${escapeHtml(p.eventTitle)}</strong> ya está habilitado.`,
        ),
        facts,
        ticketPassBlocks(p.passes),
        pickOneDayNote,
        Array.isArray(p.passes) && p.passes.some((pass) => pass?.gateCode)
          ? paragraph(
              'Te adjuntamos un PNG por cada ingreso. Guardalo en el teléfono por si en la puerta no hay señal.',
              { muted: true },
            )
          : '',
        p.revealWhen
          ? noticePanel(
              `Hay ingresos de esta compra que todavía no se pueden ver. El próximo se habilita el ${escapeHtml(p.revealWhen)}.`,
            )
          : '',
        button(p.ticketUrl, 'Ver mi QR'),
        fallbackLink(p.ticketUrl),
        paragraph('El enlace abre tu QR. Si te lo pide, ingresá el mail con el que compraste.', {
          muted: true,
        }),
      ].join(''),
    }
  },

  ticket_claim: (p) => {
    const count = Number(p.orderCount) || 1
    const purchases =
      count === 1 ? 'la compra de entradas hecha' : `las ${count} compras de entradas hechas`
    return {
      title: 'Pasá tus entradas a tu cuenta',
      preheader: 'Confirmá para ver tus entradas en Mi cuenta. El enlace vence en 24 horas.',
      eyebrow: 'Entradas',
      body: [
        paragraph(
          `Desde la cuenta <strong>${escapeHtml(p.accountLabel)}</strong> pidieron traer ${purchases} con este correo. Si fuiste vos, confirmalo con la sesión iniciada en esa cuenta:`,
        ),
        button(p.claimUrl, 'Pasar mis entradas a mi cuenta'),
        fallbackLink(p.claimUrl),
        noticePanel(
          'El enlace vence en 24 horas y solo funciona con la cuenta que lo pidió. Tus entradas no cambian: siguen valiendo los mismos QR.',
        ),
        paragraph('Si no lo pediste vos, ignorá este correo: sin abrir el enlace no pasa nada.', {
          muted: true,
        }),
      ].join(''),
    }
  },

  ticket_cancelled: (p) => ({
    title: 'Tu entrada fue cancelada',
    preheader: `Tu entrada para ${p.eventTitle} fue cancelada y el QR ya no habilita el ingreso.`,
    eyebrow: 'Entradas',
    body: [
      paragraph(
        `${greeting(p.name)} tu entrada para <strong>${escapeHtml(p.eventTitle)}</strong> fue cancelada. El QR ya no habilita el ingreso.`,
      ),
      dataPanel([
        ['Evento', p.eventTitle],
        ['Código', p.reference],
        ['Motivo', p.reason],
      ]),
      paragraph('Si creés que es un error, respondé este correo y lo revisamos.', {
        muted: true,
      }),
    ].join(''),
  }),

  ticket_proof_reminder: (p) => ({
    title: 'Falta el comprobante de tu entrada',
    preheader: p.expiresAt
      ? `Subilo antes del ${formatDate(p.expiresAt, { withTime: true })} para no perder la reserva.`
      : 'Subilo para no perder la reserva.',
    eyebrow: 'Entradas',
    body: [
      paragraph(
        `${greeting(p.name)} reservaste entradas para <strong>${escapeHtml(p.eventTitle)}</strong> con transferencia, pero todavía no recibimos el comprobante.`,
      ),
      dataPanel([
        ['Evento', p.eventTitle],
        ['Código de la compra', p.reference],
        ['Total', p.amount == null ? '' : formatArs(p.amount)],
        ['La reserva vence', p.expiresAt ? formatDate(p.expiresAt, { withTime: true }) : ''],
      ]),
      button(p.orderUrl, 'Subir el comprobante'),
      fallbackLink(p.orderUrl),
      paragraph('Apenas lo aprobemos te llega el QR a este correo.', { muted: true }),
    ].join(''),
  }),

  ticket_cash_reminder: (p) => ({
    title: 'Tu entrada se paga en la sede',
    preheader: `Llevá el código de tu compra a ${p.eventTitle}: lo cobramos en la entrada.`,
    eyebrow: 'Entradas',
    body: [
      paragraph(
        `${greeting(p.name)} tu reserva para <strong>${escapeHtml(p.eventTitle)}</strong> se paga en efectivo en la sede. Mostrá el código de la compra en la entrada y te cobramos ahí.`,
      ),
      dataPanel([
        ['Evento', p.eventTitle],
        ['Código de la compra', p.reference],
        ['Total', p.amount == null ? '' : formatArs(p.amount)],
        ['Sede', p.venue],
      ]),
      button(p.orderUrl, 'Ver mi compra'),
      fallbackLink(p.orderUrl),
      paragraph('Con el pago acreditado te llega el QR a este correo.', { muted: true }),
    ].join(''),
  }),

  ticket_reservation_expired: (p) => ({
    title: 'Tu reserva de entrada venció',
    preheader: 'No recibimos el comprobante a tiempo y la reserva se liberó.',
    eyebrow: 'Entradas',
    body: [
      paragraph(
        `${greeting(p.name)} tu reserva para <strong>${escapeHtml(p.eventTitle)}</strong> venció porque no recibimos el comprobante de la transferencia a tiempo.`,
      ),
      dataPanel([
        ['Evento', p.eventTitle],
        ['Código de la compra', p.reference],
      ]),
      noticePanel(
        'Si ya transferiste, no pagues de nuevo: mostrá el comprobante en la entrada con este código y te habilitamos ahí.',
      ),
      p.ticketsUrl ? button(p.ticketsUrl, 'Comprar de nuevo') : '',
    ].join(''),
  }),

  event_announcement: (p) => ({
    title: p.eventTitle ? String(p.eventTitle) : 'Nueva fecha',
    preheader: p.summary ? String(p.summary) : 'Nueva fecha confirmada en el calendario oficial.',
    eyebrow: 'Nueva fecha',
    body: [
      paragraph(
        `${greeting(p.name)} hay una nueva fecha en el calendario oficial de PLU Argentina.`,
      ),
      p.summary ? paragraph(escapeHtml(p.summary)) : '',
      dataPanel([
        ['Evento', p.eventTitle],
        ['Fecha', formatDate(p.eventDate)],
        ['Sede', p.venue],
        ['Abren inscripciones', p.registrationOpensAt ? formatDate(p.registrationOpensAt) : ''],
      ]),
      button(p.eventUrl, 'Ver el evento'),
      fallbackLink(p.eventUrl),
    ].join(''),
    footerNote: p.unsubscribeUrl
      ? `Si no querés recibir avisos, <a class="em-link" href="${safeUrl(p.unsubscribeUrl)}" style="color:${NATIONAL_BLUE};">cancelá la suscripción</a>.`
      : '',
  }),

  event_reminder: (p) => ({
    title: 'Se acerca tu competencia',
    preheader: p.eventDate
      ? `${p.eventTitle} · ${formatDate(p.eventDate)}.`
      : `Falta poco para ${p.eventTitle}.`,
    body: [
      paragraph(
        `${greeting(p.name)} falta poco para <strong>${escapeHtml(p.eventTitle)}</strong>. Repasá los datos y el cronograma.`,
      ),
      dataPanel([
        ['Evento', p.eventTitle],
        ['Fecha', formatDate(p.eventDate)],
        ['Sede', p.venue],
        ['Pesaje', p.weighInTime],
      ]),
      p.notes ? calloutPanel('Indicaciones', escapeHtml(p.notes)) : '',
      button(p.eventUrl, 'Ver cronograma'),
    ].join(''),
    footerNote: p.unsubscribeUrl
      ? `Si no querés recibir recordatorios, <a class="em-link" href="${safeUrl(p.unsubscribeUrl)}" style="color:${NATIONAL_BLUE};">cancelá la suscripción</a>.`
      : '',
  }),

  admin_notification: (p) => ({
    title: p.subject ? String(p.subject) : 'Aviso operativo',
    preheader: 'Aviso operativo interno.',
    body: [
      // Los saltos de línea del mensaje (formulario de contacto, alertas) se respetan.
      paragraph(escapeHtml(p.message).replace(/\r?\n/g, '<br>')),
      dataPanel([
        ['Origen', p.source],
        ['Entidad', p.entityLabel],
        ['Severidad', p.severity],
      ]),
      p.actionUrl ? button(p.actionUrl, 'Abrir en el panel') : '',
    ].join(''),
    footerNote: 'Aviso automático: no respondas este correo.',
  }),

  export_ready: (p) => ({
    title: 'Tu exportación está lista',
    preheader: 'El archivo ya se puede descargar. El enlace vence en 24 horas.',
    body: [
      paragraph(`${greeting(p.name)} la exportación que pediste ya está lista para descargar.`),
      dataPanel([
        ['Reporte', p.reportName],
        ['Registros', p.rowCount],
        ['Generado', formatDate(p.generatedAt)],
      ]),
      button(p.downloadUrl, 'Descargar archivo'),
      fallbackLink(p.downloadUrl),
      noticePanel('El enlace vence en 24 horas.'),
    ].join(''),
  }),
}

export function hasHtmlFallback(type) {
  return Object.hasOwn(BODIES, type)
}

/**
 * Devuelve `{ subject, htmlContent, textContent }` listos para Brevo.
 * `subjectOverride` permite que un caller fije el asunto (por ejemplo el
 * anuncio de evento, cuyo título lo escribe un operador desde el panel).
 * `appUrl` / `logoUrl` alimentan el logo absoluto del encabezado.
 */
export function renderEmail(type, params = {}, { subject: subjectOverride, appUrl, logoUrl } = {}) {
  const build = BODIES[type]
  if (!build) return null

  const { title, preheader, body, footerNote, eyebrow } = build(params)
  const resolvedLogo = buildEmailLogoUrl(appUrl ?? params.appUrl, logoUrl ?? params.logoUrl)
  // Rótulo de la banda: el del cuerpo si lo fija, si no el de su categoría.
  const category = getEmailDefinition(type)?.category
  const html = layout({
    title,
    preheader,
    body,
    footerNote,
    logoUrl: resolvedLogo,
    eyebrow: eyebrow ?? EYEBROW_BY_CATEGORY[category] ?? '',
  })

  return {
    subject: subjectOverride || title,
    htmlContent: html,
    textContent: toPlainText(html),
  }
}
