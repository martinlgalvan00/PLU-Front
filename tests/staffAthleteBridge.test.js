import { describe, expect, it, vi } from 'vitest'
import { ensureAthleteForStaff, linkedStaffForAthlete } from '../server/services/staffAthleteBridge.js'
import { HttpError } from '../server/lib/errors.js'
import { PRIMARY_ORGANIZATION_ID } from '../server/lib/organizations.js'

function createAthletesClient({ existing = null, insertError = null, updateRow = null } = {}) {
  const athletes = {
    select: vi.fn(() => athletes),
    eq: vi.fn(() => athletes),
    maybeSingle: vi.fn(async () => ({ data: existing, error: null })),
    insert: vi.fn(() => athletes),
    update: vi.fn(() => athletes),
    is: vi.fn(() => athletes),
    single: vi.fn(async () => {
      if (insertError) return { data: null, error: insertError }
      return {
        data: {
          id: 'ath-new',
          full_name: 'Admin PLU',
          email: 'admin@pluarg.com',
          status: 'registrado',
          email_verified_at: '2026-08-28T00:00:00.000Z',
          document_id: 'STAFF-usr-1',
        },
        error: null,
      }
    }),
  }

  if (updateRow) {
    athletes.maybeSingle = vi
      .fn()
      .mockResolvedValueOnce({ data: existing, error: null })
      .mockResolvedValueOnce({ data: updateRow, error: null })
  }

  const credentials = {
    insert: vi.fn(async () => ({ data: { athlete_id: 'ath-new' }, error: null })),
  }

  return {
    from: vi.fn((table) => {
      if (table === 'athletes') return athletes
      if (table === 'athlete_credentials') return credentials
      throw new Error(`Tabla inesperada: ${table}`)
    }),
    _athletes: athletes,
    _credentials: credentials,
  }
}

describe('ensureAthleteForStaff', () => {
  it('reusa el atleta existente por email', async () => {
    const existing = {
      id: 'ath-1',
      full_name: 'Admin PLU',
      email: 'admin@pluarg.com',
      status: 'registrado',
      email_verified_at: '2026-01-01T00:00:00.000Z',
      document_id: '30111222',
    }
    const client = createAthletesClient({ existing })

    const result = await ensureAthleteForStaff({
      client,
      staffUser: { id: 'usr-1', email: 'Admin@PLUARG.com', name: 'Admin PLU' },
    })

    expect(result.created).toBe(false)
    expect(result.athlete.id).toBe('ath-1')
    expect(client._credentials.insert).not.toHaveBeenCalled()
  })

  it('crea un atleta mínimo cuando el email no existe', async () => {
    const client = createAthletesClient({ existing: null })

    const result = await ensureAthleteForStaff({
      client,
      staffUser: { id: 'usr-1', email: 'admin@pluarg.com', name: 'Admin PLU' },
      organizationId: PRIMARY_ORGANIZATION_ID,
    })

    expect(result.created).toBe(true)
    expect(result.athlete.id).toBe('ath-new')
    expect(client._athletes.insert).toHaveBeenCalledOnce()
    expect(client._credentials.insert).toHaveBeenCalledOnce()
    const payload = client._athletes.insert.mock.calls[0][0]
    expect(payload.document_id).toBe('STAFF-usr-1')
    expect(payload.email).toBe('admin@pluarg.com')
    expect(payload.email_verified_at).toBeTruthy()
  })

  it('no une un atleta con el email sin confirmar: lo pudo crear cualquiera', async () => {
    const client = createAthletesClient({
      existing: {
        id: 'ath-ajeno',
        full_name: 'Cuenta de un tercero',
        email: 'admin@pluarg.com',
        status: 'registrado',
        email_verified_at: null,
        document_id: '30111222',
      },
    })

    await expect(
      ensureAthleteForStaff({
        client,
        staffUser: { id: 'usr-1', email: 'admin@pluarg.com', name: 'Admin' },
      }),
    ).rejects.toMatchObject({ status: 409, details: { code: 'athlete_email_unverified' } })
    // Y no la marca como verificada.
    expect(client._athletes.update).not.toHaveBeenCalled()
  })

  it('rechaza atletas bloqueados', async () => {
    const client = createAthletesClient({
      existing: {
        id: 'ath-1',
        full_name: 'Bloqueado',
        email: 'admin@pluarg.com',
        status: 'bloqueado',
        email_verified_at: '2026-01-01T00:00:00.000Z',
        document_id: '30111222',
      },
    })

    await expect(
      ensureAthleteForStaff({
        client,
        staffUser: { id: 'usr-1', email: 'admin@pluarg.com', name: 'Admin' },
      }),
    ).rejects.toBeInstanceOf(HttpError)
  })
})

