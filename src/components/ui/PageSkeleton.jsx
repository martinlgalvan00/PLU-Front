import '../../styles/components/page-skeleton.css'
import { useI18n } from '../../i18n/I18nProvider.jsx'

const BAR = 'page-skeleton__bar'

function Bars({ widths, className = '' }) {
  return widths.map((width, index) => (
    <span
      key={index}
      className={`${BAR}${className ? ` ${className}` : ''}`}
      style={{ '--w': width, '--i': index }}
    />
  ))
}

/** Portada editorial de las páginas públicas: miga, antetítulo, titular y bajada. */
function PublicSkeleton() {
  return (
    <>
      <div className="page-skeleton__hero">
        <div className="page-skeleton__column">
          <Bars widths={['7rem']} className="page-skeleton__bar--crumb" />
          <Bars widths={['9rem']} className="page-skeleton__bar--eyebrow" />
          <div className="page-skeleton__title">
            <Bars
              widths={['min(34rem, 82%)', 'min(22rem, 56%)']}
              className="page-skeleton__bar--title"
            />
          </div>
          <Bars widths={['min(26rem, 74%)']} className="page-skeleton__bar--lede" />
        </div>
      </div>
      <div className="page-skeleton__body page-skeleton__column">
        <div className="page-skeleton__intro">
          <Bars widths={['8rem']} className="page-skeleton__bar--eyebrow" />
          <Bars widths={['92%', '86%', '64%']} />
        </div>
        <ul className="page-skeleton__rows">
          {[0, 1, 2, 3].map((row) => (
            <li key={row} className="page-skeleton__row" style={{ '--i': row + 3 }}>
              <span className={`${BAR} page-skeleton__bar--strong`} style={{ '--w': '62%' }} />
              <span className={BAR} style={{ '--w': '38%' }} />
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}

/** Mi cuenta: identidad (foto + nombre), pestañas y el bloque de la pestaña. */
function AccountSkeleton() {
  return (
    <div className="page-skeleton__body page-skeleton__body--account page-skeleton__column">
      <div className="page-skeleton__identity">
        <span className="page-skeleton__avatar" />
        <div className="page-skeleton__identity-copy">
          <Bars widths={['14rem']} className="page-skeleton__bar--strong" />
          <Bars widths={['9rem']} />
        </div>
      </div>
      <div className="page-skeleton__tabs">
        <Bars widths={['5.5rem', '6.5rem', '5rem', '6rem']} />
      </div>
      <div className="page-skeleton__panel">
        <Bars widths={['40%']} className="page-skeleton__bar--strong" />
        <Bars widths={['88%', '72%', '80%']} />
      </div>
    </div>
  )
}

/** Panel: título de sección, filtros y la tabla operativa. */
function AdminSkeleton() {
  return (
    <div className="page-skeleton__body page-skeleton__body--admin">
      <Bars
        widths={['12rem']}
        className="page-skeleton__bar--title page-skeleton__bar--admin-title"
      />
      <div className="page-skeleton__tabs">
        <Bars widths={['10rem', '7rem', '7rem']} />
      </div>
      <div className="page-skeleton__table">
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <div key={row} className="page-skeleton__table-row" style={{ '--i': row }}>
            <span className={`${BAR} page-skeleton__bar--strong`} style={{ '--w': '78%' }} />
            <span className={BAR} style={{ '--w': '64%' }} />
            <span className={BAR} style={{ '--w': '52%' }} />
            <span className={BAR} style={{ '--w': '36%' }} />
          </div>
        ))}
      </div>
    </div>
  )
}

const VARIANTS = {
  public: PublicSkeleton,
  account: AccountSkeleton,
  admin: AdminSkeleton,
}

/**
 * Esqueleto de sección mientras baja su chunk: anticipa la forma de lo que
 * viene (la portada de una página pública, la cuenta o el panel) para que la
 * llegada sea un relleno, no un salto. Queda visible todo el tiempo que dura
 * la espera. Si la sección ya estaba precargada, no se monta.
 */
export default function PageSkeleton({ variant = 'public', label }) {
  const { t } = useI18n()
  const Variant = VARIANTS[variant] ?? PublicSkeleton
  return (
    <div
      className={`page-skeleton page-skeleton--${VARIANTS[variant] ? variant : 'public'}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="visually-hidden">{label ?? t('common.loading')}</span>
      <div aria-hidden="true">
        <Variant />
      </div>
    </div>
  )
}
