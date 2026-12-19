import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Mail, Pencil, Plus, QrCode, Search, Shield, ShieldOff, UserPlus } from 'lucide-react'
import Pill from '../ui/Pill.jsx'
import AdminIconButton from './AdminIconButton.jsx'
import { AdminIdentityCell } from './AdminTableCells.jsx'
import AdminApiConnectionNotice from './AdminApiConnectionNotice.jsx'
import SecurityCredentialModal from './SecurityCredentialModal.jsx'
import SecurityPdfButton from './SecurityPdfButton.jsx'
import SecurityTeamBuilder from './SecurityTeamBuilder.jsx'
import SecurityTeamDelivery from './SecurityTeamDelivery.jsx'
import StaffProfileSheet from './StaffProfileSheet.jsx'
import {
  DoorCoordinatorList,
  DoorReadinessDetail,
  DoorReadinessPill,
  DoorReadinessSummary,
} from './DoorTeamReadiness.jsx'
import { useSecurityAccessActivity } from '../../hooks/useSecurityAccessActivity.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { getSecurityAccessActivityRequest } from '../../lib/api.js'
import { securityEventClosesAt } from '../../lib/securityEventWindow.js'
import {
  coordinatorReadiness,
  countDoorReadiness,
  doorAccountReadiness,
} from '../../services/securityAccessActivity.js'
import {
  SECURITY_TEAM_MAX,
  countUnassignedActive,
  createSecurityTeamMember,
  matchesSecurityMember,
  orderSecurityRoster,
  parseSecurityTeamImport,
  securityAccessEmailStatus,
  suggestNameFromEmail,
  validateSecurityTeamMembers,
} from '../../services/securityTeamService.js'
import '../../styles/pages/admin-event-security.css'

/**
 * Equipo seguridad_plu_arg del evento. El alta individual y masiva comparten
 * un único flujo: cargar personas, crear cuentas y entregar links personales.
 */
