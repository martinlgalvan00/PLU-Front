import { cubicBezier } from './cinematicMotion.js'

/**
 * La dirección de cada perfil (11/12, "Gala — Cinematic Signature"): no solo
 * cuánto pesan los golpes, sino CÓMO se mueve y con qué materiales se ve la
 * pieza. El motor es uno solo; cada perfil decide, de forma declarativa:
 *
 *   - las curvas de las llegadas y de las salidas,
 *   - por dónde viajan los escudos y cuánto giran,
 *   - cómo salen (la cámara que pasa entre ellos, o la luz que los funde),
 *   - cómo se revela el apellido y el número,
 *   - el carácter de las partículas (calmas y laminares o vivas y turbulentas),
 *   - la luz de la foto.
 *
 * El perfil de movimiento (cinematico · elegante · intenso) nunca cambia el
 * último cuadro: la imagen fija es la misma para los tres (la caché del modal
 * no distingue perfiles). El material (atlántico · obsidiana) sí: es otra luz.
 */

export const DIRECTIONS = Object.freeze({
  // Profundidad, equilibrio entre fuerza y elegancia: la cámara viaja.
  cinematico: Object.freeze({
    id: 'cinematico',
    // Llegada: arranca firme y frena largo.
    arrive: cubicBezier(0.3, 0, 0.15, 1),
    intro: Object.freeze({
      exit: 'depth',
      // Giro de cada escudo mientras viaja a su lugar (rad) y curva del arco (px).
      yaw: 0.42,
      arc: 70,
      // La salida: cuánto se abren hacia los costados (px) y cuánto crecen.
      part: 640,
      grow: 0.85,
      bezel: 1,
    }),
    reveal: 'sculpt',
    count: 'sculpt',
    particles: Object.freeze({ embers: 1, turbulence: 1, shock: 1, glints: 1 }),
    photo: Object.freeze({ contrast: 1.12, key: 0.55 }),
  }),
  // Publicidad editorial de lujo: movimientos amplios y continuos, la luz
  // hace las transiciones, los golpes no empujan.
  elegante: Object.freeze({
    id: 'elegante',
    arrive: cubicBezier(0.45, 0, 0.05, 1),
    intro: Object.freeze({
      exit: 'light',
      yaw: 0.24,
      arc: 120,
      part: 0,
      grow: 0.12,
      bezel: 1,
    }),
    reveal: 'light',
    count: 'light',
    particles: Object.freeze({ embers: 0.45, turbulence: 0.45, shock: 0.55, glints: 1.25 }),
    photo: Object.freeze({ contrast: 1.04, key: 0.4 }),
  }),
  // Tráiler deportivo: aceleraciones, golpes contundentes, contraste.
  intenso: Object.freeze({
    id: 'intenso',
    arrive: cubicBezier(0.6, 0, 0.08, 1),
    intro: Object.freeze({
      exit: 'depth',
      yaw: 0.62,
      arc: 46,
      part: 820,
      grow: 1.25,
      bezel: 1.2,
    }),
    reveal: 'slam',
    count: 'slam',
    particles: Object.freeze({ embers: 1.7, turbulence: 1.6, shock: 1.6, glints: 0.8 }),
    photo: Object.freeze({ contrast: 1.24, key: 0.7 }),
  }),
})

/**
 * Los materiales: la luz, el metal de los textos y el trato de la foto.
 *   atlantico: hielo y celeste, foto en B/N con viraje atlántico.
 *   obsidiana: negro profundo, plata satinada, grafito y titanio; foto
 *     monocroma neutra, luz de contorno y reflejos selectivos. Los escudos
 *     conservan sus colores.
 */
export const MATERIALS = Object.freeze({
  atlantico: Object.freeze({
    id: 'atlantico',
    mono: false,
    // El acento de los datos (categoría, DÍAS, la fecha chica).
    accent: [117, 191, 234],
    // El metal de los titulares: arriba, medio y abajo.
    metal: Object.freeze(['#ffffff', '#dceefb', '#9cc7e6']),
    sheen: [214, 236, 252],
    ember: [255, 210, 120],
    ring: [190, 224, 248],
  }),
  obsidiana: Object.freeze({
    id: 'obsidiana',
    mono: true,
    accent: [196, 204, 214],
    metal: Object.freeze(['#ffffff', '#e4e7ea', '#8e959d']),
    sheen: [238, 240, 243],
    ember: [226, 230, 236],
    ring: [214, 218, 224],
  }),
})

/** La dirección de un perfil (cualquier otro valor cae en el cinematográfico). */
export function directionOf(id) {
  return DIRECTIONS[id] ?? DIRECTIONS.cinematico
}

/** El material de un estilo (cualquier otro valor cae en atlántico). */
export function materialOf(id) {
  return MATERIALS[id] ?? MATERIALS.atlantico
}

/**
 * El relleno de un titular con el metal del material, de arriba a la base
 * (`fallback`: el de siempre para atlántico, así su afiche no cambia).
 */
export function materialFill(material, fallback) {
  if (!material?.mono) return fallback
  return (ctx, baseline, size) => {
    const [top, mid, low] = material.metal
    const gradient = ctx.createLinearGradient(0, baseline - size * 0.74, 0, baseline + size * 0.02)
    gradient.addColorStop(0, top)
    gradient.addColorStop(0.5, mid)
    gradient.addColorStop(1, low)
    return gradient
  }
}

/** Un color de material como texto CSS. */
export const rgbaOf = (rgb, alpha = 1) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
