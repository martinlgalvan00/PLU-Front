import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { doorCodeAttempts, memberCodeAttempts } from '../server/lib/doorCodeAttempts.js'
import { HttpError } from '../server/lib/errors.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const OTHER_EVENT_ID = 'a9999999-9999-4999-8999-999999999999'
const QR_TOKEN = 'b2222222-2222-4222-8222-222222222222'
const REGISTRATION_ID = 'c3333333-3333-4333-8333-333333333333'
const ATHLETE_TOKEN = 'd4444444-4444-4444-8444-444444444444'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

function doorSession(extra = {}) {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      permissions: ['admin.checkin.execute'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      ...extra,
    },
  }
}

/** Supabase mínimo: lectura de check_ins y la telemetría que la ruta escribe. */
function supabaseDouble(existingCheckIn = null, event = null) {
  const checkIns = {
    select: () => checkIns,
    eq: () => checkIns,
    in: () => checkIns,
    like: () => checkIns,
    not: () => checkIns,
    order: () => checkIns,
    limit: async () => ({ data: existingCheckIn ? [existingCheckIn] : [], error: null }),
  }
  return {
    from: (table) => {
      if (table === 'check_ins') return checkIns
      if (table === 'events') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: event }) }) }) }
      }
      return {
        upsert: () => ({ select: async () => ({ data: [], error: null }) }),
        insert: async () => ({ data: null, error: null }),
      }
    },
  }
}

