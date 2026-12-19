import { expect, userEvent, waitFor, within } from 'storybook/test'
import {
  forgetLocalAdmission,
  getAllowlist,
  listPending,
  purgeDoorAllowlists,
  removePending,
} from '../lib/offlineCheckinDb.js'
import { DOOR_PRIVACY_VERSION, doorPrivacySalt, hashDoorToken } from '../../shared/doorPrivacy.js'
import SecurityStationPage from './SecurityStationPage.jsx'

/**
 * Puesto de Seguridad en vivo (cuentas `seguridad_plu_arg`). La API del puesto
 * se intercepta a nivel `fetch`: la página recorre su camino real. Personas
 * ficticias.
 */

const json = (body) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

// Lo que el servidor rechaza sin escribir sale igual en el preview; el resto
// (incluido "ya ingresó") lo decide recién el ingreso confirmado.
const PREVIEW_FINAL = new Set(['wrong_zone', 'not_found', 'other_event', 'invalid'])

/** Ingresos confirmados que llegaron al servidor en la historia actual. */
const stationCommits = []
/** "No pasa" que el puesto reportó a la auditoría. */
const stationDenials = []
/** Todo pedido al endpoint del puesto (preview, ingreso o rechazo). */
const stationPosts = []
/** «Dejar reingresar» que llegaron al servidor (no son ingresos). */
const stationReentries = []

function mockStation(scanResponse, { zoneScope } = {}) {
  return () => {
    const original = globalThis.fetch
    stationCommits.length = 0
    stationDenials.length = 0
    stationPosts.length = 0
    stationReentries.length = 0
    globalThis.fetch = async (input, init) => {
      const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
      const snapshot = {
        closesAt: '2099-12-07T03:00:00.000Z',
        serverNow: new Date().toISOString(),
        ...(zoneScope ? { zoneScope } : {}),
      }
      if (url.includes('/api/tickets/checkin/station/')) {
        // La lista sin señal y la sincronización no son parte de estas historias.
        if (url.endsWith('/allowlist') || url.endsWith('/sync')) return new Response(null, { status: 503 })
        return json(snapshot)
      }
      // «Aprobar QRs» abierto desde un rechazo: la búsqueda arranca vacía.
      if (url.includes('/api/tickets/door-queue/')) return json({ orders: [] })
      if (url.endsWith('/api/tickets/checkin/station')) {
        const body = JSON.parse(init?.body ?? '{}')
        stationPosts.push(body.code)
        if (body.mode === 'deny') {
          stationDenials.push(body.code)
          return json({ outcome: 'denied_by_staff', ...snapshot })
        }
        if (body.mode === 'reenter') {
          stationReentries.push(body.code)
          return json({
            ...scanResponse,
            outcome: 'reentered',
            reentry: { at: new Date().toISOString(), replayed: false },
            ...snapshot,
          })
        }
        if (body.mode === 'preview' && !PREVIEW_FINAL.has(scanResponse.outcome)) {
          return json({ outcome: 'identified', person: scanResponse.person, ...snapshot })
        }
        if (body.mode !== 'preview') stationCommits.push(body.code)
        return json({ ...scanResponse, ...snapshot })
      }
      return original(input, init)
    }
    return () => {
      globalThis.fetch = original
    }
  }
}

async function scanByCode(canvasElement, code = 'K4M-7QP') {
  const canvas = within(canvasElement)
  // El selector de modo son pestañas con una etiqueta larga y otra corta ("Manual" /
  // "Código"): el nombre accesible junta las dos según el ancho.
  const manualTab = await canvas.findByRole('tab', { name: /manual|código/i }).catch(() => null)
  if (manualTab) await userEvent.click(manualTab)
  const input = await canvas.findByLabelText(/código de la credencial/i)
  // Un link llega entero (como lo entrega un lector); el código se tipea.
  if (code.includes('://')) {
    await userEvent.click(input)
    await userEvent.paste(code)
  } else {
    await userEvent.type(input, code)
  }
  await userEvent.click(canvas.getByRole('button', { name: /^verificar$/i }))
  return canvas
}

/** La ficha identificada espera a Seguridad: se confirma el ingreso. */
async function confirmEntry(canvas) {
  const confirm = await canvas.findByRole('button', { name: /confirmar ingreso/i }, { timeout: 15000 })
  await userEvent.click(confirm)
  return canvas
}

