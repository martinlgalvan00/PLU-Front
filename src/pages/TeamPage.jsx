import '../styles/pages/design-phase2.css'
import '../styles/pages/team.css'
import { ArrowRight, Mail } from 'lucide-react'
import PluPageHero from '../components/layout/PluPageHero.jsx'
import Reveal from '../components/ui/Reveal.jsx'
import { useContent } from '../hooks/useContent.js'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { useMotionConfig } from '../motion/MotionProvider.tsx'

const TEAM_ROLES = [
  { key: 'officials', reqsKey: 'officialsReqs' },
  { key: 'meetDirector', reqsKey: 'meetDirectorReqs' },
  { key: 'hostFacility', reqsKey: 'hostFacilityReqs' },
]

const roleAnchor = (key) => `team-role-${key}`

/**
 * Tablero de jueces: tres luces blancas, como las que validan un intento en
 * plataforma, una por camino. Cada luz lleva a los requisitos de su rol. Se
 * encienden una vez al entrar; con reduced motion ya están prendidas.
 */
function TeamLights({ onSelect, t }) {
  return (
    <nav className="team-lights" aria-label={t('pages.team.lightsAria')}>
      <ul className="team-lights__board">
        {TEAM_ROLES.map((role, index) => (
          <li key={role.key} style={{ '--light-index': index }}>
            <button type="button" className="team-light" onClick={() => onSelect(role.key)}>
              <span className="team-light__lamp" aria-hidden />
              <span className="team-light__label">{t(`pages.team.${role.key}Title`)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="team-lights__caption">{t('pages.team.lightsCaption')}</p>
    </nav>
  )
}

export default function TeamPage({ onNavigate }) {
  const { messages, t } = useI18n()
  const { ABOUT_INTRO, ABOUT_PILLARS } = useContent()
  const { reducedMotion } = useMotionConfig()
  const team = messages.pages.team
  const benefits = Array.isArray(team.benefits) ? team.benefits : []

  function goToRole(key) {
    const heading = document.getElementById(roleAnchor(key))
    if (!heading) return
    heading.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' })
    heading.focus({ preventScroll: true })
  }

  return (
    <main className="page page--design page--plu-ref team-page">
      <PluPageHero
        material="midnight"
        align="start"
        className="team-hero"
        breadcrumbLabel={t('pages.team.heroBreadcrumb')}
        chapter={t('pages.team.eyebrow')}
        title={t('pages.team.title')}
        description={t('pages.team.description')}
        onHome={() => onNavigate?.('home')}
        aside={<TeamLights onSelect={goToRole} t={t} />}
      >
        <button type="button" className="team-cta" onClick={() => onNavigate?.('contact')}>
          <span>{t('pages.team.roleApply')}</span>
          <ArrowRight size={16} aria-hidden />
        </button>
      </PluPageHero>

      <div className="team-page__body">
        {/* Quiénes somos: el mismo texto institucional confirmado que el home
            (ABOUT_INTRO / ABOUT_PILLARS en src/lib/content). Nosotros adapta el
            "Get Involved" de PLU USA; esto lo antecede para que la página
            también diga quiénes son, sin texto inventado. */}
        <Reveal
          as="section"
          variant="fade"
          className="team-about"
          aria-labelledby="team-about-title"
        >
          <header className="team-head team-about__head">
            <p className="team-head__eyebrow">{ABOUT_INTRO.eyebrow}</p>
            <h2 id="team-about-title">{ABOUT_INTRO.title}</h2>
            <p className="team-about__lead">
              {ABOUT_INTRO.descriptionLead ?? ABOUT_INTRO.description} {ABOUT_INTRO.descriptionMeta}
            </p>
          </header>

          <ul className="team-why__list team-about__pillars">
            {ABOUT_PILLARS.map((pillar) => (
              <li key={pillar.id}>
                <h3>{pillar.title}</h3>
                <p>{pillar.text}</p>
              </li>
            ))}
          </ul>
        </Reveal>

        <Reveal as="section" variant="fade" className="team-why" aria-labelledby="team-why-title">
          <header className="team-head">
            <p className="team-head__eyebrow">{t('pages.team.whyEyebrow')}</p>
            <h2 id="team-why-title">{t('pages.team.whyTitle')}</h2>
          </header>

          <ul className="team-why__list">
            {benefits.map((item, index) => (
              <li key={item.id}>
                <span className="team-why__index" aria-hidden>
                  {String(index + 1).padStart(2, '0')}
                </span>
                <h3>{item.title}</h3>
              </li>
            ))}
          </ul>
        </Reveal>

        <Reveal
          as="section"
          variant="fade"
          className="team-roles"
          aria-labelledby="team-roles-title"
        >
          <header className="team-head">
            <p className="team-head__eyebrow">{t('pages.team.rolesEyebrow')}</p>
            <h2 id="team-roles-title">{t('pages.team.rolesTitle')}</h2>
          </header>

          <ol className="team-roles__list">
            {TEAM_ROLES.map((role) => {
              const reqs = Array.isArray(team[role.reqsKey]) ? team[role.reqsKey] : []
              return (
                <li key={role.key} className="team-role">
                  <h3 id={roleAnchor(role.key)} className="team-role__name" tabIndex={-1}>
                    <span className="team-role__lamp" aria-hidden />
                    {t(`pages.team.${role.key}Title`)}
                  </h3>
                  {reqs.length > 0 ? (
                    <ul className="team-role__reqs">
                      {reqs.map((req) => (
                        <li key={req}>{req}</li>
                      ))}
                    </ul>
                  ) : null}
                  <button
                    type="button"
                    className="team-role__apply"
                    onClick={() => onNavigate?.('contact')}
                  >
                    <span>{t('pages.team.roleApply')}</span>
                    <ArrowRight size={14} aria-hidden />
                  </button>
                </li>
              )
            })}
          </ol>

          <p className="team-roles__note">{t('pages.team.reviewNote')}</p>
        </Reveal>
      </div>

      <section className="team-close" aria-labelledby="team-close-title">
        <Reveal variant="fade" className="team-close__inner">
          <div className="team-close__copy">
            <p className="team-head__eyebrow">{t('pages.team.closeEyebrow')}</p>
            <h2 id="team-close-title">{t('pages.team.closeTitle')}</h2>
            <p>{t('pages.team.closeLead')}</p>
          </div>
          <div className="team-close__actions">
            <button
              type="button"
              className="team-close__primary"
              onClick={() => onNavigate?.('contact')}
            >
              <Mail size={16} aria-hidden />
              <span>{t('pages.team.ctaContact')}</span>
              <ArrowRight size={14} aria-hidden />
            </button>
            <button
              type="button"
              className="team-close__secondary"
              onClick={() => onNavigate?.('community')}
            >
              <span>{t('pages.team.ctaCommunity')}</span>
              <ArrowRight size={13} aria-hidden />
            </button>
          </div>
        </Reveal>
      </section>
    </main>
  )
}
