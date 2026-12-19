import { createHash } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { logger } from '../lib/logger.js'
import { clientErrorLimiter, clientKey } from '../middleware/rateLimit.js'
import { createSharedStore } from '../lib/defense/sharedRateLimitStore.js'
import { normalizePath } from '../modules/analytics/normalizePath.js'
import { describeUserAgent } from '../modules/analytics/visitorIdentity.js'

/**
 * clientErrors.js — PLU ARG
 *
 * Errores del navegador (render roto, promesa sin atrapar, módulo que no bajó
 * después de un deploy, descarga de QR que falló) hacia los logs del server.
 * Antes de esto un error en el teléfono de una persona -- o en el de la puerta
 * -- no dejaba ningún rastro: solo un `console.error` que nadie ve.
 *
 * Reglas:
 * - La base, apenas: la primera vez de cada error (la misma huella que el
 *   log) queda también en domain_audit_logs (`client.error`), para que el
 *   monitoreo vea el teléfono de la puerta sin entrar a Vercel. Es un insert
 *   suelto que no se espera, con tope de 30 por minuto por instancia: si el
 *   incidente ES la base, reportar casi no suma carga y nunca demora el 204.
 *   El endpoint no pide sesión (el teléfono que falla puede no tenerla), así
 *   que además (auditoría 13/12): cada cliente (IP, la misma clave que los
 *   limiters) escribe a lo sumo 10 cada 10 minutos, el tope de 30 por minuto
 *   se cuenta también entre instancias (balde compartido muestreado), el
 *   cuerpo no pasa de 16 KB y `route`/`release` tienen que tener forma de ruta
 *   y de archivo. Los logs siguen recibiendo todo lo que pasa la validación.
 * - Lista cerrada de campos y todo texto libre pasa por `scrub`: sin emails,
 *   DNI, UUID/tokens, códigos de puerta ni querystrings (los QR van en la URL).
 * - Sin IP: el navegador y el sistema salen del User-Agent, agrupados.
 * - Siempre 204: el reporte nunca le muestra un error a nadie.
 * - Deduplica por huella: el mismo error en 200 teléfonos es UNA línea
 *   `client.error` y después cuentas en `client.error.repeat`.
 *
 * Dónde mirarlo: Vercel -> Logs, buscar `client.error`; o en la base,
 * domain_audit_logs con action = 'client.error'.
 */

const KINDS = ['render', 'unhandled', 'rejection', 'chunk', 'api5xx', 'action']

