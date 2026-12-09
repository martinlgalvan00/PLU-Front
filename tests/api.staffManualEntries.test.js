import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { hashPassword } from '../server/services/passwordService.js'

/**
 * Altas manuales desde el panel (`/api/athletes/admin/manual-memberships` y
 * `/manual-registrations`).
 *
 * Lo que fijan estos tests es que el alta no sea un atajo: la orden sale de la
 * misma RPC que usa el atleta, con el precio del plan, y "cobrado" acredita
 * por el camino de la cola de validación. Una transferencia sin comprobante
 * solo se aprueba con el motivo como override auditado.
 */

const ENV = { AUTH_SECRET: 'test-secret-altas-manuales-plu', APP_URL: 'http://localhost:5173' }
const PASSWORD = 'clave-admin-123'
const ATHLETE_ID = '5f3b2f6e-7a1c-4b2d-9e8f-1a2b3c4d5e6f'
const MEMBERSHIP_ID = '6a4c3a7f-8b2d-4c3e-8f90-2b3c4d5e6f70'
const ORDER_ID = '7b5d4b80-9c3e-4d4f-9a01-3c4d5e6f7081'

function listen(app) {
  const server = app.listen(0)
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function headers(cookie) {
  return {
    Origin: 'http://localhost:5173',
    'Content-Type': 'application/json',
    'X-PLU-Request': 'browser',
    ...(cookie ? { Cookie: cookie } : {}),
  }
}

function createPrismaDouble(users) {
  const sessions = []
  return {
    user: {
      findUnique: async ({ where }) =>
        users.find((user) => (where.email ? user.email === where.email : user.id === where.id)) ??
        null,
      update: async ({ where, data }) => Object.assign(users.find((u) => u.id === where.id), data),
    },
    session: {
      create: async ({ data }) => {
        const session = { id: `ses-${sessions.length + 1}`, ...data }
        sessions.push(session)
        return session
      },
      findUnique: async ({ where }) => {
        const session = sessions.find((item) => item.tokenHash === where.tokenHash)
        return session ? { ...session, user: users.find((u) => u.id === session.userId) } : null
      },
      updateMany: async () => ({ count: 0 }),
    },
  }
}

async function buildUser(role) {
  return {
    id: 'usr-staff',
    email: 'staff@pluarg.test',
    passwordHash: await hashPassword(PASSWORD),
    role,
    status: 'active',
    profile: { firstName: 'Staff', lastName: 'PLU' },
    eventId: null,
    eventSlug: null,
  }
}

function createRepoDouble({ event = null } = {}) {
  return {
    findMembershipPlan: vi.fn(async (code) => ({
      id: 'plan-1',
      code,
      collection_mode: 'one_time',
      active: true,
      price: 45000,
      manual_price: 40000,
      currency: 'ARS',
    })),
    createMembershipOrder: vi.fn(async () => ({
      membership: { id: MEMBERSHIP_ID, status: 'pendiente_pago' },
      order: { id: ORDER_ID, status: 'pendiente', amount: 40000 },
    })),
    approvePayment: vi.fn(async () => ({
      order: { id: ORDER_ID, status: 'aprobado', amount: 40000 },
      membership: { id: MEMBERSHIP_ID, status: 'activa' },
    })),
    addObservation: vi.fn(async () => ({ id: 'obs-1' })),
    findCompetitionProfile: vi.fn(async () => ({
      full_name: 'Camila Ruiz',
      birth_date: '1995-04-02',
      sex: 'Femenino',
      gym: 'Barbell Club',
      phone: '1155550000',
      country: 'Argentina',
      province: 'Buenos Aires',
      category: 'raw',
      estimated_weight: 63,
    })),
    findEventPricing: vi.fn(async () => event),
    findCoachAnswer: vi.fn(async () => null),
    setCoach: vi.fn(async () => ({})),
    createRegistration: vi.fn(),
    lookupAthletes: vi.fn(async () => [
      { id: ATHLETE_ID, full_name: 'Camila Ruiz', document_id: '30111222', sex: 'Femenino' },
    ]),
  }
}

async function setup({ role = 'admin_maximal', event } = {}) {
  const prisma = createPrismaDouble([await buildUser(role)])
  const athleteRepository = createRepoDouble({ event })
  const target = listen(createApp({ prisma, athleteRepository, env: ENV }))
  const login = await fetch(`${target.url}/api/auth/login`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ email: 'staff@pluarg.test', password: PASSWORD }),
  })
  const cookie = login.headers.get('set-cookie')?.split(';')[0]
  const post = (path, body) =>
    fetch(`${target.url}/api/athletes/admin/${path}`, {
      method: 'POST',
      headers: headers(cookie),
      body: JSON.stringify(body),
    })
  const get = (path) =>
    fetch(`${target.url}/api/athletes/admin/${path}`, { headers: headers(cookie) })
  return { target, repo: athleteRepository, post, get }
}

