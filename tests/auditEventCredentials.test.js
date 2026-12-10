import { describe, expect, it, vi } from 'vitest'
import { ReadOnlyViolation, readOnlySupabase } from '../scripts/audit/readOnlySupabase.js'
import {
  SEVERITY,
  auditEventCredentials,
  ticketJudgeInstants,
  eventDayInstants,
} from '../scripts/audit/eventCredentialsAudit.js'

const EVENT_ID = 'e0000000-0000-4000-8000-000000000001'
const T1 = {
  id: 't1000000-0000-4000-8000-000000000001',
  qr: 'a1000000-0000-4000-8000-000000000001',
  gate: 'ABC-DEF',
  dni: '30111222',
}
const A1 = {
  id: 'a0000000-0000-4000-8000-000000000001',
  reg: 'r0000000-0000-4000-8000-000000000001',
  token: 'c1000000-0000-4000-8000-000000000001',
  gate: 'HJK-MNP',
  dni: '28999888',
}

function baseSnapshot(overrides = {}) {
  return {
    event: {
      id: EVENT_ID,
      slug: 'pitbull',
      title: 'Pitbull',
      ends_at: '2026-12-14T02:00:00Z',
      ticket_reveal_lead_minutes: 1440,
    },
    days: ['2026-12-12', '2026-12-13'],
    allowlist: {
      tickets: [
        {
          ticketId: T1.id,
          qrToken: T1.qr,
          ticketCode: 'TCK-0001',
          gateCode: T1.gate,
          attendeeName: 'Persona Prueba',
          attendeeDni: T1.dni,
          status: 'pagada',
          validityMode: 'event_days',
          validFrom: '2026-12-12T03:00:00Z',
          validUntil: '2026-12-14T03:00:00Z',
          checkedInAt: null,
        },
      ],
      registrations: [
        {
          registrationId: A1.reg,
          credentialToken: A1.token,
          status: 'confirmada',
          checkedInAt: null,
          warmup: { competesDay: '2026-12-12' },
        },
      ],
    },
    tickets: [
      {
        id: T1.id,
        event_id: EVENT_ID,
        order_id: 'o1',
        ticket_code: 'TCK-0001',
        qr_token: T1.qr,
        gate_code: T1.gate,
        attendee_dni: T1.dni,
        status: 'pagada',
        created_at: '2026-11-01T12:00:00Z',
        credential_generation: 0,
      },
    ],
    orders: [
      {
        id: 'o1',
        reference: 'TORD-0001',
        status: 'aprobada',
        buyer_email: 'comprador@example.com',
      },
    ],
    mails: [{ entity_id: 'o1', status: 'sent', created_at: '2026-11-01T12:01:00Z' }],
    registrations: [{ id: A1.reg, athlete_id: A1.id, status: 'confirmada' }],
    athletes: [
      {
        id: A1.id,
        document_id: A1.dni,
        email: 'atleta@example.com',
        status: 'afiliado_activo',
        credential_token: A1.token,
      },
    ],
    athleteCodes: [{ athlete_id: A1.id, gate_code: A1.gate }],
    doorWindow: null,
    ...overrides,
  }
}

/** Repositorios falsos que responden como la base cuando todo está bien. */
function healthyRepos(snapshot) {
  const ticketRepo = {
    locateTicketForCheckIn: vi.fn(async (qr) => {
      const ticket = snapshot.tickets.find((row) => row.qr_token === qr)
      return ticket ? { id: ticket.id, event_id: ticket.event_id } : null
    }),
    findQrTokenByGateCode: vi.fn(
      async (gate) => snapshot.tickets.find((row) => row.gate_code === gate)?.qr_token ?? null,
    ),
    lookupCheckinCredentials: vi.fn(async (_eventId, { dni }) => [
      ...snapshot.tickets
        .filter((row) => row.attendee_dni === dni)
        .map((row) => ({ kind: 'ticket', code: row.qr_token })),
      ...snapshot.athletes
        .filter((row) => row.document_id === dni)
        .map((row) => ({ kind: 'registration', code: row.credential_token })),
    ]),
  }
  const athleteRepo = {
    staffCredential: vi.fn(async (token) => {
      const athlete = snapshot.athletes.find((row) => row.credential_token === token)
      const registration = snapshot.registrations.find((row) => row.athlete_id === athlete?.id)
      if (!registration) throw Object.assign(new Error('no'), { status: 404 })
      return { registration: { id: registration.id } }
    }),
    findCredentialTokenByGateCode: vi.fn(async (gate) => {
      const row = snapshot.athleteCodes.find((code) => code.gate_code === gate)
      return (
        snapshot.athletes.find((athlete) => athlete.id === row?.athlete_id)?.credential_token ??
        null
      )
    }),
  }
  return { ticketRepo, athleteRepo }
}

