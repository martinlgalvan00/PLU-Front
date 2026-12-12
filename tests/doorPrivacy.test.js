import { describe, expect, it } from 'vitest'
import {
  doorDocumentLast4,
  doorPrivacySalt,
  hashDoorDocument,
  hashDoorToken,
  normalizeDoorDocument,
} from '../shared/doorPrivacy.js'
import {
  assertOfflineScanSameDay,
  describeExistingCheckIn,
  limitCredentialIdentity,
  protectCheckinAllowlist,
  stationCheckinAllowlist,
} from '../server/lib/doorPrivacy.js'
import { loggablePath } from '../server/middleware/requestContext.js'

const TOKEN = '6F1C2B8A-3D4E-4F5A-8B9C-0D1E2F3A4B5C'
const MEMBERSHIP_QR = '11111111-2222-4333-8444-555555555555'

const RAW_ALLOWLIST = {
  tickets: [
    {
      qrToken: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      gateCode: 'K4M-7QP',
      ticketCode: 'TK-1',
      attendeeName: 'Ana Pérez',
      attendeeDni: '30.123.456',
      status: 'pagada',
    },
  ],
  registrations: [
    {
      credentialToken: TOKEN,
      qrToken: MEMBERSHIP_QR,
      memberCode: 'PLU-ARG-2026-00000865',
      registrationId: 'reg-1',
      athleteName: 'Juan Gómez',
      athleteDocument: '28999111',
      status: 'confirmada',
    },
  ],
}

describe('huellas de la lista offline', () => {
  it('el servidor y el navegador calculan la misma huella', async () => {
    const salt = doorPrivacySalt('Pitbull-Classic-2026')
    const protectedList = protectCheckinAllowlist(RAW_ALLOWLIST, 'pitbull-classic-2026')

    // WebCrypto (lo que corre en el puesto) contra node:crypto (servidor).
    // El token escaneado puede llegar en mayúscula o con espacios.
    expect(await hashDoorToken(salt, ` ${TOKEN.toLowerCase()} `)).toBe(
      protectedList.registrations[0].credentialHash,
    )
    expect(await hashDoorToken(salt, MEMBERSHIP_QR)).toBe(protectedList.registrations[0].qrHash)
    expect(await hashDoorDocument(salt, '28.999.111')).toBe(
      protectedList.registrations[0].documentHash,
    )
    expect(await hashDoorDocument(salt, '30123456')).toBe(
      protectedList.tickets[0].attendeeDocumentHash,
    )
  })

  it('no manda tokens de atleta ni documentos en claro', () => {
    const protectedList = protectCheckinAllowlist(RAW_ALLOWLIST, 'pitbull-classic-2026')
    const serialized = JSON.stringify(protectedList)

    expect(serialized).not.toContain(TOKEN)
    expect(serialized).not.toContain(MEMBERSHIP_QR)
    // v2: tampoco el QR de la entrada ni su código dictado.
    expect(serialized).not.toContain(RAW_ALLOWLIST.tickets[0].qrToken)
    expect(serialized).not.toContain('K4M-7QP')
    expect(protectedList.tickets[0]).not.toHaveProperty('qrToken')
    expect(protectedList.tickets[0]).not.toHaveProperty('gateCode')
    expect(serialized).not.toContain('28999111')
    expect(serialized).not.toContain('30.123.456')
    expect(protectedList.registrations[0]).not.toHaveProperty('credentialToken')
    expect(protectedList.registrations[0]).not.toHaveProperty('athleteDocument')
    expect(protectedList.tickets[0]).not.toHaveProperty('attendeeDni')
    expect(protectedList.registrations[0].documentLast4).toBe('9111')
    expect(protectedList.tickets[0].attendeeDocumentLast4).toBe('3456')
    expect(protectedList.privacy).toEqual({ version: 2, salt: doorPrivacySalt('pitbull-classic-2026') })
  })

  it('conserva lo que la cola offline necesita para sincronizar', async () => {
    const protectedList = protectCheckinAllowlist(
      { ...RAW_ALLOWLIST, tickets: [{ ...RAW_ALLOWLIST.tickets[0], ticketId: 'tkt-1' }] },
      'pitbull-classic-2026',
    )
    // La entrada se reconoce por la huella del QR y se sincroniza por id.
    expect(protectedList.tickets[0]).toMatchObject({
      ticketId: 'tkt-1',
      ticketCode: 'TK-1',
      qrHash: await hashDoorToken(
        doorPrivacySalt('pitbull-classic-2026'),
        RAW_ALLOWLIST.tickets[0].qrToken.toUpperCase(),
      ),
    })
    expect(protectedList.registrations[0]).toMatchObject({
      registrationId: 'reg-1',
      memberCode: 'PLU-ARG-2026-00000865',
    })
  })

  it('la huella de un evento no sirve en otro', () => {
    const one = protectCheckinAllowlist(RAW_ALLOWLIST, 'torneo-a')
    const other = protectCheckinAllowlist(RAW_ALLOWLIST, 'torneo-b')
    expect(one.registrations[0].credentialHash).not.toBe(other.registrations[0].credentialHash)
  })

  it('sin token ni documento la huella es null', () => {
    const protectedList = protectCheckinAllowlist(
      { tickets: [{ qrToken: 'x', attendeeDni: null }], registrations: [{ credentialToken: '' }] },
      'torneo',
    )
    expect(protectedList.tickets[0].attendeeDocumentHash).toBeNull()
    expect(protectedList.tickets[0].attendeeDocumentLast4).toBeNull()
    expect(protectedList.registrations[0].credentialHash).toBeNull()
  })

  it('normaliza pasaportes y DNI con puntos', () => {
    expect(normalizeDoorDocument(' ab-123.456 ')).toBe('AB123456')
    expect(doorDocumentLast4('12.345.678')).toBe('5678')
  })
})