const MEMBERSHIP_BODY = {
  athleteId: ATHLETE_ID,
  planCode: 'plu-annual',
  channel: 'cash_pitbull',
  collected: true,
  reason: 'Pagó en efectivo en la mesa de afiliación',
}

describe('alta manual de afiliación', () => {
  it('crea la orden con el precio del plan y la acredita si se cobró en efectivo', async () => {
    const { target, repo, post } = await setup()
    try {
      const response = await post('manual-memberships', MEMBERSHIP_BODY)
      const body = await response.json()

      expect(response.status).toBe(201)
      expect(body.approved).toBe(true)
      expect(repo.createMembershipOrder).toHaveBeenCalledWith(
        ATHLETE_ID,
        expect.objectContaining({
          paymentMethod: 'manual_link',
          manualPaymentChannel: 'cash_pitbull',
          planCode: 'plu-annual',
          defaultPrice: 45000,
          manualPrice: 40000,
        }),
      )
      // Efectivo: se acredita sin override (no hay comprobante que faltar).
      expect(repo.approvePayment).toHaveBeenCalledWith(ORDER_ID, expect.any(String), {
        overrideReason: null,
      })
      expect(repo.addObservation).toHaveBeenCalledWith(
        'membership',
        MEMBERSHIP_ID,
        expect.stringContaining('Pagó en efectivo'),
        expect.any(String),
      )
    } finally {
      await target.close()
    }
  })

  it('una transferencia sin cobrar queda pendiente, sin acreditar', async () => {
    const { target, repo, post } = await setup()
    try {
      const response = await post('manual-memberships', {
        ...MEMBERSHIP_BODY,
        channel: 'bank_transfer',
        collected: false,
      })
      const body = await response.json()

      expect(response.status).toBe(201)
      expect(body.approved).toBe(false)
      expect(repo.createMembershipOrder).toHaveBeenCalledWith(
        ATHLETE_ID,
        expect.objectContaining({ manualPaymentChannel: 'bank_transfer' }),
      )
      expect(repo.approvePayment).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('una transferencia cobrada se acredita con el motivo como override auditado', async () => {
    const { target, repo, post } = await setup()
    try {
      const response = await post('manual-memberships', {
        ...MEMBERSHIP_BODY,
        channel: 'bank_transfer',
        reason: 'Transferencia recibida por WhatsApp',
      })

      expect(response.status).toBe(201)
      expect(repo.approvePayment).toHaveBeenCalledWith(ORDER_ID, expect.any(String), {
        overrideReason: 'Alta manual: Transferencia recibida por WhatsApp',
      })
    } finally {
      await target.close()
    }
  })

  it('un reintento que devuelve la orden ya acreditada no la aprueba dos veces', async () => {
    const { target, repo, post } = await setup()
    repo.createMembershipOrder.mockResolvedValueOnce({
      membership: { id: MEMBERSHIP_ID, status: 'activa' },
      order: { id: ORDER_ID, status: 'aprobado', amount: 40000 },
    })
    try {
      const response = await post('manual-memberships', MEMBERSHIP_BODY)
      expect(response.status).toBe(201)
      expect((await response.json()).approved).toBe(true)
      expect(repo.approvePayment).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('exige motivo y un canal manual', async () => {
    const { target, repo, post } = await setup()
    try {
      expect((await post('manual-memberships', { ...MEMBERSHIP_BODY, reason: '' })).status).toBe(
        400,
      )
      expect(
        (await post('manual-memberships', { ...MEMBERSHIP_BODY, channel: 'mercado_pago' })).status,
      ).toBe(400)
      expect(repo.createMembershipOrder).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('rechaza (403) a un rol sin permiso para escribir afiliaciones', async () => {
    const { target, repo, post } = await setup({ role: 'plu_arg' })
    try {
      expect((await post('manual-memberships', MEMBERSHIP_BODY)).status).toBe(403)
      expect(repo.createMembershipOrder).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })
})

const REGISTRATION_BODY = {
  athleteId: ATHLETE_ID,
  eventSlug: 'pitbull-classic-2026',
  division: 'Open',
  category: 'Raw',
  bodyweightKg: 62.4,
  declaredWeightClass: '63',
  channel: 'cash_pitbull',
  collected: true,
  reason: 'Inscripción tardía autorizada por la organización',
}

describe('alta manual de inscripción', () => {
  it('respeta el padrón cerrado: no se inscribe después del pesaje', async () => {
    const { target, repo, post } = await setup({
      event: { slug: 'pitbull-classic-2026', price: 60000, roster_frozen_at: '2026-12-12T10:00:00Z' },
    })
    try {
      const response = await post('manual-registrations', REGISTRATION_BODY)
      expect(response.status).toBe(409)
      expect(repo.createRegistration).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('el staff la carga sin entrenador: no se lo exige', async () => {
    const { target, repo, post } = await setup({
      event: { slug: 'pitbull-classic-2026', price: 60000 },
    })
    try {
      const response = await post('manual-registrations', {
        ...REGISTRATION_BODY,
        modalities: ['full_power'],
        competitionBestTotalKg: 400,
        declaredWeightClass: '67,5',
      })
      expect(response.status).not.toBe(422)
      expect(repo.createRegistration).toHaveBeenCalledTimes(1)
      expect(repo.setCoach).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('si el staff manda un entrenador incompleto, no la carga', async () => {
    const { target, repo, post } = await setup({
      event: { slug: 'pitbull-classic-2026', price: 60000 },
    })
    try {
      const response = await post('manual-registrations', {
        ...REGISTRATION_BODY,
        modalities: ['full_power'],
        competitionBestTotalKg: 400,
        declaredWeightClass: '67,5',
        coach: { name: 'P' },
      })
      expect(response.status).toBe(422)
      expect(await response.json()).toMatchObject({ code: 'COACH_REQUIRED' })
      expect(repo.createRegistration).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('rechaza (403) a un rol sin permiso para escribir inscripciones', async () => {
    const { target, repo, post } = await setup({ role: 'plu_arg' })
    try {
      expect((await post('manual-registrations', REGISTRATION_BODY)).status).toBe(403)
      expect(repo.createRegistration).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })
})

describe('buscador de atletas de las altas manuales', () => {
  it('devuelve los atletas que coinciden, sin caché compartida', async () => {
    const { target, repo, get } = await setup()
    try {
      const response = await get('lookup?q=Camila')
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('no-store')
      const body = await response.json()
      expect(body.athletes).toEqual([expect.objectContaining({ id: ATHLETE_ID, full_name: 'Camila Ruiz' })])
      expect(repo.lookupAthletes).toHaveBeenCalledWith('Camila')
    } finally {
      await target.close()
    }
  })

  it('una búsqueda de menos de dos letras no consulta la base', async () => {
    const { target, repo, get } = await setup()
    try {
      const response = await get('lookup?q=a')
      expect(await response.json()).toEqual({ athletes: [] })
      expect(repo.lookupAthletes).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('rechaza a un rol que no puede ver el padrón', async () => {
    const { target, repo, get } = await setup({ role: 'organizador_evento' })
    try {
      expect((await get('lookup?q=Camila')).status).toBe(403)
      expect(repo.lookupAthletes).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })
})