export default {
  title: 'Pages/SecurityStationPage',
  component: SecurityStationPage,
  parameters: { layout: 'fullscreen' },
  beforeEach: mockStation({ outcome: 'checked_in' }),
  args: {
    eventSlug: 'pitbull-classic-2026',
    zoneName: 'Entrada en calor',
    onExit: () => {},
  },
}

export const Listo = {}

/**
 * Cuenta que vende en la puerta: "Entrada" en la cabecera abre la hoja de
 * venta en puerta (DoorSaleSheet tiene sus propios estados).
 */
export const ConVentaEnPuerta = {
  args: {
    eventTitle: 'Pitbull Classic 2026',
    ticketTypes: [
      {
        id: 'tt-pg-2d',
        name: 'PÚBLICO GENERAL 2 DÍAS (Incluye el ingreso los dos días del evento)',
        price: 24000,
        manualPrice: 20000,
        active: true,
      },
    ],
    onSellAtDoor: async () => ({ error: 'Demo: sin servidor.', stage: 'create', canDiscard: false }),
    onDiscardDoorSale: async () => ({ ok: true }),
    getDoorSaleDraft: () => null,
    onGrantDoorCourtesy: async () => ({ error: 'Demo: sin servidor.' }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Entrada en puerta' })).toBeVisible()
  },
}

/**
 * Tutorial: primera vez, el aviso lo ofrece; abierto, la cámara se apaga y
 * están los capítulos, los colores y las credenciales. Volver deja el puesto
 * como estaba.
 */
export const Tutorial = {
  beforeEach: () => {
    window.localStorage.removeItem('plu:station-tutorial:watched')
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Ver tutorial' }))
    await expect(await canvas.findByRole('heading', { name: 'Cómo funciona el puesto' })).toBeInTheDocument()
    await expect(canvasElement.querySelector('.admin-checkin-scanner')).toBeNull()
    // Primero el resumen de todo el puesto y el turno; después un capítulo
    // por tipo de QR y uno por cada cosa que puede salir mal.
    const chapters = within(canvas.getByRole('navigation', { name: 'Cómo funciona el puesto' }))
    await expect(chapters
        .getAllByRole('button')
        .map((button) => button.querySelector('.door-guide__chapter-title').textContent)).toEqual([
      'Todo lo que hacés desde el puesto',
      'Tu turno, de principio a fin',
      'Escanear y confirmar',
      'QR de atleta',
      'QR de entrenador',
      'QR de espectador',
      'Cuando el QR no se lee',
      'Cuando algo no coincide',
      'Cada pantalla: qué pasó y qué hacés',
      'Trabajar sin señal',
    ])
    // Cada pantalla del puesto con cuándo aparece y qué se hace.
    await expect(canvas.getByRole('heading', { name: 'Qué significa cada pantalla' })).toBeInTheDocument()
    const screens = canvasElement.querySelectorAll('.door-guide__result')
    await expect(screens).toHaveLength(10)
    await expect(within(screens[4]).getByText('Ese QR ya entró hoy. Suele ser la captura de una entrada que ya usó otra persona.')).toBeInTheDocument()
    await expect(within(screens[4]).getByText('No pasa. Si dice que no entró, derivá a la mesa.')).toBeInTheDocument()
    await expect(canvas.getByRole('heading', { name: 'Cómo se ven las credenciales' })).toBeInTheDocument()
    // Los tres QR lado a lado, cada uno con qué abre.
    await expect(canvas.getAllByRole('img', { name: /QR/ })).toHaveLength(3)
    await expect(canvas.getByRole('heading', { name: 'Entrenador' })).toBeInTheDocument()
    await expect(canvas.getByText('Solo la puerta general.')).toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: 'Volver al puesto' }))
    await waitFor(() => expect(canvasElement.querySelector('.admin-checkin-scanner')).not.toBeNull())
  },
}

