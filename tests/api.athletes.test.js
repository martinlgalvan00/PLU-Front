import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { HttpError } from '../server/lib/errors.js'
import { hashPassword } from '../server/services/passwordService.js'

const ENV = { AUTH_SECRET: 'test-secret-borrado-atletas-plu', APP_URL: 'http://localhost:5173' }
const ADMIN_PASSWORD = 'clave-admin-123'
const ATHLETE_ID = '5f3b2f6e-7a1c-4b2d-9e8f-1a2b3c4d5e6f'
const MISSING_ATHLETE_ID = '00000000-0000-4000-8000-000000000099'

function listen(app) {
  const server = app.listen(0)
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function authHeaders(cookie) {
  return {
    Origin: 'http://localhost:5173',
    'Content-Type': 'application/json',
    'X-PLU-Request': 'browser',
    ...(cookie ? { Cookie: cookie } : {}),
  }
}

// Doble de Prisma con lo justo para /api/auth/login y requireAuth (sesión).
function createPrismaDouble(seedUsers) {
  const users = [...seedUsers]
  const sessions = []
  const prisma = {
    user: {
      findUnique: async ({ where }) => {
        if (where.email) return users.find((user) => user.email === where.email) ?? null
        return users.find((user) => user.id === where.id) ?? null
      },
      update: async ({ where, data }) => {
        const user = users.find((item) => item.id === where.id)
        Object.assign(user, data)
        return user
      },
    },
    session: {
      create: async ({ data }) => {
        const session = { id: `ses-${sessions.length + 1}`, ...data }
        sessions.push(session)
        return session
      },
      findUnique: async ({ where }) => {
        const session = sessions.find((item) => item.tokenHash === where.tokenHash)
        if (!session) return null
        return { ...session, user: users.find((user) => user.id === session.userId) }
      },
      updateMany: async () => ({ count: 0 }),
    },
  }
  prisma._state = { users }
  return prisma
}

// Doble del repositorio de atletas: solo el borrado, que es lo que ejerce el
// endpoint. Registra las llamadas para verificar id y actor.
function createAthleteRepoDouble() {
  const calls = []
  const updateCalls = []
  const visibilityCalls = []
  const adminDataScopes = []
  const statusCalls = []
  const weightClassCalls = []
  const coachCalls = []
  return {
    calls,
    coachCalls,
    updateCalls,
    visibilityCalls,
    adminDataScopes,
    statusCalls,
    weightClassCalls,
    adminDataRevision: async () => '1:2026-01-01T00:00:00.000Z|skip|skip|1:2026-01-01T00:00:00.000Z',
    adminData: async (scope) => {
      adminDataScopes.push(scope)
      return {
        athletes: [{ id: ATHLETE_ID, full_name: 'Atleta visible' }],
        memberships: [],
        registrations: [],
        paymentOrders: [{ id: 'pay-sensitive', amount: 75000 }],
        totals: {
          athletes: 1,
          memberships: 0,
          registrations: 0,
          paymentOrders: 1,
        },
      }
    },
    adminDataSummary: async () => null,
    deleteAthlete: async (athleteId, actor) => {
      calls.push({ athleteId, actor })
      if (athleteId === MISSING_ATHLETE_ID) {
        throw new HttpError(404, 'Atleta no encontrado.')
      }
      return {
        id: athleteId,
        removed: { checkIns: 0, memberships: 1, registrations: 1, paymentOrders: 1 },
      }
    },
    updateAthleteAdmin: async (athleteId, patch, actor) => {
      updateCalls.push({ athleteId, patch, actor })
      return {
        id: athleteId,
        full_name: 'Atleta visible',
        gym: patch.gym ?? 'Gimnasio anterior',
        status: patch.status ?? 'registrado',
        is_coach: coachCalls.at(-1)?.isCoach ?? false,
      }
    },
    setIsCoachByStaff: async (athleteId, isCoach, actor) => {
      coachCalls.push({ athleteId, isCoach, actor })
      return isCoach
    },
    setRegistrationPublicVisibility: async (registrationId, publicVisible, actor) => {
      visibilityCalls.push({ registrationId, publicVisible, actor })
      return { id: registrationId, public_visible: publicVisible }
    },
    findRegistrationWeightClassContext: async (registrationId) => {
      if (registrationId === MISSING_ATHLETE_ID) return null
      return {
        id: registrationId,
        bodyweight_kg: 67.5,
        declared_weight_class: '75',
        athlete: { sex: 'Masculino' },
      }
    },
    updateDeclaredWeightClass: async (registrationId, declaredWeightClass) => {
      weightClassCalls.push({ registrationId, declaredWeightClass })
      return {
        id: registrationId,
        athlete_id: ATHLETE_ID,
        bodyweight_kg: 67.5,
        declared_weight_class: declaredWeightClass,
      }
    },
    findRegistrationWeightClassContexts: async (registrationIds) =>
      registrationIds.map((id) => ({
        id,
        bodyweight_kg: 67.5,
        declared_weight_class: '75',
        athlete: { sex: 'Masculino' },
        event: { slug: 'meet', roster_frozen_at: null },
      })),
    updateDeclaredWeightClasses: async (registrationIds, declaredWeightClass) => {
      weightClassCalls.push({ registrationIds, declaredWeightClass })
      return registrationIds.map((id) => ({
        id,
        athlete_id: ATHLETE_ID,
        bodyweight_kg: 67.5,
        declared_weight_class: declaredWeightClass,
      }))
    },
    updateOfficialWeightClass: async (registrationId, officialWeightClass) => {
      weightClassCalls.push({ registrationId, officialWeightClass, bodyweightKg: 67.5 })
      return {
        id: registrationId,
        athlete_id: ATHLETE_ID,
        bodyweight_kg: 67.5,
        declared_weight_class: '75',
        official_weight_class: officialWeightClass,
      }
    },
    updateWeighInBodyweight: async (registrationId, weighInBodyweightKg) => {
      weightClassCalls.push({ registrationId, weighInBodyweightKg })
      return {
        id: registrationId,
        athlete_id: ATHLETE_ID,
        bodyweight_kg: 67.5,
        weigh_in_bodyweight_kg: weighInBodyweightKg,
        declared_weight_class: '75',
      }
    },
    setEventRosterFrozen: async (eventSlug, frozen) => {
      weightClassCalls.push({ eventSlug, frozen })
      return {
        id: 'evt-1',
        slug: eventSlug,
        roster_frozen_at: frozen ? '2026-10-21T15:00:00.000Z' : null,
      }
    },
    setRegistrationStatus: async (registrationId, status, reason, actor) => {
      statusCalls.push({ registrationId, status, reason, actor })
      if (registrationId === MISSING_ATHLETE_ID) {
        throw new HttpError(404, 'Inscripción no encontrada.')
      }
      return { registration: { id: registrationId, status } }
    },
  }
}

async function buildAdmin(role = 'admin_maximal') {
  return {
    id: 'usr-admin',
    email: 'admin@pluarg.test',
    passwordHash: await hashPassword(ADMIN_PASSWORD),
    role,
    status: 'active',
    profile: { firstName: 'Admin', lastName: 'PLU' },
    eventId: null,
    eventSlug: null,
  }
}

async function loginAdmin(url) {
  const response = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ email: 'admin@pluarg.test', password: ADMIN_PASSWORD }),
  })
  return response.headers.get('set-cookie')?.split(';')[0]
}

