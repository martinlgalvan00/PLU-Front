import '../../styles/components/page-skeleton.css'
import { useI18n } from '../../i18n/I18nProvider.jsx'

const TITLE_WIDTHS = ['62%', '48%', '70%', '54%', '58%', '44%']
const META_WIDTHS = ['38%', '30%', '42%', '34%', '36%', '28%']

/**
 * Skeleton de lista dentro de una página que ya llegó (calendario, archivo de
 * resultados, catálogo): fecha, titular con su línea de datos y una acción,
 * separados por hairline como las filas reales. Usa las barras y el pulso de
 * PageSkeleton y entra con la misma demora, así una respuesta rápida (o una
 * precargada) no lo muestra.
 */
export default function ListSkeleton({ rows = 4, label }) {
  const { t } = useI18n()

  return (
    <div className="list-skeleton" role="status" aria-live="polite" aria-busy="true">
      <p className="visually-hidden">{label ?? t('common.loading')}</p>
      <ul className="list-skeleton__rows" aria-hidden="true">
        {Array.from({ length: rows }, (_, row) => (
          <li key={row} className="list-skeleton__row" style={{ '--i': row }}>
            <span className="list-skeleton__date">
              <span
                className="page-skeleton__bar page-skeleton__bar--strong"
                style={{ '--w': '2.6rem' }}
              />
              <span
                className="page-skeleton__bar page-skeleton__bar--crumb"
                style={{ '--w': '2rem' }}
              />
            </span>
            <span className="list-skeleton__copy">
              <span
                className="page-skeleton__bar page-skeleton__bar--strong"
                style={{ '--w': TITLE_WIDTHS[row % TITLE_WIDTHS.length] }}
              />
              <span
                className="page-skeleton__bar"
                style={{ '--w': META_WIDTHS[row % META_WIDTHS.length] }}
              />
            </span>
            <span className="list-skeleton__action page-skeleton__bar" />
          </li>
        ))}
      </ul>
    </div>
  )
}