/** Competidor que compite hoy: veredicto, quién es y la entrada en calor. */
export const EscaneoCompetidor = {
  beforeEach: mockStation({
    outcome: 'checked_in',
    person: {
      kind: 'athlete',
      name: 'Martina Rivas',
      detail: 'Raw · Open',
      warmup: { allowed: true, reason: 'competes' },
      portrait: null,
    },
  }),
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement)
    await waitFor(() => expect(canvas.getByText('Martina Rivas')).toBeInTheDocument())
    // Leer el código no registra: la ficha espera la confirmación.
    await expect(canvas.getByRole('status')).toHaveTextContent('Cotejá y confirmá el ingreso')
    await expect(stationCommits).toHaveLength(0)
    await confirmEntry(canvas)
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Ingreso registrado'))
    await expect(stationCommits).toHaveLength(1)
    await expect(canvas.getByText(/Sí · compite hoy/)).toBeInTheDocument()
  },
}

// Hoy a las 10:20 en Argentina: un ingreso de OTRO día ya no dice «a las
// 10:20» sino «el sáb 15 ago 10:20» (12/12, pase de 1 día).
const TODAY_AR = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
const ENTERED_TODAY_AT = `${TODAY_AR}T13:20:00.000Z`

/** Ingreso repetido: a qué hora y por qué puerta entró la primera vez. */
export const EscaneoYaIngreso = {
  beforeEach: mockStation({
    outcome: 'already_used',
    person: {
      kind: 'ticket',
      name: 'Coach Gómez',
      credential: 'ENTRENADOR',
      detail: 'Entrenadores',
      warmup: { allowed: true, reason: 'credential' },
    },
    previous: { at: ENTERED_TODAY_AT, gate: 'Puerta principal' },
  }),
  play: async ({ canvasElement }) => {
    const canvas = await confirmEntry(await scanByCode(canvasElement))
    await waitFor(() =>
      expect(canvas.getByText('Ingresó a las 10:20 por Puerta principal')).toBeInTheDocument(),
    )
    await expect(canvas.getByRole('status')).toHaveTextContent('Ya ingresó')
  },
}

/**
 * Reingreso del día: ya entró hoy por la puerta y salió. Ámbar con la hora y
 * la puerta, la persona para cotejar y «Dejar reingresar»; no suma otro ingreso.
 */
export const EscaneoReingreso = {
  args: { zoneName: 'Puerta principal' },
  beforeEach: mockStation(
    {
      outcome: 'already_used',
      reentry: true,
      person: { kind: 'ticket', name: 'Lucía Ferreyra', credential: 'GENERAL', detail: 'DNI ···4821' },
      previous: { at: ENTERED_TODAY_AT, gate: 'Puerta principal' },
    },
    { zoneScope: 'gate_tickets' },
  ),
  play: async ({ canvasElement }) => {
    const canvas = await confirmEntry(await scanByCode(canvasElement))
    await waitFor(() =>
      expect(canvas.getByRole('status')).toHaveTextContent('Reingreso · entró hoy a las 10:20 por Puerta principal'),
    )
    await expect(canvas.getByText('Lucía Ferreyra')).toBeInTheDocument()
    await expect(canvas.getByText(/···4821/)).toBeInTheDocument()
    const commitsBefore = stationCommits.length
    await userEvent.click(canvas.getByRole('button', { name: 'Dejar reingresar' }))
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Reingreso registrado'))
    await expect(stationReentries).toHaveLength(1)
    await expect(stationCommits).toHaveLength(commitsBefore)
    await expect(canvas.queryByRole('button', { name: 'Dejar reingresar' })).toBeNull()
  },
}

const OFFLINE_SLUG = 'torneo-sin-respuesta'
const OFFLINE_QR = 'b2222222-2222-4222-8222-222222222222'

/**
 * Servidor caído para escanear, con la lista ya guardada: sigue con la lista.
 * La lista es la v2 que manda el servidor: la huella del QR y el id de la
 * entrada, sin el token ni el código dictado en claro.
 */
