import { apiGet, apiPost } from '../lib/api.js'

/**
 * Pide al servidor que corra las tareas programadas que ya les toca
 * (recuperar pagos, vencer reservas, mails pendientes, bajas de cuentas
 * temporales). Es la vía que no depende de CRON_SECRET en Vercel: el servidor
 * decide qué corre y cada cuánto; acá sólo se avisa que el panel está abierto.
 * La corrida puede tardar hasta ~40 s, por eso el plazo propio.
 */
export function runPendingMaintenance() {
  return apiPost('/api/admin-maintenance/run', {}, { timeoutMs: 60_000 })
}

/**
 * Estado del sistema: base, tareas programadas, comprobantes sin revisar,
 * pagos de Mercado Pago trabados, mails con QR no entregados y las alarmas
 * que dispararía el aviso por mail. Sólo lectura.
 */
export function fetchSystemHealth({ signal } = {}) {
  return apiGet('/api/admin-maintenance/health', { signal })
}
