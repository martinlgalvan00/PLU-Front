import { useEffect, useState } from 'react'
import {
  AlertCircle,
  ChevronRight,
  History,
  KeyRound,
  QrCode,
  Receipt,
  ShieldCheck,
  Shirt,
  Ticket,
  Trophy,
  UserRound,
} from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { describeAthleteCredential } from '../../lib/athleteCredential.js'
import { isProfileComplete } from '../../lib/athleteProfile.js'
import { formatShortDate } from '../../lib/format.js'
import { isPaymentActionable } from '../../lib/paymentProgress.js'
import { getMyMeetResults } from '../../services/resultStoryService.js'
import '../../styles/pages/account-home.css'

function firstName(fullName = '') {
  return String(fullName).trim().split(/\s+/)[0] ?? ''
}

function formatKg(value, locale) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return ''
  return number.toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', { maximumFractionDigits: 1 })
}

function formatResultDate(value, locale) {
  if (!value) return ''
  const date = new Date(String(value).includes('T') ? value : `${value}T12:00:00`)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(locale === 'en' ? 'en-US' : 'es-AR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/**
 * Último resultado oficial: sólo con sesión real (en demo y Storybook no hay
 * API). Sin planillas cargadas la respuesta es [] y el bloque no aparece.
 */
function useLatestResult(enabled, preview) {
  const [result, setResult] = useState(preview)
  useEffect(() => {
    if (!enabled) return undefined
    let alive = true
    getMyMeetResults()
      .then((results) => {
        if (alive) setResult(results[0] ?? null)
      })
      .catch(() => {
        if (alive) setResult(null)
      })
    return () => {
      alive = false
    }
  }, [enabled])
  return result
}

/**
 * La credencial, arriba de todo: es lo que la persona abre la cuenta a buscar
 * el día del torneo. Un toque y está en la puerta.
 */
function PassBlock({ credential, onOpen, onEvents, t }) {
  if (credential.hasCredential) {
    const meet = credential.primaryMeet?.event ?? credential.primaryMeet?.eventTitle ?? ''
    return (
      <div className="account-home__pass" data-ready={credential.gateReady ? 'true' : 'false'}>
        <span className="account-home__pass-icon" aria-hidden>
          <QrCode size={26} strokeWidth={1.6} />
        </span>
        <div className="account-home__pass-copy">
          <span className="account-home__label">{t('account.home.passLabel')}</span>
          {meet ? <strong className="account-home__pass-title">{meet}</strong> : null}
          <span className="account-home__pass-status">
            {t(credential.gateReady ? 'account.home.passReady' : 'account.home.passPending')}
          </span>
        </div>
        <button type="button" className="btn account-home__pass-action" onClick={onOpen}>
          {t('account.home.passOpen')}
        </button>
      </div>
    )
  }
  return (
    <div className="account-home__pass account-home__pass--empty">
      <span className="account-home__pass-icon" aria-hidden>
        <QrCode size={26} strokeWidth={1.6} />
      </span>
      <div className="account-home__pass-copy">
        <span className="account-home__label">{t('account.home.passLabel')}</span>
        <strong className="account-home__pass-title">{t('account.home.passNoneTitle')}</strong>
        <span className="account-home__pass-status">{t('account.home.passNoneHint')}</span>
      </div>
      <button
        type="button"
        className="btn btn--outline account-home__pass-action"
        onClick={onEvents}
      >
        {t('account.home.passNoneAction')}
      </button>
    </div>
  )
}

function LatestResult({ result, locale, onOpen, t }) {
  const total = formatKg(result.totalKg, locale)
  if (!total) return null
  const place = Number(result.place)
  const hasPlace = Number.isInteger(place) && place > 0
  const lifts = [
    ['squat', result.bestSquatKg],
    ['bench', result.bestBenchKg],
    ['deadlift', result.bestDeadliftKg],
  ]
    .map(([key, value]) => ({ key, value: formatKg(value, locale) }))
    .filter((lift) => lift.value)
  const division = [result.division, result.category].filter(Boolean).join(' · ')
  const date = formatResultDate(result.startsAt, locale)

  return (
    <section className="account-home__block" aria-labelledby="account-home-result">
      <div className="account-home__block-head">
        <h3 id="account-home-result" className="account-home__label">
          {t('account.home.resultLabel')}
        </h3>
        <button type="button" className="account-home__link" onClick={onOpen}>
          {t('account.home.resultMore')}
          <ChevronRight size={15} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      <div className="account-home__result">
        <div className="account-home__result-event">
          <strong>{result.eventTitle}</strong>
          <span>{[date, division].filter(Boolean).join(' · ')}</span>
        </div>
        {hasPlace ? (
          <p className={`account-home__result-place${place <= 3 ? ' is-podium' : ''}`}>
            <span>{t('account.home.resultPlace')}</span>
            <strong>{t('account.home.resultPlaceValue', { place })}</strong>
          </p>
        ) : null}
        <p className="account-home__result-total">
          <span>{t('account.home.resultTotal')}</span>
          <strong>
            {total}
            <small> kg</small>
          </strong>
        </p>
        {lifts.length ? (
          <dl className="account-home__lifts">
            {lifts.map((lift) => (
              <div key={lift.key}>
                <dt>{t(`account.home.lift.${lift.key}`)}</dt>
                <dd>{lift.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </section>
  )
}

/**
 * Inicio de la cuenta: el resumen que se lee de un vistazo. La credencial para
 * la puerta, lo que hay que resolver, el último resultado y el acceso a cada
 * ficha con su estado en una línea. No repite lo que ya dice la cabecera
 * (cuenta regresiva del próximo torneo) ni los avisos de arriba del panel.
 */
export default function AccountHomeSection({
  athlete,
  membership = null,
  latestMembership = null,
  registrations = [],
  payments = [],
  events = [],
  attentionIds = [],
  onNavigateSection,
  shirtPending = false,
  onChooseShirt,
  loadMyResults = false,
  // Sólo para Storybook: un resultado fijo, sin pedirlo a la API.
  previewResult = null,
}) {
  const { locale, t } = useI18n()
  const latestResult = useLatestResult(loadMyResults, previewResult)
  const credential = describeAthleteCredential({
    athlete,
    membership,
    latestMembership,
    registrations,
    events,
  })
  const open = (id) => onNavigateSection?.(id)

  const actionablePayments = payments.filter((item) => isPaymentActionable(item.progress)).length
  const activeRegistrations = registrations.filter((item) => item.status !== 'cancelada').length
  const profile = isProfileComplete(athlete)
  const plural = (count) => (count === 1 ? 'one' : 'other')

  const validUntil = membership?.expirationDate
    ? formatShortDate(membership.expirationDate, locale)
    : ''
  const membershipDetail = membership
    ? validUntil
      ? t('account.home.membershipActiveUntil', { date: validUntil })
      : t('account.membershipActive')
    : latestMembership?.status === 'pendiente_pago'
      ? t('account.home.membershipPending')
      : t('account.membershipInactive')

  const paymentsDetail = actionablePayments
    ? t(`account.home.paymentsDue_${plural(actionablePayments)}`, { count: actionablePayments })
    : payments.length
      ? t('account.home.paymentsClear')
      : t('account.home.paymentsNone')

  const shortcuts = [
    {
      id: 'account-events',
      icon: Trophy,
      label: t('account.nav.events'),
      detail: activeRegistrations
        ? t(`account.home.eventsActive_${plural(activeRegistrations)}`, {
            count: activeRegistrations,
          })
        : t('account.home.eventsNone'),
    },
    {
      id: 'account-tickets',
      icon: Ticket,
      label: t('account.nav.tickets'),
      detail: t('account.home.ticketsDetail'),
    },
    {
      id: 'account-membership',
      icon: ShieldCheck,
      label: t('account.nav.membership'),
      detail: membershipDetail,
    },
    {
      id: 'account-payments',
      icon: Receipt,
      label: t('account.nav.payments'),
      detail: paymentsDetail,
    },
    {
      id: 'account-personal-data',
      icon: UserRound,
      label: t('account.nav.personalData'),
      detail: profile.complete
        ? t('account.home.profileComplete')
        : t(`account.home.profileMissing_${plural(profile.missing.length)}`, {
            count: profile.missing.length,
          }),
    },
    {
      id: 'account-history',
      icon: History,
      label: t('account.nav.history'),
      detail: t('account.home.historyDetail'),
    },
    {
      id: 'account-security',
      icon: KeyRound,
      label: t('account.nav.security'),
      detail: t('account.home.securityDetail'),
    },
  ]

  const name = firstName(athlete?.fullName)

  return (
    <section id="account-home" className="account-section account-home" aria-labelledby="account-home-title">
      <div className="account-section__heading account-section__heading--simple">
        <div>
          <span>{t('account.home.eyebrow')}</span>
          <h2 id="account-home-title">
            {name ? t('account.home.greeting', { name }) : t('account.home.title')}
          </h2>
        </div>
      </div>

      <PassBlock
        credential={credential}
        onOpen={() => open('account-qr')}
        onEvents={() => open('account-events')}
        t={t}
      />

      {actionablePayments ? (
        <button
          type="button"
          className="account-home__todo"
          onClick={() => open('account-payments')}
        >
          <AlertCircle size={18} strokeWidth={1.75} aria-hidden />
          <span>
            {t(`account.home.todoPayments_${plural(actionablePayments)}`, {
              count: actionablePayments,
            })}
          </span>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
        </button>
      ) : null}

      {shirtPending ? (
        <button
          type="button"
          className="account-home__todo account-home__todo--benefit"
          onClick={onChooseShirt}
        >
          <Shirt size={18} strokeWidth={1.75} aria-hidden />
          <span>{t('account.home.todoShirt')}</span>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
        </button>
      ) : null}

      {latestResult ? (
        <LatestResult
          result={latestResult}
          locale={locale}
          onOpen={() => open('account-history')}
          t={t}
        />
      ) : null}

      <nav className="account-home__block" aria-labelledby="account-home-shortcuts">
        <h3 id="account-home-shortcuts" className="account-home__label">
          {t('account.home.shortcutsLabel')}
        </h3>
        <ul className="account-home__shortcuts">
          {shortcuts.map(({ id, icon: Icon, label, detail }) => {
            const needsAttention = attentionIds.includes(id)
            return (
              <li key={id}>
                <button
                  type="button"
                  className={`account-home__shortcut${needsAttention ? ' needs-attention' : ''}`}
                  onClick={() => open(id)}
                >
                  <span className="account-home__shortcut-icon" aria-hidden>
                    <Icon size={18} strokeWidth={1.75} />
                  </span>
                  <span className="account-home__shortcut-copy">
                    <span className="account-home__shortcut-label">{label}</span>
                    <span className="account-home__shortcut-detail">{detail}</span>
                  </span>
                  {needsAttention ? (
                    <span className="visually-hidden">{t('account.nav.needsAttention')}</span>
                  ) : null}
                  <ChevronRight
                    className="account-home__shortcut-chevron"
                    size={16}
                    strokeWidth={1.75}
                    aria-hidden
                  />
                </button>
              </li>
            )
          })}
        </ul>
      </nav>
    </section>
  )
}