function mockServerDown({ rateLimited = false, closesInMs = null } = {}) {
  const original = globalThis.fetch
  const salt = doorPrivacySalt(OFFLINE_SLUG)
  // Una sola hora de cierre, como la del servidor: calcularla en cada pedido
  // daba un cierre distinto en cada refresco y el puesto no dejaba de
  // re-renderizar.
  const closesAt = closesInMs ? new Date(Date.now() + closesInMs).toISOString() : null
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
    if (url.endsWith(`/checkin/station/${OFFLINE_SLUG}/allowlist`)) {
      return json({
        privacy: { version: DOOR_PRIVACY_VERSION, salt },
        tickets: [
          {
            qrHash: await hashDoorToken(salt, OFFLINE_QR),
            ticketId: 'c3333333-3333-4333-8333-333333333333',
            ticketCode: 'TCK-00012',
            attendeeName: 'Lucía Ferraro',
            credentialLabel: 'GENERAL',
            ticketTypeName: 'Entrada general',
            status: 'pagada',
            credentialScopes: ['gate_tickets'],
            // Las filas reales de la lista siempre traen vigencia: sin ella el
            // juez sin señal pide señal (t5-2).
            validFrom: '2020-01-01T03:00:00Z',
            validUntil: '2099-01-01T03:00:00Z',
          },
        ],
        registrations: [],
        competitorDoorWindow: null,
        serverNow: new Date().toISOString(),
      })
    }
    if (url.endsWith(`/checkin/station/${OFFLINE_SLUG}`)) {
      return json({
        closesAt: closesAt ?? '2099-12-07T03:00:00.000Z',
        serverNow: new Date().toISOString(),
        zoneScope: 'gate_tickets',
      })
    }
    if (rateLimited && url.endsWith('/api/tickets/checkin/station')) {
      return new Response(JSON.stringify({ error: 'rate_limited' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.includes('/api/tickets/checkin/station')) throw new TypeError('Failed to fetch')
    return original(input, init)
  }
  return async () => {
    globalThis.fetch = original
    const pending = await listPending(OFFLINE_SLUG).catch(() => [])
    await Promise.all(pending.map((entry) => removePending(entry.localId)))
    // La marca local de "ya entró" sobrevive a la cola y a la lista: sin
    // borrarla, la story siguiente con el mismo QR ve "Ya ingresó". Va antes
    // de borrar la lista porque su clave sale de la sal de la lista.
    await forgetLocalAdmission(OFFLINE_SLUG, { qrToken: OFFLINE_QR }).catch(() => {})
    await purgeDoorAllowlists(OFFLINE_SLUG).catch(() => {})
  }
}

/**
 * Sin respuesta del servidor: el puesto valida con la lista del teléfono, lo
 * guarda en la cola y dice "pasa" con la nota de que falta confirmarlo.
 */
export const SinRespuestaConLista = {
  args: { eventSlug: OFFLINE_SLUG, zoneName: 'Puerta Norte' },
  beforeEach: mockServerDown,
  play: async ({ canvasElement }) => {
    await waitFor(async () => expect(await getAllowlist(OFFLINE_SLUG)).toBeTruthy(), { timeout: 15000 })
    // El link del QR de la entrada: el código dictado ya no viaja en la lista.
    const canvas = await scanByCode(canvasElement, `https://www.pluarg.com/verificar?credencial=${OFFLINE_QR}`)
    await waitFor(() => expect(canvas.getByText('Lucía Ferraro')).toBeInTheDocument(), { timeout: 15000 })
    // Identificada con la lista: nada en la cola hasta confirmar.
    await expect(await listPending(OFFLINE_SLUG)).toHaveLength(0)
    await confirmEntry(canvas)
    await waitFor(() => expect(canvas.getByText('Pasa · guardado sin señal')).toBeInTheDocument())
    await expect(canvas.getByText(/Se confirma cuando vuelva internet/)).toBeInTheDocument()
    // La cola se relee de IndexedDB después de guardar el ingreso: la línea de estado llega un tick más tarde.
    await waitFor(
      () => expect(canvas.getByText(/Sin respuesta del servidor · 1 ingreso por enviar/)).toBeInTheDocument(),
      { timeout: 5000 },
    )
  },
}

/**
 * Falta menos de una hora para el cierre y hay un ingreso sin enviar: al
 * cierre la cuenta vence y lo que quedó en el teléfono ya no sube. El puesto
 * lo dice con la hora, en vez de "por enviar" a secas.
 */
export const CierraConIngresosSinEnviar = {
  args: { eventSlug: OFFLINE_SLUG, zoneName: 'Puerta Norte' },
  beforeEach: () => mockServerDown({ closesInMs: 30 * 60_000 }),
  play: async ({ canvasElement }) => {
    await waitFor(async () => expect(await getAllowlist(OFFLINE_SLUG)).toBeTruthy(), { timeout: 15000 })
    const canvas = await scanByCode(canvasElement, `https://www.pluarg.com/verificar?credencial=${OFFLINE_QR}`)
    await waitFor(() => expect(canvas.getByText('Lucía Ferraro')).toBeInTheDocument(), { timeout: 15000 })
    await confirmEntry(canvas)
    // La línea de estado se repite en la región que lee el lector de
    // pantalla: alcanza con que esté (getByText fallaría con dos).
    await waitFor(
      () =>
        expect(
          canvas.getAllByText(/Queda 1 ingreso sin enviar y el puesto cierra a las \d{2}:\d{2}\. Buscá señal/)
            .length,
        ).toBeGreaterThan(0),
      { timeout: 5000 },
    )
  },
}

/**
 * Sin señal, el código dictado no se puede validar: la lista ya no lo trae.
 * El puesto pide el QR en vez de decir que la persona no está.
 */
export const SinRespuestaCodigoDictado = {
  args: { eventSlug: OFFLINE_SLUG, zoneName: 'Puerta Norte' },
  beforeEach: mockServerDown,
  play: async ({ canvasElement }) => {
    await waitFor(async () => expect(await getAllowlist(OFFLINE_SLUG)).toBeTruthy(), { timeout: 15000 })
    const canvas = await scanByCode(canvasElement, 'K4M-7QP')
    // El veredicto visible: la región que lee el lector de pantalla repite el
    // mismo texto fuera de la vista.
    await waitFor(
      () =>
        expect(canvasElement.querySelector('.station-result__verdict')).toHaveTextContent(
          /Sin señal el código dictado no se valida/,
        ),
      { timeout: 15000 },
    )
    await expect(canvas.queryByText('Lucía Ferraro')).not.toBeInTheDocument()
  },
}

/*
 * Matriz puesto × credencial. La persona tiene la forma exacta que arma
 * `stationPerson` en server/routes/tickets.js: el atleta trae categoría y
 * división; una entrada trae su credencial (GENERAL, ENTRENADOR) y el tipo,
 * y la entrada en calor sale del alcance de la credencial. El servidor manda
 * la persona también en los rechazos, así quien escanea ve a quién rechazó.
 */
const ATHLETE = {
  kind: 'athlete',
  name: 'Martina Rivas',
  detail: 'Raw · Open',
  warmup: { allowed: true, reason: 'competes' },
  portrait: null,
}
const SPECTATOR = {
  kind: 'ticket',
  name: 'Lucía Ferraro',
  credential: 'GENERAL',
  detail: 'Entrada general',
  warmup: { allowed: false, reason: 'not_included' },
  portrait: null,
}
const COACH = {
  kind: 'ticket',
  name: 'Coach Gómez',
  credential: 'ENTRENADOR',
  detail: 'Entrenadores',
  warmup: { allowed: true, reason: 'credential' },
  portrait: null,
}

function scanStory(zoneName, outcome, person, verdict, extra = {}) {
  return {
    args: { zoneName },
    beforeEach: mockStation({ outcome, person, ...extra }),
    play: async ({ canvasElement }) => {
      const canvas = await scanByCode(canvasElement)
      await waitFor(() => expect(canvas.getByText(person.name)).toBeInTheDocument())
      // Un rechazo que se sabe sin escribir sale directo, sin ficha que confirmar.
      if (!PREVIEW_FINAL.has(outcome)) await confirmEntry(canvas)
      await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent(verdict))
      if (PREVIEW_FINAL.has(outcome)) {
        await expect(canvas.queryByRole('button', { name: /confirmar ingreso/i })).not.toBeInTheDocument()
      }
    },
  }
}

/** Puerta principal: el atleta inscripto entra con su credencial. */
export const PuertaAtleta = scanStory('Puerta principal', 'checked_in', ATHLETE, 'Ingreso registrado')

/** Puerta principal: el espectador entra; la entrada en calor no la incluye. */
export const PuertaEspectador = scanStory('Puerta principal', 'checked_in', SPECTATOR, 'Ingreso registrado')

/** Puerta principal: el entrenador entra y su credencial abre la entrada en calor. */
export const PuertaEntrenador = scanStory('Puerta principal', 'checked_in', COACH, 'Ingreso registrado')

/** Entrada en calor: el entrenador con entrada paga pasa. */
export const CalorEntrenador = scanStory('Entrada en calor', 'checked_in', COACH, 'Ingreso registrado')

/** Entrada en calor: una entrada de público no abre esta zona. */
export const CalorEspectadorRechazado = scanStory(
  'Entrada en calor',
  'wrong_zone',
  SPECTATOR,
  'no abre esta zona',
)

/** Entrada en calor: el atleta que hoy no compite ni entrena a nadie. */
export const CalorAtletaOtroDia = scanStory(
  'Entrada en calor',
  'wrong_zone',
  { ...ATHLETE, warmup: { allowed: false, reason: 'not_today' } },
  'no abre esta zona',
)

/** Seguridad mira la foto y no coincide: no pasa y no se registra nada. */
export const FichaRechazada = {
  beforeEach: mockStation({ outcome: 'checked_in', person: ATHLETE }),
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement)
    await canvas.findByRole('button', { name: /confirmar ingreso/i }, { timeout: 15000 })
    await userEvent.click(canvas.getByRole('button', { name: /^no pasa$/i }))
    await waitFor(() =>
      expect(canvas.getByRole('status')).toHaveTextContent('No pasa · el ingreso no se registró'),
    )
    await expect(stationCommits).toHaveLength(0)
    // Queda en la auditoría como decisión del puesto.
    await waitFor(() => expect(stationDenials).toHaveLength(1))
  },
}