function appWith(repo, { supabase = supabaseDouble(), athleteRepository } = {}) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    athleteRepository,
    ticketRepository: {
      verify: vi.fn(async () => ({
        ticket: { id: 'ticket-1', event_id: EVENT_ID, status: 'pagada' },
        event: { slug: 'torneo-a' },
      })),
      checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

afterEach(() => vi.clearAllMocks())

describe('puesto de Seguridad en vivo', () => {
  const openEvent = {
    id: EVENT_ID,
    slug: 'torneo-a',
    ends_at: '2000-01-01T12:00:00Z',
    event_days: [{ date: '2099-12-06' }, { date: '2099-12-05' }],
  }

  function scan(server, code, eventSlug = 'torneo-a', extra = {}) {
    return fetch(`${server.url}/api/tickets/checkin/station`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ eventSlug, code, ...extra }),
    })
  }

  it('preview: identifica a la persona y no registra el ingreso ni el escaneo', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const checkIn = vi.fn()
    const inserts = []
    const supabase = supabaseDouble(null, openEvent)
    const from = supabase.from
    supabase.from = (table) => {
      const builder = from(table)
      if (table === 'check_ins' || table === 'events') return builder
      return {
        upsert: (row) => {
          inserts.push(row)
          return { select: async () => ({ data: [], error: null }) }
        },
        insert: async (row) => {
          inserts.push(row)
          return { data: null, error: null }
        },
      }
    }
    const server = listen(appWith({
      locateTicketForCheckIn: vi.fn(async () => ({
        id: 'ticket-1',
        event_id: EVENT_ID,
        holder: { attendee_name: 'Persona Ficticia', credential_label: 'GENERAL', ticket_type_name: 'General' },
      })),
      checkIn,
    }, { supabase }))
    try {
      const response = await scan(server, QR_TOKEN, 'torneo-a', { mode: 'preview' })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body).toMatchObject({
        outcome: 'identified',
        person: { kind: 'ticket', name: 'Persona Ficticia', credential: 'GENERAL' },
      })
      expect(checkIn).not.toHaveBeenCalled()
      expect(inserts).toEqual([])

      // La confirmación es el ingreso de siempre: revalida y recién ahí registra.
      checkIn.mockResolvedValue({ ticket: { qr_token: QR_TOKEN }, checkIn: { id: 'in-1' } })
      const confirmed = await (await scan(server, QR_TOKEN, 'torneo-a', { mode: 'commit' })).json()
      expect(confirmed.outcome).toBe('checked_in')
      expect(checkIn).toHaveBeenCalledOnce()
    } finally {
      await server.close()
    }
  })

  it('preview: los rechazos que se deciden sin escribir salen igual que en el ingreso', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({
      role: 'seguridad_plu_arg',
      securityZone: { name: 'Staff', scope: 'staff_only' },
    }))
    const checkInRegistration = vi.fn()
    const server = listen(appWith({
      locateTicketForCheckIn: async () => null,
      checkInRegistration,
    }, {
      supabase: supabaseDouble(null, openEvent),
      athleteRepository: {
        staffCredential: async (code) => (code === ATHLETE_TOKEN
          ? {
              athlete: { full_name: 'Atleta Ficticia' },
              registration: { id: REGISTRATION_ID, event_id: EVENT_ID },
            }
          : null),
      },
    }))
    try {
      const zone = await (await scan(server, ATHLETE_TOKEN, 'torneo-a', { mode: 'preview' })).json()
      expect(zone.outcome).not.toBe('identified')
      expect(zone.outcome).not.toBe('checked_in')
      expect(checkInRegistration).not.toHaveBeenCalled()

      const unknown = await (
        await scan(server, 'e5555555-5555-4555-8555-555555555555', 'torneo-a', { mode: 'preview' })
      ).json()
      expect(unknown.outcome).toBe('not_found')
    } finally {
      await server.close()
    }
  })

  it('deny: "No pasa" queda en la auditoría como decisión del operador, sin ingreso', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const checkIn = vi.fn()
    const inserts = []
    const supabase = supabaseDouble(null, openEvent)
    const from = supabase.from
    supabase.from = (table) => {
      const builder = from(table)
      if (table === 'check_ins' || table === 'events') return builder
      return {
        upsert: (rows) => {
          inserts.push(...[rows].flat())
          return { select: async () => ({ data: [], error: null }) }
        },
      }
    }
    const server = listen(appWith({
      locateTicketForCheckIn: vi.fn(async () => ({ id: 'ticket-1', event_id: EVENT_ID })),
      checkIn,
    }, { supabase }))
    try {
      const response = await scan(server, QR_TOKEN, 'torneo-a', { mode: 'deny' })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.outcome).toBe('denied_by_staff')
      expect(body.audited).toBe(true)
      expect(body.person).toBeUndefined()
      expect(checkIn).not.toHaveBeenCalled()
      expect(inserts).toHaveLength(1)
      expect(inserts[0]).toMatchObject({
        outcome: 'denied_by_staff',
        evidence: 'operator',
        kind: 'ticket',
        ticket_id: 'ticket-1',
      })
      // Nunca el token crudo: solo su huella.
      expect(JSON.stringify(inserts[0])).not.toContain(QR_TOKEN)
    } finally {
      await server.close()
    }
  })

  it('preview: una entrada que el ingreso rechazaría seguro no abre la ficha', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({
      role: 'seguridad_plu_arg',
      securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' },
    }))
    const checkIn = vi.fn()
    const holder = { attendee_name: 'Persona Ficticia', credential_label: 'GENERAL', credential_scopes: ['gate_tickets'] }
    const located = { current: { id: 'ticket-1', event_id: EVENT_ID, status: 'cancelada', holder } }
    const server = listen(appWith({
      locateTicketForCheckIn: vi.fn(async () => located.current),
      checkIn,
    }, { supabase: supabaseDouble(null, openEvent) }))
    try {
      // Cancelada o reembolsada: el SQL corta con PLU05 antes que nada.
      const unpaid = await (await scan(server, QR_TOKEN, 'torneo-a', { mode: 'preview' })).json()
      expect(unpaid.outcome).toBe('not_ready')

      // Pagada, pero un espectador en la entrada en calor: PLU16.
      located.current = { ...located.current, status: 'pagada' }
      const zone = await (await scan(server, QR_TOKEN, 'torneo-a', { mode: 'preview' })).json()
      expect(zone.outcome).toBe('wrong_zone')
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('preview: la captura de un QR que ya entró hoy sale como ya usada, con el ingreso anterior', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const checkIn = vi.fn()
    const earlier = { scanned_at: new Date().toISOString(), gate: 'Puerta 1', scanned_by_label: 'otro:Puesto' }
    const server = listen(appWith({
      locateTicketForCheckIn: vi.fn(async () => ({
        id: 'ticket-1',
        event_id: EVENT_ID,
        status: 'pagada',
        holder: { attendee_name: 'Persona Ficticia', credential_scopes: ['gate_tickets'] },
      })),
      checkIn,
    }, { supabase: supabaseDouble(earlier, openEvent) }))
    try {
      const body = await (await scan(server, QR_TOKEN, 'torneo-a', { mode: 'preview' })).json()
      expect(body.outcome).toBe('already_used')
      expect(body.previous).toMatchObject({ gate: 'Puerta 1' })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('deny: si la auditoría no guardó el "No pasa", la respuesta lo dice', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const supabase = supabaseDouble(null, openEvent)
    const from = supabase.from
    supabase.from = (table) => {
      const builder = from(table)
      if (table === 'check_ins' || table === 'events') return builder
      // El CHECK de outcome sin 20280108: el insert de denied_by_staff falla.
      return {
        upsert: () => ({ select: async () => ({ data: null, error: { message: 'violates check constraint' } }) }),
      }
    }
    const server = listen(appWith({
      locateTicketForCheckIn: vi.fn(async () => ({ id: 'ticket-1', event_id: EVENT_ID })),
    }, { supabase }))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const body = await (await scan(server, QR_TOKEN, 'torneo-a', { mode: 'deny' })).json()
      expect(body.outcome).toBe('denied_by_staff')
      expect(body.audited).toBe(false)
    } finally {
      consoleError.mockRestore()
      await server.close()
    }
  })

  it('rechaza un mode desconocido', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const server = listen(appWith({}, { supabase: supabaseDouble(null, openEvent) }))
    try {
      const response = await scan(server, QR_TOKEN, 'torneo-a', { mode: 'force' })
      expect(response.status).toBe(400)
    } finally {
      await server.close()
    }
  })

  it('acredita de una vez y dice a quién, sin DNI ni token de la credencial', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const locateTicketForCheckIn = vi.fn(async () => ({ id: 'ticket-1', event_id: EVENT_ID }))
    const checkIn = vi.fn(async () => ({
      ticket: { attendee_dni: '30123456', attendee_name: 'Persona Privada', qr_token: QR_TOKEN },
    }))
    const verify = vi.fn(async () => ({
      ticket: {
        id: 'ticket-1',
        event_id: EVENT_ID,
        attendee_name: 'Coach Ficticio',
        attendee_dni: '30123456',
        qr_token: QR_TOKEN,
        credential_label: 'ENTRENADOR',
        ticket_type_name: 'Entrenadores',
        credential_scopes: ['athletes_coaches'],
      },
    }))
    const server = listen(appWith(
      { locateTicketForCheckIn, checkIn, verify },
      { supabase: supabaseDouble(null, openEvent) },
    ))
    try {
      const response = await scan(server, `https://plu-arg.com/?tipo=ticket&credencial=${QR_TOKEN}`)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const text = await response.text()
      expect(text).not.toContain('30123456')
      expect(text).not.toContain(QR_TOKEN)
      expect(JSON.parse(text)).toEqual({
        outcome: 'checked_in',
        person: {
          kind: 'ticket',
          name: 'Coach Ficticio',
          credential: 'ENTRENADOR',
          detail: 'Entrenadores',
          warmup: { allowed: true, reason: 'credential' },
          portrait: null,
        },
        closesAt: '2099-12-07T03:00:00.000Z',
        serverNow: expect.any(String),
      })
      expect(locateTicketForCheckIn).toHaveBeenCalledOnce()
      expect(checkIn).toHaveBeenCalledOnce()
    } finally {
      await server.close()
    }
  })

  it('registra atletas en el puesto asignado y distingue un ingreso repetido', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({
      role: 'seguridad_plu_arg',
      securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' },
    }))
    const checkInRegistration = vi.fn(async () => {
      throw new HttpError(409, 'Ya ingresó', { code: 'PLU06' })
    })
    const server = listen(appWith({
      locateTicketForCheckIn: async () => null,
      checkInRegistration,
      registrationWarmupAccess: async () => ({ reason: 'not_today', coaching: [] }),
    }, {
      supabase: supabaseDouble(
        { scanned_at: '2099-12-05T13:20:00Z', gate: 'Entrada en calor', scanned_by_label: 'otra:x@plu.test' },
        openEvent,
      ),
      athleteRepository: {
        staffCredential: async () => ({
          athlete: { full_name: 'Atleta Ficticia', document_id: '30123456', birth_date: '2000-01-01' },
          registration: {
            id: REGISTRATION_ID,
            event_id: EVENT_ID,
            category: 'Raw',
            division: 'Open',
            schedule: {
              day_id: 'dia-interno-1',
              day_index: 0,
              day_label: 'Día 1',
              day_date: '2099-12-05',
              session_id: 'tanda-interna-1',
              session_name: 'Ronda 4.A',
              platform: 'Plataforma 1',
              starts_at: '2099-12-05T14:00:00-03:00',
              weigh_in_at: 'no-es-una-fecha',
            },
          },
        }),
      },
    }))
    try {
      const response = await scan(server, ATHLETE_TOKEN)
      const text = await response.text()
      expect(text).not.toContain('30123456')
      expect(text).not.toContain('2000-01-01')
      // Cuándo compite sale con los datos de la grilla, sin ids internos.
      expect(text).not.toContain('tanda-interna-1')
      expect(text).not.toContain('dia-interno-1')
      expect(JSON.parse(text)).toMatchObject({
        outcome: 'already_used',
        person: {
          kind: 'athlete',
          name: 'Atleta Ficticia',
          detail: 'Raw · Open',
          warmup: { allowed: false, reason: 'not_today' },
          schedule: {
            day: 'Día 1',
            date: '2099-12-05',
            session: 'Ronda 4.A',
            platform: 'Plataforma 1',
            startsAt: '2099-12-05T14:00:00-03:00',
            weighInAt: null,
          },
          portrait: null,
        },
        // Lo registró otra cuenta: el puesto no puede tomarlo como su reintento.
        previous: { at: '2099-12-05T13:20:00Z', gate: 'Entrada en calor', byCurrentAccount: false },
      })
      expect(checkInRegistration).toHaveBeenCalledWith(
        REGISTRATION_ID, 'Entrada en calor', expect.any(String), 'athletes_coaches',
      )
    } finally {
      await server.close()
    }
  })

  it('a quien entrena le lista sus atletas con día y tanda, sin ids internos', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({
      role: 'seguridad_plu_arg',
      securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' },
    }))
    const registrationSessions = vi.fn(async () => new Map([
      ['inscripcion-interna-a', { id: 'tanda-interna-a', name: 'Ronda 2.A', platform: 'Plataforma 2', starts_at: '2099-12-05T10:30:00-03:00' }],
    ]))
    const server = listen(appWith({
      locateTicketForCheckIn: async () => null,
      checkInRegistration: vi.fn(async () => ({ checkIn: { id: 'in-1' } })),
      registrationWarmupAccess: async () => ({
        reason: 'coach',
        coaching: [
          { registration_id: 'inscripcion-interna-a', name: 'Tomás Ibarra', day: '2099-12-05', day_label: 'Día 1', today: true },
          { registration_id: 'inscripcion-interna-b', name: 'Paula Medina', day: '2099-12-06', day_label: 'Día 2', today: false },
        ],
      }),
      registrationSessions,
    }, {
      supabase: supabaseDouble(null, openEvent),
      athleteRepository: {
        staffCredential: async () => ({
          athlete: { full_name: 'Coach Ficticio' },
          registration: { id: REGISTRATION_ID, event_id: EVENT_ID },
        }),
      },
    }))
    try {
      const response = await scan(server, ATHLETE_TOKEN)
      const text = await response.text()
      expect(text).not.toContain('inscripcion-interna')
      expect(text).not.toContain('tanda-interna')
      expect(JSON.parse(text).person.coaching).toEqual([
        {
          name: 'Tomás Ibarra',
          today: true,
          schedule: {
            day: 'Día 1',
            date: '2099-12-05',
            session: 'Ronda 2.A',
            platform: 'Plataforma 2',
            startsAt: '2099-12-05T10:30:00-03:00',
            weighInAt: null,
          },
        },
        {
          name: 'Paula Medina',
          today: false,
          schedule: { day: 'Día 2', date: '2099-12-06', session: null, platform: null, startsAt: null, weighInAt: null },
        },
      ])
      expect(JSON.parse(text).person.coachingMore).toBe(0)
      expect(registrationSessions).toHaveBeenCalledWith(['inscripcion-interna-a', 'inscripcion-interna-b'])
    } finally {
      await server.close()
    }
  })

  it('con muchos atletas, los que compiten hoy no se cortan de la ficha', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({
      role: 'seguridad_plu_arg',
      securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' },
    }))
    // La RPC los ordena por fecha: los nueve del Día 1 primero y el de hoy al final.
    const coaching = [
      ...Array.from({ length: 9 }, (_, index) => ({
        registration_id: `dia-1-${index}`, name: `Atleta Día 1 ${index}`, day: '2099-12-05', today: false,
      })),
      { registration_id: 'hoy-1', name: 'Atleta de Hoy', day: '2099-12-06', today: true },
    ]
    const server = listen(appWith({
      locateTicketForCheckIn: async () => null,
      checkInRegistration: vi.fn(async () => ({ checkIn: { id: 'in-1' } })),
      registrationWarmupAccess: async () => ({ reason: 'coach', coaching }),
      registrationSessions: async () => new Map(),
    }, {
      supabase: supabaseDouble(null, openEvent),
      athleteRepository: {
        staffCredential: async () => ({
          athlete: { full_name: 'Coach Ficticio' },
          registration: { id: REGISTRATION_ID, event_id: EVENT_ID },
        }),
      },
    }))
    try {
      const { person } = JSON.parse(await (await scan(server, ATHLETE_TOKEN)).text())
      expect(person.coaching).toHaveLength(8)
      expect(person.coaching[0]).toMatchObject({ name: 'Atleta de Hoy', today: true })
      expect(person.coachingMore).toBe(2)
    } finally {
      await server.close()
    }
  })

  it('la foto del competidor sale por un enlace firmado para esta cuenta y este evento', async () => {
    vi.stubEnv('AUTH_SECRET', 'secreto-de-prueba')
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const download = vi.fn(async () => ({
      data: Object.assign(Buffer.from([1, 2, 3]), { type: 'image/webp' }),
      error: null,
    }))
    const supabase = { ...supabaseDouble(null, openEvent), storage: { from: () => ({ download }) } }
    const registrationPortrait = vi.fn(async () => ({
      eventId: EVENT_ID,
      photoPath: 'athlete-1/foto-unica-station.webp',
    }))
    const server = listen(appWith({
      locateTicketForCheckIn: async () => null,
      checkInRegistration: vi.fn(async () => ({ checkIn: { id: 'in-1' } })),
      registrationPortrait,
    }, {
      supabase,
      athleteRepository: {
        staffCredential: async () => ({
          athlete: { full_name: 'Atleta Ficticia', photo_path: 'athlete-1/foto-unica-station.webp' },
          registration: { id: REGISTRATION_ID, event_id: EVENT_ID },
        }),
      },
    }))
    try {
      const text = await (await scan(server, ATHLETE_TOKEN)).text()
      expect(text).not.toContain('foto-unica-station')
      const { person } = JSON.parse(text)
      expect(person.portrait).toEqual(expect.any(String))
      const portraitUrl = `${server.url}/api/tickets/checkin/station/portrait?t=${encodeURIComponent(person.portrait)}`

      const photo = await fetch(portraitUrl, { headers })
      expect(photo.status).toBe(200)
      expect(registrationPortrait).toHaveBeenCalledWith(REGISTRATION_ID)
      expect(download).toHaveBeenCalledWith('athlete-1/foto-unica-station.webp')

      // Copiado a otra sesión no abre nada.
      readSessionFromRequest.mockResolvedValue({
        user: { ...doorSession({ role: 'seguridad_plu_arg' }).user, id: 'puerta-2' },
      })
      expect((await fetch(portraitUrl, { headers })).status).toBe(404)
      // Ni con la firma alterada.
      readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
      expect((await fetch(`${portraitUrl}x`, { headers })).status).toBe(404)
    } finally {
      vi.unstubAllEnvs()
      await server.close()
    }
  })

  it('arma la persona con la lectura que ubicó la entrada, sin un verify aparte', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const locateTicketForCheckIn = vi.fn(async () => ({
      id: 'ticket-1',
      event_id: EVENT_ID,
      holder: {
        attendee_name: 'Persona Ficticia',
        credential_label: 'Entrada general',
        credential_scopes: ['gate_tickets'],
        ticket_type_name: 'General',
      },
    }))
    const verify = vi.fn()
    const telemetry = []
    const base = supabaseDouble(null, openEvent)
    const supabase = {
      from: (table) =>
        table === 'checkin_scan_events'
          ? {
              upsert: (rows) => {
                telemetry.push(...[rows].flat())
                return { select: async () => ({ data: [], error: null }) }
              },
              insert: async (rows) => {
                telemetry.push(...[rows].flat())
                return { data: null, error: null }
              },
            }
          : base.from(table),
    }
    const server = listen(appWith({ locateTicketForCheckIn, verify }, { supabase }))
    try {
      const response = await scan(server, QR_TOKEN)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        outcome: 'checked_in',
        person: { kind: 'ticket', name: 'Persona Ficticia', detail: 'General', warmup: { allowed: false } },
      })
      expect(verify).not.toHaveBeenCalled()
      expect(response.headers.get('server-timing')).toMatch(
        /^event;dur=[\d.]+, locate;dur=[\d.]+, checkin;dur=[\d.]+, finish;dur=[\d.]+$/,
      )
      expect(telemetry).toHaveLength(1)
      expect(JSON.stringify(telemetry)).not.toContain('Persona Ficticia')

      // Otra cuenta u otro evento: ni una lectura de la credencial antes del 403.
      locateTicketForCheckIn.mockClear()
      expect((await scan(server, QR_TOKEN, 'torneo-b')).status).toBe(403)
      expect(locateTicketForCheckIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('bloquea listados, búsqueda por DNI y credenciales de otros eventos', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({
      role: 'seguridad_plu_arg', permissions: ['admin.checkin.execute', 'admin.events.read'],
    }))
    const locateTicketForCheckIn = vi.fn(async () => ({ id: 'ticket-9', event_id: OTHER_EVENT_ID }))
    const checkIn = vi.fn()
    const server = listen(appWith(
      { locateTicketForCheckIn, checkIn },
      { supabase: supabaseDouble(null, openEvent) },
    ))
    try {
      for (const path of [
        '/api/tickets?eventSlug=torneo-a',
        '/api/events',
        '/api/events/torneo-a/door-roster',
        '/api/tickets/allowlist/torneo-a',
        `/api/tickets/credentials/${ATHLETE_TOKEN}?eventSlug=torneo-a`,
      ]) {
        const response = await fetch(`${server.url}${path}`, { headers })
        expect(response.status, path).toBe(403)
      }
      const dni = await scan(server, '30123456')
      expect(await dni.json()).toMatchObject({ outcome: 'invalid' })
      expect(locateTicketForCheckIn).not.toHaveBeenCalled()
      expect((await scan(server, QR_TOKEN, 'torneo-b')).status).toBe(403)
      expect(await (await scan(server, QR_TOKEN)).json()).toMatchObject({ outcome: 'other_event' })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('corta una sesión todavía activa cuando terminó la última jornada', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ role: 'seguridad_plu_arg' }))
    const checkIn = vi.fn()
    const server = listen(appWith({ checkIn }, {
      supabase: supabaseDouble(null, {
        ...openEvent,
        ends_at: '2099-12-06T20:00:00Z',
        event_days: [{ date: '2000-01-01' }],
      }),
    }))
    try {
      const response = await scan(server, QR_TOKEN)
      expect(response.status).toBe(410)
      expect(await response.json()).toMatchObject({ code: 'security_event_closed' })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})

