import { describe, expect, it, vi } from 'vitest'
import { verifyAthletePasswordForDoor } from '../server/services/securityAthletePassword.js'

// Cliente mínimo de Supabase: cada tabla responde con lo que le cargue el test.
function fakeClient({ athlete = null, credential = null, usedResets = [], fail = null } = {}) {
  const rows = {
    athletes: { data: athlete, error: fail === 'athletes' ? { message: 'down' } : null },
    athlete_credentials: { data: credential, error: null },
    athlete_password_reset_tokens: { data: usedResets, error: null },
  }
  return {
    from(table) {
      const result = rows[table]
      const chain = {
        select: () => chain,
        eq: () => chain,
        not: () => chain,
        limit: () => Promise.resolve(result),
        maybeSingle: () => Promise.resolve(result),
      }
      return chain
    },
  }
}

const verified = { id: 'ath-1', status: 'registrado', email_verified_at: '2026-09-01T00:00:00Z' }
const credential = { password_hash: '$2b$12$hash' }
const login = { email: 'Atleta@Mail.com', password: 'su-clave' }

describe('verifyAthletePasswordForDoor', () => {
  it('acepta la clave de un atleta con el mail verificado', async () => {
    const verify = vi.fn().mockResolvedValue(true)
    await expect(
      verifyAthletePasswordForDoor(fakeClient({ athlete: verified, credential }), login, { verify }),
    ).resolves.toBe(true)
    expect(verify).toHaveBeenCalledWith('su-clave', '$2b$12$hash')
  })

  it('rechaza una clave incorrecta', async () => {
    const verify = vi.fn().mockResolvedValue(false)
    await expect(
      verifyAthletePasswordForDoor(fakeClient({ athlete: verified, credential }), login, { verify }),
    ).resolves.toBe(false)
  })

  it('sin mail verificado acepta si alguna vez usó un link de recuperación', async () => {
    const athlete = { ...verified, email_verified_at: null }
    const verify = vi.fn().mockResolvedValue(true)
    await expect(
      verifyAthletePasswordForDoor(
        fakeClient({ athlete, credential, usedResets: [{ id: 'tok-1' }] }),
        login,
        { verify },
      ),
    ).resolves.toBe(true)
  })

  it('sin mail verificado ni recuperación usada no abre el puesto aunque la clave coincida', async () => {
    const athlete = { ...verified, email_verified_at: null }
    const verify = vi.fn().mockResolvedValue(true)
    await expect(
      verifyAthletePasswordForDoor(fakeClient({ athlete, credential }), login, { verify }),
    ).resolves.toBe(false)
    // Nunca contra su clave guardada; solo la comparación de relleno.
    expect(verify).not.toHaveBeenCalledWith('su-clave', '$2b$12$hash')
  })

  it('no abre el puesto a un atleta bloqueado', async () => {
    const verify = vi.fn().mockResolvedValue(true)
    await expect(
      verifyAthletePasswordForDoor(
        fakeClient({ athlete: { ...verified, status: 'bloqueado' }, credential }),
        login,
        { verify },
      ),
    ).resolves.toBe(false)
  })

  it('sin atleta, sin clave guardada, sin cliente o con Supabase caído responde false', async () => {
    const verify = vi.fn().mockResolvedValue(true)
    await expect(verifyAthletePasswordForDoor(fakeClient(), login, { verify })).resolves.toBe(false)
    await expect(
      verifyAthletePasswordForDoor(fakeClient({ athlete: verified }), login, { verify }),
    ).resolves.toBe(false)
    await expect(verifyAthletePasswordForDoor(null, login, { verify })).resolves.toBe(false)
    await expect(
      verifyAthletePasswordForDoor(fakeClient({ fail: 'athletes' }), login, { verify }),
    ).resolves.toBe(false)
    // El relleno puede "coincidir" en el doble: igual responde false, y nunca
    // se compara contra un hash real.
    for (const call of verify.mock.calls) expect(call[1]).toBeNull()
  })

  it('cada rechazo paga una comparación de bcrypt, como el caso con clave guardada', async () => {
    const cases = [
      fakeClient(),
      fakeClient({ athlete: verified }),
      fakeClient({ athlete: { ...verified, status: 'bloqueado' }, credential }),
      fakeClient({ athlete: { ...verified, email_verified_at: null }, credential }),
      fakeClient({ fail: 'athletes' }),
      null,
    ]
    for (const client of cases) {
      const verify = vi.fn().mockResolvedValue(false)
      await verifyAthletePasswordForDoor(client, login, { verify })
      expect(verify).toHaveBeenCalledTimes(1)
    }
    const verify = vi.fn().mockResolvedValue(false)
    await verifyAthletePasswordForDoor(fakeClient({ athlete: verified, credential }), login, { verify })
    expect(verify).toHaveBeenCalledTimes(1)
  })
})