describe('borrado de atletas (DELETE /api/athletes/admin/:athleteId)', () => {
  it('un Super Admin elimina un atleta y el actor queda registrado para la auditoría', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/${ATHLETE_ID}`, {
        method: 'DELETE',
        headers: authHeaders(cookie),
      })
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.deletedAthlete.id).toBe(ATHLETE_ID)
      // El actor viaja como `id:email`: es lo que la RPC asienta en
      // domain_audit_logs sin depender de que el usuario siga existiendo.
      expect(athleteRepository.calls).toEqual([
        { athleteId: ATHLETE_ID, actor: 'usr-admin:admin@pluarg.test' },
      ])
    } finally {
      await target.close()
    }
  })

  it('rechaza (403) a un Administrador aunque gestione atletas', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_plu_arg')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/${ATHLETE_ID}`, {
        method: 'DELETE',
        headers: authHeaders(cookie),
      })

      expect(response.status).toBe(403)
      expect(athleteRepository.calls).toHaveLength(0)
    } finally {
      await target.close()
    }
  })

  it('rechaza (400) un id que no es uuid', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/no-es-uuid`, {
        method: 'DELETE',
        headers: authHeaders(cookie),
      })

      expect(response.status).toBe(400)
      expect(athleteRepository.calls).toHaveLength(0)
    } finally {
      await target.close()
    }
  })

  it('devuelve 404 cuando el atleta no existe', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/${MISSING_ATHLETE_ID}`, {
        method: 'DELETE',
        headers: authHeaders(cookie),
      })

      expect(response.status).toBe(404)
    } finally {
      await target.close()
    }
  })

  it('sin sesión de staff responde 401', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const response = await fetch(`${target.url}/api/athletes/admin/${ATHLETE_ID}`, {
        method: 'DELETE',
        headers: authHeaders(),
      })

      expect(response.status).toBe(401)
      expect(athleteRepository.calls).toHaveLength(0)
    } finally {
      await target.close()
    }
  })
})