function signingFor(snapshot) {
  return {
    issue: (ticket) => `PT1:${ticket.id}`,
    resolver: {
      resolve: async (text) => ({
        qrToken: snapshot.tickets.find((row) => `PT1:${row.id}` === text)?.qr_token,
      }),
    },
  }
}

async function run(snapshot, patch = {}) {
  const repos = healthyRepos(snapshot)
  return auditEventCredentials({
    snapshot,
    ticketRepo: { ...repos.ticketRepo, ...patch.ticketRepo },
    athleteRepo: { ...repos.athleteRepo, ...patch.athleteRepo },
    signing: patch.signing === undefined ? signingFor(snapshot) : patch.signing,
  })
}

const checks = (report) => report.findings.map((finding) => finding.check).sort()

describe('auditoría de credenciales: el caso sano', () => {
  it('una entrada y un atleta que funcionan por las 4 vías no dejan hallazgos', async () => {
    const report = await run(baseSnapshot())
    expect(report.findings).toEqual([])
    expect(report.tickets).toMatchObject({
      paid: 1,
      ok: 1,
      readyByDay: { '2026-12-12': 1, '2026-12-13': 1 },
    })
    expect(report.athletes).toMatchObject({
      confirmed: 1,
      ok: 1,
      readyByDay: { '2026-12-12': 1, '2026-12-13': 1 },
    })
  })
})

describe('auditoría de credenciales: cada vía detecta su falla', () => {
  it('A. QR que resuelve a otra entrada', async () => {
    const report = await run(baseSnapshot(), {
      ticketRepo: { locateTicketForCheckIn: async () => ({ id: 'otra', event_id: EVENT_ID }) },
    })
    expect(checks(report)).toEqual(['ticket_qr_unresolved'])
    expect(report.counts[SEVERITY.BLOCKER]).toBe(1)
  })

  it('A. QR firmado que no vuelve a leerse', async () => {
    const snapshot = baseSnapshot()
    const report = await run(snapshot, {
      signing: {
        issue: () => 'PT1:x',
        resolver: {
          resolve: async () => {
            throw new Error('bad_signature')
          },
        },
      },
    })
    expect(checks(report)).toEqual(['ticket_signed_failed'])
  })

  it('B. código XXX-XXX inválido o que apunta a otra entrada', async () => {
    const bad = baseSnapshot()
    bad.tickets[0].gate_code = 'ABC-DE1'
    expect(checks(await run(bad))).toEqual(['ticket_gate_code_missing'])
    const wrong = await run(baseSnapshot(), {
      ticketRepo: { findQrTokenByGateCode: async () => 'otro-token' },
    })
    expect(checks(wrong)).toEqual(['ticket_gate_code_unresolved'])
  })

  it('C. DNI faltante o que la búsqueda del puesto no encuentra', async () => {
    const missing = baseSnapshot()
    missing.tickets[0].attendee_dni = '123'
    expect(checks(await run(missing))).toEqual(['ticket_dni_missing'])
    const lost = await run(baseSnapshot(), {
      ticketRepo: { lookupCheckinCredentials: async () => [] },
    })
    expect(checks(lost)).toEqual(['athlete_dni_unresolved', 'ticket_dni_unresolved'])
  })

  it('D. fuera de la lista sin señal, o sin vigencia resoluble', async () => {
    const outside = baseSnapshot()
    outside.allowlist.tickets = []
    expect(checks(await run(outside))).toEqual(['ticket_not_in_list'])

    const noWindow = baseSnapshot()
    noWindow.allowlist.tickets[0].validUntil = null
    expect(checks(await run(noWindow))).toEqual(['ticket_no_window'])
  })

  it('D. una entrada cuya vigencia no cubre ninguna jornada del evento', async () => {
    const snapshot = baseSnapshot()
    Object.assign(snapshot.allowlist.tickets[0], {
      validFrom: '2026-12-20T03:00:00Z',
      validUntil: '2026-12-21T03:00:00Z',
    })
    expect(checks(await run(snapshot))).toEqual(['ticket_not_valid_any_day'])
  })

  it('entrega: sin mail, mail rebotado, mail en cola', async () => {
    const noMail = baseSnapshot()
    noMail.orders[0].buyer_email = ''
    expect(checks(await run(noMail))).toEqual(['ticket_buyer_email_missing'])
    const bounced = baseSnapshot({
      mails: [{ entity_id: 'o1', status: 'failed', created_at: '2026-11-01T12:01:00Z' }],
    })
    expect(checks(await run(bounced))).toEqual(['ticket_mail_failed'])
    const queued = await run(
      baseSnapshot({
        mails: [{ entity_id: 'o1', status: 'retrying', created_at: '2026-11-01T12:01:00Z' }],
      }),
    )
    expect(checks(queued)).toEqual(['ticket_mail_pending'])
    // En cola es informativo: la entrada sigue sana.
    expect(queued.tickets.ok).toBe(1)
  })

  it('entrada sin pago acreditado: bloqueante, y no se audita como pagada', async () => {
    const snapshot = baseSnapshot()
    snapshot.tickets[0].status = 'pendiente'
    const report = await run(snapshot)
    expect(checks(report)).toEqual(['ticket_not_paid'])
    expect(report.tickets).toMatchObject({ paid: 0, notPaid: 1 })
  })
})

