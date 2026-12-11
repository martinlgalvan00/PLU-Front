import { LogOut } from 'lucide-react'
import { expect, userEvent, within } from 'storybook/test'
import '../../styles/pages/admin.css'
import '../../styles/pages/checkin-app.css'
import {
  addResolvedConflict,
  downloadAllowlist,
  enqueueCheckin,
  listPending,
  removePending,
} from '../../lib/offlineCheckinDb.js'
import { setOfflineCheckinOwner } from '../../lib/offlineCheckinOwner.js'
import DoorPendingSync from './DoorPendingSync.jsx'

/**
 * Chip "por sincronizar" de la cabecera del puesto. Personas ficticias,
 * guardadas en el IndexedDB del navegador de Storybook con un evento propio.
 */
const EVENT = 'storybook-door-pending'

async function seedQueue() {
  // El dueño de la cola es global al módulo: cada story arranca sin sesión.
  setOfflineCheckinOwner(null)
  for (const entry of await listPending(EVENT)) await removePending(entry.localId)
  await downloadAllowlist(EVENT, {
    tickets: [
      {
        ticketId: 'sb-t1',
        qrToken: 'sb-token-ana',
        attendeeName: 'Ana Pérez',
        attendeeDocumentLast4: '4321',
        ticketTypeName: 'Público general',
        status: 'emitida',
      },
      {
        ticketId: 'sb-t2',
        qrToken: 'sb-token-coach',
        attendeeName: 'Carla Gómez',
        attendeeDocumentLast4: '1108',
        ticketTypeName: 'Entrenador 1 día',
        status: 'emitida',
      },
    ],
    registrations: [
      {
        registrationId: 'sb-r1',
        athleteName: 'Bruno Díaz',
        documentLast4: '9876',
        category: 'Open',
        division: '93 kg',
        status: 'confirmada',
      },
    ],
  })
  await enqueueCheckin({
    eventSlug: EVENT,
    kind: 'ticket',
    qrToken: 'sb-token-ana',
    gate: 'Puerta 1',
    label: 'TCK-AAA111',
  })
  await enqueueCheckin({
    eventSlug: EVENT,
    kind: 'registration',
    registrationId: 'sb-r1',
    gate: 'Puerta 1',
  })
  await enqueueCheckin({
    eventSlug: EVENT,
    kind: 'ticket',
    qrToken: 'sb-token-coach',
    gate: 'Puerta 1',
    label: 'TCK-CCC333',
  })
  return {}
}

export default {
  title: 'Admin/Seguridad/Por sincronizar',
  component: DoorPendingSync,
  parameters: { layout: 'fullscreen' },
  loaders: [seedQueue],
  decorators: [
    (Story) => (
      <div className="checkin-app checkin-app--station" style={{ minHeight: 560 }}>
        <header className="checkin-app__top">
          <div className="checkin-app__brand">
            <div className="checkin-app__brand-copy">
              <span className="checkin-app__station-area">Tu puesto</span>
              <strong>Puerta 1</strong>
            </div>
          </div>
          <div className="checkin-app__top-actions">
            <Story />
            <button type="button" className="checkin-app__exit" aria-label="Salir">
              <LogOut size={16} aria-hidden />
              <span>Salir</span>
            </button>
          </div>
        </header>
      </div>
    ),
  ],
  args: { eventSlug: EVENT, isOnline: false, pendingCount: 3, syncing: false, onSync: () => {} },
}

async function openList({ canvasElement }) {
  const canvas = within(canvasElement)
  await userEvent.click(
    await canvas.findByRole('button', { name: /sincronizar|to sync|enviando|sending/i }),
  )
  await expect(await canvas.findByText('Ana Pérez')).toBeVisible()
  await expect(canvas.getByText(/DNI ···9876/)).toBeVisible()
}

/** Sin señal: la cifra arriba a la derecha y, al tocarla, quiénes son. */
export const SinConexion = { play: openList }

export const SinConexionCerrado = {}

/**
 * Sin señal y nada guardado todavía: el panel dice "Sin señal" y que se puede
 * seguir escaneando, sin un "(0)" que no informa.
 */
export const SinConexionSinGuardados = {
  args: { eventSlug: 'storybook-door-offline-empty', pendingCount: 0 },
  loaders: [],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /sin conexión|offline/i }))
    const panel = await canvas.findByRole('region', { name: /sin señal|no signal/i })
    await expect(within(panel).getByText(/seguí escaneando|keep scanning/i)).toBeVisible()
    await expect(within(panel).queryByText(/\(0\)/)).toBeNull()
  },
}

