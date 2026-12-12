/**
 * pdfSafeText.js — PLU ARG
 *
 * Texto que jsPDF puede escribir con sus fuentes estándar (Helvetica,
 * Courier). Esas fuentes usan WinAnsi: Latin-1 más un puñado de signos
 * (comillas tipográficas, raya, puntos suspensivos, €). Un solo carácter de
 * afuera —una Ł, una flecha, un emoji o una tilde suelta de un nombre que
 * llegó descompuesto (NFD)— hace que jsPDF escriba TODO el renglón en
 * UTF-16 y el PDF muestra basura con espacios en vez del nombre.
 *
 * Acá se compone primero (NFC: "Peña" vuelve a ser "Peña") y lo que
 * igual no entra se aproxima (Ł → L, Ş → S, → → ->), se descarta si es
 * invisible (emoji, marcas de ancho cero) o queda como "?".
 */

// Lo que WinAnsi agrega a Latin-1 (posiciones 0x80–0x9F).
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ')

// Letras sin descomposición canónica y signos frecuentes con su aproximación.
const FALLBACK = Object.freeze({
  Ł: 'L',
  ł: 'l',
  Đ: 'D',
  đ: 'd',
  Ħ: 'H',
  ħ: 'h',
  ı: 'i',
  Ŀ: 'L',
  ŀ: 'l',
  Ŧ: 'T',
  ŧ: 't',
  ſ: 's',
  '→': '->',
  '←': '<-',
  '⇒': '=>',
  '≥': '>=',
  '≤': '<=',
  '≠': '!=',
  '−': '-',
  '‐': '-',
  '‑': '-',
  '‒': '-',
  '′': "'",
  '″': '"',
  '✓': 'v',
  '✔': 'v',
  '✗': 'x',
  '✘': 'x',
})

const COMBINING = /\p{M}/u
const INVISIBLE = /[\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\ufeff]/u
const PICTOGRAPHIC = /\p{Extended_Pictographic}/u

function encodable(char) {
  const code = char.codePointAt(0)
  return (
    (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(char)
  )
}

/**
 * Aproximación de un carácter que WinAnsi no tiene: la letra base sin su
 * marca, un equivalente ASCII, nada (si es invisible o un emoji) o "?".
 * @param {string} char
 */
export function pdfCharFallback(char) {
  if (FALLBACK[char]) return FALLBACK[char]
  if (char === '\t') return ' '
  if (char === '\n' || char === '\r') return char
  const base = char.normalize('NFD').replace(/\p{M}/gu, '')
  if (base && base !== char && [...base].every(encodable)) return base
  if (COMBINING.test(char) || INVISIBLE.test(char) || PICTOGRAPHIC.test(char)) return ''
  if (char.codePointAt(0) < 0x20 || (char.codePointAt(0) >= 0x7f && char.codePointAt(0) < 0xa0))
    return ''
  return '?'
}

/**
 * El texto listo para jsPDF. Idempotente: lo que ya es WinAnsi queda igual.
 * @param {unknown} value
 * @returns {string}
 */
export function pdfSafeText(value) {
  const text = String(value ?? '').normalize('NFC')
  let out = ''
  for (const char of text) out += encodable(char) ? char : pdfCharFallback(char)
  return out
}

function safeValue(value) {
  if (Array.isArray(value)) return value.map((item) => pdfSafeText(item))
  return typeof value === 'string' ? pdfSafeText(value) : value
}

/**
 * Hace que un documento de jsPDF escriba y mida siempre texto WinAnsi: así
 * ningún dato (un nombre, un rótulo traducido, el título del evento) puede
 * dejar un renglón ilegible. Devuelve el mismo documento.
 * @template T
 * @param {T} pdf
 * @returns {T}
 */
export function withPdfSafeText(pdf) {
  const text = pdf.text.bind(pdf)
  const split = pdf.splitTextToSize.bind(pdf)
  const width = pdf.getTextWidth.bind(pdf)
  pdf.text = (value, ...rest) => text(safeValue(value), ...rest)
  pdf.splitTextToSize = (value, ...rest) => split(safeValue(value), ...rest)
  pdf.getTextWidth = (value, ...rest) => width(safeValue(value), ...rest)
  return pdf
}
