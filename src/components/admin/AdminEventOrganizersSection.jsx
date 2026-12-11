import { useCallback, useId, useMemo, useState } from 'react'
import { CalendarCheck, UserPlus } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { Field } from '../ui/FormFields.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { isPendingInviteEmail, PENDING_INVITE_NAME } from '../../lib/staffInvitationRoute.js'
import '../../styles/pages/admin-event-organizers.css'

const GLOBAL_ADMIN_ROLE = 'admin_plu_arg'
const SECURITY_TITLE_MAX = 40
// Sugerencias, no una lista cerrada: cada torneo nombra sus funciones.
const SECURITY_TITLE_SUGGESTIONS = ['Staff técnico', 'Jefe de seguridad', 'Jefe de puerta', 'Coordinación general']

function securityTitleOf(user, eventId) {
  return (user?.eventAccess ?? []).find((grant) => grant.eventId === eventId)?.securityTitle ?? ''
}

function displayName(t, user) {
  if (isPendingInviteEmail(user?.email) && (!user.name || user.name === PENDING_INVITE_NAME)) {
    return t('admin.users.openInviteName')
  }
  return user?.name || user?.email || '—'
}

/**
 * Organizadores autorizados para ESTE evento.
 *
 * Solo PLU (admin.users.write): invita una cuenta Organizador ya atada al meet,
 * o suma este evento a un organizador existente. El corte de API sigue siendo
 * UserEventAccess + eventScope.
 */
