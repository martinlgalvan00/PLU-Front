import '../styles/pages/rulebook.css'
import '../styles/pages/institutional-pages.css'
import '../styles/pages/institutional-editorial.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, ArrowUp, BookOpen, ChevronDown } from 'lucide-react'
import { m, useScroll, useTransform } from 'motion/react'
import InstitutionalPageHero from '../components/layout/InstitutionalPageHero.jsx'
import RulebookDocShell from '../components/rulebook/RulebookDocShell.jsx'
import RulebookSummary from '../components/rulebook/RulebookSummary.jsx'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { getRulebookContent } from '../services/rulebookContentService.js'
import { useMotionConfig } from '../motion/MotionProvider.tsx'
import Reveal from '../motion/Reveal.tsx'
import { MOTION_VIEWPORT } from '../motion/tokens.ts'
import { staggerContainer, staggerItem } from '../motion/variants.ts'

/** Reduced motion / tier low: el reglamento se lee estático, sin entradas. */
function useRulebookMotion() {
  const { reducedMotion, tier } = useMotionConfig()
  return !(reducedMotion || tier === 'low')
}

/** Contenedor que escalona a sus hijos al entrar en viewport (una sola vez). */
function StaggerList({ as = 'div', children, ...rest }) {
  const animated = useRulebookMotion()
  const Tag = animated ? m[as] : as
  const motionProps = animated
    ? {
        initial: 'hidden',
        whileInView: 'visible',
        viewport: MOTION_VIEWPORT,
        variants: staggerContainer,
      }
    : {}
  return (
    <Tag {...motionProps} {...rest}>
      {children}
    </Tag>
  )
}

function StaggerItem({ as = 'div', children, ...rest }) {
  const animated = useRulebookMotion()
  const Tag = animated ? m[as] : as
  return (
    <Tag {...(animated ? { variants: staggerItem } : {})} {...rest}>
      {children}
    </Tag>
  )
}

/**
 * Barra fina de avance de lectura bajo el header. Solo vive mientras la
 * sección de lectura está en pantalla (opacity ligada al mismo progreso) y
 * anima únicamente transform + opacity.
 */
function RulebookReadingProgress({ targetRef }) {
  const animated = useRulebookMotion()
  const { scrollYProgress } = useScroll({
    target: targetRef,
    offset: ['start 40%', 'end 60%'],
  })
  const opacity = useTransform(scrollYProgress, [0, 0.015, 0.985, 1], [0, 1, 1, 0])

  if (!animated) return null

  return (
    <m.span className="rulebook-progress" style={{ opacity }} aria-hidden>
      <m.span className="rulebook-progress__fill" style={{ scaleX: scrollYProgress }} />
    </m.span>
  )
}

function RulebookSection({ children, id, index, note, title }) {
  const titleId = `${id}-title`
  return (
    <section
      className="rulebook-section rulebook-section--document"
      id={id}
      aria-labelledby={titleId}
    >
      <Reveal as="header" className="rulebook-section__head" direction="left">
        <span className="rulebook-section__index" aria-hidden>
          {index}
        </span>
        <h2 className="rulebook-section__title" id={titleId}>
          {title}
        </h2>
      </Reveal>
      <div className="rulebook-section__body">{children}</div>
      {note ? <p className="rulebook-section__note">{note}</p> : null}
    </section>
  )
}

function ChapterCards({ cards }) {
  return (
    <StaggerList className="rulebook-framework-grid">
      {cards.map((card, index) => (
        <StaggerItem as="article" key={card.title} className="rulebook-framework-card">
          <span aria-hidden>{String(index + 1).padStart(2, '0')}</span>
          <div>
            <h3>{card.title}</h3>
            <p>{card.text}</p>
          </div>
        </StaggerItem>
      ))}
    </StaggerList>
  )
}