/** Esc cierra la ficha sin registrar (teclado o lector USB). */
export const FichaEscape = {
  beforeEach: mockStation({ outcome: 'checked_in', person: COACH }),
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement)
    await canvas.findByRole('button', { name: /confirmar ingreso/i }, { timeout: 15000 })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(canvas.queryByRole('button', { name: /confirmar ingreso/i })).not.toBeInTheDocument())
    await expect(stationCommits).toHaveLength(0)
  },
}

/** La ficha esperando a Seguridad: foto, credencial y los dos botones; nada registrado. */
export const FichaPorConfirmar = {
  beforeEach: mockStation({ outcome: 'checked_in', person: ATHLETE }),
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement)
    const confirm = await canvas.findByRole('button', { name: /confirmar ingreso/i }, { timeout: 15000 })
    await waitFor(() => expect(confirm).toHaveFocus())
    await expect(canvas.getByRole('status')).toHaveTextContent('Cotejá y confirmá el ingreso')
    await expect(stationCommits).toHaveLength(0)
  },
}

/**
 * Hoja de práctica (QR de entrenamiento): el puesto muestra la ficha real del
 * tipo con la franja "Práctica", y confirmar no le pide nada al servidor.
 */
export const PracticaEspectador = {
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement, 'PRA-ESP')
    await waitFor(() => expect(canvas.getByText('Espectador de práctica')).toBeInTheDocument())
    await expect(canvas.getByText('Práctica')).toBeInTheDocument()
    await confirmEntry(canvas)
    await waitFor(() =>
      expect(canvas.getByRole('status')).toHaveTextContent(/^Práctica: no entró nadie · /),
    )
    await expect(stationPosts).toHaveLength(0)
  },
}

