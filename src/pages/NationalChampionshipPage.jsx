import '../styles/pages/national.css'
import { useMemo, useRef } from 'react'
import { ArrowDown, ArrowRight, ExternalLink } from 'lucide-react'
import { m, useScroll, useSpring } from 'motion/react'
import anthemSrc from '../assets/audio/himno-nacional-argentino.mp3'
import mapAvif from '../assets/atmosphere/map-1280.avif'
import mapAvif720 from '../assets/atmosphere/map-720.avif'
import mapWebp from '../assets/atmosphere/map-1280.webp'
import mapWebp720 from '../assets/atmosphere/map-720.webp'
import AnthemPlayer from '../components/ui/AnthemPlayer.jsx'
import FAQAccordion from '../components/ui/FAQAccordion.jsx'
import NationalSoonHero from '../components/ui/NationalSoonHero.jsx'
import Reveal from '../components/ui/Reveal.jsx'
import ResponsivePhoto from '../components/ui/ResponsivePhoto.jsx'
import { useContent } from '../hooks/useContent.js'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { formatDayMonth } from '../lib/format.js'
import { useMotionConfig } from '../motion/MotionProvider.tsx'
import { MOTION_STAGGER_BY_TIER } from '../motion/tokens.ts'
import { heroSequenceItem, heroTitleLine } from '../motion/variants.ts'
import {
  daysUntilNational,
  getCurrentNationalEdition,
  getNationalSources,
  getPastNationalEditions,
  resolveNationalPhase,
} from '../services/nationalChampionshipService.js'

function scrollToId(id) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '')
}

/** Rango de fechas legible; null si la edición no tiene fecha confirmada. */
function formatEditionDates(edition, locale) {
  if (!edition?.startsAt) return null
  const start = formatDayMonth(edition.startsAt.slice(0, 10), locale)
  if (!edition.endsAt || edition.endsAt.slice(0, 10) === edition.startsAt.slice(0, 10)) {
    return `${start} ${edition.year}`
  }
  return `${start} – ${formatDayMonth(edition.endsAt.slice(0, 10), locale)} ${edition.year}`
}

/** Línea de progreso del recorrido: crece con el scroll de la sección. */
function RoadProgress({ targetRef, still }) {
  const { scrollYProgress } = useScroll({ target: targetRef, offset: ['start 70%', 'end 60%'] })
  const scaleY = useSpring(scrollYProgress, { stiffness: 140, damping: 30, mass: 0.4 })
  if (still) return <span className="national-road__progress is-still" aria-hidden />
  return <m.span className="national-road__progress" style={{ scaleY }} aria-hidden />
}

