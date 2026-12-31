import { createHash } from 'node:crypto'
import { readJobRuns } from '../../lib/jobRuns.js'
import { logger } from '../../lib/logger.js'
import { classifyEmailDeliveryError } from '../../../shared/emailDeliveryErrors.js'

/**
 * Foto operativa de producción: lo que el 12/12 sólo se veía corriendo
 * consultas a mano (comprobantes esperando, pagos de Mercado Pago trabados,
 * mails con QR que no llegaron, tareas que no corren, conexiones de la base).
 * La usan las alarmas por mail (jobs/opsWatchdogJob.js) y el estado del
 * sistema del panel. Cada lectura es independiente: si una falla, esa parte
 * sale como `null` y el resto igual.
 */

const MINUTE = 60_000

/** Umbrales de alarma. Con números, no con adjetivos: es lo que se revisa. */
export const OPS_THRESHOLDS = Object.freeze({
  // Una foto de transferencia sin revisar después de esto es un QR que no llega.
  transferProofMinutes: 20,
  // La reserva de una entrada dura 20 min: un pago de Mercado Pago que sigue
  // pendiente a la hora no se va a resolver solo.
  mercadoPagoPendingMinutes: 60,
  // Una tarea está atrasada si no terminó bien en 3 intervalos (mínimo 30 min).
  jobLateFactor: 3,
  jobLateMinMinutes: 30,
  // Conexiones de la base: la instancia Nano tiene 60.
  dbConnectionsRatio: 0.8,
})

// Las que, paradas, dejan plata o entradas sin resolver.
export const CRITICAL_JOBS = Object.freeze([
  'payment-recovery',
  'ticket-reveal',
  'email-dispatch',
  'payment-order-expiry',
  'ticket-order-reminder',
])

const QR_MAIL_FAILED = ['bounced', 'suppressed', 'failed']

function minutesSince(iso, now) {
  const at = iso ? new Date(iso).getTime() : NaN
  return Number.isFinite(at) ? Math.max(0, Math.round((now.getTime() - at) / MINUTE)) : null
}

async function guarded(label, read) {
  try {
    return await read()
  } catch (error) {
    logger.warn('ops_health.read_failed', { part: label, message: error?.message })
    return null
  }
}

async function readTransferProofs(client, now) {
  const { data, count, error } = await client
    .from('ticket_orders')
    .select('payment_proof_uploaded_at', { count: 'exact' })
    .eq('status', 'pendiente')
    .eq('manual_payment_channel', 'bank_transfer')
    .not('payment_proof_uploaded_at', 'is', null)
    .order('payment_proof_uploaded_at', { ascending: true })
    .limit(1)
  if (error) throw error
  return { count: count ?? 0, oldestMinutes: minutesSince(data?.[0]?.payment_proof_uploaded_at, now) }
}

async function readMercadoPagoPending(client, now) {
  const olderThan = new Date(now.getTime() - OPS_THRESHOLDS.mercadoPagoPendingMinutes * MINUTE).toISOString()
  const since = new Date(now.getTime() - 48 * 60 * MINUTE).toISOString()
  const { data, count, error } = await client
    .from('ticket_orders')
    .select('created_at', { count: 'exact' })
    .eq('status', 'pendiente')
    .is('manual_payment_channel', null)
    .lt('created_at', olderThan)
    .gt('created_at', since)
    .order('created_at', { ascending: true })
    .limit(1)
  if (error) throw error
  return { count: count ?? 0, oldestMinutes: minutesSince(data?.[0]?.created_at, now) }
}

async function readQrMailFailures(client, now) {
  const since = new Date(now.getTime() - 24 * 60 * MINUTE).toISOString()
  const { data, error } = await client
    .from('transactional_email_logs')
    .select('entity_id, status, error, error_code, created_at')
    .eq('template_key', 'ticket_confirmation')
    .in('status', QR_MAIL_FAILED)
    .gt('created_at', since)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) throw error
  const rows = data ?? []
  const ids = [...new Set(rows.map((row) => row.entity_id).filter(Boolean))]
  let references = new Map()
  if (ids.length) {
    const orders = await client.from('ticket_orders').select('id, reference').in('id', ids)
    if (!orders.error) references = new Map((orders.data ?? []).map((order) => [order.id, order.reference]))
  }
  // Sin el mail del comprador: el aviso va a admins y alcanza con la compra.
  return {
    count: rows.length,
    recent: rows.slice(0, 5).map((row) => {
      const diagnosis = classifyEmailDeliveryError(row.error, row.error_code)
      return {
        reference: references.get(row.entity_id) ?? null,
        status: row.status,
        reasonCode: diagnosis?.code ?? null,
        at: row.created_at,
      }
    }),
  }
}

async function readDatabase(prisma) {
  if (typeof prisma?.$queryRawUnsafe !== 'function') return null
  const started = Date.now()
  const [row] = await prisma.$queryRawUnsafe(
    `select count(*)::int as used, current_setting('max_connections')::int as max from pg_stat_activity`,
  )
  return { latencyMs: Date.now() - started, connections: { used: Number(row?.used ?? 0), max: Number(row?.max ?? 0) } }
}

