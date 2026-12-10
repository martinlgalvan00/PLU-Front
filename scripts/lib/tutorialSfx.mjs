/**
 * Sonido de los tutoriales: los pitidos reales del puesto, en el video.
 *
 * La app los arma con WebAudio (`playTone` en src/lib/checkinFeedback.js) y la
 * captura por screencast no graba audio. Este gancho anota cada nota que la
 * app toca (forma de onda, frecuencia, glissando, volumen, duración y el
 * instante en el reloj de la página) y `renderSfx` las vuelve a sintetizar,
 * idénticas, en un WAV alineado con los cuadros. Como lee lo que la app toca
 * de verdad, si cambia un sonido en checkinFeedback.js el video lo sigue solo.
 */
import { execFileSync } from 'node:child_process'
import { renameSync, writeFileSync } from 'node:fs'

/** Se inyecta con addInitScript, antes que la app. Deja las notas en `window.__sfx`. */
export const SFX_HOOK = `
  (() => {
    const log = (window.__sfx = [])
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC || !window.AudioParam || !window.OscillatorNode) return
    const nodes = new WeakMap()
    const params = new WeakMap()
    const P = AC.prototype
    const createOscillator = P.createOscillator
    const createGain = P.createGain
    P.createOscillator = function () {
      const node = createOscillator.call(this)
      const rec = { ctx: this }
      nodes.set(node, rec)
      params.set(node.frequency, { rec, kind: 'frequency' })
      return node
    }
    P.createGain = function () {
      const node = createGain.call(this)
      const rec = {}
      nodes.set(node, rec)
      params.set(node.gain, { rec, kind: 'gain' })
      return node
    }
    const AP = AudioParam.prototype
    const setValueAtTime = AP.setValueAtTime
    const linearRamp = AP.linearRampToValueAtTime
    const expRamp = AP.exponentialRampToValueAtTime
    AP.setValueAtTime = function (value, time) {
      const p = params.get(this)
      if (p?.kind === 'frequency') p.rec.frequency = value
      return setValueAtTime.call(this, value, time)
    }
    AP.linearRampToValueAtTime = function (value, time) {
      const p = params.get(this)
      if (p?.kind === 'gain') p.rec.volume = value
      return linearRamp.call(this, value, time)
    }
    AP.exponentialRampToValueAtTime = function (value, time) {
      const p = params.get(this)
      if (p?.kind === 'frequency') p.rec.to = value
      if (p?.kind === 'gain') p.rec.endAt = time
      return expRamp.call(this, value, time)
    }
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (destination, ...rest) {
      const from = nodes.get(this)
      const to = nodes.get(destination)
      if (from?.ctx && to) from.gain = to
      return connect.call(this, destination, ...rest)
    }
    const start = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (when = 0) {
      const rec = nodes.get(this)
      if (rec?.frequency) {
        // Sin un toque el contexto queda suspendido y su reloj quieto: el
        // adelanto (delay de cada nota) se mide igual contra ese reloj.
        const lead = Math.max(0, when - rec.ctx.currentTime)
        const gain = rec.gain ?? {}
        log.push({
          at: Date.now() / 1000 + lead,
          type: this.type,
          frequency: rec.frequency,
          to: rec.to ?? null,
          volume: gain.volume ?? 0.2,
          duration: gain.endAt != null ? Math.max(0.03, gain.endAt - when) : 0.15,
        })
      }
      return start.call(this, when)
    }
  })()
`

/** Las notas que tocó la página hasta ahora (y las borra para la próxima lectura). */
export function takeSfx(page) {
  return page.evaluate(() => (window.__sfx ?? []).splice(0)).catch(() => [])
}

const RATE = 48_000
const TAU = Math.PI * 2

/** Muestra de una onda en la fase `x` (0–1), con armónicos hasta ~14 kHz como el oscilador de WebAudio. */
function sample(type, x, frequency) {
  if (type === 'sine') return Math.sin(TAU * x)
  const top = Math.max(1, Math.floor(14_000 / frequency))
  let sum = 0
  for (let k = 1; k <= top; k += 2) {
    if (type === 'square') sum += Math.sin(TAU * k * x) / k
    else sum += ((k - 1) / 2) % 2 ? -Math.sin(TAU * k * x) / (k * k) : Math.sin(TAU * k * x) / (k * k)
  }
  return type === 'square' ? (4 / Math.PI) * sum : (8 / (Math.PI * Math.PI)) * sum
}

/**
 * Sintetiza las notas en un WAV mono de `seconds` segundos. Cada nota lleva
 * `t` (segundos desde el primer cuadro del video) y la misma envolvente que
 * `playTone`: ataque de 6 ms y caída exponencial hasta el final.
 */
export function renderSfx(notes, seconds, out) {
  const total = Math.max(1, Math.ceil(seconds * RATE))
  const pcm = new Float32Array(total)
  for (const note of notes) {
    const first = Math.round(note.t * RATE)
    const length = Math.round((note.duration + 0.02) * RATE)
    let phase = 0
    for (let i = 0; i < length; i += 1) {
      const index = first + i
      if (index >= total) break
      const t = i / RATE
      const progress = Math.min(1, t / note.duration)
      const frequency = note.to ? note.frequency * (note.to / note.frequency) ** progress : note.frequency
      phase = (phase + frequency / RATE) % 1
      if (index < 0) continue
      const attack = 0.006
      const level = t < attack
        ? 0.0001 + (note.volume - 0.0001) * (t / attack)
        : t < note.duration
          ? note.volume * (0.001 / note.volume) ** ((t - attack) / Math.max(0.001, note.duration - attack))
          : 0
      pcm[index] += level * sample(note.type, phase, frequency)
    }
  }
  const data = Buffer.alloc(total * 2)
  for (let i = 0; i < total; i += 1) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32_767), i * 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  writeFileSync(out, Buffer.concat([header, data]))
}

/**
 * Pasa las notas de cada parte grabada al tiempo del video unido, con la
 * misma cuenta que `joinCaptures`: cada parte arranca donde terminó la anterior.
 */
export function placeSfx(captures, notesByPart) {
  const placed = []
  let offset = 0
  captures.forEach(({ frames, endedAt }, index) => {
    const start = frames[0].at
    for (const note of notesByPart[index] ?? []) placed.push({ ...note, t: note.at - start + offset })
    offset += frames.at(-1).at - start + (endedAt - frames.at(-1).receivedAt)
  })
  return placed
}

/** Duración del video que arma `encode` con esta captura. */
export function captureSeconds({ frames, endedAt }) {
  return frames.at(-1).at - frames[0].at + (endedAt - frames.at(-1).receivedAt)
}

/** Agrega el WAV como pista de audio (AAC en .mp4, Opus en .webm) sin recodificar el video. */
export function muxAudio(video, wav) {
  const temp = video.replace(/(\.\w+)$/, '.audio$1')
  const audio = video.endsWith('.webm') ? ['-c:a', 'libopus', '-b:a', '48k'] : ['-c:a', 'aac', '-b:a', '96k']
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', video, '-i', wav,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', ...audio, '-shortest',
    ...(video.endsWith('.mp4') ? ['-movflags', '+faststart'] : []),
    temp,
  ])
  renameSync(temp, video)
}
