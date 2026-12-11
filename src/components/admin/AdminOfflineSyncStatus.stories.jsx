import '../../styles/pages/admin.css'
import '../../styles/pages/checkin-app.css'
import AdminOfflineSyncStatus from './AdminOfflineSyncStatus.jsx'

/*
 * Estado de la lista y de la cola en la app de puerta, en cada situación que
 * puede ver quien escanea. Se monta como en la puerta: dentro de
 * `.checkin-app`, en la columna del escáner y en versión compacta.
 */

const SAVED_AT = '2026-12-12T15:02:00Z'
const noop = async () => {}

const queueLog = [
  { localId: 'q1', label: 'Valentina Sosa · DNI ···3558', status: 'pending', at: '2026-12-12T15:20:00Z', gate: 'Puerta general' },
  { localId: 'q2', label: 'Joaquín Herrera · DNI ···6120', status: 'pending', at: '2026-12-12T15:21:00Z', gate: 'Puerta general' },
  { localId: 'q3', label: 'Camila Benítez · DNI ···0987', status: 'synced', at: '2026-12-12T15:05:00Z', gate: 'Puerta general' },
]

export default {
  title: 'Admin/Puerta/Estado sin conexión',
  component: AdminOfflineSyncStatus,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="checkin-app checkin-app--scan" style={{ minHeight: 'auto' }}>
        <main className="checkin-app__main">
          <section className="checkin-app__scan-primary" style={{ maxWidth: 560 }}>
            <Story />
          </section>
        </main>
      </div>
    ),
  ],
  args: {
    compact: true,
    conflictCount: 0,
    conflicts: [],
    downloadAllowlist: noop,
    failedCount: 0,
    isOnline: true,
    lastDownloadedAt: SAVED_AT,
    lastSyncedAt: SAVED_AT,
    onReloadAndSync: noop,
    pendingCount: 0,
    queueLog: [],
    syncNow: noop,
    syncing: false,
    workList: true,
  },
}

/** Recién abierta, sin la lista guardada todavía (o la descarga falló). */
export const SinLista = {
  args: { lastDownloadedAt: null, lastSyncedAt: null, workList: false },
}

/** Se cortó la señal con la lista ya guardada: se sigue escaneando. */
export const SinSenal = {
  args: { isOnline: false },
}

/** Sin señal y con ingresos esperando en el teléfono. */
export const SinSenalConPendientes = {
  args: { isOnline: false, pendingCount: 2, queueLog },
}

/** Volvió la señal: la cola se está enviando sola. */
export const Enviando = {
  args: { pendingCount: 2, queueLog, syncing: true },
}

/** Sin señal y sin lista: no hay contra qué validar. */
export const SinSenalSinLista = {
  args: { isOnline: false, lastDownloadedAt: null, lastSyncedAt: null },
}

/** La sesión venció con ingresos sin enviar. */
export const SesionVencida = {
  args: { pendingCount: 2, queueLog, syncIssue: 'auth', onReauthenticate: () => {} },
}

/** Tres intentos fallidos y conflictos que volvieron del servidor. */
export const FallidosYConflictos = {
  args: {
    failedCount: 1,
    onRetryExhausted: () => {},
    conflictCount: 1,
    conflicts: [
      { localId: 'c1', label: 'Tomás Medina · DNI ···5231', reason: 'PLU06', gate: 'Puerta 2', queuedAt: '2026-12-12T15:10:00Z' },
    ],
    queueLog: [{ ...queueLog[0], status: 'exhausted' }],
  },
}
