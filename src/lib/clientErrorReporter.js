/**
 * clientErrorReporter.js — PLU ARG
 *
 * Manda al server (`POST /api/client-errors`) los errores del navegador que
 * hoy nadie ve: render roto, promesa sin atrapar, módulo que no bajó después
 * de un deploy, una descarga de QR o una foto que falló. Allá quedan en los
 * logs de Vercel como `client.error`.
 *
 * Reglas:
 * - Nunca rompe nada: todo error del propio reporte se traga.
 * - Poco y sin datos personales: solo nombre/mensaje del error, marcos de
 *   nuestros bundles, la ruta SIN query (el server además la normaliza y borra
 *   emails, DNI, UUID y códigos), y el contexto (vista, acción).
 * - Tope por carga de página y la misma huella una vez cada 10 minutos.
 * - Sin señal: guarda unos pocos y los manda al volver la conexión.
 * - No corre en desarrollo ni en los tests.
 * - Un módulo que no bajó desde una versión vieja de la app (el deploy en el
 *   aire, según /version.json, es otro) no se reporta: es el desfasaje normal
 *   después de un deploy y se arregla solo al recargar. Tampoco nada mientras
 *   la página ya se está recargando por eso (staleChunkReload.js).
 */
import { currentBuildId, fetchDeployedBuild } from './appVersionWatch.js'
import { isChunkLoadError } from './lazyWithRetry.js'
import { isStaleChunkReloadPending } from './staleChunkReload.js'

const ENDPOINT = '/api/client-errors'
const MAX_REPORTS_PER_PAGE = 10
const SAME_FINGERPRINT_MS = 10 * 60 * 1000
const MAX_QUEUED_OFFLINE = 5
const DEPLOYED_BUILD_TTL_MS = 60_000

const sentAt = new Map()
let sentCount = 0
// Cuándo hubo errores en esta pestaña (los últimos 200), reportados o no: el
// pulso del equipo los manda como un número, sin el contenido.
let seenAt = []
let queue = []
let installed = false
let deployedCheck = null

function isEnabled() {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return false
  if (import.meta.env?.DEV || import.meta.env?.MODE === 'test') return false
  return true
}

/** Archivo del bundle de entrada: identifica el deploy sin depender de variables de build. */
export function currentRelease() {
  try {
    const entry = document.querySelector('script[type="module"][src*="/assets/"]')
    return entry?.getAttribute('src')?.split('/').pop()?.slice(0, 60) ?? undefined
  } catch {
    return undefined
  }
}

function framesOf(error) {
  const stack = typeof error?.stack === 'string' ? error.stack : ''
  return stack
    .split('\n')
    .map((line) => line.match(/\/assets\/[\w.-]+\.js:\d+:\d+/)?.[0])
    .filter(Boolean)
    .slice(0, 5)
}

function textOf(value, max) {
  if (value == null) return undefined
  return String(value).slice(0, max)
}

/** Reporte con la forma exacta que acepta el server (lista cerrada). */
export function buildClientErrorReport(error, context = {}) {
  const report = {
    kind: context.kind ?? 'unhandled',
    name: textOf(error?.name ?? (typeof error === 'string' ? 'Error' : undefined), 60),
    message: textOf(error?.message ?? (typeof error === 'string' ? error : undefined), 300),
    frames: framesOf(error),
    route: typeof location !== 'undefined' ? location.pathname : undefined,
    view: textOf(context.view, 60),
    action: textOf(context.action, 60),
    release: currentRelease(),
    online: typeof navigator !== 'undefined' ? navigator.onLine !== false : undefined,
    swControlled:
      typeof navigator !== 'undefined' ? Boolean(navigator.serviceWorker?.controller) : undefined,
    status: Number.isInteger(context.status) ? context.status : undefined,
    requestId: textOf(context.requestId, 120),
  }
  for (const key of Object.keys(report)) {
    if (report[key] === undefined || (Array.isArray(report[key]) && !report[key].length)) {
      delete report[key]
    }
  }
  return report
}

// Un reporte con id propio (el código que la persona le pasa a soporte, ver
// lib/supportReport.js) es un hecho distinto aunque el mensaje se repita: si
// se descartara como repetido, ese código no aparecería en los logs.
function fingerprintOf(report) {
  return [
    report.kind,
    report.name,
    report.message,
    report.frames?.[0],
    report.action,
    report.requestId,
  ].join('|')
}

