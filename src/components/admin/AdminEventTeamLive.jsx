import { useCallback, useMemo, useState } from 'react'
import { Activity, LogIn, Mail, QrCode, RefreshCw, ShieldCheck, UserRoundX, Users, WifiOff } from 'lucide-react'
import AdminApiConnectionNotice from './AdminApiConnectionNotice.jsx'
import AdminEmptyState from './AdminEmptyState.jsx'
import AdminIconButton from './AdminIconButton.jsx'
import AnalyticsStatTile from './AnalyticsStatTile.jsx'
import { AdminIdentityCell } from './AdminTableCells.jsx'
import Button from '../ui/Button.jsx'
import Pill from '../ui/Pill.jsx'
import AnimatedNumber from '../../motion/AnimatedNumber.tsx'
import SecurityCredentialModal from './SecurityCredentialModal.jsx'
import { useEventCommandCenter } from '../../hooks/useEventCommandCenter.js'
import { useEventSecurityDirectory } from '../../hooks/useEventSecurityDirectory.js'
import { useSecurityAccessActivity } from '../../hooks/useSecurityAccessActivity.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { getSecurityAccessActivityRequest } from '../../lib/api.js'
import {
  accessNeedsReview,
  buildOnboardingFunnel,
  describeDevice,
  inviteLinkMismatch,
} from '../../services/securityAccessActivity.js'
import { buildTeamLive } from '../../services/securityTeamLive.js'
import { getEventCommandCenter } from '../../services/ticketApi.js'
import '../../styles/pages/admin-event-security.css'

const STATE_TONE = { active: 'success', idle: 'warning', silent: 'neutral', none: 'neutral' }

function share(part, total) {
  return total > 0 ? part / total : 0
}

/**
 * Equipo de seguridad del evento en vivo: quién escanea, en qué puesto, cuántos
 * ingresos lleva cada zona hoy, y el cambio de puesto en el momento. Lee el mismo
 * Command Center y el mismo listado de equipo y zonas que el resto de la pestaña;
 * el cambio de puesto usa la misma acción que la lista de Preparar.
 */
