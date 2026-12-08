import { describe, expect, it } from 'vitest'
import {
  ACCESS_ACTIVITY_RECENT_SESSIONS,
  summarizeAccessActivity,
} from '../server/services/securityAccessActivity.js'

const NOW = new Date('2026-12-12T15:00:00.000Z')
const HOUR = 3_600_000
const at = (hoursAgo) => new Date(NOW.getTime() - hoursAgo * HOUR)
const session = (userId, hoursAgo, extra = {}) => ({
  userId,
  userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120',
  createdAt: at(hoursAgo),
  expiresAt: new Date(NOW.getTime() + 24 * HOUR),
  revokedAt: null,
  ...extra,
})

describe('summarizeAccessActivity', () => {
  it('cuenta solo sesiones abiertas: las revocadas y las vencidas no cuentan', () => {
    const [row] = summarizeAccessActivity({
      users: [{ id: 'u1', lastLoginAt: at(1) }],
      sessions: [
        session('u1', 1),
        session('u1', 5, { revokedAt: at(4) }),
        session('u1', 30, { expiresAt: at(6) }),
      ],
      now: NOW,
    })
    expect(row.activeSessions).toBe(1)
    expect(row.sessions.map((item) => item.active)).toEqual([true, false, false])
  })

  it('primer ingreso es la sesión más antigua, aunque ya esté vencida', () => {
    const [row] = summarizeAccessActivity({
      users: [{ id: 'u1', lastLoginAt: at(1) }],
      sessions: [session('u1', 1), session('u1', 40, { expiresAt: at(10) })],
      now: NOW,
    })
    expect(row.firstLoginAt).toBe(at(40).toISOString())
    expect(row.lastLoginAt).toBe(at(1).toISOString())
  })

  it('quien nunca entró queda sin fechas y en cero, no ausente', () => {
    const rows = summarizeAccessActivity({
      users: [{ id: 'u1' }, { id: 'u2' }],
      sessions: [session('u1', 2)],
      now: NOW,
    })
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({
      userId: 'u2',
      firstLoginAt: null,
      lastLoginAt: null,
      activeSessions: 0,
      activeDevices: 0,
      sessions: [],
    })
  })

  it('cuenta dispositivos por user agent distinto entre las sesiones abiertas', () => {
    const [row] = summarizeAccessActivity({
      users: [{ id: 'u1' }],
      sessions: [
        session('u1', 1),
        session('u1', 2),
        session('u1', 3, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604' }),
        session('u1', 4, { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Edg/120', revokedAt: at(3) }),
      ],
      now: NOW,
    })
    expect(row.activeSessions).toBe(3)
    expect(row.activeDevices).toBe(2)
  })

  it('no mezcla sesiones entre cuentas y limita el detalle a las más recientes', () => {
    const many = Array.from({ length: 9 }, (_, index) => session('u1', index + 1))
    const rows = summarizeAccessActivity({
      users: [{ id: 'u1' }, { id: 'u2' }],
      sessions: [...many, session('u2', 1), session('fuera-del-evento', 1)],
      now: NOW,
    })
    expect(rows[0].activeSessions).toBe(9)
    expect(rows[0].sessions).toHaveLength(ACCESS_ACTIVITY_RECENT_SESSIONS)
    expect(rows[0].sessions[0].startedAt).toBe(at(1).toISOString())
    expect(rows[1].activeSessions).toBe(1)
  })

  it('recorta el user agent y no expone IP ni hash de sesión', () => {
    const [row] = summarizeAccessActivity({
      users: [{ id: 'u1' }],
      sessions: [session('u1', 1, { userAgent: 'x'.repeat(500), ipHash: 'abc', tokenHash: 'def' })],
      now: NOW,
    })
    expect(row.sessions[0].userAgent).toHaveLength(160)
    expect(JSON.stringify(row)).not.toMatch(/ipHash|tokenHash|abc|def/)
  })
})
