export const SECURITY_TEAM_MAX = 50

const EMAIL_RE = /^\S+@\S+\.\S+$/
const EMAIL_TOKEN_RE = /[^\s,;<>()"']+@[^\s,;<>()"']+\.[^\s,;<>()"']+/g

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
    if (!EMAIL_RE.test(member.email)) rowErrors.email = 'email'
    if (EMAIL_RE.test(member.email) && seenEmails.has(member.email)) rowErrors.email = 'duplicate'
    if (EMAIL_RE.test(member.email)) seenEmails.add(member.email)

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
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((line, index) => {
      const emailMatches = [...line.matchAll(EMAIL_TOKEN_RE)]
        .map((match) => match[0].toLowerCase())
        .filter((candidate) => EMAIL_RE.test(candidate))

      if (emailMatches.length === 0) {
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

      const parts = line
        .split(/[\t,;]/)
        .map((part) => part.replace(/<[^>]*>/g, '').trim())
        .filter(Boolean)
      const namePart =
        parts.find((part) => !EMAIL_RE.test(part.toLowerCase()) && part.toLowerCase() !== email) ?? ''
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
