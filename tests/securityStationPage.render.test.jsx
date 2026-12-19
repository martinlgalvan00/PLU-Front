import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOOR_TRAPS } from '../scripts/door-traps.mjs'
import { buildStationDniCode } from '../shared/stationDniCode.js'

/*
 * La pantalla del puesto de Seguridad, de punta a punta en el cliente: lo que
 * el guardia ve según CÓMO llegó el texto (cámara o tipeado) y si hay señal.
 * Lo único simulado es el lector (para elegir el origen), la API y el
 * almacenamiento del teléfono; la decisión es la de la página real.
 */

const scanner = vi.hoisted(() => ({ onScan: null, props: {} }))
vi.mock('../src/components/admin/AdminQrScanner.jsx', () => ({
  default: function ScannerStub(props) {
    scanner.onScan = props.onScan
    scanner.props = props
    return <div data-testid="scanner" />
  },
}))

const api = vi.hoisted(() => ({ request: vi.fn(), scans: [] }))
vi.mock('../src/lib/api.js', () => ({
  apiRequest: (...args) => api.request(...args),
  apiGet: (path, options) => api.request(path, options ?? {}),
  apiPost: (path, body) => api.request(path, { method: 'POST', body: JSON.stringify(body) }),
  apiGetMeta: vi.fn(async () => ({ data: null, serverNow: null })),
}))

vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  // El escaneo en vivo manda el id del teléfono (t5-5).
  getDeviceId: vi.fn(() => 'puesto-de-prueba'),
  getAllowlist: vi.fn(async () => null),
  findInAllowlist: vi.fn(async () => null),
  withBundleGateSibling: vi.fn((_allowlist, found) => found),
  enqueueCheckin: vi.fn(),
  listPending: vi.fn(async () => []),
  purgeDoorAllowlists: vi.fn(async () => {}),
  reopenExhaustedCheckins: vi.fn(async () => 0),
}))

vi.mock('../src/services/offlineCheckinSync.js', () => ({
  downloadAllowlist: vi.fn(async () => null),
  syncPendingCheckins: vi.fn(async () => ({ synced: 0 })),
}))

vi.mock('../src/lib/checkinFeedback.js', () => ({
  installCheckinAudioUnlock: vi.fn(() => () => {}),
  playCheckinFeedback: vi.fn(),
}))

const { I18nProvider } = await import('../src/i18n/I18nProvider.jsx')
const { ThemeProvider } = await import('../src/providers/ThemeProvider.jsx')
const { default: SecurityStationPage } = await import('../src/pages/SecurityStationPage.jsx')

const CLOSES_AT = new Date(Date.now() + 6 * 3600_000).toISOString()

/** Respuesta del servidor del puesto para cada texto escaneado. */
function serverRoute(path, options = {}) {
  if (options.method === 'POST' && path === '/api/tickets/checkin/station') {
    const body = JSON.parse(options.body)
    api.scans.push(body)
    const trap = DOOR_TRAPS.find((item) => item.text === body.code)
    return { outcome: trap ? trap.online : 'not_found', person: null, previous: null }
  }
  if (path.startsWith('/api/tickets/checkin/station/')) {
    return { closesAt: CLOSES_AT, zoneScope: 'gate_tickets', zoneName: 'Puerta general' }
  }
  throw Object.assign(new Error('sin ruta en el test'), { status: 404 })
}

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value })
}

async function openStation(props = {}) {
  render(
    <ThemeProvider>
      <I18nProvider>
        <SecurityStationPage
          eventSlug="pitbull-classic-2026"
          zoneName="Puerta general"
          onExit={() => {}}
          {...props}
        />
      </I18nProvider>
    </ThemeProvider>,
  )
  await screen.findByTestId('scanner')
  await waitFor(() => expect(scanner.onScan).toBeTypeOf('function'))
}

async function scan(text, source) {
  await act(async () => {
    await scanner.onScan(text, {}, { source })
  })
}

const result = () => document.querySelector('.station-result')

