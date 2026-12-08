/**
 * La credencial como imagen para guardar en el teléfono: 1080×1920 (9:16, lo
 * que muestra la galería a pantalla completa), con nombre, número, QR grande,
 * código hablado y vigencia. Es lo que la persona abre en la puerta si no hay
 * señal.
 *
 * Es privada: lleva el QR de ingreso. Por eso no pasa por el modal de redes
 * (EventShareCard), que a propósito no muestra el QR.
 *
 * Se dibuja con canvas 2D y no con html2canvas: el resultado no depende del
 * tema, del ancho de la pantalla ni de lo que esté montado en el DOM.
 */

const WIDTH = 1080
const HEIGHT = 1920
const PAD = 96

function readToken(name, fallback) {
  if (typeof document === 'undefined') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('credential_qr_unavailable'))
    img.src = src
  })
}

/** Espera las familias de la marca: sin esto el canvas cae a la fuente del sistema. */
async function ensureFonts(display, body) {
  if (typeof document === 'undefined' || !document.fonts?.load) return
  await Promise.all([
    document.fonts.load(`600 120px ${display}`),
    document.fonts.load(`500 32px ${body}`),
    document.fonts.load(`700 26px ${body}`),
  ]).catch(() => {})
}

/** Corta el nombre en hasta `maxLines` renglones que entren en `maxWidth`. */
function wrapWords(ctx, text, maxWidth, maxLines) {
  const words = String(text).trim().split(/\s+/).filter(Boolean)
  const lines = []
  let current = ''
  for (const word of words) {
    const next = current ? `${current} ${word}` : word
    if (ctx.measureText(next).width <= maxWidth || !current) {
      current = next
    } else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines)
  kept[maxLines - 1] = `${kept[maxLines - 1]}…`
  return kept
}

function tracked(ctx, text, x, y, spacingPx) {
  // letterSpacing existe en Chrome/Safari recientes; si no, se dibuja sin tracking.
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = `${spacingPx}px`
    ctx.fillText(text, x, y)
    ctx.letterSpacing = '0px'
    return
  }
  ctx.fillText(text, x, y)
}

/**
 * @param {object} data
 * @param {string} data.name
 * @param {string} data.code         Número de socio o código visible.
 * @param {string} data.qrSrc        Data URL del QR ya generado.
 * @param {object} data.labels       Textos ya traducidos.
 * @param {Array<{label: string, value: string, note?: string}>} [data.facts]
 *   `note`: segundo renglón tenue debajo del valor (plataforma y horario).
 * @param {{display: string, utterance: string} | null} [data.spoken]
 * @returns {Promise<Blob>}
 */