export default function AdminEventOrganizersSection({
  canManage = false,
  eventId,
  eventTitle,
  onCreateOrganizer,
  onSetEventAccess,
  onSetSecurityTitle,
  role = 'organizador_evento',
  users = [],
}) {
  const { t } = useI18n()
  const titleId = useId()
  const isSecurityAdmin = role === 'coordinador_seguridad'
  const [invitationUrl, setInvitationUrl] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [assignUserId, setAssignUserId] = useState('')
  const [titleEditId, setTitleEditId] = useState('')
  const [titleDraft, setTitleDraft] = useState('')
  const suggestionsId = useId()
  const canEditTitles = isSecurityAdmin && typeof onSetSecurityTitle === 'function'

  // En Seguridad también figura el Administrador general asignado al evento:
  // tiene todo el panel, pero el equipo del meet tiene que verlo como uno más.
  const belongs = useCallback(
    (user) => {
      const key = user.roleKey ?? user.role
      return key === role || (isSecurityAdmin && key === GLOBAL_ADMIN_ROLE)
    },
    [isSecurityAdmin, role],
  )

  const organizersHere = useMemo(
    () =>
      users.filter(
        (user) =>
          belongs(user) && (user.eventAccess ?? []).some((grant) => grant.eventId === eventId),
      ),
    [belongs, eventId, users],
  )

  const assignableOrganizers = useMemo(
    () =>
      users.filter(
        (user) =>
          belongs(user) && !(user.eventAccess ?? []).some((grant) => grant.eventId === eventId),
      ),
    [belongs, eventId, users],
  )

  if (!canManage || !eventId) return null

  async function handleInvite(event) {
    event.preventDefault()
    const cleanName = name.trim()
    const cleanEmail = email.trim().toLowerCase()
    if (cleanName.length < 3) {
      setError(t('admin.users.errorName'))
      return
    }
    if (!/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      setError(t('admin.users.errorEmail'))
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    setInvitationUrl('')
    try {
      const invitation = await onCreateOrganizer({
        name: cleanName,
        email: cleanEmail,
        role,
        eventIds: [eventId],
        sendEmail: true,
        ...(isSecurityAdmin ? { returnLink: true } : {}),
      })
      setName('')
      setEmail('')
      if (invitation?.invitationUrl && !invitation.emailed) {
        setInvitationUrl(invitation.invitationUrl)
        setNotice(t('admin.eventOrganizers.linkReady'))
      } else {
        setNotice(t('admin.eventOrganizers.inviteSuccess', { name: cleanName }))
      }
    } catch (err) {
      setError(
        err?.status === 409
          ? t('admin.users.errorEmailTaken')
          : (err?.message ?? t('admin.users.errorCreate')),
      )
    } finally {
      setBusy(false)
    }
  }

  async function handleAssign(event) {
    event.preventDefault()
    if (!assignUserId || !onSetEventAccess) return
    const target = users.find((user) => user.id === assignUserId)
    if (!target) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const currentIds = (target.eventAccess ?? []).map((grant) => grant.eventId)
      await onSetEventAccess(target.id, [...new Set([...currentIds, eventId])])
      setAssignUserId('')
      setNotice(
        t('admin.eventOrganizers.assignSuccess', { name: displayName(t, target) }),
      )
    } catch (err) {
      setError(err?.message ?? t('admin.users.eventAccess.saveError'))
    } finally {
      setBusy(false)
    }
  }

  function startTitleEdit(user) {
    setTitleEditId(user.id)
    setTitleDraft(securityTitleOf(user, eventId))
    setError('')
    setNotice('')
  }

  async function handleSaveTitle(event, user) {
    event.preventDefault()
    const clean = titleDraft.trim()
    if (clean.length === 1) {
      setError(t('admin.eventOrganizers.titleTooShort'))
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await onSetSecurityTitle(user.id, eventId, clean || null)
      setTitleEditId('')
      setNotice(
        clean
          ? t('admin.eventOrganizers.titleSaved', { name: displayName(t, user), title: clean })
          : t('admin.eventOrganizers.titleCleared', { name: displayName(t, user) }),
      )
    } catch (err) {
      setError(err?.message ?? t('admin.users.eventAccess.saveError'))
    } finally {
      setBusy(false)
    }
  }

  async function handleRemove(user) {
    if (!onSetEventAccess) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const nextIds = (user.eventAccess ?? [])
        .map((grant) => grant.eventId)
        .filter((id) => id !== eventId)
      await onSetEventAccess(user.id, nextIds)
      setNotice(t('admin.eventOrganizers.removeSuccess', { name: displayName(t, user) }))
    } catch (err) {
      setError(err?.message ?? t('admin.users.eventAccess.saveError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="admin-event-organizers" aria-labelledby={titleId}>
      <header className="admin-event-organizers__head">
        <span className="admin-event-organizers__icon" aria-hidden>
          <CalendarCheck size={16} />
        </span>
        <div>
          <h3 id={titleId}>{t(isSecurityAdmin ? 'admin.eventOrganizers.securityTitle' : 'admin.eventOrganizers.title')}</h3>
          <p>{t(isSecurityAdmin ? 'admin.eventOrganizers.securityLead' : 'admin.eventOrganizers.lead', { event: eventTitle })}</p>
        </div>
      </header>

      {organizersHere.length === 0 ? (
        <p className="admin-event-organizers__empty">{t(isSecurityAdmin ? 'admin.eventOrganizers.securityEmpty' : 'admin.eventOrganizers.empty')}</p>
      ) : (
        <ul className="admin-event-organizers__list">
          {organizersHere.map((user) => {
            const title = isSecurityAdmin ? securityTitleOf(user, eventId) : ''
            const editing = canEditTitles && titleEditId === user.id
            return (
              <li key={user.id} data-editing={editing || undefined}>
                <span className="admin-event-organizers__who">
                  <strong>
                    {displayName(t, user)}
                    {title ? <span className="admin-event-organizers__title">{title}</span> : null}
                  </strong>
                  <small>
                    {isPendingInviteEmail(user.email) ? t('admin.users.openInviteEmail') : user.email}
                    {(user.roleKey ?? user.role) === GLOBAL_ADMIN_ROLE
                      ? ` · ${t('admin.eventOrganizers.globalAdminTag')}`
                      : ''}
                  </small>
                </span>
                {editing ? (
                  <form
                    className="admin-event-organizers__title-form"
                    onSubmit={(event) => void handleSaveTitle(event, user)}
                  >
                    <label>
                      <span>{t('admin.eventOrganizers.titleLabel')}</span>
                      <input
                        autoFocus
                        list={suggestionsId}
                        maxLength={SECURITY_TITLE_MAX}
                        placeholder={t('admin.eventOrganizers.titlePlaceholder')}
                        value={titleDraft}
                        disabled={busy}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setTitleEditId('')
                        }}
                      />
                    </label>
                    <datalist id={suggestionsId}>
                      {SECURITY_TITLE_SUGGESTIONS.map((option) => (
                        <option key={option} value={option} />
                      ))}
                    </datalist>
                    <Button type="submit" variant="gold" className="btn--small" disabled={busy}>
                      {t('admin.eventOrganizers.titleSave')}
                    </Button>
                    <button
                      type="button"
                      className="admin-event-organizers__remove"
                      disabled={busy}
                      onClick={() => setTitleEditId('')}
                    >
                      {t('admin.eventOrganizers.titleCancel')}
                    </button>
                  </form>
                ) : (
                  <span className="admin-event-organizers__actions">
                    {canEditTitles ? (
                      <button
                        type="button"
                        className="admin-event-organizers__remove admin-event-organizers__edit"
                        disabled={busy}
                        aria-label={t('admin.eventOrganizers.titleEditFor', { name: displayName(t, user) })}
                        onClick={() => startTitleEdit(user)}
                      >
                        {t(title ? 'admin.eventOrganizers.titleEdit' : 'admin.eventOrganizers.titleAdd')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="admin-event-organizers__remove"
                      disabled={busy}
                      onClick={() => void handleRemove(user)}
                    >
                      {t('admin.eventOrganizers.remove')}
                    </button>
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <form className="admin-event-organizers__invite" onSubmit={handleInvite} noValidate>
        <h4>{t(isSecurityAdmin ? 'admin.eventOrganizers.securityInviteTitle' : 'admin.eventOrganizers.inviteTitle')}</h4>
        <div className="admin-event-organizers__fields">
          <Field
            label={t('admin.users.name')}
            name="organizerName"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
          />
          <Field
            label={t('admin.users.email')}
            name="organizerEmail"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
        </div>
        <Button type="submit" variant="gold" className="btn--small" disabled={busy}>
          <UserPlus size={14} aria-hidden />
          {busy ? t('admin.users.creating') : t(isSecurityAdmin ? 'admin.eventOrganizers.securityInvite' : 'admin.eventOrganizers.invite')}
        </Button>
      </form>

      {assignableOrganizers.length > 0 && onSetEventAccess ? (
        <form className="admin-event-organizers__assign" onSubmit={handleAssign}>
          <h4>{t(isSecurityAdmin ? 'admin.eventOrganizers.securityAssignTitle' : 'admin.eventOrganizers.assignTitle')}</h4>
          <label className="admin-event-organizers__select">
            <span>{t(isSecurityAdmin ? 'admin.eventOrganizers.securityAssignLabel' : 'admin.eventOrganizers.assignLabel')}</span>
            <select
              value={assignUserId}
              disabled={busy}
              onChange={(e) => setAssignUserId(e.target.value)}
            >
              <option value="">{t('admin.eventOrganizers.assignPlaceholder')}</option>
              {assignableOrganizers.map((user) => (
                <option key={user.id} value={user.id}>
                  {displayName(t, user)}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline" className="btn--small" disabled={busy || !assignUserId}>
            {t('admin.eventOrganizers.assign')}
          </Button>
        </form>
      ) : null}

      {error ? (
        <p className="admin-event-organizers__notice admin-event-organizers__notice--error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="admin-event-organizers__notice" role="status">
          {notice}
        </p>
      ) : null}
      {invitationUrl && (
        <Field label={t('admin.eventOrganizers.invitationLink')} readOnly value={invitationUrl}
          onFocus={(event) => event.currentTarget.select()} />
      )}
    </section>
  )
}
