import { useId, useMemo } from 'react'
import { guillocheRosette } from '../../lib/documentSecurityPattern.js'

/**
 * Sello institucional de los documentos oficiales: doble anillo, leyenda
 * circular, roseta propia del documento y el año de emisión. Es un sello
 * visual (identidad y dificultad de copia prolija), no una firma: la
 * autenticidad está en el código verificable de la misma hoja.
 */
export default function OfficialSeal({ seedText, year, legend, className = '' }) {
  const id = useId().replace(/:/g, '')
  const rosette = useMemo(() => guillocheRosette(seedText, { size: 64, stepsPerTurn: 60 }), [seedText])
  const text = `${legend} • ${legend} • `

  return (
    <svg
      className={`official-seal ${className}`.trim()}
      viewBox="0 0 120 120"
      role="img"
      aria-label={legend}
    >
      <defs>
        <path id={`seal-ring-${id}`} d="M60 60 m-45 0 a45 45 0 1 1 90 0 a45 45 0 1 1 -90 0" />
      </defs>
      <circle cx="60" cy="60" r="57" className="official-seal__ring" />
      <circle cx="60" cy="60" r="54" className="official-seal__ring official-seal__ring--thin" />
      <circle cx="60" cy="60" r="36" className="official-seal__ring official-seal__ring--thin" />
      <text className="official-seal__legend">
        <textPath href={`#seal-ring-${id}`} textLength="282" lengthAdjust="spacing">
          {text}
        </textPath>
      </text>
      <g transform="translate(28 28)" className="official-seal__rosette">
        {rosette.map((d, index) => (
          <path key={index} d={d} />
        ))}
      </g>
      <text x="60" y="58" textAnchor="middle" className="official-seal__mark">
        PLU
      </text>
      <text x="60" y="72" textAnchor="middle" className="official-seal__year">
        {year}
      </text>
    </svg>
  )
}
