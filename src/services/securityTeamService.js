import { SECURITY_USERS_BULK_MAX, securityUserEmailSchema } from '../lib/schemas/auth.js'

export const SECURITY_TEAM_MAX = SECURITY_USERS_BULK_MAX

const EMAIL_TOKEN_RE = /[^\s,;<>()"']+@[^\s,;<>()"']+\.[^\s,;<>()"']+/g
const isEmail = (value) => securityUserEmailSchema.safeParse(value).success

export function securityAccessEmailStatus(result) {
  return result?.emailStatus ?? (result?.emailed ? 'accepted' : 'failed')
}

// Estados donde volver a pedir el envío puede servir. `blocked` no (el
// proveedor rechaza la dirección) y `processing` ya está en camino.
const RETRYABLE_EMAIL_STATUSES = new Set(['failed', 'unavailable', 'not_requested', 'missing_access'])

/** Altas del lote a las que todavía no les salió el mail con su acceso. */
export function securityEmailRetryCandidates(created = []) {
  return created.filter(
    (item) => item?.user?.id && !item.emailed && RETRYABLE_EMAIL_STATUSES.has(securityAccessEmailStatus(item)),
  )
}

export function createSecurityTeamMember(id, values = {}) {
  return {
    id,
    name: values.name ?? '',
    email: values.email ?? '',
    zoneId: values.zoneId ?? '',
  }
}

export function deriveNameFromEmail(email) {
  const localPart = String(email ?? '').split('@')[0] ?? ''
  const words = localPart
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim()
  if (words.length >= 3) return words
  return words ? `Personal ${words}` : 'Personal Seguridad'
}

/**
 * Nombre y apellido que sugiere un mail, para autocompletar mientras se escribe:
 * `juan.portero@…` propone "Juan Portero". Devuelve vacío si el mail no se parece
 * a un nombre (solo números, símbolos), para no llenar el campo con basura. Es una
 * sugerencia: la persona que da el alta siempre puede corregirla.
 */
export function suggestNameFromEmail(email) {
  const local = String(email ?? '').trim().split('@')[0].split('+')[0]
  if (!/^[\p{L}][\p{L}._-]*\d*$/u.test(local)) return ''
  const words = local.replace(/\d+$/, '').split(/[._-]+/).filter(Boolean)
  const name = words.map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase()).join(' ')
  return name.length >= 3 ? name : ''
}

export function normalizeSecurityTeamMember(member) {
  const email = String(member.email ?? '').trim().toLowerCase()
  const explicitName = String(member.name ?? '').trim()
  const name = explicitName || deriveNameFromEmail(email)
  const zoneId = member.zoneId ? String(member.zoneId).trim() : ''
  return {
    name,
    email,
    ...(zoneId ? { zoneId } : {}),
  }
}

export function validateSecurityTeamMembers(members) {
  const errors = {}
  const seenEmails = new Set()
  const normalized = members.map(normalizeSecurityTeamMember)

  normalized.forEach((member, index) => {
    const row = members[index]
    const rowErrors = {}
    const explicitName = String(row.name ?? '').trim()

    if (explicitName && explicitName.length < 3) rowErrors.name = 'name'
    if (!isEmail(member.email)) rowErrors.email = 'email'
    else {
      if (seenEmails.has(member.email)) rowErrors.email = 'duplicate'
      seenEmails.add(member.email)
    }

    if (Object.keys(rowErrors).length) errors[row.id] = rowErrors
  })

  return {
    errors,
    isValid: members.length > 0 && Object.keys(errors).length === 0,
    members: normalized,
  }
}

export function parseSecurityTeamImport(raw) {
  const seen = new Set()
  const members = []
  const invalid = []

  String(raw ?? '')
    .split(/\r?\n/)
    .forEach((rawLine, index) => {
      const line = rawLine.trim()
      if (!line) return
      const emailMatches = [...line.matchAll(EMAIL_TOKEN_RE)]
        .map((match) => match[0].toLowerCase())
        .filter(isEmail)

      if (emailMatches.length === 0 || emailMatches.length !== (line.match(/@/g)?.length ?? 0)) {
        invalid.push({ line: index + 1, value: line })
        return
      }

      if (emailMatches.length > 1) {
        emailMatches.forEach((email) => {
          if (seen.has(email)) return
          seen.add(email)
          members.push(normalizeSecurityTeamMember({ name: '', email }))
        })
        return
      }

      const email = emailMatches[0]
      if (seen.has(email)) return
      seen.add(email)

      // Primera columna no vacía que quede sin el email. Una fila de Excel trae
      // más columnas (puesto, teléfono): no forman parte del nombre.
      const namePart =
        line
          .replace(EMAIL_TOKEN_RE, '')
          .split(/[\t,;]/)
          .map((part) => part.replace(/[<>"]/g, '').trim())
          .find(Boolean) ?? ''
      members.push(normalizeSecurityTeamMember({ name: namePart, email }))
    })

  return { members, invalid }
}

function rosterRank(user) {
  if (user?.status === 'active' && !user.securityZoneId) return 0
  if (user?.status === 'active') return 1
  return 2
}

/** Activos sin puesto primero: es lo que hay que resolver antes de abrir la puerta. */
export function orderSecurityRoster(users = []) {
  return [...users].sort((left, right) => {
    const rank = rosterRank(left) - rosterRank(right)
    if (rank !== 0) return rank
    return String(left?.name ?? '').localeCompare(String(right?.name ?? ''), 'es', {
      sensitivity: 'base',
    })
  })
}

export function countUnassignedActive(users = []) {
  return users.filter((user) => user?.status === 'active' && !user.securityZoneId).length
}

export function formatSecurityAccessList(created) {
  return created
    .map((item) => {
      const access = item.accessUrl || ''
      const code = item.accessCode ? `Código: ${item.accessCode}` : ''
      const password = item.tempPassword ? `Clave temporal: ${item.tempPassword}` : ''
      return [item.user.name + ' · ' + item.user.email, password, code, access]
        .filter(Boolean)
        .join('\n')
    })
    .join('\n\n')
}

// Búsqueda del equipo de Seguridad: nombre, mail o zona, sin tildes.
export function matchesSecurityMember(user, query) {
  const fold = (value) =>
    String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
  const text = fold(query).trim()
  if (!text) return true
  return [user?.name, user?.email, user?.securityZone?.name].some((value) =>
    fold(value).includes(text),
  )
}