describe('lista offline de la puerta', () => {
  it('manda huellas en vez de tokens de atleta y documentos', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const server = listen(
      appWith({
        allowlistRevision: vi.fn(async () => 'rev-1'),
        registrationDoorWindow: vi.fn(async (id) =>
          id === REGISTRATION_ID ? { valid_from: 'a', valid_until: 'b' } : null,
        ),
        allowlist: vi.fn(async () => ({
          tickets: [{ qrToken: QR_TOKEN, gateCode: 'K4M-7QP', attendeeDni: '30123456' }],
          registrations: [
            {
              credentialToken: ATHLETE_TOKEN,
              qrToken: null,
              registrationId: REGISTRATION_ID,
              athleteDocument: '28999111',
            },
          ],
        })),
      }),
    )
    try {
      const response = await fetch(`${server.url}/api/tickets/allowlist/torneo-a`, { headers })
      expect(response.status).toBe(200)
      const text = await response.text()
      expect(text).not.toContain(ATHLETE_TOKEN)
      expect(text).not.toContain('28999111')
      expect(text).not.toContain('30123456')
      expect(text).not.toContain(QR_TOKEN)
      expect(text).not.toContain('K4M-7QP')
      const body = JSON.parse(text)
      expect(body.privacy).toMatchObject({ version: 2 })
      expect(body.registrations[0].credentialHash).toMatch(/^[0-9a-f]{64}$/)
      expect(body.tickets[0].qrHash).toMatch(/^[0-9a-f]{64}$/)
      expect(typeof body.serverNow).toBe('string')
      // Las fechas del torneo, para negar sin señal a un competidor fuera de ellas.
      expect(body.competitorDoorWindow).toEqual({ valid_from: 'a', valid_until: 'b' })
      // La forma nueva cambia el ETag: los puestos con la lista vieja la bajan de nuevo.
      expect(response.headers.get('etag')).toBeTruthy()
    } finally {
      await server.close()
    }
  })
})