function send(report) {
  try {
    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PLU-Request': 'browser' },
      body: JSON.stringify(report),
      credentials: 'omit',
      keepalive: true,
    }).catch(() => {})
  } catch {
    // El reporte jamás puede romper la página.
  }
}

/**
 * La pestaña corre una versión que ya no es la del deploy en el aire. Sin
 * identificador compilado (desarrollo) o sin poder leer /version.json, no:
 * ante la duda, el error se reporta.
 */
export async function runsOutdatedRelease() {
  const current = currentBuildId()
  if (current === 'dev') return false
  const now = Date.now()
  if (!deployedCheck || now - deployedCheck.at > DEPLOYED_BUILD_TTL_MS) {
    deployedCheck = { at: now, build: fetchDeployedBuild() }
  }
  const deployed = await deployedCheck.build
  return Boolean(deployed) && deployed !== current
}

function deliver(report) {
  const fingerprint = fingerprintOf(report)
  const now = Date.now()
  const last = sentAt.get(fingerprint)
  if (last && now - last < SAME_FINGERPRINT_MS) return
  if (sentCount >= MAX_REPORTS_PER_PAGE) return
  sentAt.set(fingerprint, now)
  sentCount += 1
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (queue.length < MAX_QUEUED_OFFLINE) queue.push(report)
    return
  }
  send(report)
}

function flushQueue() {
  const pending = queue
  queue = []
  for (const report of pending) send(report)
}

/**
 * Reporta un error con contexto. Úsese en los `catch` de acciones que el
 * usuario espera que funcionen (descargar el QR, subir la foto).
 *
 * @param {unknown} error
 * @param {{ kind?: string, view?: string, action?: string, status?: number, requestId?: string }} [context]
 */
export function reportClientError(error, context = {}) {
  try {
    if (error?.name === 'AbortError') return
    if (isStaleChunkReloadPending()) return
    seenAt.push(Date.now())
    if (seenAt.length > 200) seenAt = seenAt.slice(-200)
    if (!isEnabled()) return
    const report = buildClientErrorReport(error, { kind: 'action', ...context })
    if (report.kind === 'chunk' || isChunkLoadError(error)) {
      runsOutdatedRelease().then(
        (outdated) => {
          if (!outdated && !isStaleChunkReloadPending()) deliver(report)
        },
        () => {},
      )
      return
    }
    deliver(report)
  } catch {
    // nada
  }
}

/** Un 4xx o un corte de red es parte del flujo normal, no un error de la app. */
function isExpectedRejection(reason) {
  if (!reason) return true
  if (reason.name === 'AbortError') return true
  const status = Number(reason.status)
  if (reason.name === 'ApiError' && (status === 0 || (status >= 400 && status < 500))) return true
  return false
}

export function installClientErrorReporter() {
  if (installed || !isEnabled()) return
  installed = true

  window.addEventListener(
    'error',
    (event) => {
      const target = event?.target
      // Un <script> o <link> de nuestros bundles que no bajó (deploy nuevo).
      if (target && target !== window && (target.src || target.href)) {
        const url = String(target.src || target.href)
        if (!url.includes('/assets/')) return
        reportClientError(
          { name: 'ResourceLoadError', message: `No bajó ${url.split('/').pop()}` },
          { kind: 'chunk' },
        )
        return
      }
      reportClientError(event?.error ?? { name: 'Error', message: event?.message }, {
        kind: 'unhandled',
      })
    },
    true,
  )

  window.addEventListener('unhandledrejection', (event) => {
    if (isExpectedRejection(event?.reason)) return
    reportClientError(event.reason, { kind: 'rejection' })
  })

  window.addEventListener('vite:preloadError', (event) => {
    reportClientError(event?.payload ?? { name: 'PreloadError', message: 'vite:preloadError' }, {
      kind: 'chunk',
    })
  })

  window.addEventListener('online', flushQueue)
}

/** Cuántos errores tuvo esta pestaña desde `since` (ms). Solo la cuenta. */
export function clientErrorCountSince(since = 0) {
  return seenAt.filter((at) => at >= since).length
}

/** Solo para tests. */
export function __resetClientErrorReporter() {
  seenAt = []
  sentAt.clear()
  sentCount = 0
  queue = []
  installed = false
  deployedCheck = null
}