describe('linkedStaffForAthlete: «Panel» del atleta que también es staff', () => {
  function prismaWith(user, grants = []) {
    return {
      user: { findFirst: vi.fn(async () => user) },
      userEventAccess: { findMany: vi.fn(async ({ take }) => grants.slice(0, take)) },
    }
  }
  const verified = () => true

  it('la persona de puerta va al link de su evento', async () => {
    const prisma = prismaWith({ id: 'u1', role: 'seguridad_plu_arg', eventSlug: 'pitbull-classic-2026' })
    await expect(
      linkedStaffForAthlete(prisma, { email: ' Guardia@PLU.test ', isEmailVerified: verified }),
    ).resolves.toEqual({ staffAvailable: true, staffDoorEventSlug: 'pitbull-classic-2026' })
    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: 'guardia@plu.test', status: 'active' } }),
    )
  })

  it('el Administrador de Seguridad con un solo evento también', async () => {
    const prisma = prismaWith(
      { id: 'u2', role: 'operador_plu_arg', accessRole: { key: 'coordinador_seguridad', active: true } },
      [{ eventSlug: 'pitbull-classic-2026' }],
    )
    await expect(
      linkedStaffForAthlete(prisma, { email: 'ema@plu.test', isEmailVerified: verified }),
    ).resolves.toEqual({ staffAvailable: true, staffDoorEventSlug: 'pitbull-classic-2026' })
  })

  it('con varios eventos, rol inactivo o Administrador general: «Panel» sin link', async () => {
    const coordinator = { id: 'u3', role: 'operador_plu_arg', accessRole: { key: 'coordinador_seguridad', active: true } }
    for (const prisma of [
      prismaWith(coordinator, [{ eventSlug: 'a' }, { eventSlug: 'b' }]),
      prismaWith({ ...coordinator, accessRole: { key: 'coordinador_seguridad', active: false } }, [{ eventSlug: 'a' }]),
      prismaWith({ id: 'u4', role: 'admin_plu_arg', accessRole: { key: 'admin_plu_arg', active: true } }, [{ eventSlug: 'a' }]),
    ]) {
      await expect(
        linkedStaffForAthlete(prisma, { email: 'x@plu.test', isEmailVerified: verified }),
      ).resolves.toEqual({ staffAvailable: true, staffDoorEventSlug: null })
    }
  })

  it('con la casilla sin probar no dice dónde trabaja', async () => {
    const prisma = prismaWith({ id: 'u1', role: 'seguridad_plu_arg', eventSlug: 'pitbull-classic-2026' })
    await expect(
      linkedStaffForAthlete(prisma, { email: 'g@plu.test', isEmailVerified: async () => false }),
    ).resolves.toEqual({ staffAvailable: true, staffDoorEventSlug: null })
  })

  it('sin cuenta de staff, sin Prisma o si la base falla: sin acceso, sin lanzar', async () => {
    await expect(linkedStaffForAthlete(prismaWith(null), { email: 'a@plu.test' })).resolves.toEqual({
      staffAvailable: false,
      staffDoorEventSlug: null,
    })
    await expect(linkedStaffForAthlete(undefined, { email: 'a@plu.test' })).resolves.toEqual({
      staffAvailable: false,
      staffDoorEventSlug: null,
    })
    const broken = { user: { findFirst: vi.fn(async () => { throw new Error('caída') }) } }
    await expect(linkedStaffForAthlete(broken, { email: 'a@plu.test' })).resolves.toEqual({
      staffAvailable: false,
      staffDoorEventSlug: null,
    })
  })
})
