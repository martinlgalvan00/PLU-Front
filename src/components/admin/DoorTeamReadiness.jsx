import { Link2 } from 'lucide-react'
import Pill from '../ui/Pill.jsx'
import AdminIconButton from './AdminIconButton.jsx'
import { AdminIdentityCell } from './AdminTableCells.jsx'
import { coordinatorReadiness, DOOR_READINESS_STATES } from '../../services/securityAccessActivity.js'

const DOOR_READINESS_TONE = {
  ready: 'success',
  waiting: 'warning',
  bounced: 'danger',
  no_access: 'neutral',
}

const key = (name) => `admin.eventEditor.security.readiness.${name}`

export function DoorReadinessPill({ state, t }) {
  return <Pill tone={DOOR_READINESS_TONE[state]}>{t(key(`state.${state}`))}</Pill>
}

/**
 * «Equipo de puerta: ¿listo?»: cuántas personas ya entraron y a cuántas hay
 * que destrabar antes del evento. Los conteos salen de `countDoorReadiness`.
 */
export function DoorReadinessSummary({ counts, t }) {
  return (
    <section className="door-readiness" aria-labelledby="door-readiness-title">
      <div className="door-readiness__copy">
        <h4 id="door-readiness-title">{t(key('title'))}</h4>
        <p>{t(key('lead'))}</p>
      </div>
      <ul className="door-readiness__counts">
        {DOOR_READINESS_STATES.map((state) => (
          <li key={state} className={counts[state] ? undefined : 'is-zero'}>
            <strong>{counts[state]}</strong>
            <span>{t(key(`state.${state}`))}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function LoginLine({ lastLogin, lastLoginAt, t, when }) {
  if (!lastLoginAt) return <span>{t('admin.eventEditor.security.teamLive.accessNever')}</span>
  if (lastLogin?.deployment === 'preview') {
    return <span className="is-warning">{t(key('enteredPreview'), { when: when(lastLoginAt) })}</span>
  }
  const method = lastLogin?.method ? t(key(`method.${lastLogin.method}`)) : ''
  return (
    <span>
      {method
        ? t(key('enteredWith'), { when: when(lastLoginAt), method })
        : t(key('entered'), { when: when(lastLoginAt) })}
    </span>
  )
}

/**
 * Detalle de una cuenta de puesto: el mail de acceso, si ya entró y cómo, y
 * hasta cuándo vale. Con la acción que la destraba: copiar el link (si el mail
 * no llegó o todavía no entró) o reenviar el acceso (si no tiene uno vigente).
 */
export function DoorReadinessDetail({ activity, busy, onCopyLink, onResend, state, t, user, when }) {
  if (!state || !activity) return null
  const invite = activity.invite
  const expiresAt = activity.accessExpiresAt
  const expired = expiresAt && Date.parse(expiresAt) <= Date.now()
  const active = user.status === 'active'

  let validity
  if (!active) validity = t(key('disabled'))
  else if (activity.accessIssued === false) validity = t(key('noCode'))
  else if (expired) validity = t(key('expired'), { when: when(expiresAt) })
  else if (expiresAt) validity = t(key('validUntil'), { when: when(expiresAt) })

  const action =
    active && (state === 'waiting' || state === 'bounced') && onCopyLink
      ? { label: t(key('copyLink')), run: onCopyLink }
      : active && state === 'no_access' && onResend
        ? { label: t(key('resend')), run: onResend }
        : null

  return (
    <div className="admin-event-security__readiness">
      <p>
        {invite === undefined ? null : invite === null ? (
          <span>{t('admin.eventEditor.security.teamLive.inviteNone')}</span>
        ) : (
          <span className={invite.status === 'failed' ? 'is-warning' : undefined}>
            {t(`admin.eventEditor.security.teamLive.inviteStatus.${invite.status}`, {
              when: invite.at ? when(invite.at) : '',
            }).trim()}
          </span>
        )}
        <LoginLine lastLogin={activity.lastLogin} lastLoginAt={activity.lastLoginAt} t={t} when={when} />
        {validity ? <span>{validity}</span> : null}
      </p>
      {action ? (
        <button
          type="button"
          className="admin-event-security__toggle"
          disabled={busy}
          aria-label={`${action.label} · ${user.name}`}
          onClick={action.run}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  )
}

/**
 * Responsables de Seguridad con este evento asignado. No tienen link propio:
 * entran con su clave (del panel o de atleta) por el link de la puerta del
 * evento, que es lo que se les copia.
 */
export function DoorCoordinatorList({ coordinators, onCopyGate, t, when }) {
  if (!coordinators.length) return null
  return (
    <div className="admin-event-security__coordinators">
      <div className="admin-event-security__roster-head">
        <span>{t(key('coordinatorsTitle'))}</span>
        <small>{t(key('coordinatorsLead'))}</small>
      </div>
      <ul className="admin-event-security__list">
        {coordinators.map((person) => {
          const state = coordinatorReadiness(person)
          return (
            <li key={person.userId} className="admin-event-security__item">
              <AdminIdentityCell
                accent={state === 'no_access' ? 'gold' : 'celeste'}
                name={person.name}
                sub={person.email}
              />
              <span className="admin-event-security__zone">
                {person.securityTitle || t(`admin.eventOrganizers.${
                  person.roleKey === 'admin_plu_arg' ? 'globalAdminTag' : 'securityRoleTag'
                }`)}
              </span>
              <DoorReadinessPill state={state} t={t} />
              <div className="admin-event-security__item-actions">
                {person.gateUrl && onCopyGate ? (
                  <AdminIconButton
                    icon={Link2}
                    label={t(key('copyGateFor'), { name: person.name })}
                    onClick={() => onCopyGate(person)}
                  />
                ) : null}
              </div>
              <div className="admin-event-security__readiness">
                <p>
                  <LoginLine lastLogin={person.lastLogin} lastLoginAt={person.lastLoginAt} t={t} when={when} />
                  {state === 'no_access' ? <span>{t(key('disabled'))}</span> : null}
                </p>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
