import '../styles/pages/institutional-pages.css'
import '../styles/pages/not-found.css'
import { ArrowRight, Mail } from 'lucide-react'
import InstitutionalPageHero from '../components/layout/InstitutionalPageHero.jsx'
import Button from '../components/ui/Button.jsx'
import { useI18n } from '../i18n/I18nProvider.jsx'

export default function NotFoundPage({ onNavigate }) {
  const { t } = useI18n()

  function goHome() {
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.pushState({ view: 'home' }, '', '/')
    }
    onNavigate?.('home')
  }

  function goContact() {
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.pushState({ view: 'contact' }, '', '/')
    }
    onNavigate?.('contact')
  }

  return (
    <main className="institutional-page not-found-page">
      {/* Una sola banda: la foto del peso muerto es ambiente (decorativa, en
          ::before), no se presenta como atleta de PLU. */}
      <InstitutionalPageHero
        actions={
          <div
            className="not-found-page__actions"
            role="group"
            aria-label={t('pages.notFound.actionsAria')}
          >
            <Button type="button" className="not-found-page__primary" onClick={goHome}>
              {t('pages.notFound.ctaHome')}
              <ArrowRight size={16} aria-hidden />
            </Button>
            <Button type="button" variant="ghost" onClick={goContact}>
              <Mail size={16} aria-hidden />
              {t('pages.notFound.ctaContact')}
            </Button>
          </div>
        }
        breadcrumb={t('pages.notFound.heroBreadcrumb')}
        className="not-found-hero surface-dark-island bg-surface bg-surface--deadlift"
        description={t('pages.notFound.heroDesc')}
        eyebrow={t('pages.notFound.heroChapter')}
        index="404"
        onHome={goHome}
        title={t('pages.notFound.heroTitle')}
      />
    </main>
  )
}