/** QR de práctica del atleta, leído como lo entrega la cámara; "No pasa" tampoco se audita. */
export const PracticaAtletaRechazo = {
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement, 'PLU-PRACTICA:atleta:03')
    await waitFor(() => expect(canvas.getByText('Atleta de práctica')).toBeInTheDocument())
    await userEvent.click(canvas.getByRole('button', { name: /^no pasa$/i }))
    await waitFor(() =>
      expect(canvas.getByRole('status')).toHaveTextContent('No pasa · el ingreso no se registró'),
    )
    await expect(stationPosts).toHaveLength(0)
  },
}

/**
 * En la entrada en calor el espectador de práctica sale en ámbar al leerse,
 * sin ficha para confirmar: igual que el real (el servidor lo frena en el preview).
 */
export const PracticaEspectadorEnCalor = {
  beforeEach: mockStation({ outcome: 'checked_in' }, { zoneScope: 'athletes_coaches' }),
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement, 'PRA-ESP')
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('no abre esta zona'))
    await expect(canvas.queryByRole('button', { name: /confirmar ingreso/i })).not.toBeInTheDocument()
    await expect(stationPosts).toHaveLength(0)
  },
}

/** El atleta de práctica sí abre la entrada en calor: ficha, confirmar y verde. */
export const PracticaAtletaEnCalor = {
  beforeEach: mockStation({ outcome: 'checked_in' }, { zoneScope: 'athletes_coaches' }),
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement, 'PRA-ATE')
    await waitFor(() => expect(canvas.getByText('Atleta de práctica')).toBeInTheDocument())
    await confirmEntry(canvas)
    await waitFor(() =>
      expect(canvas.getByRole('status')).toHaveTextContent(/^Práctica: no entró nadie · /),
    )
    await expect(stationPosts).toHaveLength(0)
  },
}

