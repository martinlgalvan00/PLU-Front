import { describe, expect, it, vi } from 'vitest'

// Un QR por entrenador (20280131): una credencial con puerta general y
// entrada en calor entra una vez por día a cada una. El ingreso al calor se
// guarda con su clave (`warmup:<jornada>`) y no cuenta como el de la puerta.

const NOW = new Date('2026-12-13T15:00:00.000Z') // 13/12, 12:00 en Argentina
vi.mock('../src/lib/doorClock.js', async (original) => ({
  ...(await original()),
  doorDate: () => NOW,
}))

const {
  credentialSharesGateAndWarmup,
  isWarmupWindowKey,
  ticketEntryIsWarmupApart,
  ticketZoneWindowKey,
} = await import('../src/lib/ticketEntryZone.js')
const { buildOfflineScanResult } = await import('../src/services/offlineScanVerdict.js')
const { stationPreviewVerdict } = await import('../server/modules/checkin/stationPreviewVerdict.js')
const { HOLDER_CREDENTIAL_STATE, holderCredentialState } = await import('../src/lib/ticketHolderState.js')
const { bundleSiblingEntered, ticketLocalWindowKey } = await import('../src/lib/offlineCheckinDb.js')

const GATE = 'gate_tickets'
const WARMUP = 'athletes_coaches'
const COACH = [GATE, WARMUP]
const TODAY = 'event_day:2026-12-13'

describe('clave del ingreso según la zona', () => {
  it('sólo el QR con puerta y calor, en el calor, usa la clave warmup:', () => {
    expect(ticketZoneWindowKey(TODAY, COACH, WARMUP)).toBe(`warmup:${TODAY}`)
    expect(ticketZoneWindowKey('once_total', COACH, WARMUP)).toBe('warmup:once_total')
    expect(ticketZoneWindowKey(TODAY, COACH, GATE)).toBe(TODAY)
    // Panel sin puesto: cuenta como la puerta general.
    expect(ticketZoneWindowKey(TODAY, COACH, null)).toBe(TODAY)
    // El ENTRENADOR de los pases de dos QRs (sólo calor) sigue como siempre.
    expect(ticketZoneWindowKey(TODAY, [WARMUP], WARMUP)).toBe(TODAY)
    expect(ticketZoneWindowKey(TODAY, [GATE], GATE)).toBe(TODAY)
    expect(ticketZoneWindowKey(TODAY, [], WARMUP)).toBe(TODAY)
    expect(ticketZoneWindowKey(null, COACH, WARMUP)).toBeNull()
  })

  it('reconoce la credencial compartida y la clave del calor', () => {
    expect(credentialSharesGateAndWarmup(COACH)).toBe(true)
    expect(credentialSharesGateAndWarmup([WARMUP])).toBe(false)
    expect(credentialSharesGateAndWarmup(null)).toBe(false)
    expect(ticketEntryIsWarmupApart(COACH, WARMUP)).toBe(true)
    expect(ticketEntryIsWarmupApart(COACH, GATE)).toBe(false)
    expect(isWarmupWindowKey(`warmup:${TODAY}`)).toBe(true)
    expect(isWarmupWindowKey(TODAY)).toBe(false)
  })

  it('la cola sin señal separa la puerta del calor del mismo QR', () => {
    const perDay = { accessUsageMode: 'once_per_event_day', accessWindowKey: TODAY, credentialScopes: COACH }
    expect(ticketLocalWindowKey(perDay, NOW)).toBe(TODAY)
    expect(ticketLocalWindowKey(perDay, NOW, GATE)).toBe(TODAY)
    expect(ticketLocalWindowKey(perDay, NOW, WARMUP)).toBe(`warmup:${TODAY}`)
    // Una fila que ya trae la clave del calor sigue siendo un pase por día.
    expect(ticketLocalWindowKey({ ...perDay, accessUsageMode: null, accessWindowKey: `warmup:${TODAY}` }, NOW)).toBe(
      TODAY,
    )
    expect(ticketLocalWindowKey({ ...perDay, credentialScopes: [WARMUP] }, NOW, WARMUP)).toBe(TODAY)
  })
})

const ticket = (extra = {}) => ({
  kind: 'ticket',
  entry: {
    ticketId: 't1',
    qrToken: '6a1f8c2e-7b3d-4e5f-9a0b-1c2d3e4f5a6b',
    ticketCode: 'TCK-1',
    status: 'pagada',
    validityMode: 'event_days',
    accessUsageMode: 'once_per_event_day',
    accessWindowKey: TODAY,
    validFrom: '2026-12-12T03:00:00Z',
    validUntil: '2026-12-15T03:00:00Z',
    credentialScopes: COACH,
    ...extra,
  },
})

