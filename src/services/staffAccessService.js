// Reglas de acceso al panel que comparten Usuarios y la ficha del atleta.
// El atleta y la cuenta del panel son identidades distintas (Supabase vs.
// Prisma); lo único que las une es el email, así que el cruce se hace ahí.

import { isEventScopedRole } from '../lib/permissions.js'

export function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

// Cuenta del panel que ya usa ese email, o null. Un email reservado de
// invitación abierta nunca coincide con el de una persona real.
export function findStaffAccount(users, email) {
  const target = normalizeEmail(email)
  if (!target) return null
  return (users ?? []).find((user) => normalizeEmail(user.email) === target) ?? null
}

// Del rol más alto al más bajo; los roles a medida van al final, por nombre.
// Seguridad no se asigna desde acá: se crea por evento.
export function listAssignableStaffRoles(accessRoles) {
  return (accessRoles ?? [])
    .filter((role) => role.active !== false && role.canAssign)
    .sort(
      (a, b) =>
        (a.hierarchyLevel ?? 99) - (b.hierarchyLevel ?? 99) || a.name.localeCompare(b.name),
    )
}

// Emails de atletas que ya tienen cuenta del panel, para marcarlos en Usuarios.
export function indexAthletesByEmail(athletes) {
  const index = new Map()
  for (const athlete of athletes ?? []) {
    const key = normalizeEmail(athlete.email)
    if (key && !index.has(key)) index.set(key, athlete)
  }
  return index
}

function fold(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function digitsOf(value) {
  return String(value ?? '').replace(/\D/g, '')
}

// Lo que cambió al editar un empleado, para mandar sólo eso. El mail se
// compara como lo guarda el servidor (sin espacios ni mayúsculas).
export function diffStaffProfile(user, { name, email }) {
  const changes = {}
  const nextName = String(name ?? '').trim().replace(/\s+/g, ' ')
  if (nextName !== String(user?.name ?? '').trim()) changes.name = nextName
  const nextEmail = normalizeEmail(email)
  if (nextEmail && nextEmail !== normalizeEmail(user?.email)) changes.email = nextEmail
  return changes
}

// Búsqueda de Usuarios: nombre o mail de la cuenta y, si tiene ficha de atleta
// con el mismo mail, su DNI o su teléfono (desde 4 números, para no listar a
// medio panel con un dígito).
export function matchesStaffQuery(user, athlete, query) {
  const text = fold(query).trim()
  if (!text) return true
  if (fold(user?.name).includes(text) || fold(user?.email).includes(text)) return true
  const digits = digitsOf(text)
  if (digits.length < 4 || digits.length !== text.replace(/[\s.()+-]/g, '').length) return false
  return [athlete?.documentId, athlete?.phone].some((value) => digitsOf(value).includes(digits))
}

/**
 * Qué pasa con los eventos asignados de una cuenta (equipo de Seguridad u
 * Organizador) al cambiarle el rol. El servidor borra los eventos al pasar a
 * un rol global; solo el Administrador general puede conservarlos (figura en
 * el equipo de Seguridad del evento). El 12/12 eso le cortó a una coordinadora
 * el único login que tenía: por eso se avisa antes de confirmar.
 *
 * - `none`: no tiene eventos, o el cambio no los toca.
 * - `keep`: rol por evento → rol por evento; se mandan sus eventos actuales.
 * - `confirm`: los pierde salvo que `canKeep` y se elija conservarlos.
 */
export function planRoleChangeEventAccess(target, roleKey) {
  const grants = Array.isArray(target?.eventAccess) ? target.eventAccess : []
  if (!grants.length) return { kind: 'none' }
  if (isEventScopedRole(roleKey)) {
    return isEventScopedRole(target.roleKey ?? target.role)
      ? { kind: 'keep', eventIds: grants.map((grant) => grant.eventId) }
      : { kind: 'none' }
  }
  return {
    kind: 'confirm',
    grants,
    canKeep: roleKey === 'admin_plu_arg',
    athleteOnly: target.lastLoginMethod === 'athlete_password',
  }
}
