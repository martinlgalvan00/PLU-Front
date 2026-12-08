/** Minúsculas y sin tildes: "José" y "jose" se comparan igual. */
export function foldText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Parte `text` en `[antes, coincidencia, después]` para resaltar lo tipeado,
 * sin importar tildes ni mayúsculas ("ema" en "Emanuel", "jose" en "José").
 * Prefiere el comienzo de una palabra ("ema" en "Emanuel" antes que en
 * "Gema"). Devuelve `null` si no aparece literal: la búsqueda del servidor
 * también encuentra por parecido, y ahí no hay nada que resaltar.
 */
export function splitMatch(text, term) {
  const source = String(text ?? '')
  const needle = foldText(term).trim()
  if (!needle || !source) return null

  // Cada carácter plegado recuerda en qué posición del original empezaba.
  let folded = ''
  const origin = []
  let offset = 0
  for (const char of source) {
    for (const piece of foldText(char)) {
      folded += piece
      origin.push(offset)
    }
    offset += char.length
  }

  const wordStart = new RegExp(`(^|[\\s'\\-])${escapeRegExp(needle)}`).exec(folded)
  const at = wordStart ? wordStart.index + wordStart[1].length : folded.indexOf(needle)
  if (at < 0) return null
  const start = origin[at]
  const after = at + needle.length
  const end = after < origin.length ? origin[after] : source.length
  return [source.slice(0, start), source.slice(start, end), source.slice(end)]
}
