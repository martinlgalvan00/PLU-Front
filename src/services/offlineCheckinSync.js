import { CHECKIN_SYNC, nextRetryDelayMs } from '../lib/checkinSyncConfig.js'
import { competitorAccessWindowKey } from '../lib/ticketValidityPolicy.js'
import {
  addResolvedConflict,
  downloadAllowlist as saveAllowlist,
  getAllowlist,
  listPending,
  noteSyncJournal,
  removePending,
  touchAllowlistDownload,
  updatePending,
} from '../lib/offlineCheckinDb.js'
import { checkInRegistration, getEventCheckinAllowlist } from './athleteApi.js'
import { checkInTicket } from './ticketApi.js'
import { classifyCheckinFailure, isAlreadyAdmittedConflict } from './checkinFailure.js'
import { runDoorAttempts } from './doorRetry.js'

/**
 * offlineCheckinSync.js — PLU ARG
 *
 * Descarga la allow-list de un evento y drena la cola de check-ins hechos
 * sin conexión (offlineCheckinDb.js) contra el backend real, en orden
 * FIFO. La garantía de "no se puede dejar pasar dos veces" no se
 * reinventa acá: ya existe en el unique() de check_ins (ver
 * supabase/migrations/20260706030000_phase1_events_ticketing.sql) — el
 * primer check-in que llega al servidor gana, el segundo choca (PLU06,
 * status 409) y eso es lo que este módulo interpreta como "conflicto
 * resuelto", no como un error.
 */

function asAllowlistResponse(result) {
  if (result && Object.hasOwn(result, 'notModified')) return result
  return { notModified: false, etag: result?.etag ?? null, data: result }
}

const allowlistDownloads = new Map()
const checkinDrains = new Map()

async function downloadAllowlistOnce(eventSlug) {
  const cached = await getAllowlist(eventSlug)
  const result = asAllowlistResponse(
    await runDoorAttempts(() =>
      getEventCheckinAllowlist(eventSlug, { etag: cached?.etag ?? null }),
    ),
  )
  if (result.notModified) {
    return (await touchAllowlistDownload(eventSlug, result.etag)) ?? cached
  }
  return saveAllowlist(eventSlug, result.data ?? {}, { etag: result.etag ?? null })
}

/** Una sola descarga por evento aunque el puesto y el aviso en vivo la pidan juntos. */
export function downloadAllowlist(eventSlug) {
  const current = allowlistDownloads.get(eventSlug)
  if (current) return current
  const task = downloadAllowlistOnce(eventSlug).finally(() => {
    if (allowlistDownloads.get(eventSlug) === task) allowlistDownloads.delete(eventSlug)
  })
  allowlistDownloads.set(eventSlug, task)
  return task
}

function pendingKey(entry) {
  if (entry?.kind === 'registration') return `r:${entry.registrationId ?? ''}`
  return `t:${entry?.qrToken ?? ''}`
}

function isDue(entry, now) {
  if (entry.status === 'exhausted') return false
  if (!entry.nextAttemptAt) return true
  const at = Date.parse(entry.nextAttemptAt)
  return Number.isNaN(at) || at <= now
}

async function scheduleRetry(entry, failure, now) {
  const attemptCount = (entry.attemptCount ?? 0) + 1
  if (attemptCount >= CHECKIN_SYNC.maxAttempts) {
    await updatePending(entry.localId, {
      attemptCount,
      status: 'exhausted',
      nextAttemptAt: null,
      lastError: failure,
    })
    await noteSyncJournal({ ...entry, status: 'exhausted' })
    return { localId: entry.localId, outcome: 'exhausted', attemptCount }
  }

  const nextAttemptAt = new Date(now + nextRetryDelayMs(attemptCount)).toISOString()
  await updatePending(entry.localId, {
    attemptCount,
    status: 'pending',
    nextAttemptAt,
    lastError: failure,
  })
  return { localId: entry.localId, outcome: 'retry', nextAttemptAt, attemptCount }
}

async function syncEntry(entry, now) {
  const queuedAt = Date.parse(entry.queuedAt)
  if (
    entry.kind === 'registration' &&
    Number.isFinite(queuedAt) &&
    competitorAccessWindowKey(new Date(queuedAt)) !== competitorAccessWindowKey(new Date(now))
  ) {
    return closeEntry(entry, 'rejected', 'previous_day')
  }

  let outcome = 'ok'
  let reason = null
  try {
    if (entry.kind === 'ticket') {
      const reason = typeof entry.reason === 'string' ? entry.reason.trim() : ''
      const forced =
        (entry.force === 'validity' || entry.force === 'zone') && reason.length >= 8
      await checkInTicket(
        entry.qrToken,
        entry.gate,
        forced ? { force: entry.force, reason } : {},
      )
    } else {
      await checkInRegistration(entry.registrationId, entry.gate)
    }
  } catch (error) {
    const failure = classifyCheckinFailure(error)
    switch (failure) {
      case 'other_event':
        outcome = 'rejected'
        reason = 'event_scope'
        break
      case 'rejected':
        outcome = isAlreadyAdmittedConflict(error) ? 'conflict' : 'rejected'
        reason = error?.body?.code ?? null
        break
      case 'not_found':
        outcome = 'not_found'
        break
      case 'auth':
        return { localId: entry.localId, outcome: 'auth' }
      default:
        return scheduleRetry(entry, failure, now)
    }
  }
  return closeEntry(entry, outcome, reason)
}

async function closeEntry(entry, outcome, reason = null) {
  if (outcome === 'conflict' || outcome === 'rejected') {
    await addResolvedConflict({ ...entry, reason })
  }
  await noteSyncJournal({ ...entry, status: outcome === 'ok' ? 'synced' : outcome, reason })
  await removePending(entry.localId)
  return { localId: entry.localId, outcome, reason }
}

/**
 * Drena la cola contra el servidor. El orden de arranque es FIFO. A la vez
 * salen como máximo `concurrency` ingresos, y nunca dos del mismo QR.
 * Con la sesión vencida no se arrancan más: el resto recibiría lo mismo.
 * Lo que ya está en vuelo puede terminar.
 */
async function drainCheckins({
  eventSlug,
  now = Date.now(),
  concurrency = CHECKIN_SYNC.concurrency,
} = {}) {
  const queue = await listPending(eventSlug)
  const due = []
  const seen = new Set()
  for (const entry of queue) {
    if (!isDue(entry, now)) continue
    const key = pendingKey(entry)
    if (seen.has(key)) continue
    seen.add(key)
    due.push(entry)
  }

  if (due.length === 0) return []

  const results = []
  let cursor = 0
  let authStopped = false

  async function worker() {
    while (!authStopped) {
      const index = cursor
      cursor += 1
      if (index >= due.length) return
      const result = await syncEntry(due[index], now)
      results.push(result)
      if (result.outcome === 'auth') authStopped = true
    }
  }

  const width = Math.max(1, Math.min(concurrency, due.length))
  await Promise.all(Array.from({ length: width }, () => worker()))
  return results
}

export function syncPendingCheckins(options = {}) {
  const { eventSlug } = options
  const current = checkinDrains.get(eventSlug)
  if (current) return current
  const locks = globalThis.navigator?.locks
  const task = (locks
    ? locks.request(`plu-checkin-sync:${eventSlug ?? ''}`, () => drainCheckins(options))
    : drainCheckins(options)
  ).finally(() => checkinDrains.delete(eventSlug))
  checkinDrains.set(eventSlug, task)
  return task
}
