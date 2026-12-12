import { getRequestId, logger } from './logger.js'
import { diagnosePaymentFailure } from '../modules/payments/paymentFailureCatalog.js'
import { loggablePath } from '../middleware/requestContext.js'
import { isTransientPrismaError } from './prismaTransient.js'

export class HttpError extends Error {
  constructor(status, message, details, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined)
    this.name = 'HttpError'
    this.status = status
    this.details = details
  }
}

export function notFoundHandler(_req, _res, next) {
  next(new HttpError(404, 'Ruta no encontrada'))
}

// Rutas donde una falla es plata en juego: se diagnostica y se loguea con el
// detalle del catalogo aunque sea un 4xx.
const PAYMENT_PATH =
  /^\/api\/(payments|tickets)|\/(membership-orders|registrations|registration-combos|payment-orders)/

// La puerta vive bajo /api/tickets pero no cobra nada: un "credencial no
// encontrada" o "ya ingresó" es operación normal, no una falla de cobro. Con el
// diagnóstico de pagos cada código mal tipeado entraba a la bitácora como
// UNCLASSIFIED_PAYMENT_FAILURE y tapaba las fallas de cobro de verdad.
const DOOR_PATH =
  /^\/api\/tickets\/(checkin|credentials|allowlist|door-code)(\/|$)|^\/api\/tickets\/registrations\/[^/]+\/checkin$/

const QUIET_NOT_FOUND_PATHS = new Set(['/json/version', '/favicon.ico'])

// La base no respondió a tiempo ni con los reintentos: no es un error del
// pedido. Un 503 con un mensaje que se entiende ("probá de nuevo") en vez de
// un 500 "Error interno", que en la puerta se leía como el sistema roto.
const DB_BUSY_MESSAGE = 'La base de datos tardó en responder. Probá de nuevo en unos segundos.'

export function errorHandler(err, req, res, _next) {
  const dbBusy = isTransientPrismaError(err)
  const status = dbBusy ? 503 : Number.isInteger(err.status) ? err.status : 500
  const message = dbBusy ? DB_BUSY_MESSAGE : status >= 500 ? 'Error interno' : err.message
  const requestId = req?.requestId ?? getRequestId()
  const body = { error: message }
  if (dbBusy) body.code = 'db_busy'
  if (err.details?.code) body.code = err.details.code
  if (Array.isArray(err.details?.errors)) body.errors = err.details.errors
  if (err.details?.code === 'PLU06') body.alreadyUsed = true
  // Ingreso con el que chocó: hora, puesto y si lo registró esta misma cuenta
  // (una respuesta perdida no es "QR ya usado" para el titular).
  if (err.details?.checkIn && typeof err.details.checkIn === 'object') {
    body.checkIn = err.details.checkIn
  }
  // Veredicto canónico del motor de acreditación (sin PII, ver
  // accreditationEngine.publicVerdict): el cliente distingue un rechazo de
  // negocio de una falla técnica que se reintenta con la misma clave.
  if (err.details?.accreditation && typeof err.details.accreditation === 'object') {
    body.accreditation = err.details.accreditation
  }
  // Opciones válidas cuando el pedido eligió una división que no corresponde.
  if (Array.isArray(err.details?.allowed)) body.allowed = err.details.allowed
  // Ingreso sin señal de otra jornada: si el día del pase quedó trabado en el
  // día del escaneo, o si el juego ya tenía OTRO día (se usó dos días).
  if (err.details?.code === 'PLU17') {
    for (const key of ['dayLocked', 'dayLockFailed', 'dayConflict']) {
      if (err.details[key] === true) body[key] = true
    }
    if (typeof err.details.lockedDay === 'string') body.lockedDay = err.details.lockedDay
  }
  // Campos concretos del conflicto (ej. email/documento ya usados en el alta).
  if (err.details?.fields && typeof err.details.fields === 'object') {
    body.fields = err.details.fields
  }
  if (Array.isArray(err.details?.missing)) body.missing = err.details.missing
  // Cuenta de puerta usada fuera de su evento: a qué puerta tiene que ir.
  if (typeof err.details?.eventSlug === 'string') body.eventSlug = err.details.eventSlug
  // En un 5xx el mensaje es opaco a proposito. El id de correlacion es lo unico
  // que le permite a quien reporta el problema (atleta u operador) que podamos
  // encontrar el stack exacto en los logs.
  if (status >= 500 && requestId) body.requestId = requestId

  // Sin query string: ahi viajan tokens de verificacion y de acceso a ordenes.
  // El identificador del recurso ya queda en el asiento de auditoria.
  const path = loggablePath(req?.path ?? req?.originalUrl?.split('?')[0])
  const isPaymentPath = PAYMENT_PATH.test(String(path)) && !DOOR_PATH.test(String(path))
  // El diagnostico convierte el error en algo accionable: causa probable y
  // pasos concretos. Va al log, nunca al cliente.
  const diagnosis = status >= 500 || isPaymentPath ? diagnosePaymentFailure(err) : null

  const pathForQuietCheck = req?.path ?? req?.originalUrl?.split('?')[0] ?? ''
  if (status === 404 && QUIET_NOT_FOUND_PATHS.has(pathForQuietCheck)) {
    return res.status(status).json(body)
  }

  logger[status >= 500 ? 'error' : 'warn']('api.error', {
    requestId,
    method: req?.method,
    path,
    status,
    err,
    ...(diagnosis
      ? {
          diagnosis: {
            code: diagnosis.code,
            title: diagnosis.title,
            severity: diagnosis.severity,
            scope: diagnosis.scope,
            cause: diagnosis.cause,
            fix: diagnosis.fix,
          },
        }
      : {}),
  })

  res.status(status).json(body)
}
