import { ChevronRight } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import HeroTitleWords from '../ui/HeroTitleWords.jsx'

export default function InstitutionalPageHero({
  actions,
  aside,
  breadcrumb,
  className = '',
  description,
  eyebrow,
  // Solo si comunica algo (el 404); sin numeración decorativa.
  index = null,
  // Material de ambiente (backgrounds.css): con él la portada es una banda
  // oscura a sangre con la entrada de hero-band.css. Cada página elige el suyo.
  material = null,
  onHome,
  title,
}) {
  const { t } = useI18n()
  const titleId = `institutional-hero-${String(breadcrumb)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}`

  const bandClass = material
    ? ` institutional-hero--banded surface-dark-island bg-surface bg-surface--${material}`
    : ''

  return (
    <section
      className={`institutional-hero ${aside ? 'institutional-hero--with-aside' : 'institutional-hero--solo'}${bandClass} ${className}`.trim()}
      aria-labelledby={titleId}
    >
      <div className="institutional-hero__inner">
        <nav className="institutional-hero__breadcrumb" aria-label="Breadcrumb">
          <button type="button" onClick={onHome}>
            {t('design.home')}
          </button>
          <ChevronRight size={12} aria-hidden />
          <span aria-current="page">{breadcrumb}</span>
        </nav>

        <div className="institutional-hero__grid">
          <div className="institutional-hero__copy">
            <p className="institutional-hero__eyebrow">
              {index ? <span>{index}</span> : null}
              {eyebrow}
            </p>
            <h1 id={titleId}>{material ? <HeroTitleWords>{title}</HeroTitleWords> : title}</h1>
            <p className="institutional-hero__description">{description}</p>
            {actions ? <div className="institutional-hero__actions">{actions}</div> : null}
          </div>
          {aside ? <div className="institutional-hero__aside">{aside}</div> : null}
        </div>
      </div>
    </section>
  )
}