/** Volvió la señal: se están mandando. */
export const Enviando = { args: { isOnline: true, syncing: true }, play: openList }

/** En línea y sin nada en el teléfono: el chip no ocupa lugar. */
export const EnLineaSinPendientes = { args: { isOnline: true, pendingCount: 0 }, loaders: [] }

const HELD_EVENT = 'storybook-door-held'

/**
 * Ingresos que registró otra cuenta en este teléfono (H9). La cuenta A cargó
 * dos sin señal y cerró sesión; ahora está B. No se mandan con la sesión de B:
 * quedan retenidos para A y el chip lo dice, sin nombres ni códigos.
 */
async function seedHeld() {
  setOfflineCheckinOwner('sb-cuenta-a')
  for (const entry of await listPending(HELD_EVENT)) await removePending(entry.localId)
  await enqueueCheckin({
    eventSlug: HELD_EVENT,
    kind: 'ticket',
    qrToken: 'sb-held-1',
    gate: 'Puerta 1',
    label: 'TCK-HHH111',
  })
  await enqueueCheckin({
    eventSlug: HELD_EVENT,
    kind: 'ticket',
    qrToken: 'sb-held-2',
    gate: 'Puerta 1',
    label: 'TCK-HHH222',
  })
  setOfflineCheckinOwner('sb-cuenta-b')
  return {}
}

export const IngresosDeOtraCuenta = {
  args: { eventSlug: HELD_EVENT, isOnline: true, pendingCount: 0 },
  loaders: [seedHeld],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByRole('button', { name: /otra cuenta|another account/i }),
    )
    // El chip y el título del panel dicen lo mismo: se verifica el panel
    // abierto y la explicación de cuándo se envían.
    const panel = await canvas.findByRole('region', { name: /otra cuenta|another account/i })
    await expect(panel).toBeVisible()
    await expect(
      within(panel).getByText(/esa cuenta vuelva a entrar|that account signs in again/i),
    ).toBeVisible()
  },
}

const REVIEW_EVENT = 'storybook-door-review'

/**
 * Volvió la señal y el servidor no registró dos ingresos hechos sin señal:
 * Ana ya había entrado por otra puerta y la credencial de Bruno estaba fuera de
 * vigencia. El chip se pone en rojo hasta que se abre la lista.
 */
async function seedReview() {
  setOfflineCheckinOwner(null)
  for (const entry of await listPending(REVIEW_EVENT)) await removePending(entry.localId)
  window.localStorage.removeItem(`plu.door.reviewSeen.${REVIEW_EVENT}.sin-cuenta`)
  await downloadAllowlist(REVIEW_EVENT, {
    tickets: [
      {
        ticketId: 'sb-rv-t1',
        ticketCode: 'TCK-RRR111',
        attendeeName: 'Ana Pérez',
        ticketTypeName: 'Público general',
        status: 'emitida',
      },
    ],
    registrations: [
      { registrationId: 'sb-rv-r1', athleteName: 'Bruno Díaz', status: 'confirmada' },
    ],
  })
  const now = Date.now()
  await addResolvedConflict({
    localId: 'sb-rv-1',
    eventSlug: REVIEW_EVENT,
    kind: 'ticket',
    label: 'TCK-RRR111',
    gate: 'Puerta 1',
    queuedAt: new Date(now - 20 * 60_000).toISOString(),
    reason: 'PLU06',
  })
  await addResolvedConflict({
    localId: 'sb-rv-2',
    eventSlug: REVIEW_EVENT,
    kind: 'registration',
    registrationId: 'sb-rv-r1',
    gate: 'Puerta 1',
    queuedAt: new Date(now - 12 * 60_000).toISOString(),
    reason: 'PLU14',
  })
  return {}
}

export const ParaRevisar = {
  args: { eventSlug: REVIEW_EVENT, isOnline: true, pendingCount: 0 },
  loaders: [seedReview],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /2 para revisar|2 to review/i }))
    const panel = await canvas.findByRole('region', { name: /todo enviado|everything sent/i })
    await expect(within(panel).getByText('Ana Pérez')).toBeVisible()
    await expect(within(panel).getByText(/otra puerta|another gate/i)).toBeVisible()
    await expect(within(panel).getByText('Bruno Díaz')).toBeVisible()
  },
}
