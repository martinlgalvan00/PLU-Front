#!/usr/bin/env node
/**
 * Los sonidos REALES del puesto, a WAV: mismas notas, ondas y envolventes que
 * playTone() de src/lib/checkinFeedback.js (ataque de 6 ms lineal, caída
 * exponencial a 0,001, glissando exponencial cuando hay `to`). Las secuencias
 * se leen del módulo: si cambian en la app, se regeneran iguales.
 *
 *   node video/entrada-flujo/scripts/sfx.mjs
 *
 * Sale a video/entrada-flujo/assets/sfx/<categoría>.wav (48 kHz, mono, 16 bit).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..', '..')
const OUT = path.resolve(HERE, '..', 'assets', 'sfx')
const RATE = 48_000

// SOUND_SEQUENCES no se exporta: se toma el literal del archivo fuente.
const source = readFileSync(path.join(ROOT, 'src', 'lib', 'checkinFeedback.js'), 'utf8')
const literal = source.match(/const SOUND_SEQUENCES = (\{[\s\S]*?\n\})/)[1]
const SEQUENCES = Function(`return (${literal})`)()

const wave = {
  sine: (p) => Math.sin(2 * Math.PI * p),
  square: (p) => (p % 1 < 0.5 ? 1 : -1),
  triangle: (p) => 1 - 4 * Math.abs((p % 1) - 0.5),
}

function render(sequence) {
  const end = Math.max(...sequence.map((t) => (t.delay ?? 0) + t.duration + 20)) / 1000 + 0.05
  const out = new Float64Array(Math.ceil(end * RATE))
  for (const { frequency, to, duration, type = 'sine', volume = 0.12, delay = 0 } of sequence) {
    const start = delay / 1000
    const dur = duration / 1000
    let phase = 0
    for (let i = 0; i < Math.ceil((dur + 0.02) * RATE); i += 1) {
      const t = i / RATE
      const f = to ? frequency * (to / frequency) ** Math.min(1, t / dur) : frequency
      phase += f / RATE
      let g
      if (t < 0.006) g = 0.0001 + (volume - 0.0001) * (t / 0.006)
      else if (t < dur) g = volume * (0.001 / volume) ** ((t - 0.006) / (dur - 0.006))
      else g = 0.001
      out[Math.floor((start + t) * RATE)] += wave[type](phase) * g
    }
  }
  return out
}

function wav(samples, gain) {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v * gain)) * 32767), i * 2))
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8)
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
  head.write('data', 36); head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

mkdirSync(OUT, { recursive: true })
const rendered = Object.entries(SEQUENCES).map(([name, sequence]) => [name, render(sequence)])
// Una sola ganancia para todos (pico global a −1 dBFS): se conserva el volumen
// relativo que tienen en el puesto (el zumbido de error es más bajo a propósito).
const peak = Math.max(...rendered.map(([, s]) => s.reduce((m, v) => Math.max(m, Math.abs(v)), 0)))
const gain = 10 ** (-1 / 20) / peak
for (const [name, samples] of rendered) {
  writeFileSync(path.join(OUT, `${name}.wav`), wav(samples, gain))
  console.log(`✓ ${name}.wav`)
}