describe('conflicto de ingreso (PLU06)', () => {
  it('dice cuándo, dónde y si fue esta misma cuenta', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const server = listen(
      appWith(
        {
          checkIn: vi.fn(async () => {
            throw new HttpError(409, 'Esta entrada ya fue utilizada para esta jornada.', {
              code: 'PLU06',
            })
          }),
        },
        {
          supabase: supabaseDouble({
            scanned_at: '2026-12-05T14:00:00Z',
            gate: 'Puerta 1',
            scanned_by_label: 'puerta-1:puerta-1@plu.test',
          }),
        },
      ),
    )
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/${QR_TOKEN}`, {
        method: 'POST',
        headers,
        body: '{}',
      })
      expect(response.status).toBe(409)
      const body = await response.json()
      expect(body).toMatchObject({
        code: 'PLU06',
        alreadyUsed: true,
        checkIn: { at: '2026-12-05T14:00:00Z', gate: 'Puerta 1', byCurrentAccount: true },
      })
    } finally {
      await server.close()
    }
  })
})

describe('rastro de la mesa ante una falla técnica (auditoría 10/12)', () => {
  // Un 5xx, un 429 o un corte de red no son un veredicto: antes quedaban como
  // `invalid` e inflaban los rechazos del tablero justo en la hora pico.
  function recordingSupabase() {
    const rows = []
    const base = supabaseDouble()
    return {
      rows,
      from: (table) =>
        table === 'checkin_scan_events'
          ? {
              upsert: (values) => {
                rows.push(...values)
                return { select: async () => ({ data: [], error: null }) }
              },
            }
          : base.from(table),
    }
  }

  it.each([
    ['503', () => new HttpError(503, 'Base caída.')],
    ['429', () => new HttpError(429, 'Demasiados pedidos.')],
    ['sin status', () => new Error('fetch failed')],
  ])('entrada con %s: no queda un rechazo en el rastro', async (_caso, failure) => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const supabase = recordingSupabase()
    const checkIn = vi.fn(async () => {
      throw failure()
    })
    const server = listen(appWith({ checkIn }, { supabase }))
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/${QR_TOKEN}`, { method: 'POST', headers, body: '{}' })
      expect(response.status).toBeGreaterThanOrEqual(429)
      expect(supabase.rows).toEqual([])
    } finally {
      await server.close()
    }
  })

  it('inscripción con 503: no queda un rechazo; con PLU05 sí', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const supabase = recordingSupabase()
    let failure = () => new HttpError(503, 'Base caída.')
    const checkInRegistration = vi.fn(async () => {
      throw failure()
    })
    const server = listen(appWith({ checkInRegistration }, { supabase }))
    const post = () =>
      fetch(`${server.url}/api/tickets/registrations/${REGISTRATION_ID}/checkin`, { method: 'POST', headers, body: '{}' })
    try {
      expect((await post()).status).toBe(503)
      expect(supabase.rows).toEqual([])
      failure = () => new HttpError(409, 'La inscripción no está confirmada.', { code: 'PLU05' })
      expect((await post()).status).toBe(409)
      expect(supabase.rows).toEqual([expect.objectContaining({ outcome: 'not_ready', error_code: 'PLU05' })])
    } finally {
      await server.close()
    }
  })
})

