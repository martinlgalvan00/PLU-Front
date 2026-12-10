/**
 * Las curvas y las duraciones de la gala estética, en un solo lugar.
 *
 * Una curva para cada clase de movimiento, no la misma para todo: las
 * entradas llegan frenando largo, los viajes aceleran y frenan parejo, los
 * elementos compartidos (el nombre que cambia de lugar, la frase que pasa a
 * subtítulo) arrancan y llegan con velocidad y aceleración cero, y solo el
 * golpe usa una curva agresiva. Todas son funciones puras de 0..1 → 0..1:
 * el video sigue siendo determinista.
 */

function clamp01(value) {
  return Math.min(1, Math.max(0, value))
}

/**
 * Una cubic-bezier de CSS (P0 = 0,0 y P3 = 1,1). Para cada x busca el
 * parámetro de la curva con Newton y, si no converge, por bisección.
 */
export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  const sampleX = (s) => ((ax * s + bx) * s + cx) * s
  const sampleY = (s) => ((ay * s + by) * s + cy) * s
  const slopeX = (s) => (3 * ax * s + 2 * bx) * s + cx
  const solve = (x) => {
    let s = x
    for (let i = 0; i < 8; i += 1) {
      const error = sampleX(s) - x
      if (Math.abs(error) < 1e-7) return s
      const slope = slopeX(s)
      if (Math.abs(slope) < 1e-6) break
      s -= error / slope
    }
    let low = 0
    let high = 1
    s = x
    for (let i = 0; i < 40; i += 1) {
      const value = sampleX(s)
      if (Math.abs(value - x) < 1e-7) return s
      if (value < x) low = s
      else high = s
      s = (low + high) / 2
    }
    return s
  }
  return (p) => {
    const x = clamp01(p)
    if (x === 0 || x === 1) return x
    return sampleY(solve(x))
  }
}

/** Velocidad y aceleración cero en los dos extremos (Perlin). */
export function smootherstep(p) {
  const x = clamp01(p)
  return x * x * x * (x * (x * 6 - 15) + 10)
}

export const CURVES = Object.freeze({
  // Escudos y tipografía que entran: arrancan con decisión y se posan largo.
  reveal: cubicBezier(0.22, 1, 0.36, 1),
  // Viajes y cámara: aceleran y frenan parejo, con peso.
  move: cubicBezier(0.65, 0, 0.35, 1),
  // Cruces de escena, fundidos y salidas.
  gentle: cubicBezier(0.45, 0, 0.55, 1),
  // Un mismo elemento que cambia de lugar o de tamaño (sin saltos de velocidad
  // en los empalmes).
  shared: smootherstep,
  // La tensión antes de un golpe: arranca lenta y se carga al final.
  anticipation: cubicBezier(0.55, 0, 0.85, 0.35),
  // El golpe: la única curva agresiva.
  impact: cubicBezier(0.16, 1, 0.3, 1),
  // Lo que vuelve a su lugar después del golpe.
  recovery: cubicBezier(0.33, 1, 0.68, 1),
  // La llegada al afiche final: un frenado larguísimo.
  resolve: cubicBezier(0.25, 1, 0.5, 1),
})

// Las duraciones de referencia, en segundos (en 20 s se multiplican por el
// tempo del acto). Son puntos de partida: cada acto las ajusta a su lugar.
export const DURATIONS = Object.freeze({
  micro: 0.28,
  secondary: 0.48,
  type: 0.9,
  logo: 1.1,
  shared: 0.95,
  scene: 0.8,
  camera: 1.8,
  anticipation: 0.32,
  impact: 0.14,
  recovery: 0.65,
})

/**
 * La velocidad de una curva en `p`, de 0 (quieta) a 1 (su punto más rápido):
 * para que el desenfoque de movimiento siga a la velocidad real del elemento
 * y no a cuánto recorrió.
 */
export function speedOf(curve, p) {
  const slope = (x) => (curve(Math.min(1, x + 0.004)) - curve(Math.max(0, x - 0.004))) / 0.008
  let peak = PEAKS.get(curve)
  if (peak === undefined) {
    peak = 0
    for (let x = 0; x <= 1; x += 0.02) peak = Math.max(peak, slope(x))
    PEAKS.set(curve, peak)
  }
  return peak > 0 ? clamp01(slope(clamp01(p)) / peak) : 0
}
const PEAKS = new WeakMap()

/**
 * Ataque, pico y caída de un efecto (luz, onda, brillo), continuo en sus
 * empalmes: sube con `attack` segundos desde `at`, se sostiene `hold` y se
 * apaga en `decay`. 0 fuera del tramo.
 */
export function envelope(t, at, { attack, hold = 0, decay }) {
  const since = t - at
  if (since <= 0) return 0
  if (since < attack) return smootherstep(since / attack)
  const tail = since - attack - hold
  if (tail <= 0) return 1
  return tail < decay ? 1 - CURVES.gentle(tail / decay) : 0
}
