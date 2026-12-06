/**
 * documentSecurityPattern.js — PLU ARG
 *
 * Trazos de seguridad de los documentos oficiales: roseta de guilloché,
 * banda ondulada del marco y microtexto. Son elementos visuales: dificultan
 * una reimpresión prolija y hacen evidente un recorte o una edición, pero no
 * son la autenticidad. La autenticidad la da la firma Ed25519 y la
 * verificación en línea del código impreso.
 *
 * La roseta se deriva del código de verificación, así que cada documento
 * tiene la suya: pegar el nombre de una persona sobre la hoja de otra deja
 * una roseta que no corresponde al código que se verifica.
 */

/** Semilla estable a partir de un texto (FNV-1a de 32 bits). */
export function seedFromText(text) {
  let hash = 0x811c9dc5
  for (const char of String(text ?? '')) {
    hash ^= char.codePointAt(0)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

function round(value) {
  return Math.round(value * 100) / 100
}

/**
 * Hipotrocoide cerrada: el trazo clásico de los billetes. `R`, `r` y `d`
 * salen de la semilla dentro de un rango que siempre cierra en pocas vueltas.
 */
function hypotrochoidPath({ cx, cy, scale, R, r, d, stepsPerTurn }) {
  const k = R - r
  const turns = r / gcd(R, r)
  const total = Math.PI * 2 * turns
  const steps = turns * stepsPerTurn
  const points = []
  for (let index = 0; index <= steps; index += 1) {
    const t = (index / steps) * total
    const x = k * Math.cos(t) + d * Math.cos((k / r) * t)
    const y = k * Math.sin(t) - d * Math.sin((k / r) * t)
    points.push(`${round(cx + x * scale)} ${round(cy + y * scale)}`)
  }
  return `M${points.join('L')}Z`
}

function gcd(a, b) {
  return b === 0 ? a : gcd(b, a % b)
}

// Radios menores que cierran la curva en 3 a 13 vueltas con R = 96: más
// vueltas engordan el SVG sin sumar nada visible.
const SMALL_RADII = [28, 30, 36, 40, 42, 54, 56, 60, 78, 84]

/**
 * Roseta de 3 trazos concéntricos para un cuadro `size`×`size`. Devuelve
 * paths SVG listos para `<path d>`.
 */
export function guillocheRosette(seedText, { size = 200, stepsPerTurn = 90 } = {}) {
  const seed = seedFromText(seedText)
  const center = size / 2
  const pick = (shift) => SMALL_RADII[(seed >>> shift) % SMALL_RADII.length]
  const configs = [
    { R: 96, r: pick(0), d: 52 + ((seed >>> 4) % 14) },
    { R: 96, r: pick(8), d: 40 + ((seed >>> 12) % 12) },
    { R: 96, r: pick(16), d: 30 + ((seed >>> 20) % 10) },
  ]
  return configs.map((config, index) => {
    const reach = Math.abs(config.R - config.r) + config.d
    const scale = ((center - 2) / reach) * (1 - index * 0.16)
    return hypotrochoidPath({ cx: center, cy: center, scale, ...config, stepsPerTurn })
  })
}

/**
 * Banda ondulada para el marco: dos senoides entrelazadas a lo largo de un
 * tramo `length`, con amplitud `amplitude`. Se repite en los cuatro lados.
 */
export function guillocheBand(length, { amplitude = 3, wavelength = 9, phase = 0 } = {}) {
  const steps = Math.max(8, Math.round((length / wavelength) * 12))
  const curve = (shift) => {
    const points = []
    for (let index = 0; index <= steps; index += 1) {
      const x = (index / steps) * length
      const y = amplitude * Math.sin((x / wavelength) * Math.PI * 2 + shift + phase)
      points.push(`${round(x)} ${round(y)}`)
    }
    return `M${points.join('L')}`
  }
  return [curve(0), curve(Math.PI)]
}

/**
 * Microtexto del borde: la leyenda repetida hasta cubrir `length` caracteres
 * aproximados. Ilegible a simple vista; con lupa se lee completo.
 */
export function microtextLine(parts, length = 600) {
  const unit = `${parts.filter(Boolean).join(' · ')} · `
  if (!unit.trim()) return ''
  return unit.repeat(Math.max(1, Math.ceil(length / unit.length))).slice(0, length)
}