describe('ingreso offline sincronizado otra jornada', () => {
  const dayPassVerify = () =>
    vi.fn(async () => ({
      ticket: {
        id: 'ticket-1',
        event_id: EVENT_ID,
        status: 'pagada',
        access_usage_mode: 'once_per_event_day',
      },
      event: { slug: 'torneo-a' },
    }))

  it('queda para revisión (PLU17) sin consumir el ingreso de hoy', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const checkIn = vi.fn()
    const checkInRegistration = vi.fn()
    const server = listen(appWith({ checkIn, checkInRegistration, verify: dayPassVerify() }))
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString()
    try {
      const ticket = await fetch(`${server.url}/api/tickets/checkin/${QR_TOKEN}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ offlineScannedAt: yesterday }),
      })
      expect(ticket.status).toBe(409)
      expect(await ticket.json()).toMatchObject({ code: 'PLU17' })

      const registration = await fetch(
        `${server.url}/api/tickets/registrations/${REGISTRATION_ID}/checkin`,
        { method: 'POST', headers, body: JSON.stringify({ offlineScannedAt: yesterday }) },
      )
      expect(registration.status).toBe(409)
      expect(await registration.json()).toMatchObject({ code: 'PLU17' })

      expect(checkIn).not.toHaveBeenCalled()
      expect(checkInRegistration).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('el freno PLU17 corre con la lectura de producción (locateTicketForCheckIn)', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const checkIn = vi.fn()
    const locateTicketForCheckIn = vi.fn(async () => ({
      id: 'ticket-1',
      event_id: EVENT_ID,
      status: 'pagada',
      access_usage_mode: 'once_per_event_day',
      event_slug: 'torneo-a',
    }))
    const server = listen(appWith({ checkIn, locateTicketForCheckIn }))
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString()
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/${QR_TOKEN}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ offlineScannedAt: yesterday }),
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'PLU17' })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('una entrada de un solo uso escaneada antes de medianoche se acredita igual', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } }))
    const server = listen(appWith({ checkIn }))
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString()
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/${QR_TOKEN}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ offlineScannedAt: yesterday }),
      })
      expect(response.status).toBe(200)
      expect(checkIn).toHaveBeenCalledTimes(1)
    } finally {
      await server.close()
    }
  })

  it('un ingreso en vivo responde con la hora del servidor', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const server = listen(appWith())
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/${QR_TOKEN}`, {
        method: 'POST',
        headers,
        body: '{}',
      })
      expect(response.status).toBe(200)
      expect(typeof (await response.json()).serverNow).toBe('string')
    } finally {
      await server.close()
    }
  })
})