/** Un número de socio tipeado no se busca (privacidad): ámbar y a la mesa, sin pedir nada. */
export const NumeroDeSocioALaMesa = {
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement, '26 865')
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('No se busca por número de socio. Pedí el QR'))
    await expect(stationPosts).toHaveLength(0)
  },
}


/**
 * Con señal pero frenado por el límite de pedidos (429), con la lista
 * guardada: un código dictado pide esperar, no dice "sin señal".
 */
export const CodigoDictadoLimiteDePedidos = {
  args: { eventSlug: OFFLINE_SLUG, zoneName: 'Puerta Norte' },
  beforeEach: () => mockServerDown({ rateLimited: true }),
  play: async ({ canvasElement }) => {
    await waitFor(async () => expect(await getAllowlist(OFFLINE_SLUG)).toBeTruthy(), { timeout: 15000 })
    await scanByCode(canvasElement, 'K4M-7QP')
    const verdict = () => canvasElement.querySelector('.station-result__verdict')
    await waitFor(() => expect(verdict()).toHaveTextContent(/Esperá un momento/), { timeout: 15000 })
    await expect(verdict()).not.toHaveTextContent(/Sin señal/)
  },
}

/** Cuerpos de los pedidos al puesto en las historias de DNI. */
const dniBodies = []

/**
 * Puesto con la API simulada para la búsqueda por DNI: la vista previa
 * identifica (o el freno responde 429) y se guarda cada cuerpo para revisar
 * que la pestaña DNI mande la marca de tipeado.
 */
