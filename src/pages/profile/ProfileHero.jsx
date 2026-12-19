import { Pencil, AlertCircle, QrCode, ChevronRight } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatShortDate, initials, tidyPersonName } from '../../lib/format.js'
import { isProfileComplete } from '../../lib/athleteProfile.js'
import { resolveSessionIdentity } from '../../lib/roles.js'
import PhotoOrInitials from '../../components/ui/PhotoOrInitials.jsx'

/**
 * Estado de la afiliación en una línea: es lo que decide qué puede hacer la
 * persona, así que va junto a su nombre y no adentro de una pestaña.
 */
function membershipStanding(membership, latestMembership) {
  if (membership) return 'active'
  if (latestMembership?.status === 'pendiente_pago') return 'pending'
  return 'none'
}

function formatMeetDate(value, locale) {
  const date = new Date(String(value).includes('T') ? value : `${value}T12:00:00`)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(locale === 'en' ? 'en-US' : 'es-AR', {
    day: 'numeric',
    month: 'short',
  })
}

/**
 * Próximo torneo con su cuenta regresiva en días: la pregunta que la persona
 * abre la cuenta a contestar. Estático (sin reloj que corre): los días no
 * cambian mientras la pantalla está abierta. Lleva a Torneos, donde está el
 * detalle de la inscripción.
 */
function NextMeet({ meet, onOpen }) {
  const { locale, t } = useI18n()
  const today = meet.days === 0
  const date = formatMeetDate(meet.startsAt, locale)
  const plural = meet.days === 1 ? 'one' : 'other'
  const label = today
    ? t('account.hero.nextMeetAriaToday', { event: meet.title, date })
    : t(`account.hero.nextMeetAria_${plural}`, { event: meet.title, date, count: meet.days })

  return (
    <button type="button" className="account-hero__next" aria-label={label} onClick={onOpen}>
      <span className="account-hero__next-copy">
        <span className="account-hero__next-label">{t('account.hero.nextMeet')}</span>
        <span className="account-hero__next-title">{meet.title}</span>
        {date ? <span className="account-hero__next-date">{date}</span> : null}
      </span>
      <span className="account-hero__next-count" aria-hidden>
        {today ? (
          <span className="account-hero__next-number">{t('account.hero.nextMeetToday')}</span>
        ) : (
          <>
            <span className="account-hero__next-number">{meet.days}</span>
            <span className="account-hero__next-unit">
              {t(`account.hero.nextMeetUnit_${plural}`)}
            </span>
          </>
        )}
      </span>
      <ChevronRight className="account-hero__next-chevron" size={18} strokeWidth={1.75} aria-hidden />
    </button>
  )
}

/**
 * Identidad del atleta en la cuenta. La credencial vive en su pestaña (la que
 * abre por defecto): repetirla acá duplicaba el objeto y, en mobile, empujaba
 * la próxima acción una pantalla más abajo.
 */
export default function ProfileHero({
  athlete,
  membership,
  latestMembership = null,
  athleteRegistrations,
  nextEvent,
  nextMeet = null,
  onNavigateSection,
  session = null,
  credentialOpen = false,
}) {
  const { t } = useI18n()
  const activeRegistrations = athleteRegistrations.filter((item) => item.status !== 'cancelada')
  const profileStatus = isProfileComplete(athlete)
  const identity = resolveSessionIdentity(session)
  const roleEyebrow =
    identity.mode === 'admin'
      ? (identity.roleLabel ?? t('nav.roleAdmin'))
      : t('nav.roleAthlete')

  const registrationCount = activeRegistrations.length
  const memberSince = membership?.startDate ? formatShortDate(membership.startDate) : null
  const isFreshAccount = !membership && registrationCount === 0
  const standing = membershipStanding(membership, latestMembership)
  const validUntil = membership?.expirationDate ? formatShortDate(membership.expirationDate) : null

  return (
    <section className="account-hero surface-dark-island">
      <div className="account-hero__inner">
        <div className="account-hero__identity-col">
          <div className="account-hero__copy">
            <div className="account-hero__who">
              <span className="account-hero__avatar" aria-hidden>
                <PhotoOrInitials
                  src={athlete.photoUrl}
                  fallback={<span>{initials(tidyPersonName(athlete.fullName))}</span>}
                />
              </span>
              <span className="account-hero__eyebrow">{roleEyebrow}</span>
            </div>
            <h1 className="account-hero__name">{tidyPersonName(athlete.fullName)}</h1>
            {identity.staffAccess ? (
              <p className="account-hero__role">{t('nav.roleStaffAccess')}</p>
            ) : null}
          </div>

          <p className="account-hero__meta">
            {isFreshAccount ? (
              <span className="account-hero__meta-fresh">{t('account.hero.freshStatus')}</span>
            ) : (
              <>
                <span className="account-hero__meta-regs">
                  {t(
                    `account.hero.activeRegistrations_${registrationCount === 1 ? 'one' : 'other'}`,
                    { count: registrationCount },
                  )}
                </span>
                {nextEvent?.title && !nextMeet ? (
                  <>
                    <span className="account-hero__meta-sep" aria-hidden>
                      ·
                    </span>
                    <span className="account-hero__meta-event">{nextEvent.title}</span>
                  </>
                ) : null}
                {memberSince ? (
                  <>
                    <span className="account-hero__meta-sep" aria-hidden>
                      ·
                    </span>
                    <span className="account-hero__meta-since">
                      {t('account.hero.memberSince')} {memberSince}
                    </span>
                  </>
                ) : null}
              </>
            )}
          </p>

          <button
            type="button"
            className="account-hero__edit-link"
            onClick={() => onNavigateSection('account-personal-data')}
          >
            <Pencil size={14} strokeWidth={1.75} aria-hidden />
            <span>{t('account.hero.editData')}</span>
            {!profileStatus.complete ? (
              <span
                className="account-hero__profile-badge account-hero__profile-badge--warn"
                aria-label={t(
                  `account.personalData.profileIncomplete_${profileStatus.missing.length === 1 ? 'one' : 'other'}`,
                  { count: profileStatus.missing.length },
                )}
              >
                <AlertCircle size={12} aria-hidden />
                {profileStatus.missing.length}
              </span>
            ) : null}
          </button>
        </div>

        {nextMeet?.title ? (
          <NextMeet meet={nextMeet} onOpen={() => onNavigateSection('account-events')} />
        ) : null}

        <div className={`account-hero__standing account-hero__standing--${standing}`}>
          <p className="account-hero__standing-row">
            <span className="account-hero__standing-label">{t('account.hero.standingLabel')}</span>
            <span className="account-hero__standing-value">
              <span className="account-hero__standing-dot" aria-hidden />
              {t(`account.hero.standing_${standing}`)}
            </span>
          </p>
          {standing === 'active' && validUntil ? (
            <p className="account-hero__standing-until">
              {t('account.hero.standingUntil', { date: validUntil })}
            </p>
          ) : null}
          {credentialOpen ? null : (
            <button
              type="button"
              className="account-hero__credential-link"
              onClick={() => onNavigateSection('account-qr')}
            >
              <QrCode size={15} strokeWidth={1.75} aria-hidden />
              {t('account.hero.viewCredential')}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
