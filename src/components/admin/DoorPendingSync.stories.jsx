import { LogOut } from 'lucide-react'
import { expect, userEvent, within } from 'storybook/test'
import '../../styles/pages/admin.css'
import '../../styles/pages/checkin-app.css'
import {
  downloadAllowlist,
  enqueueCheckin,
  listPending,
  removePending,
} from '../../lib/offlineCheckinDb.js'
import DoorPendingSync from './DoorPendingSync.jsx'

/**
 * Chip "por sincronizar" de la cabecera del puesto. Personas ficticias,
 * guardadas en el IndexedDB del navegador de Storybook con un evento propio.
 */
const EVENT = 'storybook-door-pending'

async function seedQueue() {
  for (const entry of await listPending(EVENT)) await removePending(entry.localId)
  await downloadAllowlist(EVENT, {
    tickets: [
      { ticketId: 'sb-t1', qrToken: 'sb-token-ana', attendeeName: 'Ana Pérez', attendeeDocumentLast4: '4321', ticketTypeName: 'Público general', status: 'emitida' },
      { ticketId: 'sb-t2', qrToken: 'sb-token-coach', attendeeName: 'Carla Gómez', attendeeDocumentLast4: '1108', ticketTypeName: 'Entrenador 1 día', status: 'emitida' },
    ],
    registrations: [
      { registrationId: 'sb-r1', athleteName: 'Bruno Díaz', documentLast4: '9876', category: 'Open', division: '93 kg', status: 'confirmada' },
    ],
  })
  await enqueueCheckin({ eventSlug: EVENT, kind: 'ticket', qrToken: 'sb-token-ana', gate: 'Puerta 1', label: 'TCK-AAA111' })
  await enqueueCheckin({ eventSlug: EVENT, kind: 'registration', registrationId: 'sb-r1', gate: 'Puerta 1' })
  await enqueueCheckin({ eventSlug: EVENT, kind: 'ticket', qrToken: 'sb-token-coach', gate: 'Puerta 1', label: 'TCK-CCC333' })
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
              <span className="checkin-app__station-area">Área de seguridad</span>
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
  await userEvent.click(await canvas.findByRole('button', { name: /sincronizar|to sync|enviando|sending/i }))
  await expect(await canvas.findByText('Ana Pérez')).toBeVisible()
  await expect(canvas.getByText(/DNI ···9876/)).toBeVisible()
}

/** Sin señal: la cifra arriba a la derecha y, al tocarla, quiénes son. */
export const SinConexion = { play: openList }

export const SinConexionCerrado = {}

/** Volvió la señal: se están mandando. */
export const Enviando = { args: { isOnline: true, syncing: true }, play: openList }

/** En línea y sin nada en el teléfono: el chip no ocupa lugar. */
export const EnLineaSinPendientes = { args: { isOnline: true, pendingCount: 0 }, loaders: [] }