beforeEach(() => {
  setOnline(true)
  api.scans = []
  api.request.mockReset()
  api.request.mockImplementation(async (path, options) => serverRoute(path, options))
  window.matchMedia ??= () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
  HTMLMediaElement.prototype.pause = vi.fn()
})

afterEach(() => {
  cleanup()
  scanner.onScan = null
})

describe('puesto: QR trampa leídos por la cámara', () => {
  for (const trap of DOOR_TRAPS.filter((item) => !item.typed && item.online === 'invalid')) {
    it(`${trap.title}: "Código inválido", nunca "No se entendió el código de puerta"`, async () => {
      await openStation()
      await scan(trap.text, 'camera')
      await waitFor(() => expect(result()?.textContent ?? '').toMatch(/código inválido/i))
      expect(result().textContent).not.toMatch(/no se entendió el código de puerta/i)
      expect(document.querySelector('.station-confirm')).toBeNull()
      expect(api.scans.at(-1)?.code).toBe(trap.text)
    })
  }

  it('una entrada inventada: "Credencial no encontrada", sin ficha para confirmar', async () => {
    const trap = DOOR_TRAPS.find((item) => item.id === 'token')
    await openStation()
    await scan(trap.text, 'camera')
    await waitFor(() => expect(result()?.textContent ?? '').toMatch(/credencial no encontrada/i))
    expect(document.querySelector('.station-confirm')).toBeNull()
  })
})

describe('puesto: el visor con el color del veredicto y "Escanear otra"', () => {
  it('con un veredicto, el puesto marca el tono y un toque lo limpia y suelta el código', async () => {
    const trap = DOOR_TRAPS.find((item) => item.id === 'token')
    await openStation()
    expect(scanner.props.onRescan).toBeNull()
    await scan(trap.text, 'camera')
    await waitFor(() => expect(result()?.textContent ?? '').toMatch(/credencial no encontrada/i))

    const station = document.querySelector('main.checkin-app__station')
    // La tabla de tonos del CSS lee estos dos atributos: rojo, no pasa.
    expect(station.dataset.outcome).toBe('not_found')
    expect(station.dataset.scanned).toBe('true')
    expect(scanner.props.rescanLabel).toBe('Escanear otra')
    const keyBefore = scanner.props.rescanKey

    await act(async () => {
      scanner.props.onRescan()
    })
    expect(result()).toBeNull()
    expect(station.dataset.scanned).toBeUndefined()
    expect(scanner.props.rescanKey).toBe(keyBefore + 1)
    expect(scanner.props.onRescan).toBeNull()
  })
})

describe('puesto: el aviso de primera vez', () => {
  it('se va con el primer escaneo del turno', async () => {
    await openStation()
    expect(screen.getByRole('button', { name: 'Ver tutorial' })).toBeTruthy()
    await scan('AB0-K1M', 'manual')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Ver tutorial' })).toBeNull())
  })
})