export default function NationalChampionshipPage({ onNavigate, onSelectEvent, events = [] }) {
  const { NATIONAL_CHAMPIONSHIP: copy } = useContent()
  const { locale } = useI18n()
  const { reducedMotion, tier } = useMotionConfig()
  const roadRef = useRef(null)

  const now = useMemo(() => new Date(), [])
  const edition = useMemo(() => getCurrentNationalEdition(undefined, now), [now])
  const pastEditions = useMemo(() => getPastNationalEditions(undefined, now), [now])
  const phase = resolveNationalPhase(edition, now)
  const sources = getNationalSources(edition)
  const days = daysUntilNational(edition, now)
  const pending = copy.meta.pending
  const dates = formatEditionDates(edition, locale)
  const venue = [edition?.venue, edition?.city].filter(Boolean).join(' · ') || null
  const registrationEvent = edition?.registration?.eventSlug
    ? events.find((event) => event?.slug === edition.registration.eventSlug)
    : null
  const canRegister = phase === 'registration_open' && Boolean(registrationEvent)
  const hasResults = phase === 'results_published' && Boolean(edition?.resultsEventSlug)

  const heroStagger = useMemo(() => {
    const { step, delayChildren } = MOTION_STAGGER_BY_TIER[tier]
    return { hidden: {}, visible: { transition: { staggerChildren: step, delayChildren } } }
  }, [tier])

  const Copy = reducedMotion ? 'div' : m.div
  const Title = reducedMotion ? 'h1' : m.h1
  const Line = reducedMotion ? 'span' : m.span
  const Item = reducedMotion ? 'p' : m.p
  const Actions = reducedMotion ? 'div' : m.div
  const copyProps = reducedMotion
    ? {}
    : { initial: 'hidden', animate: 'visible', variants: heroStagger }
  const titleProps = reducedMotion ? {} : { variants: heroStagger }
  const lineProps = reducedMotion ? {} : { variants: heroTitleLine }
  const itemProps = reducedMotion ? {} : { variants: heroSequenceItem }
  const anthemCopy = {
    title: copy.anthem.title,
    credit: copy.anthem.credit,
    playLabel: copy.anthem.play,
    pauseLabel: copy.anthem.pause,
    seekLabel: copy.anthem.seek,
    volumeLabel: copy.anthem.volume,
    muteLabel: copy.anthem.mute,
    unmuteLabel: copy.anthem.unmute,
    errorLabel: copy.anthem.error,
    retryLabel: copy.anthem.retry,
  }

  // Edición sin publicar: solo la portada, con el himno y su pausa a la vista.
  if (edition?.comingSoon) {
    return (
      <main className="national-page national-page--soon">
        <NationalSoonHero
          eyebrow={`PLU Argentina · ${fill(copy.meta.edition, { year: edition.year })}`}
          title={copy.hero.titleLead}
          status={copy.soon.title}
          lead={copy.soon.lead}
          year={edition.year}
          anthemSrc={anthemSrc}
          anthemCopy={anthemCopy}
        />
      </main>
    )
  }

  function primaryHeroAction() {
    if (canRegister) {
      onSelectEvent?.(registrationEvent)
      return
    }
    if (hasResults) {
      onNavigate?.('results', { eventSlug: edition.resultsEventSlug })
      return
    }
    scrollToId('como-participar')
  }

  const primaryLabel = canRegister
    ? copy.hero.ctaRegister
    : hasResults
      ? copy.hero.ctaResults
      : copy.hero.ctaParticipate
  const PrimaryIcon = canRegister || hasResults ? ArrowRight : ArrowDown

  const infoRows = [
    { key: 'dates', label: copy.info.rows.dates, value: dates },
    { key: 'venue', label: copy.info.rows.venue, value: venue },
    {
      key: 'registration',
      label: copy.info.rows.registration,
      value: phase === 'announced' && !edition?.registration?.opensAt ? null : copy.phases[phase],
    },
    {
      key: 'qualification',
      label: copy.info.rows.qualification,
      value: copy.info.rows.qualificationValue,
    },
    {
      key: 'minimumTotals',
      label: copy.info.rows.minimumTotals,
      value: edition?.qualification?.minimumTotalsUrl ? copy.info.openDocument : null,
      href: edition?.qualification?.minimumTotalsUrl ?? null,
    },
    {
      key: 'qualifyingEvents',
      label: copy.info.rows.qualifyingEvents,
      value: edition?.qualification?.qualifyingEvents ?? null,
    },
    { key: 'primeTime', label: copy.info.rows.primeTime, value: copy.info.rows.primeTimeValue },
    {
      key: 'primeTimeSlots',
      label: copy.info.rows.primeTimeSlots,
      value: edition?.primeTime?.slots != null ? String(edition.primeTime.slots) : null,
    },
    {
      key: 'rulebook',
      label: copy.info.rows.rulebook,
      value: copy.info.rows.rulebookValue,
      view: 'rulebook',
    },
  ]

  const confirmedRows = infoRows.filter((row) => row.value)
  const pendingRows = infoRows.filter((row) => !row.value)

  return (
    <main className="national-page">
      {/* ── Portada: oscura en ambos temas, la seda como material ── */}
      <header className="national-hero surface-dark-island bg-surface bg-surface--silk bg-surface--grain">
        <div className="national-hero__inner">
          <Copy className="national-hero__copy" {...copyProps}>
            <Item className="national-hero__eyebrow" {...itemProps}>
              PLU Argentina · {fill(copy.meta.edition, { year: edition?.year ?? '' })}
            </Item>
            <span className="national-rule national-hero__rule" aria-hidden />
            <Title className="national-hero__title" {...titleProps}>
              <Line className="national-hero__title-lead" {...lineProps}>
                {copy.hero.titleLead}
              </Line>{' '}
              <Line className="national-hero__title-accent" {...lineProps}>
                {copy.hero.titleAccent}
              </Line>
            </Title>
            <Item className="national-hero__lead" {...itemProps}>
              {copy.hero.lead}
            </Item>
            <Actions className="national-hero__actions" {...itemProps}>
              <button
                type="button"
                className="btn btn--gold national-hero__cta motion-icon-shift"
                onClick={primaryHeroAction}
              >
                {primaryLabel}
                <PrimaryIcon size={16} aria-hidden className="motion-icon-shift__target" />
              </button>
              <button
                type="button"
                className="national-hero__link"
                onClick={() => onNavigate?.('rulebook')}
              >
                {copy.hero.ctaRulebook}
                <ArrowRight size={14} aria-hidden />
              </button>
            </Actions>
            {/* El himno acompaña la edición publicada: discreto para no
                disputarle la portada a la acción principal. */}
            <Actions className="national-hero__anthem" {...itemProps}>
              <AnthemPlayer src={anthemSrc} quiet {...anthemCopy} />
            </Actions>
          </Copy>

          <dl className="national-hero__ledger" aria-label={copy.info.title}>
            <div>
              <dt>{copy.hero.ledgerEdition}</dt>
              <dd>{edition?.year ?? pending}</dd>
            </div>
            <div>
              <dt>{copy.hero.ledgerStatus}</dt>
              <dd>
                <span className="national-hero__status-dot" aria-hidden />
                {copy.phases[phase]}
              </dd>
            </div>
            {dates || venue ? (
              <>
                <div>
                  <dt>{copy.hero.ledgerDate}</dt>
                  <dd className={dates ? undefined : 'is-pending'}>
                    {dates ?? pending}
                    {days != null ? (
                      <span className="national-hero__countdown">
                        {fill(copy.hero.countdown, { days })}
                      </span>
                    ) : null}
                  </dd>
                </div>
                <div>
                  <dt>{copy.hero.ledgerVenue}</dt>
                  <dd className={venue ? undefined : 'is-pending'}>{venue ?? pending}</dd>
                </div>
              </>
            ) : (
              // Sin fecha ni sede publicadas, una sola casilla pendiente y la
              // otra para lo que ya está confirmado.
              <>
                <div>
                  <dt>{copy.hero.ledgerQualification}</dt>
                  <dd>{copy.hero.ledgerQualificationValue}</dd>
                </div>
                <div>
                  <dt>{copy.hero.ledgerDateVenue}</dt>
                  <dd className="is-pending">{pending}</dd>
                </div>
              </>
            )}
          </dl>
        </div>
      </header>

      {/* ── Manifiesto ── */}
      <section className="national-manifesto" aria-labelledby="national-manifesto-title">
        <div className="national-manifesto__inner">
          <Reveal className="national-manifesto__copy" variant="up">
            <p className="national-eyebrow">{copy.manifesto.eyebrow}</p>
            <h2 id="national-manifesto-title" className="national-heading">
              {copy.manifesto.title}
            </h2>
            {copy.manifesto.paragraphs.map((paragraph) => (
              <p key={paragraph} className="national-manifesto__text">
                {paragraph}
              </p>
            ))}
            <blockquote className="national-manifesto__quote">
              <p>{copy.manifesto.quote}</p>
            </blockquote>
          </Reveal>
          <Reveal className="national-manifesto__map surface-dark-island" variant="fade">
            <ResponsivePhoto
              className="national-manifesto__map-img"
              avif={{ 720: mapAvif720, 1280: mapAvif }}
              webp={{ 720: mapWebp720, 1280: mapWebp }}
              src={mapWebp}
              alt=""
              loading="lazy"
              sizes="(min-width: 900px) 40vw, 90vw"
            />
          </Reveal>
        </div>
      </section>

      {/* ── Road to Nationals ── */}
      <section
        className="national-road"
        id="como-participar"
        aria-labelledby="national-road-title"
        ref={roadRef}
      >
        <div className="national-road__inner">
          <header className="national-road__head">
            <p className="national-eyebrow">{copy.road.eyebrow}</p>
            <h2 id="national-road-title" className="national-heading">
              {copy.road.title}
            </h2>
            <p className="national-lead">{copy.road.lead}</p>
          </header>

          <div className="national-road__track">
            <span className="national-road__rail" aria-hidden />
            <RoadProgress targetRef={roadRef} still={reducedMotion} />
            <ol className="national-road__steps" aria-labelledby="national-road-title">
              {copy.road.steps.map((step, index) => (
                <Reveal
                  as="li"
                  key={step.id}
                  className={`national-road__step${
                    step.id === 'prime-time' ? ' national-road__step--branch' : ''
                  }${index === copy.road.steps.length - 1 ? ' national-road__step--goal' : ''}`}
                  variant="up"
                >
                  <span className="national-road__index" aria-hidden>
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <div className="national-road__body">
                    {step.tag ? <p className="national-road__tag">{step.tag}</p> : null}
                    <h3 className="national-road__title">{step.title}</h3>
                    <p className="national-road__text">{step.text}</p>
                    {step.action ? (
                      <button
                        type="button"
                        className="national-road__action motion-icon-shift"
                        onClick={() =>
                          step.action.anchor
                            ? scrollToId(step.action.anchor)
                            : onNavigate?.(step.action.view)
                        }
                      >
                        {step.action.label}
                        <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
                      </button>
                    ) : null}
                  </div>
                </Reveal>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* ── Prime Time ── */}
      <section
        className="national-prime surface-dark-island bg-surface bg-surface--steel"
        id="prime-time"
        aria-labelledby="national-prime-title"
      >
        <div className="national-prime__inner">
          <Reveal className="national-prime__head" variant="up">
            <div className="national-prime__head-title">
              <p className="national-eyebrow">
                {fill(copy.meta.edition, { year: edition?.year ?? '' })}
              </p>
              <h2 id="national-prime-title" className="national-prime__title">
                {copy.primeTime.title}
              </h2>
              <p className="national-prime__lead">{copy.primeTime.lead}</p>
            </div>
            <p className="national-prime__what">{copy.primeTime.what}</p>
          </Reveal>

          {/* Escalera de selección: cada nivel se angosta y entre nivel y
              nivel va el filtro que lo separa. Sin números inventados. */}
          <ol className="national-prime__ladder" aria-label={copy.primeTime.gatesLabel}>
            {copy.primeTime.tiers.map((tier, index) => {
              const gate = copy.primeTime.gates[index]
              const top = index === copy.primeTime.tiers.length - 1
              return (
                <Reveal
                  as="li"
                  key={tier.id}
                  className={`national-prime__tier national-prime__tier--${index + 1}`}
                  variant="up"
                >
                  <div className="national-prime__bar">
                    <span className="national-prime__tier-label">{tier.label}</span>
                    <span className="national-prime__tier-sub">{tier.sub}</span>
                    {top ? (
                      <span className="national-prime__tier-meta">
                        {copy.primeTime.slots}:{' '}
                        <strong>
                          {edition?.primeTime?.slots != null
                            ? String(edition.primeTime.slots)
                            : pending}
                        </strong>
                      </span>
                    ) : null}
                  </div>
                  {gate ? (
                    <div className="national-prime__gate">
                      <h3 className="national-prime__gate-title">
                        <span>{gate.step}</span> {gate.title}
                      </h3>
                      <p className="national-prime__gate-rule">{gate.rule}</p>
                      <p className="national-prime__gate-text">{gate.text}</p>
                    </div>
                  ) : null}
                </Reveal>
              )
            })}
          </ol>

          <Reveal className="national-prime__note" variant="up">
            <div className="national-prime__note-head">
              <p className="national-eyebrow">{copy.primeTime.note.eyebrow}</p>
              <h3 className="national-prime__note-title">{copy.primeTime.note.title}</h3>
            </div>
            {[copy.primeTime.note.keeps, copy.primeTime.note.changes].map((group, index) => (
              <div
                key={group.label}
                className={`national-prime__note-col${index === 1 ? ' national-prime__note-col--changes' : ''}`}
              >
                <h4 className="national-prime__note-label">{group.label}</h4>
                <ul>
                  {group.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </Reveal>
        </div>
      </section>

      {/* ── Información oficial ── */}
      <section className="national-info" aria-labelledby="national-info-title">
        <div className="national-info__inner">
          <header className="national-info__head">
            <p className="national-eyebrow">{copy.info.eyebrow}</p>
            <h2 id="national-info-title" className="national-heading">
              {copy.info.title}
            </h2>
            <p className="national-lead">{copy.info.lead}</p>
          </header>
          <dl className="national-info__table">
            {confirmedRows.map((row) => (
              <div key={row.key} className="national-info__row">
                <dt>{row.label}</dt>
                <dd>
                  {row.href ? (
                    <a href={row.href} target="_blank" rel="noreferrer">
                      {row.value}
                      <ExternalLink size={13} aria-hidden />
                    </a>
                  ) : row.view ? (
                    <button type="button" onClick={() => onNavigate?.(row.view)}>
                      {row.value}
                      <ArrowRight size={13} aria-hidden />
                    </button>
                  ) : (
                    row.value
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {pendingRows.length ? (
            <div className="national-info__pending">
              <h3 id="national-info-pending" className="national-info__pending-title">
                <span>{pending}</span> {copy.info.pendingTitle}
              </h3>
              <ul aria-labelledby="national-info-pending">
                {pendingRows.map((row) => (
                  <li key={row.key}>{row.label}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {sources.length ? (
            <p className="national-info__source">
              <span>{copy.meta.updatedLabel}:</span>{' '}
              {sources.map((source, index) => (
                <span key={source.id}>
                  {index > 0 ? ' · ' : null}
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.label}
                  </a>
                </span>
              ))}
            </p>
          ) : null}
        </div>
      </section>

      {pastEditions.length ? (
        <section className="national-history" aria-labelledby="national-history-title">
          <div className="national-info__inner">
            <p className="national-eyebrow">{copy.history.eyebrow}</p>
            <h2 id="national-history-title" className="national-heading">
              {copy.history.title}
            </h2>
            <ul className="national-history__list">
              {pastEditions.map((past) => (
                <li key={past.id}>
                  <span className="national-history__year">{past.year}</span>
                  {past.resultsEventSlug ? (
                    <button
                      type="button"
                      onClick={() => onNavigate?.('results', { eventSlug: past.resultsEventSlug })}
                    >
                      {copy.history.results}
                      <ArrowRight size={13} aria-hidden />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {/* ── FAQ ── */}
      <section className="national-faq" aria-labelledby="national-faq-title">
        <div className="national-info__inner">
          <h2 id="national-faq-title" className="national-heading">
            {copy.faq.title}
          </h2>
          <FAQAccordion idPrefix="national-faq" items={copy.faq.items} variant="ref" numbered />
        </div>
      </section>

      {/* ── Cierre ── */}
      <section
        className="national-closing surface-dark-island bg-surface bg-surface--midnight"
        aria-labelledby="national-closing-title"
      >
        {edition?.year ? (
          <span className="national-closing__year" aria-hidden>
            {edition.year}
          </span>
        ) : null}
        <Reveal className="national-closing__inner" variant="up">
          <h2 id="national-closing-title" className="national-closing__title">
            {copy.closing.title}
          </h2>
          <p className="national-closing__lead">{copy.closing.lead}</p>
          <div className="national-closing__actions">
            <button
              type="button"
              className="btn btn--gold national-closing__cta"
              onClick={() => onNavigate?.('members')}
            >
              {copy.closing.primary}
            </button>
            <button
              type="button"
              className="national-hero__link"
              onClick={() => onNavigate?.('standards')}
            >
              {copy.closing.secondary}
              <ArrowRight size={14} aria-hidden />
            </button>
          </div>
          <p className="national-closing__signature">
            <strong>{copy.closing.signature}</strong> {copy.closing.signatureSub}
          </p>
        </Reveal>
      </section>
    </main>
  )
}
