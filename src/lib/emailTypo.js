/**
 * "¿Quisiste decir …@gmail.com?" para el mail que se tipea en la puerta.
 *
 * Un mail mal escrito deja a la persona sin el QR en el teléfono, y en la fila
 * se tipea rápido y con el pulgar. Sólo se corrige el dominio, y sólo contra
 * los que la gente usa de verdad: un dominio que no se parece a ninguno (el de
 * una empresa o una facultad) no tiene sugerencia. Nunca se cambia solo: es
 * una sugerencia que se acepta con un toque.
 */

// Ordenados por uso: ante un empate gana el primero.
const COMMON_DOMAINS = [
  'gmail.com',
  'hotmail.com',
  'outlook.com',
  'yahoo.com.ar',
  'hotmail.com.ar',
  'yahoo.com',
  'live.com',
  'live.com.ar',
  'outlook.com.ar',
  'icloud.com',
  'msn.com',
  'fibertel.com.ar',
]

/** Distancia de edición con transposición de vecinas ("gmial" → "gmail" = 1). */
function editDistance(a, b) {
  const rows = a.length + 1
  const cols = b.length + 1
  const d = Array.from({ length: rows }, (_, i) => [i, ...Array(cols - 1).fill(0)])
  for (let j = 0; j < cols; j += 1) d[0][j] = j
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
      }
    }
  }
  return d[a.length][b.length]
}

/**
 * El mail con el dominio corregido, o `null` si no hace falta (o si el
 * dominio no se parece a ninguno conocido). La parte de antes de la @ no se
 * toca.
 *
 * @param {string} value
 * @returns {string | null}
 */
export function suggestEmailFix(value) {
  const trimmed = String(value ?? '').trim()
  const at = trimmed.lastIndexOf('@')
  if (at < 1) return null
  const local = trimmed.slice(0, at)
  const domain = trimmed.slice(at + 1).toLowerCase()
  if (!domain.includes('.') || COMMON_DOMAINS.includes(domain)) return null

  let best = null
  let bestDistance = Infinity
  for (const candidate of COMMON_DOMAINS) {
    // Uno de diferencia en los cortos; dos sólo en los largos ("….com.ar"),
    // así "gmx.com" no pasa a ser "gmail.com".
    const allowed = candidate.length >= 11 ? 2 : 1
    const distance = editDistance(domain, candidate)
    if (distance <= allowed && distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best ? `${local}@${best}` : null
}
