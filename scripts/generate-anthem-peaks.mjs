#!/usr/bin/env node
/**
 * Forma de onda del himno para la pista del reproductor (AnthemPlayer).
 *
 * Decodifica el mp3 con ffmpeg (mono, 8 kHz alcanza para la envolvente), lo
 * parte en PEAKS tramos iguales y guarda el RMS de cada uno normalizado a
 * 0..100. El resultado es un módulo chico que viaja con el componente: la
 * pista muestra la forma real del himno sin bajar los ~3 MB del audio al
 * entrar a la página. Regenerar solo si cambia el archivo de audio.
 *
 * Requiere ffmpeg en el PATH.
 * Uso: node scripts/generate-anthem-peaks.mjs
 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const SOURCE = join(ROOT, 'src', 'assets', 'audio', 'himno-nacional-argentino.mp3')
const TARGET = join(ROOT, 'src', 'components', 'ui', 'anthemPeaks.js')
const PEAKS = 96
const SAMPLE_RATE = 8000

const decoded = spawnSync(
  'ffmpeg',
  ['-v', 'error', '-i', SOURCE, '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', '-'],
  { maxBuffer: 1 << 28 },
)
if (decoded.status !== 0) {
  console.error(decoded.stderr?.toString() || 'ffmpeg falló')
  process.exit(1)
}

const pcm = new Int16Array(decoded.stdout.buffer, decoded.stdout.byteOffset, decoded.stdout.byteLength / 2)
const span = Math.floor(pcm.length / PEAKS)
const rms = Array.from({ length: PEAKS }, (_, index) => {
  let sum = 0
  for (let offset = index * span; offset < (index + 1) * span; offset += 1) {
    const value = pcm[offset] / 32768
    sum += value * value
  }
  return Math.sqrt(sum / span)
})
// Por rango (piso del 8 % más silencioso → techo del pico): una orquesta casi
// nunca baja a cero y, normalizada contra 0, la forma quedaría plana arriba.
const sorted = [...rms].sort((a, b) => a - b)
const floor = sorted[Math.floor(sorted.length * 0.08)]
const max = sorted[sorted.length - 1] || 1
const peaks = rms.map((value) =>
  Math.max(6, Math.min(100, Math.round(((value - floor) / (max - floor || 1)) * 94 + 6))),
)
const seconds = (pcm.length / SAMPLE_RATE).toFixed(1)

writeFileSync(
  TARGET,
  `// Generado por scripts/generate-anthem-peaks.mjs a partir de
// src/assets/audio/himno-nacional-argentino.mp3 (${seconds} s). No editar a mano.
// ${PEAKS} tramos iguales del audio; RMS normalizado por rango a 6..100.
export const ANTHEM_PEAKS = Object.freeze([
${peaks
  .reduce((rows, value, index) => {
    if (index % 16 === 0) rows.push([])
    rows[rows.length - 1].push(value)
    return rows
  }, [])
  .map((row) => `  ${row.join(', ')},`)
  .join('\n')}
])
`,
)
console.log(`anthemPeaks.js: ${PEAKS} tramos de ${seconds} s`)