describe('puesto: lo que se rechaza sin preguntarle al servidor', () => {
  it('un código tipeado ilegible explica el formato y no llama al servidor', async () => {
    await openStation()
    await scan('AB0-K1M', 'manual')
    await waitFor(() => expect(result()?.textContent ?? '').toMatch(/no se entendió el código de puerta/i))
    expect(api.scans).toHaveLength(0)
  })

  it('un número de socio no se busca, ni con señal', async () => {
    await openStation()
    await scan('26865', 'manual')
    await waitFor(() => expect(result()?.textContent ?? '').toMatch(/número de socio/i))
    expect(api.scans).toHaveLength(0)
  })

  it('un QR de práctica nunca llega al servidor', async () => {
    await openStation()
    await scan('PLU-PRACTICA:espectador:01', 'camera')
    await waitFor(() => expect(document.body.textContent).toMatch(/práctica/i))
    expect(api.scans).toHaveLength(0)
  })

  it('sin señal, un pase de 1 día no pasa y dice qué hacer (no un rojo mudo)', async () => {
    const db = await import('../src/lib/offlineCheckinDb.js')
    db.getAllowlist.mockResolvedValue({ downloadedAt: new Date().toISOString(), tickets: [], registrations: [] })
    db.findInAllowlist.mockResolvedValue({
      kind: 'ticket',
      entry: { qrToken: 'tok-1-dia', status: 'pagada', validityMode: 'first_entry_day', attendeeName: 'Ana Pase' },
    })
    try {
      await openStation()
      setOnline(false)
      await scan('tok-1-dia', 'camera')
      await waitFor(() => expect(result()?.textContent ?? '').toMatch(/se confirma con internet/i))
      expect(result().textContent).toMatch(/derivá a la mesa o usá la planilla en papel/i)
      expect(document.querySelector('.station-confirm')).toBeNull()
      expect(api.scans).toHaveLength(0)
    } finally {
      db.getAllowlist.mockResolvedValue(null)
      db.findInAllowlist.mockResolvedValue(null)
    }
  })

  it('sin señal, el DNI se dice en vez de probar la lista', async () => {
    await openStation()
    setOnline(false)
    await scan(buildStationDniCode('30123456'), 'manual')
    await waitFor(() => expect(result()?.textContent ?? '').toMatch(/sin señal no se busca por dni/i))
    expect(api.scans).toHaveLength(0)
  })
})

