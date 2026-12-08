import { MODALITY_LIFTS } from '../../lib/modalityLifts.js'

/**
 * Qué levanta cada modalidad, dibujado como una barra con tres discos:
 * sentadilla, banco y peso muerto, en ese orden. El disco lleno es un
 * movimiento que la modalidad incluye; el contorno, uno que no.
 *
 * Es decorativo para el lector de pantalla: la tarjeta ya nombra los
 * movimientos en texto.
 */
const LIFT_ORDER = ['squat', 'bench', 'deadlift']
const PLATE_X = [9, 15, 21]

export default function LiftSetGlyph({ modality, size = 30 }) {
  const lifts = MODALITY_LIFTS[modality] ?? []
  return (
    <svg
      className="lift-glyph"
      width={size}
      height={size}
      viewBox="0 0 30 30"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M2 15h26" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.55" />
      {LIFT_ORDER.map((lift, index) => {
        const on = lifts.includes(lift)
        return (
          <rect
            key={lift}
            className={on ? 'lift-glyph__plate is-on' : 'lift-glyph__plate'}
            x={PLATE_X[index] - 2}
            y="7"
            width="4"
            height="16"
            rx="1.4"
            fill={on ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="1.25"
            opacity={on ? 1 : 0.4}
          />
        )
      })}
    </svg>
  )
}