export async function renderCredentialImage({ name, code, qrSrc, labels, facts = [], spoken }) {
  if (!qrSrc) throw new Error('credential_qr_unavailable')

  const display = readToken('--font-headline', "'Barlow Condensed', 'Arial Narrow', sans-serif")
  const body = readToken('--font-family', "'Poppins', system-ui, sans-serif")
  const obsidian = readToken('--plu-obsidian', '#05070a')
  const midnight = readToken('--plu-midnight', '#101e30')
  const atlantic = readToken('--plu-atlantic', '#102c49')
  const celeste = '#75bfea'
  const white = '#f5f8fc'
  const muted = 'rgba(245, 248, 252, 0.62)'
  const rule = 'rgba(245, 248, 252, 0.14)'

  const [qr] = await Promise.all([loadImage(qrSrc), ensureFonts(display, body)])

  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas_unavailable')

  // Fondo: obsidiana con la luz atlántica arriba, como las islas oscuras del sitio.
  ctx.fillStyle = obsidian
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  const glow = ctx.createRadialGradient(WIDTH * 0.85, 0, 40, WIDTH * 0.85, 0, WIDTH * 1.1)
  glow.addColorStop(0, atlantic)
  glow.addColorStop(0.55, midnight)
  glow.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  // Franja celeste: la única firma de color.
  ctx.fillStyle = celeste
  ctx.fillRect(PAD, PAD, 72, 6)

  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = celeste
  ctx.font = `700 26px ${body}`
  tracked(ctx, labels.org.toUpperCase(), PAD, PAD + 64, 5)
  ctx.fillStyle = muted
  ctx.font = `500 26px ${body}`
  tracked(ctx, labels.title.toUpperCase(), PAD, PAD + 104, 4)

  // Nombre: titular display, hasta dos renglones.
  ctx.fillStyle = white
  // En una credencial el nombre no se corta: se achica hasta entrar en dos
  // renglones y, si aun así no entra, usa un tercero.
  const nameWidth = WIDTH - PAD * 2
  const upperName = name.toUpperCase()
  const fits = (lines) =>
    lines.length <= 2 && lines.every((line) => ctx.measureText(line).width <= nameWidth)
  let nameSize = 132
  ctx.font = `600 ${nameSize}px ${display}`
  let nameLines = wrapWords(ctx, upperName, nameWidth, 99)
  while (!fits(nameLines) && nameSize > 84) {
    nameSize -= 8
    ctx.font = `600 ${nameSize}px ${display}`
    nameLines = wrapWords(ctx, upperName, nameWidth, 99)
  }
  nameLines = wrapWords(ctx, upperName, nameWidth, 3)
  let y = PAD + 250
  for (const line of nameLines) {
    ctx.fillText(line, PAD, y)
    y += nameSize * 0.92
  }

  // Número de socio.
  y += 24
  ctx.fillStyle = muted
  ctx.font = `500 24px ${body}`
  tracked(ctx, labels.codeLabel.toUpperCase(), PAD, y, 4)
  ctx.fillStyle = white
  ctx.font = `600 40px ui-monospace, 'JetBrains Mono', 'Courier New', monospace`
  tracked(ctx, code, PAD, y + 54, 3)

  // QR sobre placa blanca, centrado: lo que la puerta tiene que leer. Todo
  // fluye de arriba hacia abajo; nada se ancla al pie (un nombre de dos
  // renglones empujaría los datos encima del cierre).
  // La placa mide 600 salvo que lo de abajo (código hablado, datos y pie) no
  // entre: un nombre de dos renglones más "Día y tanda" con su detalle
  // empujaban el pie fuera de la imagen. Se achica lo justo, nunca bajo 480.
  const plateY = y + 54 + 72
  const below =
    70 +
    (spoken?.display ? 72 : 0) +
    56 +
    facts.reduce((sum, fact) => sum + 68 + (fact.note ? 38 : 0), 0) +
    64
  const plate = Math.max(480, Math.min(600, HEIGHT - 48 - plateY - below))
  const plateX = (WIDTH - plate) / 2
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(plateX, plateY, plate, plate, 20)
  else ctx.rect(plateX, plateY, plate, plate)
  ctx.fill()
  const inset = Math.round(plate / 15)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(qr, plateX + inset, plateY + inset, plate - inset * 2, plate - inset * 2)
  ctx.imageSmoothingEnabled = true

  // Código hablado, para cuando el QR no se lee.
  y = plateY + plate + 70
  ctx.textAlign = 'center'
  if (spoken?.display) {
    ctx.fillStyle = muted
    ctx.font = `500 26px ${body}`
    ctx.fillText(labels.spokenLabel, WIDTH / 2, y)
    ctx.fillStyle = white
    ctx.font = `600 64px ${display}`
    tracked(ctx, spoken.display, WIDTH / 2, y + 72, 10)
    y += 72
  }
  ctx.textAlign = 'left'

  // Datos: renglones con regla fina, sin cajas. Un valor largo ("Día 1 · sáb
  // 12 dic · Ronda 3.A") se achica antes de pisar la etiqueta; `note` es un
  // segundo renglón más tenue ("Inicio 14:00 · Plataforma 1").
  y += 56
  for (const fact of facts) {
    ctx.fillStyle = rule
    ctx.fillRect(PAD, y, WIDTH - PAD * 2, 2)
    ctx.fillStyle = muted
    ctx.font = `500 24px ${body}`
    const label = fact.label.toUpperCase()
    tracked(ctx, label, PAD, y + 48, 3)
    const labelWidth = ctx.measureText(label).width + label.length * 3
    const room = WIDTH - PAD * 2 - labelWidth - 32
    let valueSize = 30
    ctx.font = `600 ${valueSize}px ${body}`
    while (ctx.measureText(fact.value).width > room && valueSize > 22) {
      valueSize -= 2
      ctx.font = `600 ${valueSize}px ${body}`
    }
    ctx.fillStyle = white
    ctx.textAlign = 'right'
    ctx.fillText(fact.value, WIDTH - PAD, y + 50)
    if (fact.note) {
      ctx.fillStyle = muted
      ctx.font = `500 24px ${body}`
      ctx.fillText(fact.note, WIDTH - PAD, y + 88)
      y += 38
    }
    ctx.textAlign = 'left'
    y += 68
  }

  ctx.fillStyle = muted
  ctx.font = `500 24px ${body}`
  ctx.textAlign = 'center'
  ctx.fillText(labels.footer, WIDTH / 2, Math.max(y + 64, HEIGHT - 64))

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('credential_image_failed'))),
      'image/png',
    )
  })
}

function credentialFilename(code, extension) {
  const safe = String(code ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  // El número ya empieza con "PLU-ARG": no repetir "plu" en el nombre.
  if (!safe) return `credencial-plu-atleta.${extension}`
  return safe.startsWith('plu-') ? `credencial-${safe}.${extension}` : `credencial-plu-${safe}.${extension}`
}

export function credentialImageFilename(code) {
  return credentialFilename(code, 'png')
}

/** Mismo nombre que la imagen, en PDF: las dos descargas se reconocen juntas. */
export function credentialPdfFilename(code) {
  return credentialFilename(code, 'pdf')
}