export default function AdminEventTeamLive({
  canManageUsers = false,
  eventId,
  eventSlug,
  onAssignMember,
  onCreateSecurityAccessLink,
  onListSecurityUsers,
  onListZones,
  onLoad = getEventCommandCenter,
  onLoadAccess = getSecurityAccessActivityRequest,
  reloadToken = 0,
  responsibles = [],
}) {
  const { t, locale } = useI18n()
  const directory = useEventSecurityDirectory({ eventId, onListSecurityUsers, onListZones, reloadToken })
  const feed = useEventCommandCenter(eventSlug, onLoad)
  const access = useSecurityAccessActivity({
    enabled: canManageUsers,
    eventId,
    onLoad: onLoadAccess,
    refreshKey: feed.loadedAt,
  })
  const [assigningId, setAssigningId] = useState(null)
  const [message, setMessage] = useState(null)
  const [credentialUser, setCredentialUser] = useState(null)
  const credentialUserId = credentialUser?.id
  // El modal vuelve a leer cada vez que cambia esta función: tiene que ser estable.
  const generateCredential = useCallback(
    (options) => onCreateSecurityAccessLink(credentialUserId, options),
    [onCreateSecurityAccessLink, credentialUserId],
  )

  const live = useMemo(
    () =>
      buildTeamLive({
        users: directory.users,
        zones: directory.zones,
        stations: feed.data?.stations ?? [],
        serverNow: feed.serverNow,
      }),
    [directory.users, directory.zones, feed.data, feed.serverNow],
  )

  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  const whenFormatter = new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  const canAssign = canManageUsers && Boolean(onAssignMember) && directory.zones.length > 0
  const canCredential = canManageUsers && Boolean(onCreateSecurityAccessLink)
  const showAccess = canManageUsers
  const { totals } = live
  const offlineAdmitted = feed.data?.attempts?.offline
  const offlineConflicts = Number(feed.data?.attempts?.rejectedOffline) || 0
  const topAdmitted = Math.max(1, ...live.people.map((person) => person.admittedToday))
  const numberLocale = locale === 'en' ? 'en-US' : 'es-AR'
  const zoneLabel = (scope) => t(`admin.eventZones.scope.${scope}`)

  async function handleAssign(person, zoneId) {
    const user = person.user
    const nextZoneId = zoneId || null
    setAssigningId(user.id)
    setMessage(null)
    try {
      await onAssignMember(user.id, nextZoneId)
      const zone = directory.zones.find((item) => item.id === nextZoneId) ?? null
      directory.setUsers((current) =>
        current.map((item) =>
          item.id === user.id
            ? {
                ...item,
                securityZoneId: nextZoneId,
                securityZone: zone ? { id: zone.id, name: zone.name } : null,
              }
            : item,
        ),
      )
      setMessage({
        tone: 'ok',
        text: t('admin.eventEditor.security.teamLive.moved', {
          name: user.name,
          zone: zone?.name ?? t('admin.eventEditor.security.rosterNoZone'),
        }),
      })
    } catch {
      setMessage({ tone: 'error', text: t('admin.eventZones.saveError') })
    } finally {
      setAssigningId(null)
    }
  }

  const stateLabel = (person) => {
    if (!person.enabled) return t('admin.eventEditor.security.teamLive.state.disabled')
    if (person.state === 'none') return t('admin.eventEditor.security.teamLive.state.none')
    return t(`admin.eventEditor.security.teamLive.state.${person.state}`, {
      time: timeFormatter.format(new Date(person.lastScanAt)),
    })
  }

  const funnel = useMemo(
    () =>
      showAccess
        ? buildOnboardingFunnel({
            people: live.people,
            byUser: access.byUser,
            invitesAvailable: access.invitesAvailable,
            deployment: access.deployment,
          })
        : null,
    [showAccess, live.people, access.byUser, access.invitesAvailable, access.deployment],
  )

  const error = directory.error ?? feed.error
  const loading = directory.loading && !directory.users.length

  return (
    <section className="admin-event-security admin-team-live" aria-labelledby="admin-team-live-title">
      <header className="admin-event-security__head">
        <div className="admin-event-security__head-copy">
          <h3 id="admin-team-live-title">{t('admin.eventEditor.security.teamLive.title')}</h3>
          <p className="admin-event-security__lead">{t('admin.eventEditor.security.teamLive.lead')}</p>
        </div>
        <div className="admin-command-center__live" role="status">
          {feed.stale ? (
            <Pill tone="warning">
              {t('admin.eventEditor.security.commandCenter.stale', {
                time: timeFormatter.format(new Date(feed.loadedAt)),
              })}
            </Pill>
          ) : feed.loadedAt ? (
            <Pill tone={feed.connected ? 'success' : 'neutral'}>
              {t(
                feed.connected
                  ? 'admin.eventEditor.security.commandCenter.live'
                  : 'admin.eventEditor.security.commandCenter.polling',
                { time: timeFormatter.format(new Date(feed.loadedAt)) },
              )}
            </Pill>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="btn--small"
            disabled={feed.loading}
            onClick={() => {
              directory.reload()
              void feed.reload()
            }}
          >
            <RefreshCw size={14} aria-hidden />
            {t('admin.eventEditor.security.commandCenter.refresh')}
          </Button>
        </div>
      </header>

      {responsibles.length > 0 ? (
        <ul className="admin-team-live__responsibles" aria-label={t('admin.eventEditor.security.teamLive.responsibles')}>
          {responsibles.map((person) => (
            <li key={person.id}>
              <strong>{person.name}</strong>
              <span>{person.title}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <AdminApiConnectionNotice
          error={
            error?.body?.code === 'command_center_unavailable'
              ? { status: error.status, message: t('admin.eventEditor.security.commandCenter.unavailable') }
              : error
          }
          retrying={feed.loading || directory.loading}
          onRetry={() => {
            directory.reload()
            void feed.reload()
          }}
        />
      ) : null}

      {message ? (
        <p
          className={`admin-event-security__notice${message.tone === 'error' ? ' admin-event-security__notice--error' : ''}`}
          role={message.tone === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      ) : null}

      {loading ? (
        <p className="admin-event-security__empty">{t('admin.eventEditor.security.teamLive.loading')}</p>
      ) : !directory.users.length ? (
        <AdminEmptyState
          icon={Users}
          title={t('admin.eventEditor.security.teamLive.emptyTitle')}
          lead={t('admin.eventEditor.security.teamLive.empty')}
        />
      ) : (
        <>
          <div className="admin-command-center__kpis" role="group" aria-label={t('admin.eventEditor.security.teamLive.summary')}>
            <AnalyticsStatTile
              icon={ShieldCheck}
              label={t('admin.eventEditor.security.teamLive.kpiTeam')}
              value={totals.enabled}
              hint={t('admin.eventEditor.security.teamLive.kpiTeamHint', {
                enabled: totals.enabled,
                team: totals.team,
              })}
            />
            <AnalyticsStatTile
              icon={Activity}
              label={t('admin.eventEditor.security.teamLive.kpiActive')}
              value={totals.activeNow}
              tone={totals.activeNow > 0 ? 'celeste' : 'default'}
              hint={t('admin.eventEditor.security.teamLive.kpiActiveHint')}
            />
            <AnalyticsStatTile
              label={t('admin.eventEditor.security.teamLive.kpiAdmitted')}
              value={totals.admittedToday}
              tone="celeste"
              hint={t('admin.eventEditor.security.teamLive.kpiAdmittedHint', { scans: totals.scansToday })}
            />
            {/* Mismo número que "Ingresos sin señal" del Operativo en vivo:
                ingresos de una cola que el servidor confirmó. Con la función
                anterior a 20280128150000, `offlineToday` de los puestos
                contaba toda lectura sin señal (rechazos y vista previa
                incluidos); por eso el total sale del tablero y no de sumarlos. */}
            <AnalyticsStatTile
              icon={WifiOff}
              label={t('admin.eventEditor.security.teamLive.kpiOffline')}
              value={Number.isFinite(offlineAdmitted) ? offlineAdmitted : '—'}
              tone={offlineConflicts > 0 ? 'alert' : 'default'}
              hint={
                Number.isFinite(offlineAdmitted)
                  ? t('admin.eventEditor.security.teamLive.kpiOfflineHint', {
                      conflicts: offlineConflicts,
                    })
                  : null
              }
            />
          </div>

          {funnel && funnel.total > 0 ? (
            <OnboardingFunnel funnel={funnel} deployment={access.deployment} t={t} />
          ) : null}

          <div className="admin-team-live__zones" role="list" aria-label={t('admin.eventEditor.security.teamLive.zonesTitle')}>
            {[
              ...live.zones.map((group) => ({
                key: group.zone.id,
                name: group.zone.name,
                scope: zoneLabel(group.zone.scope),
                group,
              })),
              ...(live.withoutZone.members.length
                ? [
                    {
                      key: 'none',
                      name: t('admin.eventEditor.security.rosterNoZone'),
                      scope: t('admin.eventEditor.security.teamLive.noZoneHint'),
                      group: live.withoutZone,
                      muted: true,
                    },
                  ]
                : []),
            ].map(({ key, name, scope, group, muted }) => (
              <article
                key={key}
                role="listitem"
                className={`admin-team-live__zone${muted ? ' is-muted' : ''}`}
                style={{ '--share': share(group.admittedToday, totals.admittedToday) }}
              >
                <header>
                  <strong>{name}</strong>
                  <small>{scope}</small>
                </header>
                <p className="admin-team-live__zone-value">
                  <AnimatedNumber value={group.admittedToday} locale={numberLocale} />
                  <span>{t('admin.eventEditor.security.teamLive.zoneIn')}</span>
                </p>
                <div className="admin-team-live__track" aria-hidden>
                  <span />
                </div>
                <p className="admin-team-live__zone-meta">
                  {t('admin.eventEditor.security.teamLive.zoneMeta', {
                    people: group.members.length,
                    active: group.activeNow,
                  })}
                </p>
              </article>
            ))}
          </div>
          <p className="admin-command-center__note">{t('admin.eventEditor.security.teamLive.egressNote')}</p>

          <div className="admin-team-live__people">
            <h4>{t('admin.eventEditor.security.teamLive.peopleTitle')}</h4>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('admin.eventEditor.security.teamLive.person')}</th>
                  <th scope="col">{t('admin.eventEditor.security.teamLive.zone')}</th>
                  <th scope="col">{t('admin.eventEditor.security.teamLive.status')}</th>
                  <th scope="col">{t('admin.eventEditor.security.commandCenter.last15')}</th>
                  <th scope="col">{t('admin.eventEditor.security.commandCenter.today')}</th>
                  {showAccess ? (
                    <th scope="col">{t('admin.eventEditor.security.teamLive.access')}</th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {live.people.map((person) => (
                  <tr key={person.user.id} className={person.enabled ? undefined : 'is-disabled'}>
                    <th scope="row">
                      <AdminIdentityCell
                        accent={person.enabled ? 'celeste' : 'gold'}
                        name={person.user.name}
                        sub={person.user.email}
                      />
                    </th>
                    <td data-label={t('admin.eventEditor.security.teamLive.zone')}>
                      {canAssign ? (
                        <select
                          className={`admin-event-security__zone-select${person.user.securityZoneId ? '' : ' is-unassigned'}`}
                          value={person.user.securityZoneId ?? ''}
                          disabled={assigningId === person.user.id}
                          aria-label={t('admin.eventZones.assignMember', { name: person.user.name })}
                          onChange={(event) => void handleAssign(person, event.target.value)}
                        >
                          <option value="">{t('admin.eventEditor.security.rosterNoZone')}</option>
                          {directory.zones.map((zone) => (
                            <option key={zone.id} value={zone.id}>
                              {zone.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="admin-event-security__zone">
                          {person.user.securityZone?.name || t('admin.eventEditor.security.rosterNoZone')}
                        </span>
                      )}
                    </td>
                    <td data-label={t('admin.eventEditor.security.teamLive.status')}>
                      <Pill tone={person.enabled ? STATE_TONE[person.state] : 'neutral'}>
                        {stateLabel(person)}
                      </Pill>
                    </td>
                    <td data-label={t('admin.eventEditor.security.commandCenter.last15')}>
                      {Number.isFinite(person.admittedLast15)
                        ? t('admin.eventEditor.security.commandCenter.last15Value', {
                            admitted: person.admittedLast15,
                            scans: person.scansLast15,
                          })
                        : person.scansLast15}
                    </td>
                    <td data-label={t('admin.eventEditor.security.commandCenter.today')}>
                      <span className="admin-team-live__today">
                        <strong>{person.admittedToday}</strong>
                        {person.offlineToday ? (
                          <small>
                            {t('admin.eventEditor.security.commandCenter.offlineCount', {
                              count: person.offlineToday,
                            })}
                          </small>
                        ) : null}
                        <i aria-hidden style={{ '--share': share(person.admittedToday, topAdmitted) }} />
                      </span>
                    </td>
                    {showAccess ? (
                      <td data-label={t('admin.eventEditor.security.teamLive.access')}>
                        <PersonAccess
                          activity={access.byUser?.get(person.user.id)}
                          deployment={access.deployment}
                          loaded={access.byUser != null}
                          person={person}
                          t={t}
                          when={(iso) => whenFormatter.format(new Date(iso))}
                          onOpenCredential={
                            canCredential && person.enabled ? () => setCredentialUser(person.user) : null
                          }
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {live.unlinked.length ? (
            <div className="admin-team-live__unlinked">
              <h4>{t('admin.eventEditor.security.teamLive.unlinkedTitle')}</h4>
              <p>{t('admin.eventEditor.security.teamLive.unlinkedLead')}</p>
              <ul>
                {live.unlinked.map((station) => (
                  <li key={station.station}>
                    <span>{station.label || station.station}</span>
                    <strong>{station.admittedToday ?? 0}</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}

      {credentialUser ? (
        <SecurityCredentialModal
          key={credentialUser.id}
          user={credentialUser}
          onGenerate={generateCredential}
          onClose={() => {
            setCredentialUser(null)
            access.reload()
          }}
        />
      ) : null}
    </section>
  )
}

/**
 * Cómo entró una persona: sesiones abiertas, dispositivos y último ingreso, con
 * el detalle de sus últimas sesiones. Marca "Revisar" cuando hay más accesos de
 * los que explica una persona. Solo informa: cortar el acceso es reemplazar la
 * credencial, que pide confirmación.
 */
function PersonAccess({ activity, deployment, loaded, onOpenCredential, person, t, when }) {
  const key = (name, values) => t(`admin.eventEditor.security.teamLive.${name}`, values)

  if (!loaded || !activity) {
    return <span className="admin-team-live__access-none">{key('accessUnavailable')}</span>
  }
  const invite = <InviteLine invite={activity.invite} deployment={deployment} t={t} when={when} />
  if (!activity.firstLoginAt) {
    return (
      <div className="admin-team-live__access">
        <div className="admin-team-live__access-main">
          <span className="admin-team-live__access-none">{key('accessNever')}</span>
          {invite}
        </div>
        {onOpenCredential ? (
          <AdminIconButton
            icon={QrCode}
            label={key('accessCredentialFor', { name: person.user.name })}
            onClick={onOpenCredential}
          />
        ) : null}
      </div>
    )
  }

  const review = accessNeedsReview(activity)
  const sessionsLabel = !activity.activeSessions
    ? key('accessSessionsNone')
    : activity.activeSessions === 1
      ? key('accessSessionsOne')
      : key('accessSessionsMany', { count: activity.activeSessions })
  const devicesLabel =
    activity.activeDevices === 1
      ? key('accessDevicesOne')
      : key('accessDevicesMany', { count: activity.activeDevices })

  return (
    <div className="admin-team-live__access">
      <div className="admin-team-live__access-main">
        <strong>{sessionsLabel}</strong>
        {activity.activeSessions ? <small>{devicesLabel}</small> : null}
        <small>{key('accessLast', { when: when(activity.lastLoginAt) })}</small>
        {invite}
        {review ? (
          <span className="admin-team-live__access-review" title={key('accessReviewHint')}>
            <Pill tone="warning">{key('accessReview')}</Pill>
            <span className="visually-hidden">{key('accessReviewHint')}</span>
          </span>
        ) : null}
        <details className="admin-team-live__access-details">
          <summary>{key('accessDetails')}</summary>
          <ul>
            {activity.sessions.map((row) => (
              <li key={`${row.startedAt}-${row.userAgent}`} className={row.active ? 'is-open' : undefined}>
                <span>{describeDevice(row.userAgent) || key('accessUnknownDevice')}</span>
                <small>
                  {when(row.startedAt)} · {key(row.active ? 'accessSessionOpen' : 'accessSessionClosed')}
                </small>
              </li>
            ))}
          </ul>
          <p>{key('accessDevicesNote')}</p>
          <p>{key('accessFirst', { when: when(activity.firstLoginAt) })}</p>
        </details>
      </div>
      {onOpenCredential ? (
        <AdminIconButton
          icon={QrCode}
          label={key('accessCredentialFor', { name: person.user.name })}
          onClick={onOpenCredential}
        />
      ) : null}
    </div>
  )
}

/**
 * Embudo de habilitación: a cuántas personas les llegó el acceso, cuántas ya
 * entraron y quiénes faltan. Arriba de todo, el aviso de enlaces que llevan a
 * otro despliegue: es lo que deja a alguien en el sitio equivocado.
 */
function OnboardingFunnel({ deployment, funnel, t }) {
  const key = (name, values) => t(`admin.eventEditor.security.teamLive.${name}`, values)
  const { mail } = funnel

  let mailValue = '—'
  let mailHint = key('onboardingMailUnknown')
  let mailTone = 'default'
  if (mail) {
    mailValue = key('onboardingOf', { count: mail.delivered, total: funnel.total })
    const parts = ['sent', 'pending', 'failed', 'none']
      .filter((part) => mail[part] > 0)
      .map((part) => key(`onboardingMailPart.${part}${mail[part] === 1 ? 'One' : 'Many'}`, { count: mail[part] }))
    mailHint = parts.length ? parts.join(' · ') : key('onboardingMailAll')
    mailTone = mail.failed > 0 ? 'alert' : mail.delivered === funnel.total ? 'celeste' : 'default'
  }

  const shown = funnel.waiting.slice(0, 3).map((user) => user.name || user.email)
  const rest = funnel.waiting.length - shown.length
  const waitingHint = !funnel.waiting.length
    ? key('onboardingWaitingNone')
    : rest > 0
      ? key('onboardingWaitingMore', { names: shown.join(', '), count: rest })
      : shown.join(', ')

  return (
    <section className="admin-team-live__onboarding" aria-labelledby="admin-team-onboarding-title">
      <header>
        <h4 id="admin-team-onboarding-title">{key('onboardingTitle')}</h4>
        <p>
          {deployment?.target
            ? key('onboardingLead', { target: key(`deploymentTarget.${deployment.target}`) })
            : key('onboardingLeadPlain')}
        </p>
      </header>
      {mail?.mismatch ? (
        <p className="admin-event-security__notice admin-event-security__notice--warning" role="alert">
          {key(mail.mismatch === 1 ? 'onboardingMismatchOne' : 'onboardingMismatchMany', {
            count: mail.mismatch,
            current: key(`deploymentTarget.${deployment.target}`),
          })}
        </p>
      ) : null}
      <div className="admin-command-center__kpis" role="group" aria-label={key('onboardingTitle')}>
        <AnalyticsStatTile icon={Mail} label={key('onboardingMail')} value={mailValue} hint={mailHint} tone={mailTone} />
        <AnalyticsStatTile
          icon={LogIn}
          label={key('onboardingEntered')}
          value={funnel.entered}
          tone={funnel.entered > 0 ? 'celeste' : 'default'}
          hint={key('onboardingOfEnabled', { total: funnel.total })}
        />
        <AnalyticsStatTile
          icon={UserRoundX}
          label={key('onboardingWaiting')}
          value={funnel.waiting.length}
          tone={funnel.waiting.length > 0 ? 'gold' : 'default'}
          hint={waitingHint}
        />
      </div>
    </section>
  )
}

/**
 * El mail de acceso de una persona: si llegó, cuándo, y a qué despliegue lleva
 * su enlace. Sin dato del registro de mails (`invite` undefined) no dice nada.
 */
function InviteLine({ deployment, invite, t, when }) {
  const key = (name, values) => t(`admin.eventEditor.security.teamLive.${name}`, values)
  if (invite === undefined) return null
  if (invite === null) return <small>{key('inviteNone')}</small>

  const status = invite.at
    ? key(`inviteStatus.${invite.status}`, { when: when(invite.at) })
    : key(`inviteStatus.${invite.status}`, { when: '' }).trim()
  const mismatch = inviteLinkMismatch(invite, deployment)
  const target = invite.linkTarget ? key(`deploymentShort.${invite.linkTarget}`) : null

  return (
    <span className="admin-team-live__invite">
      {invite.status === 'failed' ? (
        <Pill tone="warning">{status}</Pill>
      ) : (
        <small>{status}</small>
      )}
      {mismatch ? (
        <Pill tone="warning">{key('inviteLinkTo', { target })}</Pill>
      ) : target ? (
        <small>{key('inviteLinkTo', { target })}</small>
      ) : null}
      {invite.count > 1 ? <small>{key('inviteCount', { count: invite.count })}</small> : null}
    </span>
  )
}