describe('puesto sin señal con el QR del entrenador', () => {
  it('entró por la puerta: en el calor sigue pasando, en la puerta no', () => {
    const entered = ticket({ checkedInAt: '2026-12-13T12:00:00Z' })
    expect(buildOfflineScanResult(entered, WARMUP).outcome).toBe('ready')
    expect(buildOfflineScanResult(entered, GATE).outcome).toBe('already_used')
  })

  it('entró al calor: en la puerta sigue pasando, en el calor no', () => {
    const warmedUp = ticket({ warmupCheckedInAt: '2026-12-13T12:00:00Z' })
    expect(buildOfflineScanResult(warmedUp, GATE).outcome).toBe('ready')
    expect(buildOfflineScanResult(warmedUp, WARMUP).outcome).toBe('already_used')
    expect(buildOfflineScanResult(ticket({ warmupCheckedInLocally: true }), WARMUP).outcome).toBe('already_used')
  })

  it('el ENTRENADOR de dos QRs (sólo calor) sigue con un ingreso por día', () => {
    const entered = ticket({ credentialScopes: [WARMUP], checkedInAt: '2026-12-13T12:00:00Z' })
    expect(buildOfflineScanResult(entered, WARMUP).outcome).toBe('already_used')
  })

  it('en la puerta, la otra credencial del juego sigue frenando', () => {
    const found = { ...ticket(), bundleSibling: { credentialLabel: 'ENTRENADOR' } }
    expect(buildOfflineScanResult(found, GATE).outcome).toBe('already_used')
    expect(buildOfflineScanResult(found, WARMUP).outcome).toBe('ready')
  })
})

/** check_ins mínimo: filtra por entrada y por las claves pedidas. */
function clientWith(rows) {
  return {
    from: () => {
      let result = rows
      const query = {
        select: () => query,
        eq: (column, value) => ((result = result.filter((row) => row[column] === value)), query),
        in: (column, values) => ((result = result.filter((row) => values.includes(row[column]))), query),
        limit: async () => ({ data: result, error: null }),
      }
      return query
    },
  }
}

describe('vista previa del puesto con el QR del entrenador', () => {
  const target = { ticketId: 't-1', holder: { credential_scopes: COACH } }
  const paid = { status: 'pagada' }

  it('entró por la puerta hoy: el calor no lo da por usado', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-1', access_window_key: TODAY }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, zoneScope: WARMUP, now: NOW })).resolves.toBeNull()
    await expect(
      stationPreviewVerdict(client, { target, ticket: paid, zoneScope: GATE, now: NOW }),
    ).resolves.toMatchObject({ outcome: 'already_used', errorCode: 'PLU06' })
  })

  it('entró al calor hoy: la puerta no lo da por usado, el calor sí', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-1', access_window_key: `warmup:${TODAY}` }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, zoneScope: GATE, now: NOW })).resolves.toBeNull()
    await expect(
      stationPreviewVerdict(client, { target, ticket: paid, zoneScope: WARMUP, now: NOW }),
    ).resolves.toMatchObject({ outcome: 'already_used', errorCode: 'PLU06' })
  })
})

/** Tablas mínimas por nombre: tickets y check_ins. */
function clientWithTables(tables) {
  return {
    from: (table) => {
      let result = tables[table] ?? []
      const query = {
        select: () => query,
        eq: (column, value) => ((result = result.filter((row) => row[column] === value)), query),
        in: (column, values) => ((result = result.filter((row) => values.includes(row[column]))), query),
        limit: async () => ({ data: result, error: null }),
      }
      return query
    },
  }
}

