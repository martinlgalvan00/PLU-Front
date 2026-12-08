import { ArrowRight } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { buildMailtoHref, CONTACT_EMAIL } from '../../lib/contact.js'
import {
  getCompetitionNavEventKey,
  getFeaturedEventDestination,
} from '../../lib/eventNavigation.js'
import AnalyticsOptOut from '../ui/AnalyticsOptOut.jsx'
import BrandLogo from '../ui/BrandLogo.jsx'
import ChalkField from './chalkField/ChalkField.jsx'
import { openCookiePreferences } from '../../services/cookieConsentService.js'

function competitionFooterItems(navEvents) {
  return [
    { key: 'members' },
    {
      key: 'events',
      children: navEvents
        .filter((event) => event?.slug)
        .map((event) => {
          const destination = getFeaturedEventDestination(event)
          return {
            key: getCompetitionNavEventKey(event),
            label: event.title,
            view: destination.view,
            options: destination.options,
          }
        }),
    },
    { key: 'shop' },
    { key: 'results' },
    { key: 'records' },
    { key: 'national' },
    { key: 'standards' },
  ]
}

function FooterLink({ item, onNavigate, t }) {
  const label = item.label ?? (item.key === 'login' ? t('nav.login') : t(`nav.${item.key}`))
  return (
    <button type="button" onClick={() => onNavigate?.(item.view ?? item.key, item.options ?? {})}>
      {label}
    </button>
  )
}

/**
 * El cierre a sangre depende de la página. Un mismo "Empezá tu recorrido ·
 * Afiliarme ahora" al pie de todas hacía que el sitio se leyera como una
 * plantilla, y en varias competía con la acción que la página ya ofrece.
 *
 * - `null`: sin cierre. La página tiene su propia acción principal o su propio
 *   cierre (afiliación, entradas, tienda, ficha de evento, Nacional, FAQ, contacto, staff).
 * - Una variante: kicker, título y acción propios de esa página.
 * - Sin entrada: el cierre de siempre (home, comunidad, reglamento…).
 */
const CLOSING_BY_VIEW = {
  members: null,
  tickets: null,
  shop: null,
  national: null,
  pitbull: null,
  faq: null,
  contact: null,
  team: null,
  staffApplication: null,
  thanks: null,
  eventPage: null,
  events: { key: 'compete', target: 'members' },
  results: { key: 'archive', target: 'events' },
  records: { key: 'archive', target: 'events' },
}
const DEFAULT_CLOSING = { key: 'default', target: 'members' }

function closingFor(view) {
  if (view && Object.hasOwn(CLOSING_BY_VIEW, view)) return CLOSING_BY_VIEW[view]
  return DEFAULT_CLOSING
}

/**
 * `view`: la página actual; elige el cierre (ver CLOSING_BY_VIEW).
 * `checkoutFocus`: durante el alta, la inscripción, en toda el área logueada y
 * en Gracias (recién pagó)
 * se omite el bloque "Empezá tu recorrido · Afiliarme ahora" — otra acción
 * principal compitiendo con la que la persona vino a completar.
 */
export default function Footer({ onNavigate, navEvents = [], checkoutFocus = false, view }) {
  const { t } = useI18n()
  const closing = checkoutFocus ? null : closingFor(view)
  const year = new Date().getFullYear()
  const groups = [
    { labelKey: 'navCompetition', items: competitionFooterItems(navEvents) },
    {
      labelKey: 'navResources',
      items: [
        { key: 'resources' },
        { key: 'rulebook' },
        { key: 'faq' },
        { key: 'community' },
        { key: 'staffApplication' },
      ],
    },
    {
      labelKey: 'navInstitution',
      items: [{ key: 'team' }, { key: 'sponsors' }, { key: 'contact' }, { key: 'login' }],
    },
  ]

  return (
    <footer className="site-footer site-footer--institutional">
      <div className="institutional-footer__rule" aria-hidden>
        <div className="institutional-footer__glow-line" />
      </div>

      {/* Cierre a sangre: banda oscura en los dos temas con el magnesio como
          único material. Vive fuera de __inner para cubrir todo el ancho. */}
      {closing === null ? null : (
        <div
          className="institutional-footer__cta surface-dark-island bg-surface bg-surface--chalk"
          data-photo="deferred"
          data-closing={closing.key}
        >
          <ChalkField />
          <div className="institutional-footer__cta-inner">
            <p className="institutional-footer__kicker">{t(`footer.closing.${closing.key}.eyebrow`)}</p>
            <h2 className="institutional-footer__cta-title">{t(`footer.closing.${closing.key}.title`)}</h2>

            <div className="institutional-footer__cta-row">
              <button
                type="button"
                className="btn btn--gold institutional-footer__action-editorial motion-icon-shift"
                onClick={() => onNavigate?.(closing.target)}
              >
                <span>{t(`footer.closing.${closing.key}.cta`)}</span>
                <ArrowRight size={18} aria-hidden className="motion-icon-shift__target" />
              </button>
              {/* Secundaria con rótulo: el correo suelto se leía como texto,
                  no como una forma de contactarse. */}
              <a href={buildMailtoHref()} className="institutional-footer__mail-editorial">
                <span className="institutional-footer__mail-label">
                  {t('footer.directContact')}
                </span>
                <span className="institutional-footer__mail-address">
                  {CONTACT_EMAIL.toLowerCase()}
                </span>
              </a>
            </div>
          </div>
        </div>
      )}

      <div className="institutional-footer__inner">
        <div className="institutional-footer__lead">
          <div className="institutional-footer__brand">
            <button type="button" aria-label={t('nav.home')} onClick={() => onNavigate?.('home')}>
              <BrandLogo
                variant="letterhead"
                letterheadBlend
                imgClassName="institutional-footer__logo"
                height={34}
              />
            </button>
            <span className="institutional-footer__chapter">{t('footer.chapterLine')}</span>
          </div>

          <div className="institutional-footer__directory">
            {groups.map((group) => (
              <nav key={group.labelKey} aria-label={t(`footer.${group.labelKey}`)}>
                <h3>{t(`footer.${group.labelKey}`)}</h3>
                <ul>
                  {group.items.map((item) => (
                    <li key={item.key}>
                      <FooterLink item={item} onNavigate={onNavigate} t={t} />
                      {item.children?.length ? (
                        <ul className="institutional-footer__sublist">
                          {item.children.map((child) => (
                            <li key={child.key} className="institutional-footer__subitem">
                              <FooterLink item={child} onNavigate={onNavigate} t={t} />
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>

          <div className="institutional-footer__bottom">
            <p className="institutional-footer__legal">
              © {year} {t('brand.name')}
            </p>

            <nav className="institutional-footer__privacy" aria-label={t('footer.privacyNav')}>
              <AnalyticsOptOut className="institutional-footer__optout" />
              <span className="institutional-footer__privacy-sep" aria-hidden>
                ·
              </span>
              <button
                type="button"
                className="institutional-footer__cookies"
                onClick={openCookiePreferences}
              >
                {t('cookies.reopen')}
              </button>
            </nav>

            <p className="institutional-footer__powered">{t('footer.poweredBy')}</p>
          </div>
        </div>
      </div>
    </footer>
  )
}
