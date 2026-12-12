import { beforeEach, describe, expect, it, vi } from 'vitest'

// t5-4: un juego de credenciales es una persona en la puerta general, también
// sin señal. Regla del 10/12 (20280122): solo frena otra credencial del juego
// que abre la puerta general. El ENTRENADOR que entró a la entrada en calor no
// frena a su Espectador.

const memory = new Map()
vi.mock('idb-keyval', () => ({
  createStore: () => 'store',
  get: async (key) => memory.get(key),
  set: async (key, value) => {
    memory.set(key, value)
  },
  del: async (key) => {
    memory.delete(key)
  },
  keys: async () => [...memory.keys()],
}))
vi.mock('../src/lib/api.js', () => ({ apiRequest: vi.fn(), apiGetMeta: vi.fn() }))

const { competitorAccessWindowKey } = await import('../src/lib/ticketValidityPolicy.js')
const db = await import('../src/lib/offlineCheckinDb.js')
const { scanStationOffline } = await import('../src/services/securityStation.js')
const { createSupabaseTicketRepository } =
  await import('../server/modules/ticketing/supabaseTicketRepository.js')

const EVENT = 'pitbull'
const WARMUP = 'athletes_coaches'
const today = () => competitorAccessWindowKey(new Date())
const token = (n) => `7b2e9d3f-8c4e-4f6a-9b1c-2d3e4f5a6b${String(n).padStart(2, '0')}`

function ticket(
  n,
  { bundleId = null, scopes = ['gate_tickets'], checkedInAt = null, windowKey = today() } = {},
) {
  return {
    ticketId: `t${n}`,
    qrToken: token(n),
    ticketCode: `PLU-${n}`,
    attendeeName: `Persona ${n}`,
    ticketTypeId: 'tipo-entrenador',
    ticketTypeName: 'Entrenador',
    validityMode: 'event_days',
    credentialLabel: scopes.includes('gate_tickets') ? 'Espectador' : 'ENTRENADOR',
    credentialScopes: scopes,
    validFrom: '2020-01-01T03:00:00Z',
    validUntil: '2099-01-01T03:00:00Z',
    validityStatus: 'valid',
    accessWindowKey: windowKey,
    status: 'pagada',
    checkedInAt,
    ...(bundleId ? { bundleId } : {}),
  }
}

async function load(tickets) {
  await db.downloadAllowlist(EVENT, { tickets, registrations: [] })
}

const scan = (n, zoneScope = null, preview = false) =>
  scanStationOffline({ eventSlug: EVENT, code: token(n), zoneScope, preview })

beforeEach(async () => {
  memory.clear()
  await db.purgeDoorAllowlists()
})

describe('juego de credenciales sin señal', () => {
  it('otra credencial de puerta general del juego ya entró hoy: "ya ingresó con su otra credencial"', async () => {
    await load([
      ticket(1, { bundleId: 'b1' }),
      ticket(2, { bundleId: 'b1', checkedInAt: new Date().toISOString() }),
    ])
    const result = await scan(1, null, true)
    expect(result.outcome).toBe('already_used')
    expect(result).toMatchObject({ usedBy: 'bundle_sibling', siblingCredentialLabel: 'Espectador' })
  })

  it('el ENTRENADOR que entró a la entrada en calor no frena a su Espectador en la puerta general', async () => {
    await load([
      ticket(3, { bundleId: 'b2' }),
      ticket(4, { bundleId: 'b2', scopes: [WARMUP], checkedInAt: new Date().toISOString() }),
    ])
    expect((await scan(3, null, true)).outcome).toBe('identified')
  })

  it('el ingreso sin señal de este teléfono también cuenta', async () => {
    await load([ticket(5, { bundleId: 'b3' }), ticket(6, { bundleId: 'b3' })])
    expect((await scan(5)).outcome).toBe('queued_offline')
    expect((await scan(6, null, true)).outcome).toBe('already_used')
  })

  it('en la entrada en calor no aplica: cada QR con su regla', async () => {
    await load([
      ticket(7, { bundleId: 'b4', scopes: ['gate_tickets', WARMUP] }),
      ticket(8, { bundleId: 'b4', checkedInAt: new Date().toISOString() }),
    ])
    expect((await scan(7, WARMUP, true)).outcome).toBe('identified')
  })

  it('el ingreso de otra jornada no frena el de hoy', async () => {
    await load([
      ticket(9, { bundleId: 'b5' }),
      ticket(10, {
        bundleId: 'b5',
        checkedInAt: '2026-01-01T12:00:00Z',
        windowKey: 'event_day:2026-01-01',
      }),
    ])
    expect((await scan(9, null, true)).outcome).toBe('identified')
  })

  it('sin juego, dos entradas sueltas no se frenan entre sí', async () => {
    await load([ticket(11), ticket(12, { checkedInAt: new Date().toISOString() })])
    expect((await scan(11, null, true)).outcome).toBe('identified')
  })
})