describe('edición administrativa de atletas (PATCH /api/athletes/admin/:athleteId)', () => {
  it('permite a un admin corregir el gimnasio y registra el actor', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/${ATHLETE_ID}`, {
        method: 'PATCH',
        headers: authHeaders(cookie),
        body: JSON.stringify({ gym: 'Pitbull Barbell Club' }),
      })
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.athlete).toMatchObject({
        id: ATHLETE_ID,
        gym: 'Pitbull Barbell Club',
      })
      expect(athleteRepository.updateCalls).toEqual([
        {
          athleteId: ATHLETE_ID,
          patch: { gym: 'Pitbull Barbell Club' },
          actor: 'usr-admin:admin@pluarg.test',
        },
      ])
    } finally {
      await target.close()
    }
  })

  it('marca «Es entrenador/a» con el actor y devuelve la ficha completa', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/${ATHLETE_ID}`, {
        method: 'PATCH',
        headers: authHeaders(cookie),
        body: JSON.stringify({ isCoach: true }),
      })
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.athlete).toMatchObject({ id: ATHLETE_ID, full_name: 'Atleta visible', is_coach: true })
      expect(athleteRepository.coachCalls).toEqual([
        { athleteId: ATHLETE_ID, isCoach: true, actor: 'usr-admin:admin@pluarg.test' },
      ])
      // Sin estado ni gimnasio: la RPC sólo relee la fila, no cambia nada más.
      expect(athleteRepository.updateCalls[0].patch).toEqual({})
    } finally {
      await target.close()
    }
  })

  it('la edición en lote no marca entrenadores', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/bulk`, {
        method: 'PATCH',
        headers: authHeaders(cookie),
        body: JSON.stringify({ athleteIds: [ATHLETE_ID], patch: { isCoach: true } }),
      })

      expect(response.status).toBe(400)
      expect(athleteRepository.coachCalls).toHaveLength(0)
    } finally {
      await target.close()
    }
  })

  it('rechaza un gimnasio vacío antes de tocar el repositorio', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/${ATHLETE_ID}`, {
        method: 'PATCH',
        headers: authHeaders(cookie),
        body: JSON.stringify({ gym: '   ' }),
      })

      expect(response.status).toBe(400)
      expect(athleteRepository.updateCalls).toHaveLength(0)
    } finally {
      await target.close()
    }
  })
})

const REGISTRATION_ID = '6a4c3e7f-8b2d-4c3e-9f0a-2b3c4d5e6f70'

