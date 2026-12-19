import '../../styles/components/page-skeleton.css'
import { useI18n } from '../../i18n/I18nProvider.jsx'

const BAR = 'page-skeleton__bar'

/**
 * Esqueleto del calendario mientras llega el catálogo. Copia la barra de
 * filtros, la fila del meet y el tablero con su ficha, para que la espera
 * ocupe el mismo lugar que la página real.
 */
export default function EventsCatalogSkeleton({ label }) {
  const { t } = useI18n()

  return (
    <div className="events-catalog-skeleton" role="status" aria-live="polite" aria-busy="true">
      <p className="visually-hidden">{label ?? t('common.loading')}</p>
      <div aria-hidden="true">
        <div className="events-catalog-skeleton__toolbar">
          <span className={`${BAR} events-catalog-skeleton__pill`} style={{ '--w': '4.2rem' }} />
          <span className={`${BAR} events-catalog-skeleton__pill`} style={{ '--w': '5.4rem' }} />
          <span className={`${BAR} events-catalog-skeleton__pill`} style={{ '--w': '5.6rem' }} />
          <span className={`${BAR} events-catalog-skeleton__pill`} style={{ '--w': '6.2rem' }} />
        </div>
        <div className="events-catalog-skeleton__row">
          <span className="events-catalog-skeleton__date">
            <span className={`${BAR} ${BAR}--strong`} style={{ '--w': '2.8rem' }} />
            <span className={`${BAR} ${BAR}--crumb`} style={{ '--w': '2rem' }} />
          </span>
          <span className="events-catalog-skeleton__copy">
            <span className={`${BAR} ${BAR}--strong`} style={{ '--w': '46%' }} />
            <span className={BAR} style={{ '--w': '32%' }} />
          </span>
          <span className={`${BAR} events-catalog-skeleton__action`} />
        </div>
        <div className="events-catalog-skeleton__board">
          <div className="events-catalog-skeleton__calendar">
            <span className={`${BAR} ${BAR}--strong`} style={{ '--w': '8rem' }} />
            <div className="events-catalog-skeleton__days">
              {Array.from({ length: 35 }, (_, index) => (
                <span key={index} className={`${BAR} events-catalog-skeleton__day`} />
              ))}
            </div>
          </div>
          <div className="events-catalog-skeleton__panel">
            <span className={`${BAR} ${BAR}--crumb`} style={{ '--w': '6rem' }} />
            <span className={`${BAR} ${BAR}--strong events-catalog-skeleton__panel-date`} />
            <span className={`${BAR} ${BAR}--strong`} style={{ '--w': '78%' }} />
            <span className={BAR} style={{ '--w': '54%' }} />
            <span className={`${BAR} events-catalog-skeleton__action`} />
          </div>
        </div>
      </div>
    </div>
  )
}
