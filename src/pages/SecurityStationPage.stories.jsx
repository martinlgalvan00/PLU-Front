import { expect, userEvent, waitFor, within } from 'storybook/test'
import {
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

function mockStation(scanResponse) {
  return () => {
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
      const snapshot = { closesAt: '2099-12-07T03:00:00.000Z', serverNow: new Date().toISOString() }
      if (url.includes('/api/tickets/checkin/station/')) {
        // La lista sin señal y la sincronización no son parte de estas historias.
        if (url.endsWith('/allowlist') || url.endsWith('/sync')) return new Response(null, { status: 503 })
        return json(snapshot)
      }
      if (url.endsWith('/api/tickets/checkin/station')) return json({ ...scanResponse, ...snapshot })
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
  await userEvent.click(canvas.getByRole('button', { name: /^registrar$/i }))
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
    await expect(canvas.getByRole('status')).toHaveTextContent('Ingreso registrado')
    await expect(canvas.getByText(/Sí · compite hoy/)).toBeInTheDocument()
  },
}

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
    previous: { at: '2026-08-15T13:20:00.000Z', gate: 'Puerta principal' },
  }),
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement)
    await waitFor(() =>
      expect(canvas.getByText('Ingresó a las 10:20 por Puerta principal')).toBeInTheDocument(),
    )
    await expect(canvas.getByRole('status')).toHaveTextContent('Ya ingresó')
  },
}

const OFFLINE_SLUG = 'torneo-sin-respuesta'
const OFFLINE_QR = 'b2222222-2222-4222-8222-222222222222'

/**
 * Servidor caído para escanear, con la lista ya guardada: sigue con la lista.
 * La lista es la v2 que manda el servidor: la huella del QR y el id de la
 * entrada, sin el token ni el código dictado en claro.
 */
function mockServerDown() {
  const original = globalThis.fetch
  const salt = doorPrivacySalt(OFFLINE_SLUG)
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
          },
        ],
        registrations: [],
        competitorDoorWindow: null,
        serverNow: new Date().toISOString(),
      })
    }
    if (url.endsWith(`/checkin/station/${OFFLINE_SLUG}`)) {
      return json({
        closesAt: '2099-12-07T03:00:00.000Z',
        serverNow: new Date().toISOString(),
        zoneScope: 'gate_tickets',
      })
    }
    if (url.includes('/api/tickets/checkin/station')) throw new TypeError('Failed to fetch')
    return original(input, init)
  }
  return async () => {
    globalThis.fetch = original
    const pending = await listPending(OFFLINE_SLUG).catch(() => [])
    await Promise.all(pending.map((entry) => removePending(entry.localId)))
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
    await expect(canvas.getByText('Pasa · guardado sin señal')).toBeInTheDocument()
    await expect(canvas.getByText(/Se confirma cuando vuelva internet/)).toBeInTheDocument()
    // La cola se relee de IndexedDB después de guardar el ingreso: la línea de estado llega un tick más tarde.
    await waitFor(
      () => expect(canvas.getByText(/Sin respuesta del servidor · 1 ingreso\(s\) por enviar/)).toBeInTheDocument(),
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
    await waitFor(
      () => expect(canvas.getByText(/Sin señal el código dictado no se valida/)).toBeInTheDocument(),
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
      await expect(canvas.getByRole('status')).toHaveTextContent(verdict)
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