function mockDniStation({ throttled = false } = {}) {
  return () => {
    const original = globalThis.fetch
    dniBodies.length = 0
    globalThis.fetch = async (input, init) => {
      const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
      const snapshot = { closesAt: '2099-12-07T03:00:00.000Z', serverNow: new Date().toISOString() }
      if (url.includes('/api/tickets/checkin/station/')) {
        if (url.endsWith('/allowlist') || url.endsWith('/sync') || url.endsWith('/door-list')) {
          return new Response(null, { status: 503 })
        }
        return json(snapshot)
      }
      if (url.endsWith('/api/tickets/checkin/station')) {
        const body = JSON.parse(init?.body ?? '{}')
        dniBodies.push(body)
        if (throttled) {
          return new Response(JSON.stringify({ code: 'dni_throttled' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (body.mode === 'preview') return json({ outcome: 'identified', person: SPECTATOR, ...snapshot })
        return json({ outcome: 'checked_in', person: SPECTATOR, ...snapshot })
      }
      return original(input, init)
    }
    return () => {
      globalThis.fetch = original
    }
  }
}

async function searchByDni(canvasElement, dni = '30111222') {
  const canvas = within(canvasElement)
  await userEvent.click(await canvas.findByRole('tab', { name: /dni/i }))
  await userEvent.type(await canvas.findByLabelText(/dni de la persona/i), dni)
  await userEvent.click(canvas.getByRole('button', { name: /^buscar$/i }))
  return canvas
}

/**
 * DNI tipeado que encuentra una entrada: la ficha pide el documento ANTES de
 * los botones, y el pedido viaja con la marca de tipeado (el servidor rechaza
 * un DNI sin ella, por si lo leyó la cámara de un QR impreso).
 */
export const DniEncontradoPideDocumento = {
  args: { zoneName: 'Puerta principal' },
  beforeEach: mockDniStation(),
  play: async ({ canvasElement }) => {
    const canvas = await searchByDni(canvasElement)
    const note = await canvas.findByRole('note', {}, { timeout: 15000 })
    await expect(note).toHaveTextContent(/encontrado por dni/i)
    const confirm = canvas.getByRole('button', { name: /confirmar ingreso/i })
    // Se lee antes de confirmar: el aviso va arriba de los botones.
    await expect(note.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expect(dniBodies[0]).toMatchObject({ code: 'DNI:30111222', mode: 'preview', dniEntry: 'typed' })
  },
}

/**
 * Muchas búsquedas por DNI seguidas: el freno no dice "esperá", dice qué
 * hacer (QR, código, planilla o mesa) y no abre ninguna ficha.
 */
export const DniFrenoDeBusquedas = {
  args: { zoneName: 'Puerta principal' },
  beforeEach: mockDniStation({ throttled: true }),
  play: async ({ canvasElement }) => {
    const canvas = await searchByDni(canvasElement)
    // Título corto en la banda y qué hacer debajo (el anuncio lee los dos).
    const verdict = await canvas.findByText(/^búsquedas por dni en pausa$/i, { selector: 'strong' }, { timeout: 10000 })
    await waitFor(() => expect(verdict).toBeVisible())
    await waitFor(() =>
      expect(canvas.getByText(/pedí el qr o el código xxx-xxx/i, { selector: 'p.station-result__next' })).toBeVisible(),
    )
    await expect(canvas.getByRole('status')).toHaveTextContent(/en pausa\. se frena unos minutos/i)
    await expect(canvas.queryByRole('button', { name: /confirmar ingreso/i })).toBeNull()
  },
}

/*
 * Rechazos sin ficha (13/12): cada uno dice qué fue y ofrece buscar a la
 * persona por DNI o nombre en «Aprobar QRs». Ninguno muestra datos de nadie.
 */
const REJECTION_TOKEN = 'c0ffee00-1234-4abc-8def-0123456789ab'
// Pegado entero, como lo entrega un lector: el campo tipeado da formato de
// código de puerta y no deja escribir un token completo.
const REJECTION_LINK = `https://www.powerliftingunited.ar/credencial?credencial=${REJECTION_TOKEN}&tipo=ticket`

function rejectionStory(code, response, title, extra) {
  return {
    args: { zoneName: 'Puerta principal', eventTitle: 'Pitbull Classic 2026', onSellAtDoor: async () => ({}) },
    beforeEach: mockStation(response),
    play: async ({ canvasElement }) => {
      const canvas = await scanByCode(canvasElement, code)
      const verdict = await canvas.findByText(title, { selector: 'strong' }, { timeout: 10000 })
      await waitFor(() => expect(verdict).toBeVisible())
      const search = canvas.getByRole('button', { name: 'Buscar por DNI o nombre' })
      await expect(search).toBeVisible()
      await expect(canvas.queryByRole('button', { name: /confirmar ingreso/i })).toBeNull()
      await extra?.(canvas, search)
    },
  }
}

export const RechazoNoEsDePlu = rejectionStory(
  'https://example.com/promo',
  { outcome: 'invalid' },
  'Este QR no es una entrada de PLU',
)

export const RechazoNoSeLeyoBien = rejectionStory(
  `https://www.powerliftingunited.ar/credencial?credencial=${REJECTION_TOKEN.slice(0, 13)}`,
  { outcome: 'invalid' },
  'No se leyó bien: acercá la pantalla o subí el brillo',
)

export const RechazoOtroEvento = rejectionStory(
  REJECTION_LINK,
  { outcome: 'other_event' },
  'Este QR es de otro evento',
)

export const RechazoQrReemplazado = rejectionStory(
  REJECTION_LINK,
  { outcome: 'invalid', reason: 'reissued' },
  'Este QR fue reemplazado: pedí el último que le llegó por mail',
)

/** «Buscar por DNI o nombre» abre «Aprobar QRs» con el foco en la búsqueda, vacía. */
export const RechazoEntradaNoEncontrada = rejectionStory(
  REJECTION_LINK,
  { outcome: 'not_found' },
  'Entrada no encontrada',
  async (canvas, search) => {
    await userEvent.click(search)
    const field = await within(document.body).findByLabelText(/dni, nombre, mail o código/i, {}, { timeout: 10000 })
    await waitFor(() => expect(field).toHaveFocus())
    await expect(field).toHaveValue('')
  },
)
