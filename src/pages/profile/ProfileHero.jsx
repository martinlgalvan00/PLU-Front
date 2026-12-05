import { Pencil, AlertCircle, QrCode } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatShortDate } from '../../lib/format.js'
import { isProfileComplete } from '../../lib/athleteProfile.js'
import { resolveSessionIdentity } from '../../lib/roles.js'

/**
 * Estado de la afiliación en una línea: es lo que decide qué puede hacer la
 * persona, así que va junto a su nombre y no adentro de una pestaña.
 */
function membershipStanding(membership, latestMembership) {
  if (membership) return 'active'
  if (latestMembership?.status === 'pendiente_pago') return 'pending'
  return 'none'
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
    <section className="account-hero">
      <div className="account-hero__inner">
        <div className="account-hero__identity-col">
          <div className="account-hero__copy">
            <span className="account-hero__eyebrow">{roleEyebrow}</span>
            <h1 className="account-hero__name">{athlete.fullName}</h1>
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
                {nextEvent?.title ? (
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
