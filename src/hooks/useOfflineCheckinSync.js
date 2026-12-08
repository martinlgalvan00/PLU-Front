import { useCallback, useEffect, useRef, useState } from 'react'
import { CHECKIN_SYNC } from '../lib/checkinSyncConfig.js'
import {
  getAllowlist,
  listDoorSyncStatus,
  listPending,
  listPendingScanEvents,
  listResolvedConflicts,
  reopenExhaustedCheckins,
} from '../lib/offlineCheckinDb.js'
import {
  downloadAllowlist as downloadAllowlistRequest,
  syncPendingCheckins,
} from '../services/offlineCheckinSync.js'
import { syncPendingScanEvents } from '../services/checkinTelemetry.js'

/**
 * useOfflineCheckinSync — PLU ARG
 *
 * Estado de conectividad + cola offline para el scanner de seguridad
 * (CheckInSection.jsx). Sincroniza al entrar, al reconectar y cada ~25s
 * mientras haya pendientes, sin bloquear la fila de entrada al evento.
 */
export function useOfflineCheckinSync(eventSlug, enabled = true) {
  const [isOnline, setIsOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  const [pendingCount, setPendingCount] = useState(0)
  const [failedCount, setFailedCount] = useState(0)
  const [conflictCount, setConflictCount] = useState(0)
  const [conflicts, setConflicts] = useState([])
  const [queueLog, setQueueLog] = useState([])
  const [syncing, setSyncing] = useState(false)
  const [lastSyncedAt, setLastSyncedAt] = useState(null)
  const [syncRevision, setSyncRevision] = useState(0)
  const [lastDownloadedAt, setLastDownloadedAt] = useState(null)
  // 'auth' = la sesión del puesto venció con ingresos todavía en la cola.
  const [syncIssue, setSyncIssue] = useState(null)
  const syncTaskRef = useRef(null)

  const refreshCounts = useCallback(async () => {
    if (!enabled || !eventSlug) return
    try {
      const [conflicts, log] = await Promise.all([
        listResolvedConflicts(eventSlug),
        listDoorSyncStatus(eventSlug),
      ])
      setPendingCount(log.filter((item) => item.status === 'pending').length)
      setFailedCount(log.filter((item) => item.status === 'exhausted').length)
      setConflictCount(conflicts.length)
      setConflicts(conflicts)
      setQueueLog(log)
    } catch {
      setSyncIssue('storage')
    }
  }, [enabled, eventSlug])

  const noteSnapshot = useCallback((downloadedAt) => {
    if (downloadedAt) setLastDownloadedAt(downloadedAt)
  }, [])

  const syncNow = useCallback(() => {
    if (!enabled || !eventSlug || !navigator.onLine) return Promise.resolve()
    if (syncTaskRef.current) return syncTaskRef.current

    const task = (async () => {
      try {
        const [pending, scans] = await Promise.all([listPending(eventSlug), listPendingScanEvents()])
        const waiting = pending.some((item) => item.status !== 'exhausted')
        const hasScans = scans.some((item) => item.eventSlug === eventSlug)
        if (!waiting && !hasScans) return

        setSyncing(true)
        const results = waiting ? await syncPendingCheckins({ eventSlug }) : []
        const needsLogin = results.some((item) => item.outcome === 'auth')
        if (needsLogin) setSyncIssue('auth')
        else if (results.length) setSyncIssue(null)
        if (results.some((item) => item.outcome === 'ok' || item.outcome === 'conflict')) {
          setLastSyncedAt(new Date().toISOString())
          setSyncRevision((value) => value + 1)
        }
        if (hasScans && !needsLogin) await syncPendingScanEvents(eventSlug).catch(() => {})
      } catch {
        setSyncIssue('storage')
      } finally {
        setSyncing(false)
        await refreshCounts()
      }
    })().finally(() => {
      syncTaskRef.current = null
    })
    syncTaskRef.current = task
    return task
  }, [enabled, eventSlug, refreshCounts])

  const downloadAllowlist = useCallback(async () => {
    if (!enabled || !eventSlug) return null
    const data = await downloadAllowlistRequest(eventSlug)
    if (data?.downloadedAt) setLastDownloadedAt(data.downloadedAt)
    return data
  }, [enabled, eventSlug])

  const continueExhausted = useCallback(async () => {
    if (!enabled || !eventSlug) return
    const reopened = await reopenExhaustedCheckins(eventSlug)
    if (reopened > 0) await syncNow()
    else await refreshCounts()
  }, [enabled, eventSlug, refreshCounts, syncNow])

  const reloadAndSync = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return null
    await syncNow()
    return downloadAllowlist()
  }, [downloadAllowlist, syncNow])

  useEffect(() => {
    let live = true
    refreshCounts().finally(() => {
      if (!live) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      syncNow()
    })
    return () => {
      live = false
    }
  }, [refreshCounts, syncNow])

  useEffect(() => {
    if (!enabled || !eventSlug) return undefined
    let live = true
    getAllowlist(eventSlug)
      .then((data) => {
        if (live && data?.downloadedAt) setLastDownloadedAt(data.downloadedAt)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [enabled, eventSlug])

  useEffect(() => {
    function handleOnline() {
      setIsOnline(true)
      // Lo que se agotó durante el corte vuelve a la cola: volvió la señal.
      const reopen =
        enabled && eventSlug ? reopenExhaustedCheckins(eventSlug).catch(() => 0) : Promise.resolve(0)
      void reopen.then(() => reloadAndSync()).catch(() => {})
    }
    function handleOffline() {
      setIsOnline(false)
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [enabled, eventSlug, reloadAndSync])

  useEffect(() => {
    const interval = setInterval(() => {
      if (navigator.onLine) syncNow()
    }, CHECKIN_SYNC.intervalMs)
    return () => clearInterval(interval)
  }, [syncNow])

  return {
    isOnline,
    pendingCount,
    failedCount,
    conflictCount,
    conflicts,
    queueLog,
    syncing,
    syncIssue,
    lastSyncedAt,
    syncRevision,
    lastDownloadedAt,
    syncNow,
    continueExhausted,
    downloadAllowlist,
    reloadAndSync,
    refreshCounts,
    noteSnapshot,
  }
}