export default function AdminEventSecuritySection({
  canManageUsers,
  eventId,
  eventSlug,
  eventTitle,
  eventEndsAt,
  eventStartsAt,
  eventDays,
  onCreateSecurityUser,
  onCreateSecurityUsersBulk,
  onCreateSecurityAccessLink,
  onDeactivateAllSecurityUsers,
  onAssignMember,
  onListSecurityUsers,
  onListZones,
  // Actividad de ingreso del equipo (tablero «¿listo?»). Inyectable para stories y tests.
  onLoadAccess = getSecurityAccessActivityRequest,
  // Avisa hacia arriba que el equipo cambió. Las zonas viven en otro componente
  // y leen las mismas cuentas: sin esto, una cuenta recién creada no aparecía
  // como pendiente de asignar hasta recargar la sección.
  onTeamChange,
  onUpdateSecurityUserStatus,
  onUpdateSecurityUserProfile,
  reloadToken = 0,
  directory = null,
}) {
  const { t, locale } = useI18n()
  const memberIdRef = useRef(1)
  const teamSubmittingRef = useRef(false)
  const shared = directory != null
  const [ownUsers, setOwnUsers] = useState([])
  const [ownZones, setOwnZones] = useState([])
  const [builderOpen, setBuilderOpen] = useState(false)
  const [assigningId, setAssigningId] = useState(null)
  const [ownLoading, setOwnLoading] = useState(!shared)
  const [ownLoadError, setOwnLoadError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const users = shared ? directory.users : ownUsers
  const setUsers = shared ? directory.setUsers : setOwnUsers
  const zones = shared ? directory.zones : ownZones
  const loading = shared ? directory.loading : ownLoading
  const loadError = shared ? directory.error : ownLoadError

  const [members, setMembers] = useState(() => [createSecurityTeamMember('security-member-1')])
  const [memberErrors, setMemberErrors] = useState({})
  const [sendEmail, setSendEmail] = useState(true)
  const [teamSubmitting, setTeamSubmitting] = useState(false)
  const [teamSubmitError, setTeamSubmitError] = useState(null)
  const [teamResult, setTeamResult] = useState(null)

  const [operationError, setOperationError] = useState('')
  const [operationNotice, setOperationNotice] = useState('')
  const [pendingStatusId, setPendingStatusId] = useState(null)
  const [sendingEmailId, setSendingEmailId] = useState(null)
  const [retryProgress, setRetryProgress] = useState(null)
  const [confirmingDeactivateAll, setConfirmingDeactivateAll] = useState(false)
  const [deactivatingAll, setDeactivatingAll] = useState(false)
  const [credentialUser, setCredentialUser] = useState(null)
  const [editingUser, setEditingUser] = useState(null)
  const [rosterQuery, setRosterQuery] = useState('')
  const [checkedAt, setCheckedAt] = useState(Date.now)
  const credentialUserId = credentialUser?.id
  const generateCredential = useCallback(
    (options) => onCreateSecurityAccessLink(credentialUserId, options),
    [onCreateSecurityAccessLink, credentialUserId],
  )
  // Tablero «Equipo de puerta: ¿listo?»: quién ya entró y a quién destrabar.
  const access = useSecurityAccessActivity({
    enabled: canManageUsers,
    eventId,
    onLoad: onLoadAccess,
    refreshKey: reloadToken,
  })
  const whenFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Argentina/Buenos_Aires',
      }),
    [locale],
  )
  const when = (iso) => whenFormatter.format(new Date(iso))
  const readinessOf = (user) =>
    access.byUser ? doorAccountReadiness(user, access.byUser.get(user.id)) : null

  const activeCount = users.filter((user) => user.status === 'active').length
  const coordinators = access.coordinators ?? []
  const readinessCounts = access.byUser
    ? countDoorReadiness([...users.map(readinessOf), ...coordinators.map(coordinatorReadiness)])
    : null
  const unassignedActive = countUnassignedActive(users)
  const roster = orderSecurityRoster(users)
  const visibleRoster = rosterQuery.trim()
    ? roster.filter((user) => matchesSecurityMember(user, rosterQuery))
    : roster
  const closesAt = securityEventClosesAt({ endsAt: eventEndsAt, startsAt: eventStartsAt, eventDays })?.getTime()
  const eventEnded = closesAt != null && closesAt <= Math.max(checkedAt, Date.now())

  useEffect(() => {
    if (closesAt == null || eventEnded) return undefined
    const delay = Math.max(0, closesAt - Date.now())
    const timer = setTimeout(() => setCheckedAt(Date.now()), Math.min(delay, 2_147_483_647))
    return () => clearTimeout(timer)
  }, [checkedAt, closesAt, eventEnded])

  function nextMember(values = {}) {
    memberIdRef.current += 1
    return createSecurityTeamMember(`security-member-${memberIdRef.current}`, values)
  }

  useEffect(() => {
    let active = true
    if (shared || !eventId) return undefined

    setOwnLoading(true)
    setOwnLoadError(null)
    // Las zonas se leen para ofrecer el reparto en cada fila del equipo; si no
    // cargan, el listado sigue siendo útil (muestra la zona, no la edita).
    Promise.all([
      onListSecurityUsers(eventId),
      onListZones ? onListZones(eventId).catch(() => []) : Promise.resolve([]),
    ])
      .then(([rows, zoneRows]) => {
        if (!active) return
        setOwnUsers(rows)
        setOwnZones(Array.isArray(zoneRows) ? zoneRows : [])
      })
      .catch((error) => {
        if (active) setOwnLoadError(error)
      })
      .finally(() => {
        if (active) setOwnLoading(false)
      })

    return () => {
      active = false
    }
  }, [eventId, onListSecurityUsers, onListZones, reloadKey, reloadToken, shared])

  function handleMemberChange(id, field, value) {
    setMembers((current) =>
      current.map((member) => {
        if (member.id !== id) return member
        const next = { ...member, [field]: value }
        // El nombre acompaña al mail mientras nadie lo haya escrito a mano:
        // vacío, o igual a lo que el mail anterior proponía.
        if (field === 'email' && (!member.name || member.name === suggestNameFromEmail(member.email))) {
          next.name = suggestNameFromEmail(value)
        }
        return next
      }),
    )
    setMemberErrors((current) => {
      if (!current[id]?.[field]) return current
      const nextRow = { ...current[id] }
      delete nextRow[field]
      const next = { ...current }
      if (Object.keys(nextRow).length) next[id] = nextRow
      else delete next[id]
      return next
    })
  }

  function handleAddMember() {
    if (members.length >= SECURITY_TEAM_MAX) return
    setMembers((current) => [...current, nextMember()])
  }

  function handleRemoveMember(id) {
    setMembers((current) =>
      current.length === 1 ? current : current.filter((member) => member.id !== id),
    )
    setMemberErrors((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
  }

  function handleImportMembers(raw) {
    const parsed = parseSecurityTeamImport(raw)
    if (parsed.invalid.length) {
      return {
        ok: false,
        message: t('admin.eventEditor.security.importInvalid', {
          lines: parsed.invalid.map((item) => item.line).join(', '),
        }),
      }
    }
    if (!parsed.members.length) {
      return { ok: false, message: t('admin.eventEditor.security.bulkEmpty') }
    }

    const currentHasContent = members.some((member) => member.name.trim() || member.email.trim())
    const available = SECURITY_TEAM_MAX - (currentHasContent ? members.length : 0)
    if (parsed.members.length > available) {
      return {
        ok: false,
        message: t('admin.eventEditor.security.importLimit', { max: SECURITY_TEAM_MAX }),
      }
    }

    const imported = parsed.members.map((member) => nextMember(member))
    setMembers((current) => (currentHasContent ? [...current, ...imported] : imported))
    setMemberErrors({})
    return { ok: true }
  }

  async function handleCreateTeam() {
    if (eventEnded || teamSubmittingRef.current) return
    const validation = validateSecurityTeamMembers(members)
    setMemberErrors(validation.errors)
    if (!validation.isValid) return

    teamSubmittingRef.current = true
    setTeamSubmitting(true)
    setTeamSubmitError(null)
    setTeamResult(null)

    try {
      let result
      if (validation.members.length === 1) {
        const [onlyMember] = validation.members
        const created = await onCreateSecurityUser({
          ...onlyMember,
          eventId,
          sendEmail,
        })
        result = { created: [created], skipped: [] }
      } else {
        result = await onCreateSecurityUsersBulk({
          eventId,
          users: validation.members,
          sendEmail,
        })
      }

      const createdUsers = result.created.map((item) => item.user)
      setUsers((current) => [
        ...createdUsers,
        ...current.filter((user) => !createdUsers.some((created) => created.id === user.id)),
      ])
      setTeamResult({ ...result, sendEmail })
      setMembers([nextMember()])
      setMemberErrors({})
      setBuilderOpen(false)
      onTeamChange?.()
    } catch (error) {
      setTeamSubmitError(error)
    } finally {
      teamSubmittingRef.current = false
      setTeamSubmitting(false)
    }
  }

  async function handleToggleStatus(user) {
    const nextStatus = user.status === 'active' ? 'disabled' : 'active'
    setPendingStatusId(user.id)
    setOperationError('')
    setOperationNotice('')
    try {
      const updated = await onUpdateSecurityUserStatus(user.id, nextStatus)
      setUsers((current) => current.map((item) => (item.id === updated.id ? updated : item)))
      onTeamChange?.()
      if (nextStatus === 'active' && onCreateSecurityAccessLink) setCredentialUser(updated)
    } catch {
      setOperationError(t('admin.eventEditor.security.errorStatus'))
    } finally {
      setPendingStatusId(null)
    }
  }

  // Corregir nombre o mail. Entra con su enlace, no con el mail: si el mail
  // cambió y la cuenta puede entrar, se le reenvía el acceso al corregido.
  async function handleSaveProfile(changes) {
    const user = editingUser
    const { user: updated, emailChanged } = await onUpdateSecurityUserProfile(user.id, changes)
    setUsers((current) =>
      current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
    )
    setEditingUser(null)
    setOperationError('')
    onTeamChange?.()
    const resend = emailChanged && updated.status === 'active' && !eventEnded && onCreateSecurityAccessLink
    if (!resend) {
      setOperationNotice(t('admin.users.edit.saved', { name: updated.name }))
      return
    }
    await handleResendEmail(updated)
  }

  async function handleAssignZone(user, zoneId) {
    if (!onAssignMember) return
    const nextZoneId = zoneId || null
    setAssigningId(user.id)
    setOperationError('')
    setOperationNotice('')
    try {
      await onAssignMember(user.id, nextZoneId)
      const zone = zones.find((item) => item.id === nextZoneId) ?? null
      setUsers((current) =>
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
      onTeamChange?.()
    } catch {
      setOperationError(t('admin.eventZones.saveError'))
    } finally {
      setAssigningId(null)
    }
  }

  async function handleResendEmail(user) {
    if (!onCreateSecurityAccessLink || sendingEmailId || eventEnded) return
    setSendingEmailId(user.id)
    setOperationError('')
    setOperationNotice('')
    try {
      const result = await onCreateSecurityAccessLink(user.id, { sendEmail: true })
      const status = securityAccessEmailStatus(result)
      const message = t(`admin.eventEditor.security.deliveryEmail.${status}`)
      if (result.emailed || status === 'processing') {
        setOperationNotice(`${user.email} · ${message}`)
      } else {
        setOperationError(`${user.email} · ${message}`)
      }
      access.reload()
    } catch {
      setOperationError(t('admin.eventEditor.security.credentialEmailError'))
    } finally {
      setSendingEmailId(null)
    }
  }

  // Copia el link vigente sin emitir otro (no corta a quien ya lo usa). Si no
  // hay uno o el navegador no deja copiar, se abre la credencial para copiarlo
  // a mano o generarlo.
  async function handleCopyAccessLink(user) {
    setOperationError('')
    setOperationNotice('')
    try {
      const result = await onCreateSecurityAccessLink(user.id, { read: true })
      if (!result?.url) throw new Error('sin link')
      await navigator.clipboard.writeText(result.url)
      setOperationNotice(t('admin.eventEditor.security.readiness.copied', { name: user.name }))
    } catch {
      setCredentialUser(user)
    }
  }

  async function handleCopyGate(person) {
    setOperationError('')
    setOperationNotice('')
    try {
      await navigator.clipboard.writeText(person.gateUrl)
      setOperationNotice(t('admin.eventEditor.security.readiness.copied', { name: person.name }))
    } catch {
      setOperationNotice(person.gateUrl)
    }
  }

  // Reenvío en lote desde el panel de entrega. Usa el mismo endpoint que
  // "Reenviar" de cada fila: no rota el código, así que el link que ya se copió
  // sigue sirviendo. De a 3, para no frenar el panel ni apilar pedidos.
  async function handleRetryEmails(items) {
    if (!onCreateSecurityAccessLink || retryProgress || eventEnded || !items.length) return
    let done = 0
    setRetryProgress({ done, count: items.length })
    const queue = [...items]
    async function worker() {
      while (queue.length) {
        const item = queue.shift()
        let delivery
        try {
          const result = await onCreateSecurityAccessLink(item.user.id, { sendEmail: true })
          delivery = {
            emailed: Boolean(result.emailed),
            emailStatus: securityAccessEmailStatus(result),
            accessUrl: item.accessUrl ?? result.url ?? null,
            accessCode: item.accessCode ?? result.code ?? null,
          }
        } catch {
          delivery = { emailed: false, emailStatus: 'failed' }
        }
        done += 1
        setRetryProgress({ done, count: items.length })
        setTeamResult((current) =>
          current
            ? {
                ...current,
                sendEmail: true,
                created: current.created.map((entry) =>
                  entry.user.id === item.user.id ? { ...entry, ...delivery } : entry,
                ),
              }
            : current,
        )
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker))
    } finally {
      setRetryProgress(null)
    }
  }

  async function handleDeactivateAll() {
    setDeactivatingAll(true)
    setOperationError('')
    setOperationNotice('')
    try {
      await onDeactivateAllSecurityUsers(eventId)
      setUsers((current) => current.map((user) => ({ ...user, status: 'disabled' })))
      setConfirmingDeactivateAll(false)
      onTeamChange?.()
    } catch {
      setOperationError(t('admin.eventEditor.security.errorStatus'))
    } finally {
      setDeactivatingAll(false)
    }
  }

  const canAddPeople = canManageUsers && !eventEnded && !loadError && !teamResult
  // Sin equipo todavía el alta ES el estado vacío: se muestra abierta. Con
  // equipo cargado el listado va primero y el alta se despliega a pedido.
  const builderVisible = canAddPeople && (builderOpen || (!loading && users.length === 0))
  const hasRoster = !loading && !loadError && users.length > 0

  return (
    <section className="admin-event-security" aria-labelledby="admin-event-security-title">
      <header className="admin-event-security__head">
        <div className="admin-event-security__head-copy">
          <p className="admin-event-security__step">{t('admin.eventEditor.security.stepTeam')}</p>
          <h3 id="admin-event-security-title">{t('admin.eventEditor.security.title')}</h3>
          <p className="admin-event-security__lead">{t('admin.eventEditor.security.lead')}</p>
        </div>
        {canAddPeople && hasRoster ? (
          <button
            type="button"
            className="admin-event-security__toggle"
            aria-expanded={builderOpen}
            disabled={teamSubmitting}
            onClick={() => setBuilderOpen((open) => !open)}
          >
            {builderOpen ? null : <Plus size={14} aria-hidden />}
            {builderOpen ? t('common.close') : t('admin.eventEditor.security.addPeople')}
          </button>
        ) : null}
      </header>

      {eventEnded && (
        <p className="admin-event-security__lifecycle-note" role="note">
          <ShieldOff size={13} aria-hidden />
          {t('admin.eventEditor.security.eventEndedNote')}
        </p>
      )}

      {loadError && (
        <AdminApiConnectionNotice
          error={loadError}
          retrying={loading}
          onRetry={() => (shared ? directory.reload() : setReloadKey((current) => current + 1))}
        />
      )}

      {canManageUsers && !eventEnded && !loadError && teamResult ? (
        <SecurityTeamDelivery
          result={teamResult}
          onOpenCredential={setCredentialUser}
          onClose={() => setTeamResult(null)}
          onRetryEmails={onCreateSecurityAccessLink && !eventEnded ? handleRetryEmails : null}
          retryProgress={retryProgress}
        />
      ) : null}

      {builderVisible ? (
        <SecurityTeamBuilder
          members={members}
          errors={memberErrors}
          zones={zones}
          sendEmail={sendEmail}
          submitting={teamSubmitting}
          onAdd={handleAddMember}
          onChange={handleMemberChange}
          onImport={handleImportMembers}
          onRemove={handleRemoveMember}
          onSendEmailChange={setSendEmail}
          onSubmit={handleCreateTeam}
        />
      ) : null}

      {teamSubmitError &&
        (teamSubmitError.status === 0 ? (
          <AdminApiConnectionNotice
            error={teamSubmitError}
            retrying={teamSubmitting}
            onRetry={handleCreateTeam}
          />
        ) : (
          <p className="admin-users__form-error" role="alert">
            {teamSubmitError.status === 409
              ? t('admin.users.errorEmailTaken')
              : (teamSubmitError.body?.error ?? t('admin.users.errorCreate'))}
          </p>
        ))}

      {operationNotice && (
        <p className="admin-event-security__notice" role="status">
          {operationNotice}
        </p>
      )}
      {operationError && (
        <p className="admin-users__form-error" role="alert">
          {operationError}
        </p>
      )}

      {loading ? (
        <p className="admin-event-security__empty">{t('admin.eventEditor.security.loading')}</p>
      ) : !loadError && users.length === 0 && !builderVisible ? (
        <div className="admin-event-security__empty admin-event-security__empty--team">
          <UserPlus size={18} aria-hidden />
          <strong>{t('admin.eventEditor.security.emptyTitle')}</strong>
          <span>{t('admin.eventEditor.security.empty')}</span>
        </div>
      ) : null}

      {readinessCounts && !loading && !loadError && (users.length > 0 || coordinators.length > 0) ? (
        <DoorReadinessSummary counts={readinessCounts} t={t} />
      ) : null}

      {loading || (!loadError && users.length === 0 && !builderVisible) ? null : hasRoster ? (
        <div className="admin-event-security__roster">
          <div className="admin-event-security__roster-head">
            <span>{t('admin.eventEditor.security.rosterTitle')}</span>
            <small>
              {t('admin.eventEditor.security.activeCount', {
                active: activeCount,
                total: users.length,
              })}
            </small>
            {unassignedActive > 0 ? (
              <span className="admin-event-security__gap" role="status">
                {t('admin.eventEditor.security.unassignedCount', { count: unassignedActive })}
              </span>
            ) : null}
            <div className="admin-event-security__list-actions">
              <SecurityPdfButton
                kind="team"
                disabled={Boolean(pendingStatusId || deactivatingAll || assigningId || teamSubmitting)}
                options={{ users: roster, eventSlug, eventTitle }}
              />
              {canManageUsers && activeCount > 0 && onDeactivateAllSecurityUsers && (
                confirmingDeactivateAll ? (
                  <>
                    <span className="admin-event-security__confirm-copy">
                      {t('admin.eventEditor.security.deactivateAllConfirm', {
                        count: activeCount,
                      })}
                    </span>
                    <button
                      type="button"
                      className="admin-event-security__toggle admin-event-security__toggle--danger"
                      disabled={deactivatingAll}
                      onClick={handleDeactivateAll}
                    >
                      <ShieldOff size={13} aria-hidden />
                      {t('admin.eventEditor.security.deactivateAllYes')}
                    </button>
                    <button
                      type="button"
                      className="admin-event-security__toggle"
                      disabled={deactivatingAll}
                      onClick={() => setConfirmingDeactivateAll(false)}
                    >
                      {t('common.cancel')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="admin-event-security__toggle admin-event-security__toggle--danger"
                    onClick={() => setConfirmingDeactivateAll(true)}
                  >
                    <ShieldOff size={13} aria-hidden />
                    {t('admin.eventEditor.security.deactivateAll')}
                  </button>
                )
              )}
            </div>
          </div>

          {roster.length > 5 ? (
            <label className="admin-event-security__search">
              <Search size={15} aria-hidden />
              <input
                type="search"
                name="security-roster-search"
                value={rosterQuery}
                placeholder={t('admin.eventEditor.security.searchPlaceholder')}
                aria-label={t('admin.eventEditor.security.searchPlaceholder')}
                autoComplete="off"
                onChange={(event) => setRosterQuery(event.target.value)}
              />
            </label>
          ) : null}
          {visibleRoster.length === 0 ? (
            <p className="admin-event-security__empty" role="status">
              {t('admin.eventEditor.security.searchEmpty', { query: rosterQuery.trim() })}
            </p>
          ) : null}
          <ul className="admin-event-security__list">
            {visibleRoster.map((user) => {
              const active = user.status === 'active'
              const canAssign = canManageUsers && onAssignMember && zones.length > 0
              const readiness = readinessOf(user)
              return (
                <li key={user.id} className="admin-event-security__item">
                  <AdminIdentityCell
                    accent={active ? 'celeste' : 'gold'}
                    name={user.name}
                    sub={user.email}
                  />
                  {canAssign ? (
                    <select
                      className={`admin-event-security__zone-select${
                        user.securityZoneId ? '' : ' is-unassigned'
                      }`}
                      value={user.securityZoneId ?? ''}
                      disabled={assigningId === user.id}
                      aria-label={t('admin.eventZones.assignMember', { name: user.name })}
                      onChange={(event) => void handleAssignZone(user, event.target.value)}
                    >
                      <option value="">{t('admin.eventEditor.security.rosterNoZone')}</option>
                      {zones.map((zone) => (
                        <option key={zone.id} value={zone.id}>
                          {zone.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="admin-event-security__zone">
                      {user.securityZone?.name || t('admin.eventEditor.security.rosterNoZone')}
                    </span>
                  )}
                  {readiness ? (
                    <DoorReadinessPill state={readiness} t={t} />
                  ) : (
                    <Pill tone={active ? 'success' : 'neutral'}>
                      {active
                        ? t('admin.eventEditor.security.canEnter')
                        : t('admin.eventEditor.security.cannotEnter')}
                    </Pill>
                  )}
                  {canManageUsers && (
                    <div className="admin-event-security__item-actions">
                      {onUpdateSecurityUserProfile ? (
                        <AdminIconButton
                          icon={Pencil}
                          label={t('admin.eventEditor.security.editFor', { name: user.name })}
                          disabled={Boolean(pendingStatusId) || deactivatingAll}
                          onClick={() => {
                            setOperationNotice('')
                            setEditingUser(user)
                          }}
                        />
                      ) : null}
                      {active && !eventEnded && onCreateSecurityAccessLink && (
                        <>
                          <AdminIconButton
                            icon={Mail}
                            label={t('admin.eventEditor.security.resendFor', { name: user.name })}
                            disabled={Boolean(sendingEmailId || pendingStatusId) || deactivatingAll}
                            onClick={() => void handleResendEmail(user)}
                          />
                          <AdminIconButton
                            icon={QrCode}
                            label={t('admin.eventEditor.security.credentialFor', { name: user.name })}
                            onClick={() => setCredentialUser(user)}
                          />
                        </>
                      )}
                      <AdminIconButton
                        icon={active ? ShieldOff : Shield}
                        label={t(
                          active
                            ? 'admin.eventEditor.security.deactivateFor'
                            : 'admin.eventEditor.security.activateFor',
                          { name: user.name },
                        )}
                        disabled={(!active && eventEnded) || Boolean(pendingStatusId) || deactivatingAll}
                        onClick={() => handleToggleStatus(user)}
                      />
                    </div>
                  )}
                  <DoorReadinessDetail
                    activity={access.byUser?.get(user.id)}
                    busy={Boolean(sendingEmailId || pendingStatusId) || deactivatingAll}
                    state={readiness}
                    t={t}
                    user={user}
                    when={when}
                    onCopyLink={
                      !eventEnded && onCreateSecurityAccessLink ? () => void handleCopyAccessLink(user) : null
                    }
                    onResend={
                      !eventEnded && onCreateSecurityAccessLink ? () => void handleResendEmail(user) : null
                    }
                  />
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {!loading && !loadError ? (
        <DoorCoordinatorList coordinators={coordinators} onCopyGate={handleCopyGate} t={t} when={when} />
      ) : null}

      {editingUser ? (
        <StaffProfileSheet
          key={editingUser.id}
          user={editingUser}
          eyebrow={eventTitle || null}
          emailNote={t('admin.eventEditor.security.editEmailNote')}
          onSubmit={handleSaveProfile}
          onClose={() => setEditingUser(null)}
        />
      ) : null}

      {credentialUser && !eventEnded && (
        <SecurityCredentialModal
          user={credentialUser}
          key={credentialUser.id}
          onGenerate={generateCredential}
          onClose={() => {
            setCredentialUser(null)
            access.reload()
          }}
        />
      )}
    </section>
  )
}