describe('identidad en la consulta de la puerta', () => {
  const credential = {
    athlete: { id: 'a1', full_name: 'Juan', document_id: '28999111', birth_date: '1990-01-01', photo_path: 'p' },
    membership: { status: 'activa' },
  }

  it('sin inscripción en el evento del puesto no entrega documento, nacimiento ni foto', () => {
    const limited = limitCredentialIdentity({ ...credential, registration: null })
    expect(limited.athlete).toEqual({ id: 'a1', full_name: 'Juan' })
    expect(limited.membership).toEqual({ status: 'activa' })
  })

  it('con inscripción en el evento los deja para cotejar', () => {
    const scoped = { ...credential, registration: { id: 'r1' } }
    expect(limitCredentialIdentity(scoped)).toBe(scoped)
  })
})

describe('ingreso offline de otra jornada', () => {
  const now = new Date('2026-12-05T15:00:00Z') // 12:00 en Argentina

  it('rechaza con PLU17 un escaneo de ayer (hora argentina)', () => {
    expect(() => assertOfflineScanSameDay('2026-12-04T23:00:00Z', now)).toThrow(
      expect.objectContaining({ status: 409, details: { code: 'PLU17' } }),
    )
  })

  it('acepta un escaneo de hoy aunque en UTC sea otro día', () => {
    // 02:30 UTC del 5 = 23:30 del 4 en Argentina → otra jornada.
    expect(() => assertOfflineScanSameDay('2026-12-05T02:30:00Z', now)).toThrow()
    // 03:30 UTC del 5 = 00:30 del 5 en Argentina → misma jornada.
    expect(() => assertOfflineScanSameDay('2026-12-05T03:30:00Z', now)).not.toThrow()
  })

  it('ignora valores ausentes o inválidos (escaneo en vivo)', () => {
    expect(() => assertOfflineScanSameDay(undefined, now)).not.toThrow()
    expect(() => assertOfflineScanSameDay('no es fecha', now)).not.toThrow()
    expect(() => assertOfflineScanSameDay(12345, now)).not.toThrow()
  })
})

