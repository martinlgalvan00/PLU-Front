/**
 * securityAccessActivity.js — PLU ARG
 *
 * Resumen de cómo entró cada cuenta de puerta: cuándo fue su primer y su último
 * ingreso, cuántas sesiones tiene abiertas y desde cuántos dispositivos. Es la
 * señal para notar un enlace filtrado: el enlace de puerta sirve varias veces y
 * cada uso abre una sesión nueva, así que una persona con más sesiones o
 * dispositivos de los esperables es el síntoma.
 *
 * Solo lee. No expone la IP (solo se guarda su hash) y recorta el user agent.
 *
 * Un "dispositivo" es un user agent distinto entre las sesiones abiertas: dos
 * teléfonos idénticos cuentan como uno. Es una cota inferior, y se dice así en
 * el panel; las sesiones abiertas son el dato exacto.
 */

export const ACCESS_ACTIVITY_SESSION_SCAN_LIMIT = 2000
export const ACCESS_ACTIVITY_RECENT_SESSIONS = 5
const USER_AGENT_MAX = 160

function toTime(value) {
  const time = value ? new Date(value).getTime() : Number.NaN
  return Number.isFinite(time) ? time : null
}

function iso(time) {
  return time == null ? null : new Date(time).toISOString()
}

/**
 * @param {{ users?: {id: string, lastLoginAt?: Date|string|null}[], sessions?: object[], now?: Date }} input
 */
export function summarizeAccessActivity({ users = [], sessions = [], now = new Date() }) {
  const nowMs = now.getTime()
  const byUser = new Map(users.map((user) => [user.id, []]))
  for (const session of sessions) {
    byUser.get(session.userId)?.push(session)
  }

  return users.map((user) => {
    const own = byUser.get(user.id) ?? []
    const rows = own
      .map((session) => {
        const startedAt = toTime(session.createdAt)
        const expiresAt = toTime(session.expiresAt)
        return {
          startedAt,
          expiresAt,
          active: !session.revokedAt && expiresAt != null && expiresAt > nowMs,
          userAgent: String(session.userAgent ?? '').slice(0, USER_AGENT_MAX),
        }
      })
      .filter((row) => row.startedAt != null)
      .sort((a, b) => b.startedAt - a.startedAt)

    const active = rows.filter((row) => row.active)
    const lastLoginAt = toTime(user.lastLoginAt) ?? rows[0]?.startedAt ?? null
    return {
      userId: user.id,
      firstLoginAt: iso(rows.length ? rows[rows.length - 1].startedAt : null),
      lastLoginAt: iso(lastLoginAt),
      activeSessions: active.length,
      activeDevices: new Set(active.map((row) => row.userAgent)).size,
      sessions: rows.slice(0, ACCESS_ACTIVITY_RECENT_SESSIONS).map((row) => ({
        startedAt: iso(row.startedAt),
        expiresAt: iso(row.expiresAt),
        active: row.active,
        userAgent: row.userAgent,
      })),
    }
  })
}