describe('puesto: entrada sin pagar', () => {
  const unpaid = { outcome: 'not_ready', person: { kind: 'ticket', name: 'Ana Pérez' }, previous: null }
  const pendingOrder = {
    id: 'orden-ana',
    reference: 'TORD-ana000000001',
    kind: 'cash',
    buyerName: 'Ana Pérez',
    amount: 20000,
    currency: 'ARS',
    createdAt: new Date().toISOString(),
    attendees: [{ name: 'Ana Pérez', dni: '••• 456', ticketType: 'General' }],
  }

  function routeUnpaid(queries) {
    api.request.mockImplementation(async (path, options = {}) => {
      if (options.method === 'POST' && path === '/api/tickets/checkin/station') return unpaid
      if (path.startsWith('/api/tickets/door-queue/')) {
        const query = new URL(path, 'http://x').searchParams.get('q') ?? ''
        queries.push(query)
        return { orders: query ? [pendingOrder] : [] }
      }
      return serverRoute(path, options)
    })
  }

  it('con venta en puerta, «Aprobar su compra» abre la compra de esa persona por su DNI', async () => {
    const queries = []
    routeUnpaid(queries)
    await openStation({ onSellAtDoor: () => {} })
    await scan(buildStationDniCode('30123456'), 'manual')
    const approve = await screen.findByRole('button', { name: 'Aprobar su compra' })
    await act(async () => approve.click())
    // La hoja ya busca el DNI tipeado y despliega la única compra a resolver.
    await screen.findByRole('button', { name: /cobré/i }, { timeout: 2000 })
    expect(queries).toContain('30123456')
  })

  it('por QR busca por el nombre de la entrada', async () => {
    const queries = []
    routeUnpaid(queries)
    await openStation({ onSellAtDoor: () => {} })
    await scan('https://pluarg.com/c/abc', 'camera')
    await act(async () => (await screen.findByRole('button', { name: 'Aprobar su compra' })).click())
    await waitFor(() => expect(queries).toContain('Ana Pérez'), { timeout: 2000 })
  })

  it('DNI que no figura: «Buscar su compra» abre la búsqueda de ese DNI', async () => {
    const queries = []
    api.request.mockImplementation(async (path, options = {}) => {
      if (options.method === 'POST' && path === '/api/tickets/checkin/station') {
        return { outcome: 'not_found', person: null, previous: null }
      }
      if (path.startsWith('/api/tickets/door-queue/')) {
        queries.push(new URL(path, 'http://x').searchParams.get('q') ?? '')
        return { orders: [], dniStatus: { status: 'none' } }
      }
      return serverRoute(path, options)
    })
    await openStation({ onSellAtDoor: () => {} })
    await scan(buildStationDniCode('30123456'), 'manual')
    await act(async () => (await screen.findByRole('button', { name: 'Buscar su compra' })).click())
    await waitFor(() => expect(queries).toContain('30123456'), { timeout: 2000 })
  })

  // 12/12, caso real: el DNI de quien compró para su familia lo mostraba como
  // competidor que ya entró, sin ninguna señal de las 5 entradas sin cobrar.
  it('DNI de quien compró para otros: lo dice y «Ver lo que compró» abre esa compra', async () => {
    const queries = []
    const family = {
      ...pendingOrder,
      id: 'orden-familia',
      buyerName: 'Bruno Ferreyra',
      amount: 75000,
      boughtByQuery: true,
      attendees: ['Lucía Ferreyra', 'Ana Rossi', 'Tomás Ferreyra', 'Martina Ferreyra', 'Julia Rossi'].map(
        (name) => ({ name, dniTail: '•••123', ticketType: 'General' }),
      ),
    }
    api.request.mockImplementation(async (path, options = {}) => {
      if (options.method === 'POST' && path === '/api/tickets/checkin/station') {
        return {
          outcome: 'already_used',
          person: { kind: 'athlete', name: 'Bruno Ferreyra' },
          previous: { at: new Date().toISOString(), gate: 'Puerta principal' },
          buyerPending: { entries: 5, amount: 75000, currency: 'ARS', channel: 'cash' },
        }
      }
      if (path.startsWith('/api/tickets/door-queue/')) {
        const query = new URL(path, 'http://x').searchParams.get('q') ?? ''
        queries.push(query)
        return { orders: query ? [family] : [] }
      }
      return serverRoute(path, options)
    })
    await openStation({ onSellAtDoor: () => {} })
    await scan(buildStationDniCode('30999888'), 'manual')
    await waitFor(() =>
      expect(result()?.textContent ?? '').toMatch(/compró 5 entradas para otras personas, en efectivo y sin pagar/i),
    )
    expect(result().textContent).toMatch(/75\.000/)
    await act(async () => (await screen.findByRole('button', { name: 'Ver lo que compró' })).click())
    await waitFor(() => expect(queries).toContain('30999888'), { timeout: 2000 })
    expect(await screen.findByText('Compra de Bruno Ferreyra · 5 entradas')).toBeTruthy()
    expect(await screen.findByRole('button', { name: /cobré .*75\.000 · habilitar 5 entradas/i })).toBeTruthy()
  })

  it('un QR que no figura no ofrece buscar (no hay DNI)', async () => {
    api.request.mockImplementation(async (path, options = {}) =>
      options.method === 'POST' && path === '/api/tickets/checkin/station'
        ? { outcome: 'not_found', person: null, previous: null }
        : serverRoute(path, options),
    )
    await openStation({ onSellAtDoor: () => {} })
    await scan('https://pluarg.com/c/zzz', 'camera')
    await waitFor(() => expect(result()).not.toBeNull())
    expect(screen.queryByRole('button', { name: /su compra/ })).toBeNull()
  })

  it('sin venta en puerta no se ofrece', async () => {
    routeUnpaid([])
    await openStation()
    await scan(buildStationDniCode('30123456'), 'manual')
    await waitFor(() => expect(result()).not.toBeNull())
    expect(screen.queryByRole('button', { name: 'Aprobar su compra' })).toBeNull()
  })
})