describe('auditoría de credenciales: atletas', () => {
  it('QR del perfil que no resuelve a su inscripción', async () => {
    const report = await run(baseSnapshot(), {
      athleteRepo: { staffCredential: async () => ({ registration: { id: 'otra' } }) },
    })
    expect(checks(report)).toEqual(['athlete_qr_unresolved'])
  })

  it('código XXX-XXX que resuelve al QR de otra persona', async () => {
    const report = await run(baseSnapshot(), {
      athleteRepo: {
        findCredentialTokenByGateCode: async () => 'c9999999-0000-4000-8000-000000000009',
      },
    })
    expect(checks(report)).toEqual(['athlete_gate_code_unresolved'])
  })

  it('DNI que la búsqueda del puesto no encuentra', async () => {
    const report = await run(baseSnapshot(), {
      ticketRepo: {
        lookupCheckinCredentials: async (_eventId, { dni }) =>
          dni === T1.dni ? [{ kind: 'ticket', code: T1.qr }] : [],
      },
    })
    expect(checks(report)).toEqual(['athlete_dni_unresolved'])

    // Encontrar "una" inscripción no alcanza: tiene que ser la credencial de él.
    const other = await run(baseSnapshot(), {
      ticketRepo: {
        lookupCheckinCredentials: async (_eventId, { dni }) =>
          dni === T1.dni
            ? [{ kind: 'ticket', code: T1.qr }]
            : [{ kind: 'registration', code: 'c9999999-0000-4000-8000-000000000009' }],
      },
    })
    expect(checks(other)).toEqual(['athlete_dni_unresolved'])
  })

  it('sin código XXX-XXX, sin token, sin DNI', async () => {
    const noCode = baseSnapshot({ athleteCodes: [] })
    expect(checks(await run(noCode))).toEqual(['athlete_gate_code_missing'])

    const noToken = baseSnapshot()
    noToken.athletes[0].credential_token = null
    expect(checks(await run(noToken))).toContain('athlete_token_missing')

    const noDni = baseSnapshot()
    noDni.athletes[0].document_id = ''
    expect(checks(await run(noDni))).toEqual(['athlete_dni_missing'])
  })

  it('inscripción sin confirmar: bloqueante; cancelada: no cuenta', async () => {
    const snapshot = baseSnapshot()
    snapshot.registrations = [
      { id: A1.reg, athlete_id: A1.id, status: 'pendiente_pago' },
      { id: 'r-cancelada', athlete_id: A1.id, status: 'cancelada' },
    ]
    const report = await run(snapshot)
    expect(checks(report)).toEqual(['athlete_not_confirmed'])
    expect(report.athletes).toMatchObject({ total: 1, confirmed: 0, notConfirmed: 1 })
  })

  it('fuera de la lista sin señal y sin jornada de competencia', async () => {
    const outside = baseSnapshot()
    outside.allowlist.registrations = []
    expect(checks(await run(outside))).toEqual(['athlete_not_in_list'])

    const noDay = baseSnapshot()
    noDay.allowlist.registrations[0].warmup = null
    expect(checks(await run(noDay))).toEqual(['athlete_no_warmup_day'])
  })
})

