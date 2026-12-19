import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Ban,
  CalendarCheck,
  CircleCheck,
  ChevronDown,
  KeyRound,
  Pencil,
  Link2,
  CirclePause,
  Search,
  Shield,
  UserRound,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react'
import AdminDeleteConfirmDialog from '../../components/admin/AdminDeleteConfirmDialog.jsx'
import AdminDataTable from '../../components/admin/AdminDataTable.jsx'
import AdminEmptyState from '../../components/admin/AdminEmptyState.jsx'
import StaffInvitationNotice from '../../components/admin/StaffInvitationNotice.jsx'
import StaffProfileSheet from '../../components/admin/StaffProfileSheet.jsx'
import RoleChangeAccessDialog from '../../components/admin/RoleChangeAccessDialog.jsx'
import UserEventAccessDialog from '../../components/admin/UserEventAccessDialog.jsx'
import UsersBulkRoleBar from '../../components/admin/UsersBulkRoleBar.jsx'
import Button from '../../components/ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatRecordCount } from '../../i18n/adminHelpers.js'
import { isEventScopedRole } from '../../lib/permissions.js'
import { getRoleLabel } from '../../lib/roles.js'
import { securityUserEmailSchema } from '../../lib/schemas/auth.js'
import { isPendingInviteEmail, PENDING_INVITE_NAME } from '../../lib/staffInvitationRoute.js'
import {
  indexAthletesByEmail,
  listAssignableStaffRoles,
  matchesStaffQuery,
  normalizeEmail,
  planRoleChangeEventAccess,
} from '../../services/staffAccessService.js'
import { isBulkRoleTarget, summarizeBulkRoleResults } from '../../services/userService.js'
import UsersInviteForm from './UsersInviteForm.jsx'
import UsersRowMenu from './UsersRowMenu.jsx'
// El buscador y los selectores comparten caja con el resto del panel desde
// admin-toolbar.css: sin este import solo se veían así si antes se había
// abierto otra sección que la cargara (entrando directo, salían subrayados).
import '../../styles/components/admin-toolbar.css'
import '../../styles/pages/admin-users.css'

const EMPTY_DRAFT = {
  name: '',
  email: '',
  role: 'plu_arg',
  eventId: '',
  eventIds: [],
  sendEmail: true,
}

const STATUS_FILTERS = [
  ['active', 'admin.users.statusActive'],
  ['invited', 'admin.users.statusInvited'],
  ['suspended', 'admin.users.statusSuspended'],
  ['disabled', 'admin.users.statusDisabled'],
]

function statusLabel(t, status) {
  switch (status) {
    case 'active':
      return t('admin.users.statusActive')
    case 'invited':
      return t('admin.users.statusInvited')
    case 'suspended':
      return t('admin.users.statusSuspended')
    case 'disabled':
      return t('admin.users.statusDisabled')
    default:
      return status ?? t('admin.users.statusUnknown')
  }
}

// Una invitación abierta todavía no tiene persona detrás: su email es un
// reservado y su nombre un rótulo. El panel muestra lo que falta, no el reservado.
function isOpenInvite(user) {
  return isPendingInviteEmail(user?.email)
}

function displayName(t, user) {
  return isOpenInvite(user) && (!user.name || user.name === PENDING_INVITE_NAME)
    ? t('admin.users.openInviteName')
    : (user.name ?? '—')
}

function formatLastAccess(value, locale) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

function displayEmail(t, user) {
  return isOpenInvite(user) ? t('admin.users.openInviteEmail') : user.email
}