describe('12/12: sin señal el ENTRENADOR entra por la general con su Espectador', () => {
  const GATE = 'gate_tickets'

  it('ENTRENADOR en la general con el Espectador libre: ficha con la marca de la hermana', async () => {
    await load([ticket(21, { bundleId: 'g1' }), ticket(22, { bundleId: 'g1', scopes: [WARMUP] })])
    const result = await scan(22, GATE, true)
    expect(result.outcome).toBe('identified')
    expect(result.admitVia).toEqual({ credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' })
  })

  it('confirmado sin señal: se encola el QR del Espectador y después ninguno de los dos pasa', async () => {
    await load([ticket(23, { bundleId: 'g2' }), ticket(24, { bundleId: 'g2', scopes: [WARMUP] })])
    const queued = await scan(24, GATE)
    expect(queued.outcome).toBe('queued_offline')
    const pending = await db.listPending(EVENT)
    expect(pending.map((item) => item.qrToken)).toContain(token(23))
    expect(pending.map((item) => item.qrToken)).not.toContain(token(24))
    expect((await scan(23, GATE, true)).outcome).toBe('already_used')
    expect((await scan(24, GATE, true)).outcome).toBe('already_used')
  })

  it('con el Espectador ya usado hoy (según la lista), el ENTRENADOR en la general ya ingresó', async () => {
    await load([
      ticket(25, { bundleId: 'g3', checkedInAt: new Date().toISOString() }),
      ticket(26, { bundleId: 'g3', scopes: [WARMUP] }),
    ])
    expect((await scan(26, GATE, true)).outcome).toBe('already_used')
  })

  it('en la entrada en calor el ENTRENADOR sigue con su propia regla', async () => {
    await load([ticket(27, { bundleId: 'g4' }), ticket(28, { bundleId: 'g4', scopes: [WARMUP] })])
    const result = await scan(28, WARMUP, true)
    expect(result.outcome).toBe('identified')
    expect(result.admitVia).toBeUndefined()
  })

  it('una credencial de calor sin juego sigue siendo otra zona en la general', async () => {
    await load([ticket(29, { scopes: [WARMUP] })])
    expect((await scan(29, GATE, true)).outcome).toBe('wrong_zone')
  })
})

describe('la lista trae el juego de cada entrada', () => {
  function fakeClient({ bundles, bundlesError = null }) {
    const query = {
      select: () => query,
      eq: () => query,
      not: () => query,
      order: () => query,
      range: async () => ({ data: bundlesError ? null : bundles, error: bundlesError }),
    }
    return {
      rpc: async () => ({
        data: { tickets: [{ ticketId: 't1' }, { ticketId: 't2' }], registrations: [] },
        error: null,
      }),
      from: () => query,
    }
  }

  it('suma bundleId a las entradas que tienen juego', async () => {
    const repo = createSupabaseTicketRepository(
      fakeClient({ bundles: [{ id: 't1', bundle_id: 'b1' }] }),
    )
    const list = await repo.allowlist(EVENT)
    expect(list.tickets).toEqual([{ ticketId: 't1', bundleId: 'b1' }, { ticketId: 't2' }])
  })

  it('suma cuándo se compró cada entrada (Seguridad ordena por últimas vendidas)', async () => {
    const repo = createSupabaseTicketRepository(
      fakeClient({
        bundles: [
          { id: 't1', bundle_id: 'b1', created_at: '2026-12-11T20:00:00Z' },
          { id: 't2', bundle_id: null, created_at: '2026-12-10T15:30:00Z' },
        ],
      }),
    )
    const list = await repo.allowlist(EVENT)
    expect(list.tickets).toEqual([
      { ticketId: 't1', bundleId: 'b1', createdAt: '2026-12-11T20:00:00Z' },
      { ticketId: 't2', createdAt: '2026-12-10T15:30:00Z' },
    ])
  })

  it('si no puede leer los juegos, la lista sale igual', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const repo = createSupabaseTicketRepository(fakeClient({ bundlesError: { message: 'caída' } }))
    expect((await repo.allowlist(EVENT)).tickets).toEqual([{ ticketId: 't1' }, { ticketId: 't2' }])
    warn.mockRestore()
  })
})

describe('12/12: lista en huellas (la de producción)', async () => {
  const { protectCheckinAllowlist } = await import('../server/lib/doorPrivacy.js')
  const V2 = 'pitbull-v2'
  const GATE = 'gate_tickets'

  async function loadV2() {
    await db.downloadAllowlist(
      V2,
      protectCheckinAllowlist(
        {
          tickets: [
            { ...ticket(41, { bundleId: 'h1' }), ticketId: 'spec-41' },
            { ...ticket(42, { bundleId: 'h1', scopes: [WARMUP] }), ticketId: 'coach-42' },
          ],
          registrations: [],
        },
        V2,
      ),
    )
  }
  const scanV2 = (n, preview = false) =>
    scanStationOffline({ eventSlug: V2, code: token(n), zoneScope: GATE, preview })

  it('encola el QR escaneado (el servidor redirige) y marca al Espectador en el teléfono', async () => {
    await loadV2()
    const queued = await scanV2(42)
    expect(queued.outcome).toBe('queued_offline')
    expect(queued.admitVia).toEqual({ credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' })
    const pending = await db.listPending(V2)
    expect(pending).toHaveLength(1)
    expect(pending[0].qrToken).toBe(token(42))
    expect((await scanV2(41, true)).outcome).toBe('already_used')
    expect((await scanV2(42, true)).outcome).toBe('already_used')
  })
})