function ChapterLifts({ lifts }) {
  return (
    <StaggerList className="rulebook-lifts-grid">
      {lifts.map((lift) => (
        <StaggerItem as="article" key={lift.id} className="rulebook-lift-card">
          <header className="rulebook-lift-card__head">
            <h3>{lift.title}</h3>
            <span className="rulebook-lift-card__section">{lift.section}</span>
          </header>
          <ul className="rulebook-lift-card__points">
            {lift.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </StaggerItem>
      ))}
    </StaggerList>
  )
}

function ChapterCanon({ canon }) {
  return (
    <StaggerList as="ol" className="rulebook-canon">
      {canon.map((rule) => (
        <StaggerItem as="li" key={rule.numeral} className="rulebook-canon__item">
          <span className="rulebook-canon__numeral" aria-hidden>
            {rule.numeral}
          </span>
          <p>{rule.text}</p>
        </StaggerItem>
      ))}
    </StaggerList>
  )
}

function AgeWeightAppendix({ ageDivisions, weightClasses, t }) {
  return (
    <div className="rulebook-chapter-appendix">
      <div className="rulebook-chapter-appendix__block" id="categorias-divisiones">
        <h3 className="rulebook-weight-grid__label">{t('pages.rulebook.divisionsTitle')}</h3>
        <StaggerList as="dl" className="rulebook-ledger rulebook-ledger--age">
          {ageDivisions.map((division) => (
            <StaggerItem key={division.title} className="rulebook-ledger__row">
              <dt>{division.title}</dt>
              <dd>{division.range}</dd>
            </StaggerItem>
          ))}
        </StaggerList>
        <p className="rulebook-section__note">{t('pages.rulebook.divisionsNote')}</p>
      </div>

      <div className="rulebook-chapter-appendix__block">
        <h3 className="rulebook-weight-grid__label">{t('pages.rulebook.weightTitle')}</h3>
        <div className="rulebook-weight-grid">
          {weightClasses.map((group) => (
            <Reveal key={group.id} className="rulebook-weight-grid__group">
              <h4 className="rulebook-weight-grid__label">{group.title}</h4>
              <div
                className="rulebook-weight-grid__scroll"
                tabIndex={0}
                role="region"
                aria-label={group.title}
              >
                <table className="rulebook-weight-table">
                  <thead>
                    <tr>
                      <th scope="col">kg</th>
                      <th scope="col">{t('pages.rulebook.rangeLabel')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.classes.map((weightClass) => (
                      <tr key={`${group.id}-${weightClass.label}`}>
                        <th scope="row">{weightClass.label}</th>
                        <td>{weightClass.range}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Reveal>
          ))}
        </div>
        <p className="rulebook-section__note">{t('pages.rulebook.weightDisclaimer')}</p>
      </div>
    </div>
  )
}

function RulebookIndex({ activeId, chapters, label, mobileLabel, onSelect }) {
  return (
    <>
      <aside className="rulebook-index" id="rulebook-index" aria-label={label}>
        <div className="rulebook-index__head">
          <BookOpen size={16} aria-hidden />
          <span>{label}</span>
        </div>
        <ol>
          {chapters.map((chapter) => (
            <li key={chapter.id}>
              <button
                type="button"
                className={activeId === chapter.id ? 'is-active' : ''}
                aria-current={activeId === chapter.id ? 'location' : undefined}
                onClick={() => onSelect(chapter.id)}
              >
                <span>{chapter.numeral || 'A'}</span>
                <strong>{chapter.title}</strong>
              </button>
            </li>
          ))}
        </ol>
      </aside>
      <div className="rulebook-index-mobile" id="rulebook-index-mobile">
        <label htmlFor="rulebook-section-select">{mobileLabel}</label>
        <span>
          <select
            id="rulebook-section-select"
            value={activeId}
            onChange={(event) => onSelect(event.target.value)}
          >
            {chapters.map((chapter) => (
              <option key={chapter.id} value={chapter.id}>
                {chapter.numeral ? `${chapter.numeral} · ` : ''}
                {chapter.title}
              </option>
            ))}
          </select>
          <ChevronDown size={16} aria-hidden />
        </span>
      </div>
    </>
  )
}

function RulebookBackToIndex({ label }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    function updateVisibility() {
      const anchor = document.getElementById('rulebook-reading-title')
      if (!anchor) {
        setVisible(false)
        return
      }
      const headerOffset = 96
      setVisible(anchor.getBoundingClientRect().bottom < headerOffset)
    }

    updateVisibility()
    window.addEventListener('scroll', updateVisibility, { passive: true })
    window.addEventListener('resize', updateVisibility)
    return () => {
      window.removeEventListener('scroll', updateVisibility)
      window.removeEventListener('resize', updateVisibility)
    }
  }, [])

  if (!visible) return null

  return (
    <button
      type="button"
      className="rulebook-back-top"
      onClick={() => {
        const target =
          document.getElementById('rulebook-reading-title') ||
          document.getElementById('rulebook-index') ||
          document.getElementById('rulebook-index-mobile')
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }}
    >
      <ArrowUp size={16} strokeWidth={1.75} aria-hidden />
      <span>{label}</span>
    </button>
  )
}

export default function RulebookPage({ onNavigate }) {
  const { locale, t } = useI18n()
  const rulebook = useMemo(() => getRulebookContent(locale), [locale])
  const [activeChapterId, setActiveChapterId] = useState(rulebook.chapters[0]?.id ?? '')
  const readingRef = useRef(null)

  useEffect(() => {
    setActiveChapterId(rulebook.chapters[0]?.id ?? '')
  }, [rulebook])

  useEffect(() => {
    const sections = rulebook.chapters
      .map((chapter) => document.getElementById(`rule-${chapter.id}`))
      .filter(Boolean)
    if (!sections.length) return undefined

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)
        const id = visible[0]?.target.id.replace(/^rule-/, '')
        if (id) setActiveChapterId(id)
      },
      { rootMargin: '-22% 0px -62% 0px', threshold: [0, 0.1, 0.35] },
    )

    sections.forEach((section) => observer.observe(section))
    return () => observer.disconnect()
  }, [rulebook])

  const downloadMeta = t('pages.rulebook.downloadMeta', {
    version: rulebook.manifest.version,
    pages: rulebook.manifest.pageCount,
  })

  function selectChapter(id) {
    setActiveChapterId(id)
    document.getElementById(`rule-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <main className="institutional-page rulebook-page--institutional">
      <InstitutionalPageHero
        className="institutional-hero--editorial"
        aside={
          <dl className="institutional-hero__ledger">
            <div>
              <dt>{t('pages.rulebook.versionLabel')}</dt>
              <dd>{rulebook.manifest.version}</dd>
            </div>
            <div>
              <dt>{t('pages.rulebook.pagesLabel')}</dt>
              <dd>{rulebook.manifest.pageCount}</dd>
            </div>
            <div>
              <dt>{t('pages.rulebook.languageLabel')}</dt>
              <dd>ES / EN</dd>
            </div>
          </dl>
        }
        breadcrumb={t('pages.rulebook.heroBreadcrumbShort')}
        description={t('pages.rulebook.heroDesc')}
        eyebrow={t('pages.rulebook.heroChapter')}
        onHome={() => onNavigate?.('home')}
        title={t('pages.rulebook.heroTitle')}
      />

      <div className="institutional-page__inner rulebook-institutional__inner">
        <Reveal as="section" variant="fade" className="rulebook-document-block" aria-labelledby="rulebook-document-title">
          <header className="rulebook-document-block__head">
            <p className="rulebook-document-block__kicker">
              01 / {t('pages.rulebook.docSectionEyebrow')}
            </p>
            <div className="rulebook-document-block__copy">
              <h2 id="rulebook-document-title">{t('pages.rulebook.docSectionTitle')}</h2>
              <p>{t('pages.rulebook.docSectionLead')}</p>
            </div>
          </header>
          <RulebookDocShell
            documents={rulebook.documents}
            downloadMeta={downloadMeta}
            locale={locale}
            manifest={rulebook.manifest}
          />
        </Reveal>

        <RulebookSummary items={rulebook.summary} />

        <section
          className="rulebook-reading"
          aria-labelledby="rulebook-reading-title"
          ref={readingRef}
        >
          <RulebookReadingProgress targetRef={readingRef} />
          <header className="institutional-section-head">
            <p className="institutional-kicker">{t('pages.rulebook.readingEyebrow')}</p>
            <div>
              <h2 id="rulebook-reading-title">{t('pages.rulebook.readingTitle')}</h2>
              <p>{t('pages.rulebook.readingDesc')}</p>
            </div>
          </header>

          <RulebookIndex
            activeId={activeChapterId}
            chapters={rulebook.chapters}
            label={t('pages.rulebook.indexTitle')}
            mobileLabel={t('pages.rulebook.indexMobileLabel')}
            onSelect={selectChapter}
          />

          <div className="rulebook-reading__content">
            {rulebook.chapters.map((chapter) => (
              <RulebookSection
                id={`rule-${chapter.id}`}
                index={chapter.numeral || 'A'}
                key={chapter.id}
                note={t('pages.rulebook.sourceNote', { section: chapter.sourceLabel })}
                title={chapter.title}
              >
                {chapter.cards ? <ChapterCards cards={chapter.cards} /> : null}
                {chapter.lifts ? <ChapterLifts lifts={chapter.lifts} /> : null}
                {chapter.canon ? <ChapterCanon canon={chapter.canon} /> : null}
                {chapter.includeAgeWeight ? (
                  <AgeWeightAppendix
                    ageDivisions={rulebook.ageDivisions}
                    weightClasses={rulebook.weightClasses}
                    t={t}
                  />
                ) : null}
              </RulebookSection>
            ))}
          </div>

          <RulebookBackToIndex label={t('pages.rulebook.backToIndex')} />
        </section>

        <Reveal as="section" variant="fade" className="rulebook-contact-band" aria-labelledby="rulebook-contact-title">
          <div>
            <p className="institutional-kicker">{t('pages.rulebook.technicalEyebrow')}</p>
            <h2 id="rulebook-contact-title">{t('pages.rulebook.technicalTitle')}</h2>
          </div>
          <button
            type="button"
            className="institutional-button institutional-button--quiet"
            onClick={() => onNavigate?.('contact')}
          >
            {t('pages.rulebook.contactCta')}
            <ArrowRight size={16} aria-hidden />
          </button>
        </Reveal>
      </div>
    </main>
  )
}
