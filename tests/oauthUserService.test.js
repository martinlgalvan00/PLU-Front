import { describe, expect, it, vi } from 'vitest'
import { resolveOAuthUser } from '../server/services/oauthUserService.js'

const activeAdmin = {
  id: 'user-1',
  email: 'admin@example.com',
  status: 'active',
  role: 'admin_plu_arg',
  identities: [],
}

function prismaDouble({ identity = null, user = activeAdmin } = {}) {
  return {
    userIdentity: {
      findUnique: vi.fn().mockResolvedValue(identity),
      create: vi.fn().mockResolvedValue({}),
    },
    user: { findUnique: vi.fn().mockResolvedValue(user) },
  }
}

describe('login OAuth: vincular por email', () => {
  it('sin email verificado por el proveedor no hereda la cuenta del email', async () => {
    for (const email_verified of [undefined, false, 'true']) {
      const prisma = prismaDouble()
      await expect(
        resolveOAuthUser({
          prisma,
          payload: { sub: 'auth0|nuevo', email: 'admin@example.com', email_verified },
        }),
      ).rejects.toMatchObject({ status: 403 })
      expect(prisma.userIdentity.create).not.toHaveBeenCalled()
    }
  })

  it('con email verificado vincula la identidad nueva', async () => {
    const prisma = prismaDouble()
    const user = await resolveOAuthUser({
      prisma,
      payload: { sub: 'auth0|nuevo', email: 'Admin@Example.com', email_verified: true },
    })
    expect(user.id).toBe('user-1')
    expect(prisma.userIdentity.create).toHaveBeenCalledTimes(1)
  })

  it('una identidad ya vinculada entra por su sub aunque el token no traiga email_verified', async () => {
    const prisma = prismaDouble({ identity: { user: activeAdmin } })
    const user = await resolveOAuthUser({ prisma, payload: { sub: 'auth0|vinculado' } })
    expect(user.id).toBe('user-1')
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
  })
})