/** Estado de cada tarea programada a partir de `job_runs`. */
export function describeJobs(schedule, runs, now) {
  return schedule
    .filter((job) => job.enabled && !job.cronOnly)
    .map((job) => {
      const run = runs?.get(job.key) ?? null
      const lateAfter = Math.max(OPS_THRESHOLDS.jobLateMinMinutes, (job.everyMs / MINUTE) * OPS_THRESHOLDS.jobLateFactor)
      const sinceSuccess = minutesSince(run?.last_success_at, now)
      const state = !run
        ? 'unknown'
        : run.last_status === 'failed'
          ? 'failing'
          : sinceSuccess == null || sinceSuccess > lateAfter
            ? 'late'
            : 'ok'
      return {
        key: job.key,
        everyMinutes: Math.round(job.everyMs / MINUTE),
        critical: CRITICAL_JOBS.includes(job.key),
        state,
        lastStatus: run?.last_status ?? null,
        lastTrigger: run?.last_trigger ?? null,
        lastStartedAt: run?.last_started_at ?? null,
        lastSuccessAt: run?.last_success_at ?? null,
        lastError: run?.last_error ?? null,
      }
    })
}

/**
 * @param {{ client: object, prisma?: object, schedule: Array<{key: string, everyMs: number, enabled: boolean, cronOnly?: boolean}>, now?: Date }} deps
 */
export async function readOpsHealth({ client, prisma, schedule, now = new Date() }) {
  const usable = typeof client?.from === 'function'
  const [transferProofs, mercadoPagoPending, qrMail, database, runs] = await Promise.all([
    usable ? guarded('transfer_proofs', () => readTransferProofs(client, now)) : null,
    usable ? guarded('mercado_pago_pending', () => readMercadoPagoPending(client, now)) : null,
    usable ? guarded('qr_mail', () => readQrMailFailures(client, now)) : null,
    guarded('database', () => readDatabase(prisma)),
    readJobRuns(client),
  ])
  return {
    checkedAt: now.toISOString(),
    database,
    jobs: runs ? describeJobs(schedule, runs, now) : null,
    transferProofs,
    mercadoPagoPending,
    qrMail,
  }
}

/**
 * Qué alarmas dispara una foto. Cada una con su clave estable (para no
 * repetir el mail) y una línea que se entiende sin abrir el panel. `once`:
 * es un hecho puntual (un mail que rebotó) y avisa una sola vez; las demás
 * son situaciones que siguen y se recuerdan cada hora mientras duren.
 */
export function opsAlerts(health) {
  const alerts = []
  const proofs = health?.transferProofs
  if (proofs?.count > 0 && proofs.oldestMinutes >= OPS_THRESHOLDS.transferProofMinutes) {
    alerts.push({
      key: 'transfer_proofs',
      line: `${proofs.count} transferencia(s) con foto sin revisar; la más vieja espera hace ${proofs.oldestMinutes} min. Se aprueban desde «Aprobar QRs» del puesto o Cobros → Entradas.`,
    })
  }
  const mp = health?.mercadoPagoPending
  if (mp?.count > 0) {
    alerts.push({
      key: 'mercado_pago_pending',
      line: `${mp.count} compra(s) de Mercado Pago siguen pendientes hace más de ${OPS_THRESHOLDS.mercadoPagoPendingMinutes} min (la más vieja, ${mp.oldestMinutes} min). Revisalas en Cobros → Entradas.`,
    })
  }
  const mail = health?.qrMail
  if (mail?.count > 0) {
    const refs = mail.recent
      .map((item) => {
        const tag =
          item.reasonCode === 'RECIPIENT_MAILBOX_FULL' ? 'casilla llena' : item.status
        return `${item.reference ?? 'sin referencia'} (${tag})`
      })
      .join(', ')
    const allMailboxFull =
      mail.recent.length > 0 &&
      mail.recent.every((item) => item.reasonCode === 'RECIPIENT_MAILBOX_FULL')
    const which = createHash('sha256').update(refs).digest('hex').slice(0, 12)
    alerts.push({
      key: `qr_mail:${which}`,
      once: true,
      line: allMailboxFull
        ? `${mail.count} mail(s) con QR rebotaron porque la casilla del destinatario está llena (Gmail sin espacio): ${refs}. No es falla de PLU; pedile que libere espacio o use otro correo y reenviá desde la compra.`
        : `${mail.count} mail(s) con QR no se entregaron en las últimas 24 h: ${refs}. Corregí el mail del comprador y reenviá desde la compra.`,
    })
  }
  const stuck = (health?.jobs ?? []).filter((job) => job.critical && (job.state === 'failing' || job.state === 'late'))
  if (stuck.length) {
    alerts.push({
      key: `jobs:${stuck.map((job) => job.key).sort().join(',')}`,
      line: `Tareas programadas sin correr bien: ${stuck
        .map((job) => `${job.key} (${job.state === 'failing' ? `falló: ${job.lastError ?? 'sin detalle'}` : 'atrasada'})`)
        .join('; ')}.`,
    })
  }
  const connections = health?.database?.connections
  if (connections?.max > 0 && connections.used / connections.max >= OPS_THRESHOLDS.dbConnectionsRatio) {
    alerts.push({
      key: 'db_connections',
      line: `La base usa ${connections.used} de ${connections.max} conexiones: cerca del límite.`,
    })
  }
  return alerts
}