describe('verifyAthletePasswordForDoor: fallas parciales de la base', () => {
  // Cliente que registra los filtros y puede fallar en una tabla puntual.
  function recordingClient({ athlete, credential, usedResets = [], failTable = null }) {
    const filters = []
    const rows = {
      athletes: athlete,
      athlete_credentials: credential,
      athlete_password_reset_tokens: usedResets,
    }
    return {
      filters,
      from(table) {
        const result = failTable === table ? { data: null, error: { message: 'down' } } : { data: rows[table], error: null }
        const chain = {
          select: () => chain,
          eq: (column, value) => {
            filters.push([table, column, value])
            return chain
          },
          not: () => chain,
          limit: () => Promise.resolve(result),
          maybeSingle: () => Promise.resolve(result),
        }
        return chain
      },
    }
  }

  it('busca al atleta por el mail normalizado y dentro de la organización', async () => {
    const client = recordingClient({ athlete: verified, credential })
    const verify = vi.fn().mockResolvedValue(true)
    await verifyAthletePasswordForDoor(client, { email: '  Atleta@Mail.com ', password: 'su-clave' }, {
      verify,
      organizationId: 'org-1',
    })
    expect(client.filters).toContainEqual(['athletes', 'email', 'atleta@mail.com'])
    expect(client.filters).toContainEqual(['athletes', 'organization_id', 'org-1'])
  })

  it('si falla leer la clave guardada, no abre el puesto', async () => {
    const verify = vi.fn().mockResolvedValue(true)
    const client = recordingClient({ athlete: verified, credential, failTable: 'athlete_credentials' })
    await expect(verifyAthletePasswordForDoor(client, login, { verify })).resolves.toBe(false)
    expect(verify).not.toHaveBeenCalledWith('su-clave', '$2b$12$hash')
  })

  it('sin mail verificado, si falla leer las recuperaciones, no abre el puesto', async () => {
    const verify = vi.fn().mockResolvedValue(true)
    const client = recordingClient({
      athlete: { ...verified, email_verified_at: null },
      credential,
      usedResets: [{ id: 'tok-1' }],
      failTable: 'athlete_password_reset_tokens',
    })
    await expect(verifyAthletePasswordForDoor(client, login, { verify })).resolves.toBe(false)
    expect(verify).not.toHaveBeenCalledWith('su-clave', '$2b$12$hash')
  })

  it('sin clave tipeada no consulta la base', async () => {
    const client = recordingClient({ athlete: verified, credential })
    const verify = vi.fn().mockResolvedValue(true)
    await expect(verifyAthletePasswordForDoor(client, { email: 'a@b.c', password: '' }, { verify })).resolves.toBe(false)
    expect(client.filters).toEqual([])
  })

  it('si bcrypt lanza, responde false en vez de cortar el login', async () => {
    const verify = vi.fn().mockRejectedValue(new Error('bcrypt roto'))
    await expect(
      verifyAthletePasswordForDoor(recordingClient({ athlete: verified, credential }), login, { verify }),
    ).resolves.toBe(false)
  })
})
