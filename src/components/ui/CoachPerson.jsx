import '../../styles/components/coach-person.css'

/** "Emanuel Castelli" → "EC"; un solo nombre → su primera letra. */
function personInitials(fullName) {
  const words = String(fullName ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return ''
  const first = words[0][0] ?? ''
  const last = words.length > 1 ? (words[words.length - 1][0] ?? '') : ''
  return `${first}${last}`.toLocaleUpperCase('es-AR')
}

/**
 * Una persona tal como aparece en el buscador de entrenador/a: iniciales,
 * nombre y, debajo, equipo · ciudad. La misma pieza es resultado de búsqueda,
 * entrenador/a ya elegido y vista previa de "Soy entrenador/a": lo que uno ve
 * de sí es exactamente lo que ven los demás.
 *
 * `name` admite nodos (el nombre con lo tipeado resaltado). Sin foto a
 * propósito: el buscador no la expone.
 */
export default function CoachPerson({ fullName, name, meta, size = 'md' }) {
  return (
    <span className={`coach-person coach-person--${size}`}>
      <span className="coach-person__mono" aria-hidden>
        {personInitials(fullName)}
      </span>
      <span className="coach-person__text">
        <span className="coach-person__name">{name ?? fullName}</span>
        {meta ? <span className="coach-person__meta">{meta}</span> : null}
      </span>
    </span>
  )
}