describe('puesto: QR de compra (PLUCOMPRA)', () => {
  const REFERENCE = 'TORD-2d32bc7e3c09e1ee'
  const order = {
    id: 'orden-qr',
    reference: REFERENCE,
    kind: 'cash',
    buyerName: 'Lucas Rozas',
    amount: 20000,
    currency: 'ARS',
    createdAt: new Date().toISOString(),
    attendees: [{ name: 'Lucas Rozas', dni: '••• 456', ticketType: 'General' }],
  }

  function routeQueue(queries) {
    api.request.mockImplementation(async (path, options = {}) => {
      if (path.startsWith('/api/tickets/door-queue/')) {
        queries.push(new URL(path, 'http://x').searchParams.get('q') ?? '')
        return { orders: [order] }
      }
      return serverRoute(path, options)
    })
  }

  it('abre Aprobar QRs en esa compra, sin escanearlo como entrada', async () => {
    const queries = []
    routeQueue(queries)
    await openStation({ onSellAtDoor: () => {} })
    await scan('PLUCOMPRA:TORD-2D32BC7E3C09E1EE', 'camera')
    expect(await screen.findByRole('button', { name: /cobré/i }, { timeout: 2000 })).toBeTruthy()
    expect(queries).toContain(REFERENCE)
    expect(api.scans).toHaveLength(0)
  })

  it('sin señal no abre nada y lo dice', async () => {
    const queries = []
    routeQueue(queries)
    await openStation({ onSellAtDoor: () => {} })
    setOnline(false)
    await scan(`PLUCOMPRA:${REFERENCE}`, 'camera')
    await waitFor(() => expect(result()?.textContent ?? '').toMatch(/sin señal: aprobá con conexión/i))
    expect(screen.queryByRole('dialog')).toBeNull()
    // Solo el contador del botón (consulta vacía): la compra no se buscó.
    expect(queries).not.toContain(REFERENCE)
    expect(api.scans).toHaveLength(0)
  })

  it('el código de compra tipeado (con 0 o 1) abre la compra en vez de «No se entendió»', async () => {
    const queries = []
    routeQueue(queries)
    await openStation({ onSellAtDoor: () => {} })
    await scan('09E-1EE', 'manual')
    expect(await screen.findByRole('button', { name: /cobré/i }, { timeout: 2000 })).toBeTruthy()
    expect(queries).toContain('09e1ee')
    expect(api.scans).toHaveLength(0)
  })

  it('un código de compra que también vale como código de puerta: si no figura, ofrece buscarla', async () => {
    const queries = []
    api.request.mockImplementation(async (path, options = {}) => {
      if (options.method === 'POST' && path === '/api/tickets/checkin/station') {
        return { outcome: 'not_found', person: null, previous: null }
      }
      if (path.startsWith('/api/tickets/door-queue/')) {
        queries.push(new URL(path, 'http://x').searchParams.get('q') ?? '')
        return { orders: [order] }
      }
      return serverRoute(path, options)
    })
    await openStation({ onSellAtDoor: () => {} })
    await scan('2D3-2BC', 'manual')
    await act(async () => (await screen.findByRole('button', { name: 'Buscar su compra' })).click())
    await waitFor(() => expect(queries).toContain('2d32bc'), { timeout: 2000 })
  })

  it('leído por la cámara, un texto con forma de código no abre compras', async () => {
    const queries = []
    routeQueue(queries)
    await openStation({ onSellAtDoor: () => {} })
    await scan('09E1EE', 'camera')
    await waitFor(() => expect(result()).not.toBeNull())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(queries).not.toContain('09e1ee')
  })

  it('un puesto que no vende en la puerta no la abre', async () => {
    const queries = []
    routeQueue(queries)
    await openStation()
    await scan(`PLUCOMPRA:${REFERENCE}`, 'camera')
    await waitFor(() => expect(result()?.textContent ?? '').toMatch(/es una compra sin aprobar/i))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.scans).toHaveLength(0)
  })
})

describe('puesto: molinete', () => {
  // Toda cuenta de seguridad vende y habilita desde su puesto, también la del
  // molinete (?puesto=molinete): el modo cambia el escaneo, no lo que ofrece.
  it('con venta en puerta, muestra «Entrada» y «Aprobar QRs»', async () => {
    await openStation({ kiosk: true, onSellAtDoor: () => {} })
    expect(screen.getByRole('button', { name: /^Entrada/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Aprobar QRs/ })).toBeTruthy()
  })

  it('sin venta en puerta no los ofrece', async () => {
    await openStation({ kiosk: true })
    expect(screen.queryByRole('button', { name: /^Entrada/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Aprobar QRs/ })).toBeNull()
  })
})