describe('detalle del conflicto PLU06', () => {
  function fakeClient(rows, calls = []) {
    const query = {
      select: () => query,
      eq: (...args) => (calls.push(['eq', ...args]), query),
      like: (...args) => (calls.push(['like', ...args]), query),
      not: (...args) => (calls.push(['not', ...args]), query),
      order: () => query,
      limit: async () => ({ data: rows, error: null }),
    }
    return { from: () => query }
  }

  it('reconoce el ingreso de esta misma cuenta', async () => {
    const client = fakeClient([
      { scanned_at: '2026-12-05T14:00:00Z', gate: 'Puerta 1', scanned_by_label: 'user-1:guardia@plu.ar' },
    ])
    await expect(
      describeExistingCheckIn(client, { ticketId: 't1', userId: 'user-1' }),
    ).resolves.toEqual({ at: '2026-12-05T14:00:00Z', gate: 'Puerta 1', byCurrentAccount: true })
  })

  // t5-5: la misma cuenta abierta en dos teléfonos. El rastro de escaneos dice
  // qué teléfono hizo el ingreso: el de otro no es "mi respuesta perdida".
  function clientWithTrail(checkInRows, scanRows) {
    const build = (rows) => {
      const query = {
        select: () => query,
        eq: () => query,
        like: () => query,
        not: () => query,
        order: () => query,
        limit: async () => ({ data: rows, error: null }),
      }
      return query
    }
    return { from: (table) => build(table === 'checkin_scan_events' ? scanRows : checkInRows) }
  }
  const OWN = [{ scanned_at: '2026-12-05T14:00:00Z', gate: 'Puerta 1', scanned_by_label: 'user-1:guardia@plu.ar' }]

  it('misma cuenta, otro teléfono (cola sin señal): no es propio de este', async () => {
    const client = clientWithTrail(OWN, [{ device_id: 'station:B', metadata: {} }])
    const result = await describeExistingCheckIn(client, { ticketId: 't1', userId: 'user-1', deviceId: 'station:A' })
    expect(result).toMatchObject({ byCurrentAccount: true, byThisDevice: false })
  })

  it('misma cuenta, otro teléfono (ingreso en vivo): no es propio de este', async () => {
    const client = clientWithTrail(OWN, [{ device_id: null, metadata: { stationDevice: 'station:B' } }])
    const result = await describeExistingCheckIn(client, { ticketId: 't1', userId: 'user-1', deviceId: 'station:A' })
    expect(result.byThisDevice).toBe(false)
  })

  it('este mismo teléfono: sigue siendo propio', async () => {
    const client = clientWithTrail(OWN, [{ device_id: null, metadata: { stationDevice: 'station:A' } }])
    const result = await describeExistingCheckIn(client, { ticketId: 't1', userId: 'user-1', deviceId: 'station:A' })
    expect(result).toMatchObject({ byCurrentAccount: true, byThisDevice: true })
  })

  it('12/12: entró con la hermana del juego; el rastro quedó con el QR escaneado y sigue siendo propio', async () => {
    const seen = []
    const build = (table, rows) => {
      const filters = []
      const query = {
        select: () => query,
        eq: (column, value) => (filters.push([column, [value]]), query),
        in: (column, values) => (filters.push([column, values]), query),
        like: () => query,
        not: () => query,
        order: () => query,
        limit: async () => {
          seen.push([table, filters])
          return { data: rows.filter((row) => filters.every(([c, v]) => !(c in row) || v.includes(row[c]))), error: null }
        },
      }
      return query
    }
    const client = {
      from: (table) =>
        table === 'checkin_scan_events'
          ? build(table, [{ ticket_id: 'coach', outcome: 'checked_in', device_id: null, metadata: { stationDevice: 'station:A' } }])
          : build(table, [{ ticket_id: 'spec', ...OWN[0] }]),
    }
    const result = await describeExistingCheckIn(client, {
      ticketId: 'spec',
      scanTicketId: 'coach',
      userId: 'user-1',
      deviceId: 'station:A',
    })
    expect(result).toMatchObject({ at: '2026-12-05T14:00:00Z', byCurrentAccount: true, byThisDevice: true })
  })

  it('sin rastro del dispositivo no se afirma nada (queda como antes)', async () => {
    const client = clientWithTrail(OWN, [{ device_id: null, metadata: {} }])
    const result = await describeExistingCheckIn(client, { ticketId: 't1', userId: 'user-1', deviceId: 'station:A' })
    expect(result).toEqual({ at: '2026-12-05T14:00:00Z', gate: 'Puerta 1', byCurrentAccount: true })
  })

  it('un ingreso de otra cuenta no es propio aunque el id empiece igual', async () => {
    const client = fakeClient([{ scanned_at: 'x', gate: null, scanned_by_label: 'user-10:otro@plu.ar' }])
    const result = await describeExistingCheckIn(client, { ticketId: 't1', userId: 'user-1' })
    expect(result.byCurrentAccount).toBe(false)
  })

  it('separa la puerta de la entrada en calor en las inscripciones', async () => {
    const calls = []
    await describeExistingCheckIn(fakeClient([], calls), { registrationId: 'r1', warmup: true })
    expect(calls).toContainEqual(['like', 'access_window_key', 'warmup:%'])
    const door = []
    await describeExistingCheckIn(fakeClient([], door), { registrationId: 'r1' })
    expect(door).toContainEqual(['not', 'access_window_key', 'like', 'warmup:%'])
  })

  it('si la lectura falla devuelve null y el conflicto sale igual', async () => {
    const broken = { from: () => { throw new Error('caída') } }
    await expect(describeExistingCheckIn(broken, { ticketId: 't1' })).resolves.toBeNull()
    await expect(describeExistingCheckIn(null, { ticketId: 't1' })).resolves.toBeNull()
  })
})