export default function UsersSection({
  accessRoles,
  adminEvents,
  athletes,
  canDeleteUsers,
  canManageUsers,
  initialRoleFilter = null,
  onBulkUpdateRole,
  onCreateSecurityUser,
  onCreateUser,
  onDeleteUser,
  onNavigateRoles,
  onOpenAthlete,
  onResetPassword,
  onSetEventAccess,
  onUpdateProfile,
  onUpdateRole,
  onUpdateStatus,
  permissionCatalog,
  users,
}) {
  const { locale, t } = useI18n()
  const formId = useId()
  const formRef = useRef(null)
  const newButtonRef = useRef(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  // Puede llegar prefijado desde Roles («Ver usuarios» de un rol).
  const [roleFilter, setRoleFilter] = useState(initialRoleFilter ?? 'all')
  const [selectedRowKeys, setSelectedRowKeys] = useState([])
  const [bulkNotice, setBulkNotice] = useState(null)
  const [isCreating, setIsCreating] = useState(false)
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [tempPassword, setTempPassword] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [updatingUserId, setUpdatingUserId] = useState(null)
  const [pendingDeletion, setPendingDeletion] = useState(null)
  // Organizador cuyos eventos se están editando, y el error del último intento.
  const [eventAccessTarget, setEventAccessTarget] = useState(null)
  const [eventAccessError, setEventAccessError] = useState('')
  // Cambio de rol → Organizador: pide eventos antes de confirmar el rol.
  const [pendingOrganizerRole, setPendingOrganizerRole] = useState(null)
  // Cambio de rol que le quita eventos asignados (acceso a la puerta): se
  // confirma viendo qué pierde. `{ user, roleKey, plan }`.
  const [pendingAccessRoleChange, setPendingAccessRoleChange] = useState(null)
  const [roleChangeError, setRoleChangeError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deleteNotice, setDeleteNotice] = useState('')
  const [editingUser, setEditingUser] = useState(null)
  const [editNotice, setEditNotice] = useState('')

  const isSecurityRole = draft.role === 'seguridad_plu_arg'
  const isOrganizerRole = isEventScopedRole(draft.role)

  const eventOptions = useMemo(
    () => (adminEvents ?? []).map((event) => [event.id, event.title]),
    [adminEvents],
  )
  // Del más alto al más bajo en jerarquía: quien invita suele buscar el rol por
  // su peso, y los roles a medida quedan al final, por nombre.
  const assignableRoles = useMemo(() => listAssignableStaffRoles(accessRoles), [accessRoles])
  // Quién del padrón del panel también es atleta: se marca y se enlaza a su ficha.
  const athleteByEmail = useMemo(() => indexAthletesByEmail(athletes), [athletes])
  const roleOptions = useMemo(
    () => assignableRoles.map((role) => [role.key, role.name]),
    [assignableRoles],
  )

  const statusCounts = useMemo(() => {
    const counts = Object.create(null)
    for (const user of users) {
      const key = user.status ?? 'active'
      counts[key] = (counts[key] ?? 0) + 1
    }
    return counts
  }, [users])

  // Solo se ofrecen los estados que existen en el padrón: con un único estado
  // el filtro no separa nada, así que el control ni se dibuja (salvo que haya
  // quedado uno aplicado, para poder soltarlo).
  const statusOptions = useMemo(
    () => [
      ['all', t('admin.users.allStatuses')],
      ...STATUS_FILTERS.filter(
        ([value]) => (statusCounts[value] ?? 0) > 0 || value === statusFilter,
      ).map(([value, key]) => [value, `${t(key)} · ${statusCounts[value] ?? 0}`]),
    ],
    [statusCounts, statusFilter, t],
  )
  const distinctStatuses = Object.keys(statusCounts).length
  const showStatusFilter = distinctStatuses > 1 || statusFilter !== 'all'

  // Los roles que existen en el padrón, con cuántas cuentas tiene cada uno.
  const roleCounts = useMemo(() => {
    const counts = new Map()
    for (const user of users) {
      const key = user.roleKey ?? user.role
      const current = counts.get(key)
      if (current) current.count += 1
      else counts.set(key, { label: getRoleLabel(user), count: 1 })
    }
    return counts
  }, [users])
  const roleFilterOptions = useMemo(
    () => [
      ['all', t('admin.users.allRoles')],
      ...[...roleCounts.entries()]
        .sort((first, second) => first[1].label.localeCompare(second[1].label, 'es'))
        .map(([value, { label, count }]) => [value, `${label} · ${count}`]),
      // Un filtro heredado de otra pantalla puede apuntar a un rol sin cuentas:
      // se deja ver para poder soltarlo.
      ...(roleFilter !== 'all' && !roleCounts.has(roleFilter)
        ? [[roleFilter, `${roleFilter} · 0`]]
        : []),
    ],
    [roleCounts, roleFilter, t],
  )
  const showRoleFilter = roleCounts.size > 1 || roleFilter !== 'all'

  const rows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    return users.filter((user) => {
      const status = user.status ?? 'active'
      if (statusFilter !== 'all' && status !== statusFilter) return false
      if (roleFilter !== 'all' && (user.roleKey ?? user.role) !== roleFilter) return false
      if (!normalizedQuery) return true
      return matchesStaffQuery(user, athleteByEmail.get(normalizeEmail(user.email)), normalizedQuery)
    })
  }, [users, query, statusFilter, roleFilter, athleteByEmail])

  function clearFilters() {
    setQuery('')
    setStatusFilter('all')
    setRoleFilter('all')
  }

  const isGloballyEmpty = users.length === 0
  const isFilteredEmpty = !isGloballyEmpty && rows.length === 0
  const emptyMessage = isGloballyEmpty ? (
    <AdminEmptyState
      icon={Shield}
      title={t('admin.sections.users.emptyTitle')}
      lead={t('admin.sections.users.emptyLead')}
    />
  ) : isFilteredEmpty ? (
    <AdminEmptyState
      icon={Shield}
      filtered
      title={t('admin.sections.users.emptyFilteredTitle')}
      lead={t('admin.sections.users.emptyFiltered')}
      actionLabel={t('admin.sections.users.clearFilters')}
      onAction={clearFilters}
    />
  ) : null

  useEffect(() => {
    if (!isCreating) return undefined
    const frame = window.requestAnimationFrame(() => {
      formRef.current?.querySelector('input[name="name"]')?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [isCreating])


  function updateDraft(patch) {
    setDraft((current) => ({ ...current, ...patch }))
    // Al corregir un campo se le saca la marca de error sin esperar al reenvío.
    setFieldErrors((current) => {
      const next = { ...current }
      for (const key of Object.keys(patch)) delete next[key]
      return next
    })
  }

  function closeCreateForm() {
    setIsCreating(false)
    setDraft(EMPTY_DRAFT)
    setFormError('')
    setFieldErrors({})
    // El botón "Cancelar" desaparece al cerrar: el foco vuelve a "Nuevo usuario".
    window.requestAnimationFrame(() => newButtonRef.current?.focus())
  }

  function openCreateForm() {
    setFormError('')
    setTempPassword(null)
    setIsCreating(true)
  }

  async function handleAddUser(event) {
    event.preventDefault()
    const name = draft.name.trim()
    const email = draft.email.trim().toLowerCase()
    // Seguridad se da de alta en base al email (el nombre es opcional y se deriva
    // del mail si se deja vacío). El resto puede ser una invitación abierta.
    const needsName = Boolean(email) && !isSecurityRole
    if ((needsName || name) && name.length < 3) {
      setFieldErrors({ name: true })
      setFormError(t('admin.users.errorName'))
      return
    }
    if (isSecurityRole ? !securityUserEmailSchema.safeParse(email).success : email && !/^\S+@\S+\.\S+$/.test(email)) {
      setFieldErrors({ email: true })
      setFormError(t('admin.users.errorEmail'))
      return
    }
    // Mismo chequeo que hace el servidor, pero antes de ir y volver.
    if (!isSecurityRole && email && users.some((user) => user.email?.trim().toLowerCase() === email)) {
      setFieldErrors({ email: true })
      setFormError(t('admin.users.errorEmailTaken'))
      return
    }
    if (isSecurityRole && !draft.eventId) {
      setFieldErrors({ eventId: true })
      setFormError(t('admin.users.errorEvent'))
      return
    }
    if (isOrganizerRole && (!Array.isArray(draft.eventIds) || draft.eventIds.length === 0)) {
      setFieldErrors({ eventIds: true })
      setFormError(t('admin.users.errorOrganizerEvents'))
      return
    }

    setFieldErrors({})
    setFormError('')
    setTempPassword(null)

    setIsSubmitting(true)
    try {
      if (!isSecurityRole) {
        const { user, emailed, invitationUrl, invitationExpiresAt } = await onCreateUser(draft)
        setTempPassword({
          name: user?.name ?? name,
          email: user?.email ?? email,
          open: !email,
          roleName: assignableRoles.find((role) => role.key === draft.role)?.name ?? '',
          password: null,
          emailed,
          emailRequested: draft.sendEmail && Boolean(email),
          invitationUrl: invitationUrl ?? null,
          expiresAt: invitationExpiresAt ?? null,
          mode: 'invitation',
        })
        setDraft(EMPTY_DRAFT)
        setIsCreating(false)
        return
      }

      const { user, tempPassword: password, emailed, emailStatus, accessUrl, accessCode, expiresAt } =
        await onCreateSecurityUser(draft)
      setTempPassword({
        name: user?.name ?? name,
        email: user?.email ?? email,
        password,
        emailed: Boolean(emailed),
        emailStatus,
        emailRequested: Boolean(draft.sendEmail),
        invitationUrl: accessUrl ?? null,
        accessCode: accessCode ?? null,
        expiresAt: expiresAt ?? null,
        mode: 'security',
      })
      setDraft(EMPTY_DRAFT)
      setIsCreating(false)
    } catch (error) {
      setFormError(
        isSecurityRole && [409, 410].includes(error?.status)
          ? error.message
          : error?.status === 409 ? t('admin.users.errorEmailTaken') : t('admin.users.errorCreate'),
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleRoleChange(userId, roleKey) {
    setFormError('')
    const target = users.find((user) => user.id === userId)
    // Pasar a Organizador exige autorizar eventos en el mismo acto.
    if (isEventScopedRole(roleKey) && target && !isEventScopedRole(target.roleKey ?? target.role)) {
      setEventAccessError('')
      setPendingOrganizerRole({ user: target, roleKey })
      return
    }
    const plan = planRoleChangeEventAccess(target, roleKey)
    if (plan.kind === 'confirm') {
      setRoleChangeError('')
      setPendingAccessRoleChange({ user: target, roleKey, plan })
      return
    }
    setUpdatingUserId(userId)
    try {
      // Entre roles por evento se mandan sus eventos actuales: los conserva.
      if (plan.kind === 'keep') await onUpdateRole(userId, roleKey, plan.eventIds)
      else await onUpdateRole(userId, roleKey)
    } catch (error) {
      setFormError(error?.message ?? t('admin.users.errorRoleUpdate'))
    } finally {
      setUpdatingUserId(null)
    }
  }

  async function handleConfirmAccessRoleChange({ keepEventAccess }) {
    const pending = pendingAccessRoleChange
    if (!pending || !onUpdateRole) return
    setRoleChangeError('')
    setUpdatingUserId(pending.user.id)
    try {
      await onUpdateRole(pending.user.id, pending.roleKey, undefined, { keepEventAccess })
      setPendingAccessRoleChange(null)
    } catch (error) {
      setRoleChangeError(error?.message ?? t('admin.users.errorRoleUpdate'))
    } finally {
      setUpdatingUserId(null)
    }
  }

  function closePendingOrganizerRole() {
    if (updatingUserId) return
    setPendingOrganizerRole(null)
    setEventAccessError('')
  }

  async function handleConfirmOrganizerRole(eventIds) {
    if (!pendingOrganizerRole || !onUpdateRole) return
    if (!Array.isArray(eventIds) || eventIds.length === 0) {
      setEventAccessError(t('admin.users.errorOrganizerEvents'))
      return
    }
    setEventAccessError('')
    setUpdatingUserId(pendingOrganizerRole.user.id)
    try {
      await onUpdateRole(pendingOrganizerRole.user.id, pendingOrganizerRole.roleKey, eventIds)
      setPendingOrganizerRole(null)
    } catch (error) {
      setEventAccessError(error?.message ?? t('admin.users.errorRoleUpdate'))
    } finally {
      setUpdatingUserId(null)
    }
  }

  // Emite una invitación nueva (la anterior queda inválida). `sendEmail: false`
  // sólo genera el enlace para copiarlo. Nunca vuelve una contraseña.
  async function handleResetPassword(user, sendEmail = true) {
    if (!onResetPassword) return
    setFormError('')
    setTempPassword(null)
    setUpdatingUserId(user.id)
    try {
      const { emailed, invitationUrl, invitationExpiresAt } = await onResetPassword(
        user.id,
        sendEmail,
      )
      setTempPassword({
        name: user.name,
        email: user.email,
        open: isOpenInvite(user),
        roleName: getRoleLabel(user),
        password: null,
        emailed,
        emailRequested: sendEmail && !isOpenInvite(user),
        invitationUrl: invitationUrl ?? null,
        expiresAt: invitationExpiresAt ?? null,
        mode: 'reset',
      })
    } catch (error) {
      setFormError(error?.message ?? t('admin.users.errorReset'))
    } finally {
      setUpdatingUserId(null)
    }
  }

  // Corregir nombre o mail. Si cambió el mail, el servidor emitió una
  // invitación nueva: se muestra como el reenvío, con el enlace para copiar.
  async function handleSaveProfile(changes) {
    const user = editingUser
    const result = await onUpdateProfile(user.id, changes, true)
    setEditingUser(null)
    setFormError('')
    if (changes.email) {
      setEditNotice('')
      setTempPassword({
        name: result.user?.name ?? user.name,
        email: result.user?.email ?? changes.email,
        open: false,
        roleName: getRoleLabel(user),
        password: null,
        emailed: result.emailed,
        emailRequested: true,
        invitationUrl: result.invitationUrl ?? null,
        expiresAt: result.invitationExpiresAt ?? null,
        mode: 'reset',
      })
      return
    }
    setEditNotice(t('admin.users.edit.saved', { name: result.user?.name ?? changes.name }))
  }

  async function handleStatusChange(userId, nextStatus) {
    if (!onUpdateStatus) return
    setFormError('')
    setUpdatingUserId(userId)
    try {
      await onUpdateStatus(userId, nextStatus)
    } catch (error) {
      setFormError(error?.message ?? t('admin.users.errorStatusUpdate'))
    } finally {
      setUpdatingUserId(null)
    }
  }

  function openEventAccessDialog(user) {
    setEventAccessError('')
    setEventAccessTarget(user)
  }

  function closeEventAccessDialog() {
    if (updatingUserId) return
    setEventAccessTarget(null)
    setEventAccessError('')
  }

  async function handleSaveEventAccess(eventIds) {
    if (!eventAccessTarget || !onSetEventAccess) return
    setEventAccessError('')
    setUpdatingUserId(eventAccessTarget.id)
    try {
      await onSetEventAccess(eventAccessTarget.id, eventIds)
      setEventAccessTarget(null)
    } catch (error) {
      setEventAccessError(error?.message ?? t('admin.users.eventAccess.saveError'))
    } finally {
      setUpdatingUserId(null)
    }
  }

  function openDeleteDialog(user) {
    setDeleteError('')
    setDeleteNotice('')
    setPendingDeletion(user)
  }

  function closeDeleteDialog() {
    if (updatingUserId) return
    setPendingDeletion(null)
    setDeleteError('')
  }

  async function handleDeleteUser() {
    if (!pendingDeletion || !onDeleteUser) return
    setDeleteError('')
    setUpdatingUserId(pendingDeletion.id)

    try {
      await onDeleteUser(pendingDeletion.id)
      setDeleteNotice(t('admin.users.deleteSuccess', { name: displayName(t, pendingDeletion) }))
      setPendingDeletion(null)
    } catch (error) {
      setDeleteError(error?.message ?? t('admin.users.errorDelete'))
    } finally {
      setUpdatingUserId(null)
    }
  }

  // Cambio de rol en lote. La selección sobrevive a los filtros (para armar un
  // lote desde varias búsquedas) pero sólo cuenta lo que sigue en el padrón y se
  // puede cambiar; el servidor vuelve a validar cada cuenta.
  const canBulkChangeRole = canManageUsers && Boolean(onBulkUpdateRole) && roleOptions.length > 0
  // Seguridad se asigna desde el evento; Organizador pide eventos por cuenta.
  const bulkRoleOptions = useMemo(
    () =>
      roleOptions.filter(
        ([value]) => value !== 'seguridad_plu_arg' && !isEventScopedRole(value),
      ),
    [roleOptions],
  )
  const selectedTargets = useMemo(() => {
    const selected = new Set(selectedRowKeys)
    return users.filter((user) => selected.has(user.id) && isBulkRoleTarget(user))
  }, [selectedRowKeys, users])

  async function handleBulkRoleChange(roleKey) {
    const ids = selectedTargets.map((user) => user.id)
    const results = await onBulkUpdateRole(ids, roleKey)
    const summary = summarizeBulkRoleResults(results)
    const namesById = new Map(selectedTargets.map((user) => [user.id, displayName(t, user)]))
    setBulkNotice({
      ...summary,
      roleName: roleOptions.find(([value]) => value === roleKey)?.[1] ?? roleKey,
      failed: summary.failed.map((item) => ({
        ...item,
        name: namesById.get(item.userId) ?? item.userId,
      })),
    })
    // Queda tildado sólo lo que falló: es lo que hay que revisar o reintentar.
    setSelectedRowKeys(summary.failed.map((item) => item.userId))
  }

  function canMutateUser(row) {
    return (
      row.role !== 'admin_maximal' &&
      ((canManageUsers && Boolean(onUpdateStatus)) ||
        (canManageUsers && Boolean(onResetPassword)) ||
        (canManageUsers && Boolean(onSetEventAccess) && row.eventScoped === true) ||
        (canDeleteUsers && Boolean(onDeleteUser)))
    )
  }

  const isFiltering = query.trim() !== '' || statusFilter !== 'all' || roleFilter !== 'all'
  const showActionsColumn = users.some(canMutateUser)

  function toggleCreateForm() {
    if (isCreating) {
      if (!isSubmitting) closeCreateForm()
      return
    }
    openCreateForm()
  }

  // Lo menos frecuente y lo irreversible van al menú. "Dar de baja" pide un
  // segundo toque dentro del propio menú; "Eliminar" abre su diálogo.
  function buildMenuItems(row) {
    const status = row.status ?? 'active'
    const canUpdateStatus = canManageUsers && Boolean(onUpdateStatus)
    const canDelete = canDeleteUsers && Boolean(onDeleteUser)
    const canReset = canManageUsers && Boolean(onResetPassword)
    const items = []
    const athlete = athleteByEmail.get(normalizeEmail(row.email))

    if (canManageUsers && onUpdateProfile && row.role !== 'admin_maximal') {
      items.push({
        key: 'edit',
        label: t('admin.users.edit.action'),
        icon: Pencil,
        onSelect: () => {
          setEditNotice('')
          setEditingUser(row)
        },
      })
    }
    if (athlete && onOpenAthlete) {
      items.push({
        key: 'athlete',
        label: t('admin.users.actionViewAthlete'),
        icon: UserRound,
        onSelect: () => onOpenAthlete(athlete.id),
      })
    }
    // Solo para cuentas con rol por evento (Organizador): decide qué eventos gestiona.
    if (canManageUsers && onSetEventAccess && row.eventScoped) {
      items.push({
        key: 'event-access',
        label: t('admin.users.actionEventAccess'),
        icon: CalendarCheck,
        onSelect: () => openEventAccessDialog(row),
      })
    }
    if (canUpdateStatus && (status === 'active' || status === 'suspended')) {
      const isActive = status === 'active'
      items.push({
        key: 'toggle',
        label: isActive ? t('admin.users.actionSuspend') : t('admin.users.actionActivate'),
        icon: isActive ? CirclePause : CircleCheck,
        onSelect: () => void handleStatusChange(row.id, isActive ? 'suspended' : 'active'),
      })
    }
    if (status === 'disabled' && canUpdateStatus) {
      items.push({
        key: 'activate',
        label: t('admin.users.actionActivate'),
        icon: CircleCheck,
        onSelect: () => void handleStatusChange(row.id, 'active'),
      })
    }
    if (canReset) {
      items.push({
        key: 'link',
        label: t('admin.users.actionLink'),
        icon: Link2,
        onSelect: () => void handleResetPassword(row, false),
      })
      // Sin email propio no hay a quién mandarle el mail: sólo se regenera el enlace.
      if (!isOpenInvite(row)) {
        items.push({
          key: 'reset',
          label: t('admin.users.actionReset'),
          icon: KeyRound,
          onSelect: () => void handleResetPassword(row, true),
        })
      }
    }
    if (canUpdateStatus && status !== 'disabled') {
      items.push({
        key: 'disable',
        label: t('admin.users.actionDisable'),
        confirmLabel: t('admin.users.confirmDisable'),
        icon: Ban,
        tone: 'danger',
        onSelect: () => void handleStatusChange(row.id, 'disabled'),
      })
    }
    if (canDelete) {
      items.push({
        key: 'delete',
        label: t('admin.users.actionDelete'),
        icon: Trash2,
        tone: 'danger',
        onSelect: () => openDeleteDialog(row),
      })
    }
    return items
  }

  const columns = [
    {
      key: 'name',
      label: t('admin.columns.user'),
      mobile: 'primary',
      sortable: true,
      render: (row) => (
        <div className="admin-users__who">
          <span
            className={`admin-users__monogram${row.role === 'admin_maximal' ? ' is-owner' : ''}${isOpenInvite(row) ? ' is-open' : ''}`}
            aria-hidden
          >
            {isOpenInvite(row) ? (
              <Link2 size={14} />
            ) : (
              (row.name?.trim()?.charAt(0)?.toUpperCase() ?? '?')
            )}
          </span>
          <span className="admin-users__who-copy">
            <strong className="admin-users__who-name">
              {displayName(t, row)}
              {athleteByEmail.has(normalizeEmail(row.email)) ? (
                <span className="admin-users__tag">{t('admin.users.alsoAthlete')}</span>
              ) : null}
              {row.eventScoped ? (
                <span className="admin-users__tag">
                  {(row.eventAccess ?? []).length === 0
                    ? t('admin.users.eventAccess.tagNone')
                    : (row.eventAccess ?? []).length === 1
                      ? t('admin.users.eventAccess.tagOne')
                      : t('admin.users.eventAccess.tagMany', { count: row.eventAccess.length })}
                </span>
              ) : null}
            </strong>
            <span className="admin-users__who-email" title={displayEmail(t, row)}>
              {displayEmail(t, row)}
            </span>
          </span>
        </div>
      ),
    },
    {
      key: 'role',
      label: t('admin.columns.role'),
      mobile: 'badge',
      sortable: true,
      className: 'data-table__column--role',
      width: 190,
      render: (row) => {
        const roleKey = row.roleKey ?? row.role
        const canEditRole =
          canManageUsers &&
          row.role !== 'admin_maximal' &&
          roleOptions.some(([optionKey]) => optionKey === roleKey)

        if (!canEditRole) {
          return <span className="admin-users__role-text">{getRoleLabel(row)}</span>
        }

        const busy = updatingUserId === row.id

        return (
          <label
            className={`admin-users__role-select${busy ? ' is-busy' : ''}`}
            onClick={(event) => event.stopPropagation()}
          >
            <select
              name={`role-${row.id}`}
              value={roleKey}
              disabled={busy}
              aria-label={`${t('admin.columns.role')}: ${displayName(t, row)}`}
              onChange={(event) => handleRoleChange(row.id, event.target.value)}
            >
              {roleOptions.map(([optionValue, optionLabel]) => (
                <option key={optionValue} value={optionValue}>
                  {optionLabel}
                </option>
              ))}
            </select>
            <ChevronDown size={13} aria-hidden />
          </label>
        )
      },
    },
    {
      key: 'status',
      label: t('admin.columns.status'),
      mobile: 'badge',
      sortable: true,
      width: 140,
      sortAccessor: (row) => row.status ?? 'active',
      render: (row) => {
        const status = row.status ?? 'active'
        return (
          <span className={`admin-users__status admin-users__status--${status}`}>
            <span className="admin-users__status-dot" aria-hidden />
            {statusLabel(t, status)}
          </span>
        )
      },
    },
    {
      key: 'lastLoginAt',
      label: t('admin.users.lastAccess'),
      mobile: 'hidden',
      sortable: true,
      width: 170,
      sortAccessor: (row) => row.lastLoginAt ?? '',
      render: (row) => {
        if (row.lastLoginAt) {
          return (
            <span className="admin-users__last-access">
              {formatLastAccess(row.lastLoginAt, locale)}
            </span>
          )
        }
        return (
          <span className="admin-users__last-access is-empty">
            {(row.status ?? 'active') === 'invited'
              ? t('admin.users.pendingActivation')
              : t('admin.users.neverSignedIn')}
          </span>
        )
      },
    },
    ...(showActionsColumn
      ? [
          {
            key: 'actions',
            label: t('admin.columns.action'),
            mobile: 'action',
            sortable: false,
            mobileSortable: false,
            width: 64,
            className: 'data-table__column--actions admin-users__column-actions',
            render: (row) => {
              if (!canMutateUser(row)) return null

              const busy = updatingUserId === row.id

              return (
                <div
                  className="admin-users__row-actions"
                  role="group"
                  aria-label={t('admin.users.actionsAria', { name: displayName(t, row) })}
                  onClick={(event) => event.stopPropagation()}
                >
                  {busy ? (
                    <span className="plu-spinner plu-spinner--sm" aria-hidden="true" />
                  ) : null}
                  <UsersRowMenu
                    label={t('admin.actions.more')}
                    items={buildMenuItems(row)}
                    disabled={busy}
                  />
                </div>
              )
            },
          },
        ]
      : []),
  ]

  return (
    <section className="admin-users" aria-label={t('admin.sections.users.title')}>
      <h1 className="visually-hidden">{t('admin.sections.users.title')}</h1>
      <div className="admin-users__toolbar">
        <div className="admin-users__toolbar-filters">
          {!isGloballyEmpty ? (
            <div className="admin-users__search" role="search">
              <Search size={15} aria-hidden />
              <input
                type="search"
                name="users-search"
                value={query}
                placeholder={t('admin.search.users')}
                aria-label={t('admin.search.users')}
                autoComplete="off"
                onChange={(event) => setQuery(event.target.value)}
              />
              {query ? (
                <button
                  type="button"
                  className="admin-users__search-clear"
                  aria-label={t('admin.filters.clearFilter')}
                  onClick={() => setQuery('')}
                >
                  <X size={13} aria-hidden />
                </button>
              ) : null}
            </div>
          ) : null}

          {showStatusFilter ? (
            <label className={`admin-users__filter${statusFilter !== 'all' ? ' is-active' : ''}`}>
              <select
                name="users-status"
                value={statusFilter}
                aria-label={t('admin.filters.status')}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                {statusOptions.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <ChevronDown size={13} aria-hidden />
            </label>
          ) : null}

          {showRoleFilter ? (
            <label className={`admin-users__filter${roleFilter !== 'all' ? ' is-active' : ''}`}>
              <select
                name="users-role"
                value={roleFilter}
                aria-label={t('admin.columns.role')}
                onChange={(event) => setRoleFilter(event.target.value)}
              >
                {roleFilterOptions.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <ChevronDown size={13} aria-hidden />
            </label>
          ) : null}
        </div>

        <div className="admin-users__toolbar-actions">
          <span className="admin-users__count" aria-live="polite">
            {isFiltering
              ? formatRecordCount(t, rows.length, users.length)
              : users.length === 1
                ? t('admin.users.totalOne')
                : t('admin.users.total', { count: users.length })}
          </span>

          {canManageUsers && onNavigateRoles ? (
            <button type="button" className="admin-users__link" onClick={onNavigateRoles}>
              <Shield size={15} aria-hidden />
              <span>{t('admin.users.managePermissions')}</span>
            </button>
          ) : null}
          {canManageUsers && !isCreating ? (
            <Button
              ref={newButtonRef}
              type="button"
              variant="gold"
              className="btn--small admin-users__new-btn"
              aria-haspopup="dialog"
              onClick={toggleCreateForm}
            >
              <UserPlus size={15} aria-hidden />
              <span>{t('admin.users.newUser')}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {canManageUsers && isCreating ? (
        <UsersInviteForm
          adminEvents={adminEvents ?? []}
          draft={draft}
          eventOptions={eventOptions}
          fieldErrors={fieldErrors}
          formError={formError}
          formId={formId}
          formRef={formRef}
          isSecurityRole={isSecurityRole}
          isSubmitting={isSubmitting}
          onCancel={() => {
            if (!isSubmitting) closeCreateForm()
          }}
          onDraftChange={updateDraft}
          onSubmit={handleAddUser}
          permissionCatalog={permissionCatalog}
          roles={assignableRoles}
          t={t}
        />
      ) : null}

      {formError && !isCreating ? (
        <p className="admin-users__notice admin-users__notice--error" role="alert">
          {formError}
        </p>
      ) : null}
      {canBulkChangeRole ? (
        <UsersBulkRoleBar
          count={selectedTargets.length}
          onApply={handleBulkRoleChange}
          onClear={() => setSelectedRowKeys([])}
          roleOptions={bulkRoleOptions}
        />
      ) : null}
      {bulkNotice ? (
        <div className="admin-users__notice" role="status">
          <p>
            {[
              bulkNotice.updated > 0
                ? t('admin.users.bulk.resultUpdated', {
                    count: bulkNotice.updated,
                    role: bulkNotice.roleName,
                  })
                : null,
              bulkNotice.unchanged > 0
                ? t('admin.users.bulk.resultUnchanged', { count: bulkNotice.unchanged })
                : null,
              bulkNotice.failed.length > 0
                ? t('admin.users.bulk.resultFailed', { count: bulkNotice.failed.length })
                : null,
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
          {bulkNotice.failed.length > 0 ? (
            <ul className="admin-users__bulk-failures">
              {bulkNotice.failed.map((item) => (
                <li key={item.userId}>
                  <strong>{item.name}</strong>: {item.error}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {deleteNotice ? (
        <p className="admin-users__notice" role="status">
          {deleteNotice}
        </p>
      ) : null}
      {editNotice ? (
        <p className="admin-users__notice" role="status">
          {editNotice}
        </p>
      ) : null}
      {editingUser ? (
        <StaffProfileSheet
          key={editingUser.id}
          user={editingUser}
          emailNote={t('admin.users.edit.emailNote')}
          onSubmit={handleSaveProfile}
          onClose={() => setEditingUser(null)}
        />
      ) : null}
      {tempPassword ? (
        <StaffInvitationNotice
          key={tempPassword.invitationUrl ?? tempPassword.email}
          info={tempPassword}
          locale={locale}
          onDismiss={() => setTempPassword(null)}
          t={t}
        />
      ) : null}

      {isGloballyEmpty ? (
        <div className="admin-users__empty">{emptyMessage}</div>
      ) : (
        <AdminDataTable
          variant="admin"
          density="compact"
          className="admin-users__table"
          columns={columns}
          rows={rows}
          emptyMessage={emptyMessage}
          rowSelection={
            canBulkChangeRole
              ? {
                  selectedRowKeys,
                  onChange: (keys) => {
                    setBulkNotice(null)
                    setSelectedRowKeys(keys)
                  },
                  preserveSelectedRowKeys: true,
                  // En tabla antd no etiqueta el checkbox: sin esto no tendría nombre.
                  getCheckboxProps: (row) => ({
                    disabled: !isBulkRoleTarget(row),
                    'aria-label': t('admin.table.selectRow', { name: displayName(t, row) }),
                  }),
                }
              : undefined
          }
          getRowSelectLabel={(row) => t('admin.table.selectRow', { name: displayName(t, row) })}
        />
      )}

      {eventAccessTarget ? (
        <UserEventAccessDialog
          busy={updatingUserId === eventAccessTarget.id}
          error={eventAccessError}
          events={adminEvents ?? []}
          initialEventIds={(eventAccessTarget.eventAccess ?? []).map((grant) => grant.eventId)}
          onCancel={closeEventAccessDialog}
          onSave={(eventIds) => void handleSaveEventAccess(eventIds)}
          userName={displayName(t, eventAccessTarget)}
        />
      ) : null}

      {pendingAccessRoleChange ? (
        <RoleChangeAccessDialog
          athleteOnly={pendingAccessRoleChange.plan.athleteOnly}
          busy={updatingUserId === pendingAccessRoleChange.user.id}
          canKeep={pendingAccessRoleChange.plan.canKeep}
          error={roleChangeError}
          events={pendingAccessRoleChange.plan.grants.map((grant) => ({
            id: grant.eventId,
            title:
              (adminEvents ?? []).find((event) => event.id === grant.eventId)?.title ?? grant.eventSlug,
            slug: grant.eventSlug,
          }))}
          onCancel={() => {
            if (!updatingUserId) setPendingAccessRoleChange(null)
          }}
          onConfirm={(options) => void handleConfirmAccessRoleChange(options)}
          roleName={
            assignableRoles.find((role) => role.key === pendingAccessRoleChange.roleKey)?.name ??
            pendingAccessRoleChange.roleKey
          }
          userName={displayName(t, pendingAccessRoleChange.user)}
        />
      ) : null}

      {pendingOrganizerRole ? (
        <UserEventAccessDialog
          busy={updatingUserId === pendingOrganizerRole.user.id}
          description={t('admin.users.eventAccess.assignRoleDescription')}
          error={eventAccessError}
          events={adminEvents ?? []}
          initialEventIds={[]}
          onCancel={closePendingOrganizerRole}
          onSave={(eventIds) => void handleConfirmOrganizerRole(eventIds)}
          requireSelection
          saveLabel={t('admin.users.eventAccess.assignRoleSave')}
          title={t('admin.users.eventAccess.assignRoleTitle', {
            name: displayName(t, pendingOrganizerRole.user),
          })}
          userName={displayName(t, pendingOrganizerRole.user)}
        />
      ) : null}

      {pendingDeletion ? (
        <AdminDeleteConfirmDialog
          busy={updatingUserId === pendingDeletion.id}
          error={deleteError}
          onCancel={closeDeleteDialog}
          onConfirm={() => void handleDeleteUser()}
          title={t('admin.users.deleteTitle')}
          description={t('admin.users.deleteDescription', {
            name: displayName(t, pendingDeletion),
            email: displayEmail(t, pendingDeletion),
          })}
          warning={t('admin.users.deleteWarning')}
          cancelLabel={t('admin.users.deleteCancel')}
          confirmLabel={t('admin.users.deleteConfirm')}
          busyLabel={t('admin.users.deleting')}
        />
      ) : null}
    </section>
  )
}