describe('corrección de categoría (POST /api/athletes/admin/registrations/:id/weight-class)', () => {
  it('cambia la categoría canónica y deja el peso corporal intacto', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(
        `${target.url}/api/athletes/admin/registrations/${REGISTRATION_ID}/weight-class`,
        {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ declaredWeightClass: '82.5' }),
        },
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.registration).toMatchObject({
        id: REGISTRATION_ID,
        bodyweight_kg: 67.5,
        declared_weight_class: '82,5',
      })
      expect(athleteRepository.weightClassCalls).toEqual([
        { registrationId: REGISTRATION_ID, declaredWeightClass: '82,5' },
      ])
    } finally {
      await target.close()
    }
  })

  it('rechaza una categoría que no corresponde al sexo', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(
        `${target.url}/api/athletes/admin/registrations/${REGISTRATION_ID}/weight-class`,
        {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ declaredWeightClass: '44' }),
        },
      )
      const body = await response.json()

      expect(response.status).toBe(422)
      expect(body.code).toBe('WEIGHT_CLASS_INVALID')
      expect(athleteRepository.weightClassCalls).toHaveLength(0)
    } finally {
      await target.close()
    }
  })

  it('no cambia la categoría declarada si el padrón está cerrado', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    athleteRepository.findRegistrationWeightClassContext = async () => ({
      id: REGISTRATION_ID,
      bodyweight_kg: 67.5,
      athlete: { sex: 'Masculino' },
      event: { slug: 'meet', roster_frozen_at: '2026-10-21T15:00:00.000Z' },
    })
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(
        `${target.url}/api/athletes/admin/registrations/${REGISTRATION_ID}/weight-class`,
        {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ declaredWeightClass: '82.5' }),
        },
      )
      const body = await response.json()

      expect(response.status).toBe(409)
      expect(body.code).toBe('ROSTER_FROZEN')
      expect(athleteRepository.weightClassCalls).toHaveLength(0)
    } finally {
      await target.close()
    }
  })

  it('guarda la categoría oficial con el padrón cerrado y no toca el peso', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    athleteRepository.findRegistrationWeightClassContext = async () => ({
      id: REGISTRATION_ID,
      bodyweight_kg: 67.5,
      declared_weight_class: '75',
      athlete: { sex: 'Masculino' },
      event: { slug: 'meet', roster_frozen_at: '2026-10-21T15:00:00.000Z' },
    })
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(
        `${target.url}/api/athletes/admin/registrations/${REGISTRATION_ID}/official-weight-class`,
        {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ officialWeightClass: '82.5' }),
        },
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.registration).toMatchObject({
        bodyweight_kg: 67.5,
        declared_weight_class: '75',
        official_weight_class: '82,5',
      })
    } finally {
      await target.close()
    }
  })

  it('guarda el peso del pesaje sin cambiar el peso declarado', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(
        `${target.url}/api/athletes/admin/registrations/${REGISTRATION_ID}/weigh-in`,
        {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ weighInBodyweightKg: 80.25 }),
        },
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.registration).toMatchObject({
        bodyweight_kg: 67.5,
        weigh_in_bodyweight_kg: 80.25,
        declared_weight_class: '75',
      })
    } finally {
      await target.close()
    }
  })

  it('asigna la misma categoría declarada a varias inscripciones', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(
        `${target.url}/api/athletes/admin/registrations/weight-class/bulk`,
        {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({
            registrationIds: [REGISTRATION_ID],
            declaredWeightClass: '90',
          }),
        },
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.updated).toEqual([
        expect.objectContaining({ id: REGISTRATION_ID, declared_weight_class: '90', bodyweight_kg: 67.5 }),
      ])
    } finally {
      await target.close()
    }
  })

  it('rechaza la edición masiva si la categoría no corresponde al sexo', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(
        `${target.url}/api/athletes/admin/registrations/weight-class/bulk`,
        {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({
            registrationIds: [REGISTRATION_ID],
            declaredWeightClass: '44',
          }),
        },
      )
      const body = await response.json()

      expect(response.status).toBe(422)
      expect(body.code).toBe('WEIGHT_CLASS_INVALID')
      expect(body.errors).toEqual([
        expect.objectContaining({ registrationId: REGISTRATION_ID }),
      ])
      expect(athleteRepository.weightClassCalls).toHaveLength(0)
    } finally {
      await target.close()
    }
  })
})

describe('catÃ¡logo de gimnasios (GET /api/athletes/gyms)', () => {
  it('lee los nombres de los atletas actuales de Supabase y los devuelve para autocomplete', async () => {
    const select = vi.fn().mockResolvedValue({
      data: [
        { gym: 'Pitbull' },
        { gym: 'Pitbull Barbell Club' },
        { gym: 'Iron Temple' },
        { gym: null },
      ],
      error: null,
    })
    const supabaseAdmin = { from: vi.fn(() => ({ select })) }
    const prisma = { organization: { findFirst: vi.fn() } }
    const target = listen(createApp({ prisma, supabaseAdmin, env: ENV }))

    try {
      const response = await fetch(`${target.url}/api/athletes/gyms`)

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        gyms: ['Iron Temple', 'Pitbull Barbell Club'],
      })
      expect(supabaseAdmin.from).toHaveBeenCalledWith('athletes')
      expect(select).toHaveBeenCalledWith('gym')
    } finally {
      await target.close()
    }
  })
})

