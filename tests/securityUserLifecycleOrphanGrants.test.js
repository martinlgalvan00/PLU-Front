import { describe, expect, it, vi } from 'vitest'
import {
  purgeOrphanEventGrants,
  runSecurityUserLifecycleJob,
} from '../server/jobs/securityUserLifecycleJob.js'

const LIVE = '11111111-1111-4111-8111-111111111111'
const DELETED = '22222222-2222-4222-8222-222222222222'

function eventsClient(existingIds, { fail = false } = {}) {
  const inFn = vi.fn(async (_column, ids) =>
    fail
      ? { data: null, error: { message: 'timeout' } }
      : {
          data: ids
            .filter((id) => existingIds.includes(id))
            .map((id) => ({ id, slug: `evento-${id.slice(0, 4)}`, title: 'Evento', starts_at: null, ends_at: null })),
          error: null,
        },
  )
  return { from: () => ({ select: () => ({ in: inFn }) }), inFn }
}

function prismaWithGrants(grants) {
  return {
    user: { findMany: vi.fn(async () => []) },
    userEventAccess: {
      findMany: vi.fn(async () => grants.map(({ eventId }) => ({ eventId }))),
      deleteMany: vi.fn(async ({ where }) => ({
        count: grants.filter((grant) => where.eventId.in.includes(grant.eventId)).length,
      })),
    },
  }
}

describe('ciclo de vida: asignaciones de organizador de eventos borrados', () => {
  it('borra solo las asignaciones cuyo evento ya no existe', async () => {
    const prisma = prismaWithGrants([
      { eventId: LIVE },
      { eventId: DELETED },
      { eventId: DELETED },
    ])
    const client = eventsClient([LIVE])

    expect(await purgeOrphanEventGrants({ prisma, client })).toBe(2)
    expect(prisma.userEventAccess.deleteMany).toHaveBeenCalledWith({
      where: { eventId: { in: [DELETED] } },
    })
  })

  it('si la lectura de eventos falla no borra nada', async () => {
    const prisma = prismaWithGrants([{ eventId: DELETED }])
    const client = eventsClient([], { fail: true })

    await expect(purgeOrphanEventGrants({ prisma, client })).rejects.toThrow(/eventos/)
    expect(prisma.userEventAccess.deleteMany).not.toHaveBeenCalled()
  })

  it('sin asignaciones no consulta Supabase', async () => {
    const prisma = prismaWithGrants([])
    const client = eventsClient([])

    expect(await purgeOrphanEventGrants({ prisma, client })).toBe(0)
    expect(client.inFn).not.toHaveBeenCalled()
  })

  it('corre también cuando no hay cuentas de puerta', async () => {
    const prisma = prismaWithGrants([{ eventId: DELETED }])
    const client = eventsClient([])

    expect(await runSecurityUserLifecycleJob({ prisma, client })).toEqual({
      disabled: 0,
      purged: 0,
      orphanGrants: 1,
    })
  })

  it('si la lectura no devuelve ningún evento no da de baja ni borra a nadie (auditoría 10/12)', async () => {
    const prisma = {
      user: {
        findMany: vi.fn(async () => [{ id: 'u1', eventId: LIVE, status: 'active', updatedAt: new Date(0) }]),
        updateMany: vi.fn(),
        deleteMany: vi.fn(),
      },
      userEventAccess: { findMany: vi.fn(async () => []), deleteMany: vi.fn() },
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await runSecurityUserLifecycleJob({ prisma, client: eventsClient([]) })
    expect(result).toMatchObject({ disabled: 0, purged: 0, skipped: 'no_events_found' })
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
    expect(prisma.user.deleteMany).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