// Producción 13/12: Espectador y ENTRENADOR del mismo juego abren las dos
// zonas. Un juego es una persona en la puerta: el ingreso al calor de la otra
// credencial también cuenta (supabase/tests/ticket_bundle_one_entry_per_person.sql, 4).
describe('juego de dos QRs con las dos zonas', () => {
  const tickets = [
    { id: 'spec', bundle_id: 'b-1', ticket_type_id: 'tt', credential_label: 'Espectador', credential_scopes: COACH },
    { id: 'coach', bundle_id: 'b-1', ticket_type_id: 'tt', credential_label: 'ENTRENADOR', credential_scopes: COACH },
  ]
  const target = { ticketId: 'spec', holder: { credential_scopes: COACH } }
  const paid = { status: 'pagada' }

  it('vista previa: el ENTRENADOR entró al calor y el Espectador no pasa por la puerta', async () => {
    const client = clientWithTables({
      tickets,
      check_ins: [{ id: 'c', ticket_id: 'coach', access_window_key: `warmup:${TODAY}` }],
    })
    await expect(
      stationPreviewVerdict(client, { target, ticket: paid, zoneScope: GATE, now: NOW }),
    ).resolves.toMatchObject({ outcome: 'already_used', errorCode: 'PLU06', siblingCredential: 'ENTRENADOR' })
    await expect(
      stationPreviewVerdict(client, { target, ticket: paid, zoneScope: null, now: NOW }),
    ).resolves.toMatchObject({ outcome: 'already_used', errorCode: 'PLU06' })
    // En el calor el Espectador es su propio QR: no lo frena.
    await expect(stationPreviewVerdict(client, { target, ticket: paid, zoneScope: WARMUP, now: NOW })).resolves.toBeNull()
  })

  it('sin señal: cuenta el calor de la otra credencial, de la lista o de este teléfono', () => {
    const row = (overrides) => ({
      ticketId: overrides.id,
      bundleId: 'b-1',
      ticketTypeId: 'tt',
      credentialLabel: overrides.label,
      credentialScopes: COACH,
      accessWindowKey: TODAY,
      validityMode: 'first_entry_day',
      ...overrides.extra,
    })
    const spec = row({ id: 'spec', label: 'Espectador' })
    const fromList = row({ id: 'coach', label: 'ENTRENADOR', extra: { warmupCheckedInAt: NOW.toISOString() } })
    expect(bundleSiblingEntered({ eventSlug: 'e-list', tickets: [spec, fromList] }, spec, NOW)?.credentialLabel).toBe(
      'ENTRENADOR',
    )

    const coach = row({ id: 'coach', label: 'ENTRENADOR' })
    const local = { ...coach, warmupCheckedInLocally: true, warmupLocalWindowKey: ticketLocalWindowKey(coach, NOW, WARMUP) }
    expect(bundleSiblingEntered({ eventSlug: 'e-local', tickets: [spec, local] }, spec, NOW)?.credentialLabel).toBe(
      'ENTRENADOR',
    )

    // El ENTRENADOR de los pases de dos QRs (sólo calor) sigue sin contar.
    const warmupOnly = { ...row({ id: 'coach', label: 'ENTRENADOR' }), credentialScopes: [WARMUP], checkedInAt: NOW.toISOString() }
    expect(bundleSiblingEntered({ eventSlug: 'e-old', tickets: [spec, warmupOnly] }, spec, NOW)).toBeNull()
  })
})

describe('billetera del pase de 1 día con un QR', () => {
  const base = {
    qr_validity_mode: 'first_entry_day',
    access_activated_at: '2026-12-13T12:00:00Z',
    credential_scopes: COACH,
  }

  it('después de la puerta el QR sigue a la vista: le queda el calor', () => {
    const state = holderCredentialState({ ...base, check_ins: [{ scanned_at: 'x', access_window_key: 'once_total' }] }, NOW)
    expect(state).toBe(HOLDER_CREDENTIAL_STATE.LIVE)
  })

  it('con la puerta y el calor ya usados, queda usado', () => {
    const state = holderCredentialState(
      {
        ...base,
        check_ins: [
          { scanned_at: 'x', access_window_key: 'once_total' },
          { scanned_at: 'y', access_window_key: 'warmup:once_total' },
        ],
      },
      NOW,
    )
    expect(state).toBe(HOLDER_CREDENTIAL_STATE.USED)
  })

  it('una credencial de una sola zona sigue la regla de siempre', () => {
    const state = holderCredentialState(
      { ...base, credential_scopes: [GATE], check_ins: [{ scanned_at: 'x', access_window_key: 'once_total' }] },
      NOW,
    )
    expect(state).toBe(HOLDER_CREDENTIAL_STATE.USED)
    // Lectura vieja sin la clave: tampoco cambia.
    expect(holderCredentialState({ ...base, check_ins: [{ scanned_at: 'x' }] }, NOW)).toBe(
      HOLDER_CREDENTIAL_STATE.USED,
    )
  })
})