describe('código de puerta', () => {
  const otherEventTicket = () => ({
    findQrTokenByGateCode: vi.fn(async () => QR_TOKEN),
    verify: vi.fn(async () => ({
      ticket: { id: 'ticket-9', event_id: OTHER_EVENT_ID, status: 'pagada' },
      event: { slug: 'torneo-b' },
    })),
  })

  it('una entrada de otro evento responde como inexistente y suma al freno', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const checkIn = vi.fn()
    const server = listen(appWith({ ...otherEventTicket(), checkIn }))
    try {
      const requests = [
        ['door-code', { code: 'K4M-7QP' }],
        ['checkin/preview', { code: 'K4M-7QP' }],
        ['checkin/K4M-7QP', {}],
      ]
      for (const [path, body] of requests) {
        const response = await fetch(`${server.url}/api/tickets/${path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        })
        expect(response.status, path).toBe(404)
        expect(await response.text(), path).not.toContain(QR_TOKEN)
      }
      // Ninguno cuenta como acierto: un acierto reiniciaría el contador.
      expect(record.mock.calls).toEqual([
        ['puerta-1', false],
        ['puerta-1', false],
        ['puerta-1', false],
      ])
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('para un organizador, el código de otro evento también es 404 y suma al freno', async () => {
    readSessionFromRequest.mockResolvedValue({
      user: {
        id: 'organizador-1',
        email: 'organizador@plu.test',
        permissions: ['admin.checkin.execute'],
        eventScoped: true,
        eventAccess: [{ eventId: EVENT_ID, eventSlug: 'torneo-a' }],
      },
    })
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const server = listen(appWith(otherEventTicket()))
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/preview`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: 'K4M-7QP' }),
      })
      expect(response.status).toBe(404)
      expect(record).toHaveBeenCalledWith('organizador-1', false)
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('el código dictado en la URL del ingreso respeta el freno de intentos', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ id: 'puerta-trabada' }))
    const check = vi.spyOn(doorCodeAttempts, 'check').mockReturnValue({ ok: false, retryAt: 0 })
    const findQrTokenByGateCode = vi.fn(async () => QR_TOKEN)
    const server = listen(appWith({ findQrTokenByGateCode }))
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/K4M-7QP`, {
        method: 'POST',
        headers,
        body: '{}',
      })
      expect(response.status).toBe(429)
      expect(findQrTokenByGateCode).not.toHaveBeenCalled()
    } finally {
      check.mockRestore()
      await server.close()
    }
  })

  it('en el puesto, un código dictado cuenta en el cupo de códigos igual que el tipeado', async () => {
    // Antes el cupo decidía con normalizeGateCode: "ka cuatro eme siete cu pe"
    // resolvía a K4M-7QP sin gastar el cupo de 90 por minuto.
    readSessionFromRequest.mockResolvedValue(
      doorSession({ id: 'puerta-dictado', role: 'seguridad_plu_arg', securityZone: null }),
    )
    const findQrTokenByGateCode = vi.fn(async () => QR_TOKEN)
    const supabase = supabaseDouble(null, {
      id: EVENT_ID,
      slug: 'torneo-a',
      ends_at: '2000-01-01T12:00:00Z',
      event_days: [{ date: '2099-12-06' }],
    })
    const server = listen(appWith({ findQrTokenByGateCode }, { supabase }))
    const attempts = vi.spyOn(doorCodeAttempts, 'check').mockReturnValue({ ok: true })
    try {
      const statuses = []
      for (let index = 0; index < 91; index += 1) {
        const response = await fetch(`${server.url}/api/tickets/checkin/station`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ eventSlug: 'torneo-a', code: 'ka cuatro eme siete cu pe', mode: 'preview' }),
        })
        statuses.push(response.status)
      }
      expect(statuses.slice(0, 90).every((status) => status !== 429)).toBe(true)
      expect(statuses[0]).toBe(200)
      expect(statuses[90]).toBe(429)
    } finally {
      attempts.mockRestore()
      await server.close()
    }
  })

  it('un código del evento del puesto cuenta como acierto e ingresa', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ id: 'puerta-ok' }))
    const record = vi.spyOn(doorCodeAttempts, 'record')
    const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } }))
    const server = listen(appWith({ findQrTokenByGateCode: vi.fn(async () => QR_TOKEN), checkIn }))
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/K4M-7QP`, {
        method: 'POST',
        headers,
        body: '{}',
      })
      expect(response.status).toBe(200)
      expect(record).toHaveBeenCalledWith('puerta-ok', true)
      expect(checkIn.mock.calls[0][0]).toBe(QR_TOKEN)
    } finally {
      record.mockRestore()
      await server.close()
    }
  })
})