const shortText = (max) => z.string().max(max * 4).optional()
// Lo que el navegador no codifica en location.pathname (la comilla simple sí
// puede venir: /eventos/o'higgins).
const ROUTE_SHAPE = /^\/(?!\/)[^\s<>"`\\]*$/
const RELEASE_SHAPE = /^[\w.-]{1,120}$/

const clientErrorSchema = z
  .object({
    kind: z.enum(KINDS),
    name: shortText(60),
    message: shortText(300),
    frames: z.array(z.string().max(400)).max(5).optional(),
    // location.pathname: empieza con una sola barra y no trae espacios ni
    // caracteres de markup. normalizePath después descarta la querystring.
    route: z.string().max(300).regex(ROUTE_SHAPE).optional(),
    view: shortText(60),
    action: shortText(60),
    // Nombre del bundle de entrada (`index-Bx12.js`).
    release: z.string().regex(RELEASE_SHAPE).optional(),
    online: z.boolean().optional(),
    swControlled: z.boolean().optional(),
    status: z.number().int().min(0).max(999).optional(),
    requestId: shortText(120),
    count: z.number().int().min(1).max(10_000).optional(),
  })
  .strict()

const SCRUBBERS = [
  // URLs: fuera query y fragmento (el QR y el link del mail los llevan ahí).
  [/(https?:\/\/[^\s?#'"]+)[?#][^\s'"]*/gi, '$1'],
  [/[^\s@'"<>]+@[^\s@'"<>]+\.[^\s@'"<>]+/g, '[email]'],
  [/\bBearer\s+[\w.~+/=-]+/gi, 'Bearer [redacted]'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[uuid]'],
  [/\b[A-Za-z0-9_-]{24,}\b/g, '[token]'],
  [/\b[A-Z0-9]{3}-[A-Z0-9]{3}\b/g, '[code]'],
  [/\b\d{1,2}\.?\d{3}\.?\d{3}\b/g, '[number]'],
  [/\b\d{7,}\b/g, '[number]'],
]

export function scrub(value, max) {
  if (value == null) return undefined
  let text = String(value)
  for (const [pattern, replacement] of SCRUBBERS) text = text.replace(pattern, replacement)
  return text.replace(/\s+/g, ' ').trim().slice(0, max)
}

/** Solo marcos de nuestros bundles: `/assets/<archivo>.js:línea:col`. */
const FRAME_PATTERN = /\/assets\/[\w.-]+\.js:\d+:\d+/
function cleanFrames(frames) {
  return (frames ?? [])
    .map((frame) => String(frame).match(FRAME_PATTERN)?.[0])
    .filter(Boolean)
    .slice(0, 5)
}

const SAFE_ID = /^[A-Za-z0-9._:-]{8,120}$/

const DEDUPE_TTL_MS = 10 * 60 * 1000
const DEDUPE_MAX_ENTRIES = 500
const REPEAT_LOG_EVERY = 50
const DB_WRITES_PER_MINUTE = 30
const DB_WRITES_PER_CLIENT = 10
const CLIENT_WINDOW_MS = 10 * 60 * 1000
const CLIENT_MAX_ENTRIES = 2_000
// Un reporte legítimo completo (mensaje, cinco marcos, ruta) no llega a 8 KB.
const MAX_BODY_BYTES = 16 * 1024

export function createClientErrorRoutes({
  now = () => Date.now(),
  log = logger,
  getClient = () => null,
  env = process.env,
} = {}) {
  const router = Router()
  /** huella -> { firstAt, suppressed } */
  const seen = new Map()
  let dbMinute = -1
  let dbWrites = 0
  /** cliente -> { windowStart, count } de escrituras en la base */
  const clientWrites = new Map()
  // Mismo tope de 30 por minuto, sumando instancias. Muestreado: va a la base
  // cada pocos reportes, no en cada uno.
  const sharedWrites = createSharedStore({ name: 'client-error-db', mode: 'sampled', getClient, env })
  sharedWrites?.init({ windowMs: 60_000, limit: DB_WRITES_PER_MINUTE })

  function clientAllows(key, current) {
    let entry = clientWrites.get(key)
    if (!entry || current - entry.windowStart >= CLIENT_WINDOW_MS) {
      if (!entry && clientWrites.size >= CLIENT_MAX_ENTRIES) clientWrites.delete(clientWrites.keys().next().value)
      entry = { windowStart: current, count: 0 }
      clientWrites.set(key, entry)
    }
    if (entry.count >= DB_WRITES_PER_CLIENT) return false
    entry.count += 1
    return true
  }

  /** Sin esperar ni propagar: el reporte responde 204 pase lo que pase. */
  function persist(fingerprint, report, current, clientId) {
    const minute = Math.floor(current / 60_000)
    if (minute !== dbMinute) {
      dbMinute = minute
      dbWrites = 0
    }
    if (dbWrites >= DB_WRITES_PER_MINUTE) return
    if (!clientAllows(clientId, current)) return
    let client = null
    try {
      client = getClient()
    } catch {
      return
    }
    if (!client || typeof client.from !== 'function') return
    dbWrites += 1
    Promise.resolve()
      .then(() => sharedWrites?.increment('all'))
      .then((shared) => {
        if (Number(shared?.totalHits) > DB_WRITES_PER_MINUTE) return null
        return client.from('domain_audit_logs').insert({
          action: 'client.error',
          entity_type: 'client_error',
          entity_id: fingerprint,
          actor_type: 'browser',
          actor_id: null,
          metadata: report,
        })
      })
      .then(
        (result) => {
          if (result?.error) log.warn('client.error.persist_failed', { fingerprint, message: result.error.message })
        },
        (error) => log.warn('client.error.persist_failed', { fingerprint, message: error?.message ?? String(error) }),
      )
  }

  function flushExpired(current) {
    for (const [fingerprint, entry] of seen) {
      if (current - entry.firstAt < DEDUPE_TTL_MS) continue
      if (entry.suppressed > 0) {
        log.warn('client.error.repeat', { fingerprint, suppressed: entry.suppressed })
      }
      seen.delete(fingerprint)
    }
  }

  router.post('/', clientErrorLimiter, (req, res) => {
    const declared = Number(req.get('content-length'))
    if (
      (Number.isFinite(declared) && declared > MAX_BODY_BYTES) ||
      Buffer.byteLength(JSON.stringify(req.body ?? {})) > MAX_BODY_BYTES
    ) {
      res.status(413).json({ error: 'Reporte demasiado grande' })
      return
    }
    const parsed = clientErrorSchema.safeParse(req.body ?? {})
    if (!parsed.success) {
      res.status(400).json({ error: 'Reporte inválido' })
      return
    }
    const input = parsed.data
    const report = {
      kind: input.kind,
      name: scrub(input.name, 60),
      message: scrub(input.message, 300),
      frames: cleanFrames(input.frames),
      route: input.route ? normalizePath(input.route) : undefined,
      view: scrub(input.view, 60),
      action: scrub(input.action, 60),
      release: scrub(input.release, 60),
      online: input.online,
      swControlled: input.swControlled,
      status: input.status,
      requestId: SAFE_ID.test(input.requestId ?? '') ? input.requestId : undefined,
      count: input.count,
      ...pickAgent(describeUserAgent(req.get('user-agent'))),
    }

    // El id entra en la huella: cada código que se le muestra a una persona
    // para soporte tiene que quedar en su propia línea, aunque el mensaje sea
    // el mismo que el de otra. Los reportes sin id se agrupan como siempre.
    const fingerprint = createHash('sha1')
      .update(
        [
          report.kind,
          report.name,
          report.message,
          report.frames[0],
          report.action,
          report.requestId ?? '',
        ].join('|'),
      )
      .digest('hex')
      .slice(0, 12)

    const current = now()
    flushExpired(current)
    const entry = seen.get(fingerprint)
    if (entry) {
      entry.suppressed += report.count ?? 1
      if (entry.suppressed % REPEAT_LOG_EVERY === 0) {
        log.warn('client.error.repeat', { fingerprint, suppressed: entry.suppressed })
      }
    } else {
      if (seen.size >= DEDUPE_MAX_ENTRIES) seen.delete(seen.keys().next().value)
      seen.set(fingerprint, { firstAt: current, suppressed: 0 })
      log.error('client.error', { fingerprint, ...report })
      persist(fingerprint, report, current, clientKey(req))
    }

    res.status(204).end()
  })

  return router
}

function pickAgent({ deviceType, browser, os }) {
  return { deviceType, browser: browser ?? undefined, os: os ?? undefined }
}