describe('visibilidad pública de inscripciones', () => {
  it('permite a un staff autorizado ocultar una inscripción sin exponer datos personales', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(
        `${target.url}/api/athletes/admin/registrations/${ATHLETE_ID}/public-visibility`,
        {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify({ publicVisible: false }),
        },
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.registration).toEqual({ id: ATHLETE_ID, public_visible: false })
      expect(athleteRepository.visibilityCalls).toEqual([
        {
          registrationId: ATHLETE_ID,
          publicVisible: false,
          actor: 'usr-admin:admin@pluarg.test',
        },
      ])
    } finally {
      await target.close()
    }
  })
})

describe('corrección masiva de estado (POST /api/athletes/admin/registrations/bulk-status)', () => {
  const OTHER_ID = '00000000-0000-4000-8000-000000000001'

  it('aplica el mismo motivo a cada fila y reporta las que fallan sin frenar al resto', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/registrations/bulk-status`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify({
          registrationIds: [ATHLETE_ID, MISSING_ATHLETE_ID, OTHER_ID],
          status: 'cancelada',
          reason: 'No completaron el pago dentro del plazo.',
        }),
      })
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.updated).toBe(2)
      expect(body.failed).toBe(1)
      expect(body.results).toEqual([
        { registrationId: ATHLETE_ID, status: 'updated' },
        { registrationId: MISSING_ATHLETE_ID, status: 'failed', error: 'Inscripción no encontrada.' },
        { registrationId: OTHER_ID, status: 'updated' },
      ])
      expect(athleteRepository.statusCalls).toEqual([
        {
          registrationId: ATHLETE_ID,
          status: 'cancelada',
          reason: 'No completaron el pago dentro del plazo.',
          actor: 'usr-admin:admin@pluarg.test',
        },
        {
          registrationId: MISSING_ATHLETE_ID,
          status: 'cancelada',
          reason: 'No completaron el pago dentro del plazo.',
          actor: 'usr-admin:admin@pluarg.test',
        },
        {
          registrationId: OTHER_ID,
          status: 'cancelada',
          reason: 'No completaron el pago dentro del plazo.',
          actor: 'usr-admin:admin@pluarg.test',
        },
      ])
    } finally {
      await target.close()
    }
  })

  it('rechaza un motivo demasiado corto antes de tocar el repositorio', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin/registrations/bulk-status`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify({
          registrationIds: [ATHLETE_ID],
          status: 'cancelada',
          reason: 'ok',
        }),
      })

      expect(response.status).toBe(400)
      expect(athleteRepository.statusCalls).toEqual([])
    } finally {
      await target.close()
    }
  })
})

describe('lectura segmentada del padrón (GET /api/athletes/admin)', () => {
  it('no expone órdenes si el rol puede ver el dashboard pero no pagos', async () => {
    const user = await buildAdmin('operador_plu_arg')
    user.accessRole = { key: 'plu_arg', name: 'PLU' }
    const prisma = createPrismaDouble([user])
    const athleteRepository = createAthleteRepoDouble()
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const response = await fetch(`${target.url}/api/athletes/admin`, {
        headers: authHeaders(cookie),
      })
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.athletes).toHaveLength(1)
      expect(body.paymentOrders).toEqual([])
      expect(body).not.toHaveProperty('payments')
      expect(athleteRepository.adminDataScopes).toEqual([
        {
          athletes: true,
          memberships: true,
          registrations: true,
          paymentOrders: false,
        },
      ])
    } finally {
      await target.close()
    }
  })

  it('responde 304 cuando If-None-Match coincide con el ETag del padrón', async () => {
    const prisma = createPrismaDouble([await buildAdmin('admin_maximal')])
    let adminDataCalls = 0
    const athleteRepository = createAthleteRepoDouble()
    const originalAdminData = athleteRepository.adminData
    athleteRepository.adminData = async (...args) => {
      adminDataCalls += 1
      return originalAdminData(...args)
    }
    const target = listen(createApp({ prisma, athleteRepository, env: ENV }))

    try {
      const cookie = await loginAdmin(target.url)
      const first = await fetch(`${target.url}/api/athletes/admin?photos=0`, {
        headers: authHeaders(cookie),
      })
      const etag = first.headers.get('etag')
      expect(first.status).toBe(200)
      expect(etag).toBeTruthy()
      expect(adminDataCalls).toBe(1)

      const second = await fetch(`${target.url}/api/athletes/admin?photos=0`, {
        headers: { ...authHeaders(cookie), 'If-None-Match': etag },
      })
      expect(second.status).toBe(304)
      expect(adminDataCalls).toBe(1)
    } finally {
      await target.close()
    }
  })
})