describe('credencial para la puerta', () => {
  it('sin inscripción en el evento del puesto no entrega documento ni nacimiento', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const staffCredential = vi.fn(async () => ({
      athlete: { id: 'a1', full_name: 'Juan', document_id: '28999111', birth_date: '1990-01-01' },
      membership: null,
      registration: null,
      registrations: [],
    }))
    const server = listen(
      createApp({
        prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
        supabaseAdmin: supabaseDouble(),
        ticketRepository: {},
        athleteRepository: { staffCredential },
        env: { ...process.env, NODE_ENV: 'test' },
      }),
    )
    try {
      const response = await fetch(
        `${server.url}/api/tickets/credentials/PLU-ARG-2026-00000865?eventSlug=torneo-a`,
        { headers },
      )
      expect(response.status).toBe(200)
      const text = await response.text()
      expect(text).not.toContain('28999111')
      expect(text).not.toContain('1990-01-01')
    } finally {
      await server.close()
    }
  })

  function credentialApp(staffCredential) {
    return createApp({
      prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
      supabaseAdmin: supabaseDouble(),
      ticketRepository: {},
      athleteRepository: { staffCredential },
      env: { ...process.env, NODE_ENV: 'test' },
    })
  }

  it('un número de socio sin inscripción en el evento suma al freno; el token no', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ id: 'puerta-socios' }))
    const record = vi.spyOn(memberCodeAttempts, 'record')
    const staffCredential = vi.fn(async (code) => {
      if (code === '26 999') throw new HttpError(404, 'No se pudo leer la credencial.')
      return {
        athlete: { id: 'a1', full_name: 'Atleta Prueba' },
        membership: null,
        registration: code === '26 865' ? { id: REGISTRATION_ID, event_slug: 'torneo-a' } : null,
        registrations: [],
      }
    })
    const server = listen(credentialApp(staffCredential))
    try {
      const read = (code) =>
        fetch(`${server.url}/api/tickets/credentials/${encodeURIComponent(code)}?eventSlug=torneo-a`, {
          headers,
        })
      expect((await read('26 865')).status).toBe(200)
      expect((await read('26 866')).status).toBe(200)
      expect((await read('26 999')).status).toBe(404)
      expect((await read(ATHLETE_TOKEN)).status).toBe(200)
      expect(record.mock.calls).toEqual([
        ['puerta-socios', true],
        ['puerta-socios', false],
        ['puerta-socios', false],
        // El token del QR no es enumerable: no lleva cuenta.
        ['', false],
      ])
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('sin evento, un número de socio que existe no cuenta como fallo', async () => {
    readSessionFromRequest.mockResolvedValue({
      user: { id: 'admin-global', email: 'admin@plu.test', permissions: ['admin.checkin.execute'] },
    })
    const record = vi.spyOn(memberCodeAttempts, 'record')
    const staffCredential = vi.fn(async () => ({
      athlete: { id: 'a1', full_name: 'Atleta Prueba' },
      membership: null,
      registration: null,
      registrations: [],
    }))
    const server = listen(credentialApp(staffCredential))
    try {
      const response = await fetch(`${server.url}/api/tickets/credentials/${encodeURIComponent('26 865')}`, {
        headers,
      })
      expect(response.status).toBe(200)
      expect(record).toHaveBeenCalledWith('admin-global', true)
    } finally {
      record.mockRestore()
      await server.close()
    }
  })

  it('trabado, no consulta la credencial ni la foto por número de socio', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession({ id: 'puerta-trabada-socios' }))
    const check = vi.spyOn(memberCodeAttempts, 'check').mockReturnValue({ ok: false, retryAt: 0 })
    const staffCredential = vi.fn()
    const server = listen(credentialApp(staffCredential))
    try {
      for (const path of ['credentials/26%20865', 'credentials/26%20865/portrait']) {
        const response = await fetch(`${server.url}/api/tickets/${path}?eventSlug=torneo-a`, { headers })
        expect(response.status, path).toBe(429)
      }
      expect(staffCredential).not.toHaveBeenCalled()
    } finally {
      check.mockRestore()
      await server.close()
    }
  })
})

