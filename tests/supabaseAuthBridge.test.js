import { describe, expect, it, vi } from 'vitest'
import { ensureSupabaseSessionToken } from '../server/services/supabaseAuthBridge.js'
import { getDefaultPermissionsForRole } from '../src/lib/permissions.js'

function fakeAdmin({ user, linkError = null } = {}) {
  const calls = []
  const admin = {
    auth: {
      admin: {
        generateLink: vi.fn(async (args) => {
          calls.push(['generateLink', args.email])
          if (linkError) return { data: null, error: linkError }
          return { data: { user, properties: { hashed_token: 'hash-123' } }, error: null }
        }),
        updateUserById: vi.fn(async (id, attrs) => {
          calls.push(['updateUserById', id, attrs])
          return { data: { user: { ...user, email_confirmed_at: 'now' } }, error: null }
        }),
        createUser: vi.fn(async () => {
          calls.push(['createUser'])
          return { data: null, error: { code: 'email_exists' } }
        }),
        listUsers: vi.fn(async () => {
          calls.push(['listUsers'])
          return { data: { users: [] }, error: null }
        }),
      },
    },
    from: vi.fn(() => ({
      upsert: vi.fn(async (row) => {
        calls.push(['profiles.upsert', row])
        return { error: null }
      }),
    })),
  }
  return { admin, calls }
}

const role = 'seguridad_plu_arg'
const permissions = getDefaultPermissionsForRole(role)

describe('ensureSupabaseSessionToken', () => {
  it('una cuenta existente no intenta crearla ni recorre la lista de Auth', async () => {
    const { admin, calls } = fakeAdmin({
      user: { id: 'user-1', email_confirmed_at: '2026-11-01T00:00:00Z' },
    })

    const result = await ensureSupabaseSessionToken({
      admin,
      email: ' Puerta@PLUARG.test ',
      permissions,
      role,
    })

    expect(result).toEqual({ email: 'puerta@pluarg.test', tokenHash: 'hash-123' })
    expect(calls).toEqual([
      ['generateLink', 'puerta@pluarg.test'],
      ['profiles.upsert', { id: 'user-1', role }],
    ])
    expect(admin.auth.admin.createUser).not.toHaveBeenCalled()
    expect(admin.auth.admin.listUsers).not.toHaveBeenCalled()
  })

  it('la primera vez confirma la cuenta y pide un link nuevo, que ya es de acceso', async () => {
    const { admin, calls } = fakeAdmin({ user: { id: 'user-2', email_confirmed_at: null } })

    const result = await ensureSupabaseSessionToken({
      admin,
      email: 'nueva@pluarg.test',
      permissions,
      role,
    })

    expect(result?.tokenHash).toBe('hash-123')
    // El token del primer link (de alta) no sirve después de confirmar.
    expect(calls).toEqual([
      ['generateLink', 'nueva@pluarg.test'],
      ['updateUserById', 'user-2', { email_confirm: true }],
      ['generateLink', 'nueva@pluarg.test'],
      ['profiles.upsert', { id: 'user-2', role }],
    ])
  })

  it('si Supabase falla, el login sigue sin sesión puente', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { admin } = fakeAdmin({ linkError: { message: 'down' } })

    await expect(
      ensureSupabaseSessionToken({ admin, email: 'x@pluarg.test', permissions, role }),
    ).resolves.toBeNull()
    warn.mockRestore()
  })

  it('un rol fuera del puente no toca Supabase', async () => {
    const { admin } = fakeAdmin({ user: { id: 'u' } })
    await expect(
      ensureSupabaseSessionToken({ admin, email: 'a@b.c', permissions: [], role: 'athlete_plu' }),
    ).resolves.toBeNull()
    expect(admin.auth.admin.generateLink).not.toHaveBeenCalled()
  })
})

describe('revokeSupabaseBridge', () => {
  function revokeAdmin({ deleteError = null } = {}) {
    const eq = vi.fn(async () => ({ error: deleteError }))
    const del = vi.fn(() => ({ eq }))
    return {
      auth: {
        admin: {
          generateLink: vi.fn(async () => ({ data: { user: { id: 'auth-1' } }, error: null })),
        },
      },
      from: vi.fn(() => ({ delete: del })),
      _delete: del,
      _eq: eq,
    }
  }

  it('borra la fila de profiles de una cuenta admin: is_admin() deja de valer ya', async () => {
    const admin = revokeAdmin()
    const { revokeSupabaseBridge } = await import('../server/services/supabaseAuthBridge.js')

    await expect(
      revokeSupabaseBridge({ email: 'Admin@PLUarg.test', role: 'admin_plu_arg', admin }),
    ).resolves.toBe(true)
    expect(admin.auth.admin.generateLink).toHaveBeenCalledWith({
      type: 'magiclink',
      email: 'admin@pluarg.test',
    })
    expect(admin.from).toHaveBeenCalledWith('profiles')
    expect(admin._eq).toHaveBeenCalledWith('id', 'auth-1')
  })

  it('un rol que nunca recibió el puente no toca Supabase', async () => {
    const admin = revokeAdmin()
    const { revokeSupabaseBridge } = await import('../server/services/supabaseAuthBridge.js')

    await expect(
      revokeSupabaseBridge({ email: 'equipo@pluarg.test', role: 'plu_arg', admin }),
    ).resolves.toBe(false)
    expect(admin.auth.admin.generateLink).not.toHaveBeenCalled()
  })

  it('si Supabase falla lo deja en el log como error, sin el email', async () => {
    const admin = revokeAdmin({ deleteError: new Error('caído') })
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { revokeSupabaseBridge } = await import('../server/services/supabaseAuthBridge.js')

    await expect(
      revokeSupabaseBridge({ email: 'admin@pluarg.test', role: 'admin_maximal', admin }),
    ).resolves.toBe(false)
    expect(errorLog).toHaveBeenCalled()
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('admin@pluarg.test')
    errorLog.mockRestore()
  })
})