describe('tokens fuera de los logs', () => {
  it('enmascara credenciales y QRs de entradas en el path', () => {
    expect(loggablePath(`/api/tickets/credentials/${TOKEN}`)).toBe('/api/tickets/credentials/:token')
    expect(loggablePath('/api/tickets/credentials/PLU-ARG-2026-00000865')).toBe(
      '/api/tickets/credentials/:token',
    )
    expect(loggablePath(`/api/tickets/checkin/${TOKEN}`)).toBe('/api/tickets/checkin/:token')
    expect(loggablePath(`/api/tickets/checkin/${TOKEN}/addons/9/redeem`)).toBe(
      '/api/tickets/checkin/:token/addons/9/redeem',
    )
    expect(loggablePath(`/api/tickets/verify/${TOKEN}`)).toBe('/api/tickets/verify/:token')
  })

  it('deja intactas las rutas sin token', () => {
    expect(loggablePath('/api/tickets/checkin/preview')).toBe('/api/tickets/checkin/preview')
    expect(loggablePath('/api/tickets/checkin/scan-report/pitbull')).toBe(
      '/api/tickets/checkin/scan-report/pitbull',
    )
    expect(loggablePath('/api/payments/orders/123')).toBe('/api/payments/orders/123')
  })
})

describe('stationSyncBody: lo que vuelve al puesto al sincronizar su cola', () => {
  const row = {
    id: 'ci-1',
    scanned_at: '2026-12-12T13:00:00.000Z',
    gate: 'Puerta 1',
    access_window_key: 'event_day:2026-12-12',
    ticket_id: 'tkt-1',
    scanned_by: 'guardia@plu.test',
  }

  it('devuelve la fila del ingreso y nada de la entrada ni de la persona', async () => {
    const { stationSyncBody } = await import('../server/lib/doorPrivacy.js')
    const body = stationSyncBody({
      ticket: { id: 'tkt-1', qr_token: 'secreto', gate_code: 'K4M-7QP', attendee_dni: '30111222', buyer_email: 'a@b.c' },
      checkIn: row,
    })
    expect(body).toEqual({
      checkIn: {
        id: 'ci-1',
        scanned_at: '2026-12-12T13:00:00.000Z',
        gate: 'Puerta 1',
        access_window_key: 'event_day:2026-12-12',
      },
    })
    expect(JSON.stringify(body)).not.toMatch(/secreto|K4M-7QP|30111222|a@b\.c|guardia/)
  })

  it('tampoco devuelve la inscripción del atleta', async () => {
    const { stationSyncBody } = await import('../server/lib/doorPrivacy.js')
    const body = stationSyncBody({ registration: { id: 'reg-1', athlete_id: 'ath-1', credential_token: 'tok' }, checkIn: row })
    expect(Object.keys(body)).toEqual(['checkIn'])
  })

  it('conserva el veredicto del motor, que es lo que la cola necesita en un replay', async () => {
    const { stationSyncBody } = await import('../server/lib/doorPrivacy.js')
    const accreditation = { outcome: 'accepted', replayed: true, checkIn: { id: 'ci-1' } }
    expect(stationSyncBody({ ticket: { qr_token: 'secreto' }, checkIn: null, accreditation })).toEqual({
      checkIn: null,
      accreditation,
    })
  })

  it('sin resultado no inventa una fila', async () => {
    const { stationSyncBody } = await import('../server/lib/doorPrivacy.js')
    expect(stationSyncBody(null)).toEqual({ checkIn: null })
    expect(stationSyncBody({ checkIn: { gate: 'x' } })).toEqual({ checkIn: null })
  })
})

describe('lista del puesto de Seguridad', () => {
  it('no lleva documentos ni números de socio, pero sí lo que valida sin señal', () => {
    const protectedList = protectCheckinAllowlist(RAW_ALLOWLIST, 'pitbull-classic-2026')
    const station = stationCheckinAllowlist(protectedList)
    const serialized = JSON.stringify(station)

    expect(serialized).not.toContain('PLU-ARG-2026-00000865')
    expect(serialized).not.toContain(protectedList.registrations[0].documentHash)
    expect(serialized).not.toContain(protectedList.tickets[0].attendeeDocumentHash)
    for (const row of station.tickets) {
      expect(row).not.toHaveProperty('attendeeDocumentHash')
      expect(row).not.toHaveProperty('attendeeDocumentLast4')
    }
    for (const row of station.registrations) {
      expect(row).not.toHaveProperty('documentHash')
      expect(row).not.toHaveProperty('documentLast4')
      expect(row).not.toHaveProperty('memberCode')
    }
    // Lo que el puesto usa: huellas del QR, nombre, tipo y la sal.
    expect(station.tickets[0].qrHash).toBe(protectedList.tickets[0].qrHash)
    expect(station.tickets[0].attendeeName).toBe(protectedList.tickets[0].attendeeName)
    expect(station.registrations[0].credentialHash).toBe(protectedList.registrations[0].credentialHash)
    expect(station.privacy).toEqual(protectedList.privacy)
  })
})
