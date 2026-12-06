/**
 * Destacados de un meet en orden: el rango sale del propio dato ("1° Open Raw…"),
 * no de la posición, así una muestra con tres ganadores de categoría no se lee
 * como un 1-2-3 que no existió.
 */
function splitPlace(place = '') {
  const [rank = '', ...rest] = String(place).trim().split(' ')
  return { rank, division: rest.join(' ') }
}

export default function ResultsTopThree({ results = [], label, className = '' }) {
  if (!results.length) return null

  return (
    <ol className={`results-top ${className}`.trim()} aria-label={label}>
      {results.slice(0, 3).map((result, index) => {
        const { rank, division } = splitPlace(result.place)
        return (
          <li
            key={`${result.athlete}-${index}`}
            className={`results-top__item${index === 0 ? ' results-top__item--lead' : ''}`}
          >
            <span className="results-top__rank">{rank}</span>
            <span className="results-top__body">
              <span className="results-top__name">{result.athlete}</span>
              {division ? <span className="results-top__division">{division}</span> : null}
            </span>
            <span className="results-top__total">{result.total}</span>
          </li>
        )
      })}
    </ol>
  )
}
