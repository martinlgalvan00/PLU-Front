import { ChevronRight } from 'lucide-react'
import { m } from 'motion/react'

import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { heroSequenceItem, heroStaggerContainer } from '../../motion/variants.ts'
import HeroTitleWords from '../ui/HeroTitleWords.jsx'

export default function PluPageHero({
  align = 'center',
  aside,
  breadcrumbLabel,
  chapter,
  children,
  className = '',
  // Páginas de listado (Calendario, Resultados, Récords): banda baja y bajada
  // al costado del título, así lo que la persona vino a buscar entra en el
  // primer pantallazo.
  compact = false,
  description,
  // Material de ambiente (backgrounds.css): con él, la portada es una banda
  // oscura a sangre con titular display. Cada página elige el suyo.
  material = null,
  onHome,
  title,
  variant = 'index',
}) {
  const { t } = useI18n()
  const { reducedMotion } = useMotionConfig()
  const alignClass = align === 'start' ? ' plu-page-hero--start' : ''
  const asideClass = aside ? ' plu-page-hero--with-aside' : ' plu-page-hero--solo'
  const materialClass = material
    ? ` plu-page-hero--banded surface-dark-island bg-surface bg-surface--${material}`
    : ''
  const compactClass = compact ? ' plu-page-hero--compact' : ''
  const rootClass =
    `plu-page-hero plu-page-hero--${variant} plu-page-hero--motion${alignClass}${asideClass}${materialClass}${compactClass} ${className}`.trim()

  const Root = reducedMotion ? 'header' : m.header
  const Breadcrumb = reducedMotion ? 'nav' : m.nav
  const Chapter = reducedMotion ? 'p' : m.p
  // En banda el titular entra palabra por palabra por CSS (hero-band.css):
  // el h1 no anima entero para no sumar dos entradas.
  const Title = reducedMotion || material ? 'h1' : m.h1
  const Description = reducedMotion ? 'p' : m.p
  const Extra = reducedMotion ? 'div' : m.div
  const Aside = reducedMotion ? 'aside' : m.aside
  const itemProps = reducedMotion ? {} : { variants: heroSequenceItem }
  const titleProps = reducedMotion || material ? {} : { variants: heroSequenceItem }
  const rootProps = reducedMotion
    ? {}
    : { initial: 'hidden', animate: 'visible', variants: heroStaggerContainer }

  return (
    <Root className={rootClass} {...rootProps}>
      <div className="plu-page-hero__inner">
        <div className="plu-page-hero__copy">
          <Breadcrumb className="plu-page-hero__breadcrumb" aria-label="Breadcrumb" {...itemProps}>
            <button type="button" onClick={onHome}>
              {t('design.home')}
            </button>
            <ChevronRight size={12} aria-hidden />
            <span aria-current="page">{breadcrumbLabel}</span>
          </Breadcrumb>
          {chapter ? (
            <Chapter className="plu-page-hero__chapter" {...itemProps}>
              {chapter}
            </Chapter>
          ) : null}
          <Title className="plu-page-hero__title" {...titleProps}>
            {material ? <HeroTitleWords>{title}</HeroTitleWords> : title}
          </Title>
          {description ? (
            <Description className="plu-page-hero__desc" {...itemProps}>
              {description}
            </Description>
          ) : null}
          {children ? (
            <Extra className="plu-page-hero__extra" {...itemProps}>
              {children}
            </Extra>
          ) : null}
        </div>
        {aside ? (
          <Aside className="plu-page-hero__aside" {...itemProps}>
            {aside}
          </Aside>
        ) : null}
      </div>
    </Root>
  )
}