describe('12/12: el ENTRENADOR entra por la general con su Espectador', () => {
  const openEvent = {
    id: EVENT_ID,
    slug: 'torneo-a',
    ends_at: '2000-01-01T12:00:00Z',
    event_days: [{ date: '2099-12-06' }, { date: '2099-12-05' }],
  }
  const bundleTickets = [
    { id: 'coach', bundle_id: 'b-1', ticket_type_id: 'tt', credential_label: 'ENTRENADOR', credential_scopes: ['athletes_coaches'], is_primary_credential: false },
    { id: 'spec', bundle_id: 'b-1', ticket_type_id: 'tt', credential_label: 'Espectador', credential_scopes: ['gate_tickets'], is_primary_credential: true },
  ]

  /** El doble de siempre, más la tabla tickets para buscar la hermana del juego. */
  function withTickets(base, tickets) {
    return {
      from: (table) => {
        if (table !== 'tickets') return base.from(table)
        let result = tickets
        const query = {
          select: () => query,
          eq: (column, value) => ((result = result.filter((row) => row[column] === value)), query),
          limit: async () => ({ data: result, error: null }),
        }
        return query
      },
    }
  }

  function gateSession() {
    return doorSession({
      role: 'seguridad_plu_arg',
      securityZone: { name: 'Puerta principal', scope: 'gate_tickets' },
    })
  }

  function scan(server, extra = {}) {
    return fetch(`${server.url}/api/tickets/checkin/station`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ eventSlug: 'torneo-a', code: QR_TOKEN, ...extra }),
    })
  }

  const holder = { attendee_name: 'Persona Ficticia', credential_label: 'ENTRENADOR', credential_scopes: ['athletes_coaches'] }
  const located = { id: 'coach', event_id: EVENT_ID, status: 'pagada', holder }

  it('preview: abre la ficha y avisa que entra con su credencial Espectador', async () => {
    readSessionFromRequest.mockResolvedValue(gateSession())
    const checkIn = vi.fn()
    const server = listen(appWith(
      { locateTicketForCheckIn: vi.fn(async () => located), checkIn },
      { supabase: withTickets(supabaseDouble(null, openEvent), bundleTickets) },
    ))
    try {
      const body = await (await scan(server, { mode: 'preview' })).json()
      expect(body.outcome).toBe('identified')
      expect(body.admitVia).toEqual({ credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  /** check_ins que sí filtra por ticket_id: el ingreso del juego quedó en el Espectador. */
  function withSpecCheckIn(base) {
    return {
      from: (table) => {
        if (table !== 'check_ins') return base.from(table)
        let rows = [{ ticket_id: 'spec', scanned_at: '2026-12-12T10:00:00Z', gate: 'Puerta principal', scanned_by_label: 'puerta-1:puerta-1@plu.test' }]
        const query = {
          select: () => query,
          eq: (column, value) => ((rows = rows.filter((row) => !(column in row) || row[column] === value)), query),
          in: () => query,
          like: () => query,
          not: () => query,
          order: () => query,
          limit: async () => ({ data: rows, error: null }),
        }
        return query
      },
    }
  }

  it('respuesta perdida: el PLU06 del ENTRENADOR cuenta el ingreso de su Espectador', async () => {
    readSessionFromRequest.mockResolvedValue(gateSession())
    const checkIn = vi.fn(async () => {
      throw new HttpError(409, 'Esta entrada ya fue utilizada.', { code: 'PLU06' })
    })
    const server = listen(appWith(
      { locateTicketForCheckIn: vi.fn(async () => located), checkIn },
      { supabase: withTickets(withSpecCheckIn(supabaseDouble(null, openEvent)), bundleTickets) },
    ))
    try {
      const body = await (await scan(server)).json()
      expect(body.outcome).toBe('already_used')
      expect(body.previous).toMatchObject({ at: '2026-12-12T10:00:00Z', byCurrentAccount: true })
    } finally {
      await server.close()
    }
  })

  it('confirmado: la base lo deja entrar con la hermana y la respuesta lo dice', async () => {
    readSessionFromRequest.mockResolvedValue(gateSession())
    const checkIn = vi.fn(async (token) => ({
      ticket: { qr_token: token },
      checkIn: { id: 'in-1' },
      admittedVia: 'bundle_sibling',
      admittedTicketId: 'spec',
      admittedCredentialLabel: 'Espectador',
    }))
    const server = listen(appWith(
      { locateTicketForCheckIn: vi.fn(async () => located), checkIn },
      { supabase: withTickets(supabaseDouble(null, openEvent), bundleTickets) },
    ))
    try {
      const body = await (await scan(server)).json()
      expect(body.outcome).toBe('checked_in')
      expect(body.admitVia).toEqual({ credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' })
      expect(checkIn).toHaveBeenCalledWith(QR_TOKEN, expect.anything(), expect.anything(), 'gate_tickets')
      // El teléfono anota al Espectador (no al ENTRENADOR) por si se corta la señal.
      expect(body.admitted).toEqual({ ticketId: 'spec' })
    } finally {
      await server.close()
    }
  })
})