describe('auditoría de credenciales: globales', () => {
  it('un código XXX-XXX compartido por una entrada y un atleta', async () => {
    const snapshot = baseSnapshot({ athleteCodes: [{ athlete_id: A1.id, gate_code: T1.gate }] })
    const report = await run(snapshot)
    expect(checks(report)).toContain('gate_code_duplicate')
  })

  it('un mismo token en dos entradas', async () => {
    const snapshot = baseSnapshot()
    snapshot.tickets.push({
      ...snapshot.tickets[0],
      id: 't2',
      ticket_code: 'TCK-0002',
      gate_code: 'QRS-TUV',
    })
    expect(checks(await run(snapshot))).toContain('qr_token_duplicate')
  })

  it('la salida no lleva nombres, mails, DNI, tokens ni códigos completos', async () => {
    const snapshot = baseSnapshot({ athleteCodes: [{ athlete_id: A1.id, gate_code: T1.gate }] })
    snapshot.tickets.push({
      ...snapshot.tickets[0],
      id: 't2',
      ticket_code: 'TCK-0002',
      gate_code: 'QRS-TUV',
    })
    snapshot.orders[0].buyer_email = 'no-es-mail'
    snapshot.athletes[0].document_id = '1'
    const text = JSON.stringify(await run(snapshot))
    for (const secret of [
      'Persona Prueba',
      'comprador@',
      'atleta@',
      T1.dni,
      T1.qr,
      A1.token,
      T1.gate,
      A1.id,
      T1.id,
    ]) {
      expect(text).not.toContain(secret)
    }
  })
})

describe('auditoría de credenciales: jornadas', () => {
  it('sin jornadas cargadas, juzga los días de la vigencia de la entrada', () => {
    const instants = ticketJudgeInstants([], {
      validFrom: '2026-12-12T03:00:00Z',
      validUntil: '2026-12-14T03:00:00Z',
    })
    expect(instants.map((day) => day.date)).toEqual(['2026-12-12', '2026-12-13'])
    expect(ticketJudgeInstants([], { validFrom: null, validUntil: null })).toEqual([])
    const event = eventDayInstants(['2026-12-12'])
    expect(ticketJudgeInstants(event, {})).toBe(event)
  })
})

describe('cliente de solo lectura', () => {
  function fakeClient() {
    const builder = {
      select: vi.fn(() => builder),
      insert: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      delete: vi.fn(),
    }
    return {
      builder,
      client: { from: vi.fn(() => builder), rpc: vi.fn(async () => ({ data: 1 })) },
    }
  }

  it('bloquea insert, update, upsert y delete antes de salir', () => {
    const { builder, client } = fakeClient()
    const safe = readOnlySupabase(client)
    for (const method of ['insert', 'update', 'upsert', 'delete']) {
      expect(() => safe.from('tickets')[method]({})).toThrow(ReadOnlyViolation)
      expect(builder[method]).not.toHaveBeenCalled()
    }
    safe.from('tickets').select('id')
    expect(builder.select).toHaveBeenCalledWith('id')
  })

  it('sólo llama funciones de la lista, y siempre por GET (transacción de solo lectura)', async () => {
    const { client } = fakeClient()
    const safe = readOnlySupabase(client)
    expect(() => safe.rpc('staff_check_in_ticket', {})).toThrow(ReadOnlyViolation)
    await safe.rpc('staff_get_event_checkin_allowlist', { p_event_slug: 'x' })
    expect(client.rpc).toHaveBeenCalledWith(
      'staff_get_event_checkin_allowlist',
      { p_event_slug: 'x' },
      { get: true },
    )
  })
})
