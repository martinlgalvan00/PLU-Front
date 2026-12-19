import { env } from '../config/env.js'
import { noteServerNow } from './doorClock.js'
import { reportClientError } from './clientErrorReporter.js'

class ApiError extends Error {
  constructor(message, { status, body, requestId = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
    // En un 5xx el mensaje es opaco a proposito (ver server/lib/errors.js): el
    // requestId es lo unico que ata lo que ve el operador con el stack real.
    this.requestId = requestId
  }
}

/**
 * Endpoints donde un 401 es parte del flujo (probe de sesión, login, canjes
 * de token de un solo uso): no deben disparar el manejo global de expiración.
 */
function isExpectedAuthFailure(path) {
  if (path === '/api/athletes/session') return true
  if (path === '/api/tickets/checkin/station' || path.startsWith('/api/tickets/checkin/station/')) return true
  if (!path.startsWith('/api/auth/')) return false
  // /api/auth/me/password y /api/auth/me/email sí operan con la sesión viva:
  // un 401 ahí es una sesión muerta de verdad.
  return !path.startsWith('/api/auth/me/')
}

async function parseResponse(response) {
  const text = await response.text()
  if (!text) return null

  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

// Sin esto, un backend que acepta la conexión y nunca contesta (colgado, no
// caído) deja el `fetch` sin resolver para siempre: quien esperaba esa
// respuesta -- un submit, un guard que bloquea el próximo intento -- se queda
// trabado en silencio, sin error ni reintento posible hasta recargar la
// página. 30s alcanza para cualquier pedido normal de la app (incluida la
// creación de una orden) sin cortar de más.
const DEFAULT_TIMEOUT_MS = 30000

/**
 * La primera de dos señales que se cancele. `AbortSignal.any` falta en Safari
 * anterior a 17.4 (teléfonos de la puerta): ahí se reenvía a mano.
 */
function anySignal(a, b) {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([a, b])
  const controller = new AbortController()
  for (const source of [a, b]) {
    if (source.aborted) {
      controller.abort(source.reason)
      break
    }
    source.addEventListener('abort', () => controller.abort(source.reason), { once: true })
  }
  return controller.signal
}

export async function apiRequest(path, options = {}) {
  const url = `${env.apiUrl}${path}`
  const method = options.method ?? 'GET'
  const {
    headers,
    allowNotModified = false,
    // 'blob' devuelve `{ blob, headers }` en lugar del JSON: para descargar archivos.
    responseType = 'json',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    // Cancelación de quien pidió (cambió el rango, se desmontó la pantalla).
    // Se suma al plazo propio: cualquiera de los dos corta el pedido.
    signal: callerSignal,
    ...requestOptions
  } = options
  const mutationHeaders = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())
    ? { 'X-PLU-Request': 'browser' }
    : {}

  const timeoutController = new AbortController()
  const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs)
  const signal = callerSignal
    ? anySignal(timeoutController.signal, callerSignal)
    : timeoutController.signal
  const sentAt = Date.now()
  const timeoutError = () =>
    new ApiError('El servicio está tardando más de lo esperado. Reintentá en unos segundos.', {
      status: 0,
      body: { apiUrl: env.apiUrl, timeoutMs },
    })

  // El plazo cubre también la lectura del body: con el wifi del estadio, una
  // respuesta grande (la lista de la puerta) puede quedar a medio bajar con
  // los headers ya recibidos. Si el timer se limpiara al llegar los headers,
  // ese `text()` no terminaría nunca y todo lo que espera esa promesa (la
  // descarga deduplicada de la lista, la cola de ingresos) quedaría trabado
  // en silencio hasta recargar.
  try {
    return await readApiResponse()
  } catch (error) {
    // Lo canceló quien lo pidió: no es una falla del servicio y no se avisa.
    if (callerSignal?.aborted) throw callerSignal.reason ?? error
    if (timeoutController.signal.aborted && !(error instanceof ApiError)) throw timeoutError()
    throw error
  } finally {
    clearTimeout(timeoutId)
  }

  async function readApiResponse() {
    let response
    try {
      response = await fetch(url, {
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...mutationHeaders,
          ...(headers ?? {}),
        },
        signal,
        ...requestOptions,
      })
    } catch (error) {
      if (callerSignal?.aborted) throw callerSignal.reason ?? error
      if (error?.name === 'AbortError') throw timeoutError()
      throw new ApiError(
        'El servicio no está disponible en este momento. Reintentá en unos segundos.',
        {
          status: 0,
          body: {
            apiUrl: env.apiUrl,
            cause: error instanceof Error ? error.message : String(error),
            developmentCommand: 'npm run dev:services',
          },
        },
      )
    }

    // 304 sin body: el poll del panel/atleta reusa el snapshot en memoria.
    if (response.status === 304 && allowNotModified) {
      return {
        notModified: true,
        etag: response.headers?.get?.('ETag') ?? headers?.['If-None-Match'] ?? null,
        data: null,
      }
    }

    if (responseType === 'blob' && response.ok) {
      return { blob: await response.blob(), headers: response.headers }
    }

    const body = await parseResponse(response)
    // Las respuestas de la puerta traen la hora del servidor: corrige el reloj
    // del teléfono para vigencias y días (ver doorClock.js).
    if (body && typeof body === 'object' && typeof body.serverNow === 'string') {
      noteServerNow(body.serverNow, { sentAt, receivedAt: Date.now() })
    }

    if (!response.ok) {
      // Vite proxyea /api; si la API no está arriba responde 502 con HTML.
      // Traducimos a un mensaje accionable en vez de "Error 502".
      const unavailable =
        (response.status === 502 || response.status === 503 || response.status === 504) &&
        (!body || typeof body !== 'object' || !body.error || body.error === 'Error interno')
      const unavailableMessage = env.isDev
        ? 'El servicio no esta disponible en este momento. En local levanta la API con npm run dev:api (o npm run dev:services).'
        : 'No pudimos iniciar el servicio en este momento. Intenta nuevamente o contacta soporte.'
      const requestId = body?.requestId ?? response.headers?.get?.('X-Request-Id') ?? null
      // Se loguea aca y no en cada llamador: los `console.error` de los hooks
      // imprimen el ApiError, y su mensaje es deliberadamente opaco -- sin esta
      // linea el id de correlacion que la API si manda se pierde en el browser y
      // un 5xx reportado por un operador no se puede buscar en los logs.
      if (response.status >= 500 && requestId) {
        console.error(`[api] ${method} ${path} -> ${response.status} (requestId ${requestId})`)
      }
      // Un 5xx SIN requestId no lo escribió nuestra API sino Vercel (timeout de
      // la función, crash al cargar el módulo): no deja línea `api.error` en
      // los logs, así que el único rastro es este reporte.
      if (response.status >= 500 && !requestId) {
        reportClientError(
          { name: 'ApiUnavailable', message: `${method} ${String(path).split('?')[0]}` },
          { kind: 'api5xx', status: response.status },
        )
      }
      // Sesión caída a mitad de camino: los polls y los submit la descubren
      // acá, una sola vez por origen, para que la UI pueda reaccionar en vez de
      // quedarse mirando datos congelados. Los endpoints donde el 401 es parte
      // del flujo quedan fuera.
      if (response.status === 401 && !isExpectedAuthFailure(path)) {
        window.dispatchEvent(new CustomEvent('plu:auth-expired', { detail: { path } }))
      }
      throw new ApiError(
        unavailable ? unavailableMessage : (body?.error ?? `Error ${response.status}`),
        {
          status: response.status,
          body: typeof body === 'object' && body ? body : { error: body },
          requestId,
        },
      )
    }

    if (allowNotModified) {
      return {
        notModified: false,
        etag: response.headers?.get?.('ETag') ?? null,
        data: body,
      }
    }

    return body
  }
}

export function apiPost(path, payload, options = {}) {
  return apiRequest(path, {
    ...options,
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function apiPatch(path, payload) {
  return apiRequest(path, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function apiPut(path, payload) {
  return apiRequest(path, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function apiDelete(path) {
  return apiRequest(path, { method: 'DELETE' })
}

export function apiGet(path, { signal } = {}) {
  return apiRequest(path, signal ? { signal } : {})
}

/**
 * GET con revalidación condicional. Si el servidor responde 304,
 * `notModified` queda true y `data` es null (el caller retiene el cache).
 */
export function apiGetMeta(path, { etag = null, timeoutMs } = {}) {
  const headers = etag ? { 'If-None-Match': etag } : {}
  // Sin la caché HTTP del navegador: con `private, no-cache` y sin ETag propio
  // (lista recién borrada), el navegador revalidaba con el suyo y ante un 304
  // devolvía el cuerpo viejo, con un `serverNow` viejo que atrasaba el reloj
  // de la puerta. El ETag propio sigue ahorrando la descarga.
  return apiRequest(path, {
    headers,
    allowNotModified: true,
    cache: 'no-store',
    ...(timeoutMs ? { timeoutMs } : {}),
  })
}

export { ApiError }

export function loginRequest(credentials) {
  return apiPost('/api/auth/login', credentials)
}

// Quién es el invitado y con qué rol queda, antes de elegir la clave.
export function previewStaffInvitationRequest(token) {
  return apiGet(`/api/auth/staff-invitation?token=${encodeURIComponent(token)}`)
}

// `name` y `email` sólo viajan en una invitación abierta (la persona los completa).
export function acceptStaffInvitationRequest({ token, password, name, email }) {
  return apiPost('/api/auth/accept-staff-invitation', {
    token,
    password,
    ...(name ? { name } : {}),
    ...(email ? { email } : {}),
  })
}

export function createSecurityUserRequest({ name, email, eventId, zoneId, sendEmail = false }) {
  return apiPost('/api/auth/security-users', {
    ...(name ? { name } : {}),
    email,
    eventId,
    ...(zoneId ? { zoneId } : {}),
    sendEmail,
  })
}

export function createSecurityUsersBulkRequest({ eventId, users, zoneId, sendEmail = false }) {
  return apiPost('/api/auth/security-users/bulk', {
    eventId,
    users,
    ...(zoneId ? { zoneId } : {}),
    sendEmail,
  })
}

export function deactivateAllSecurityUsersRequest(eventId) {
  return apiPost('/api/auth/security-users/deactivate-all', { eventId })
}

export function getSecurityAccessLinkRequest(userId) {
  return apiGet(`/api/auth/security-users/${encodeURIComponent(userId)}/access-link`)
}

export function createSecurityAccessLinkRequest(
  userId,
  { sendEmail = false, expiresAt, rotate = false, resetPassword = false } = {},
) {
  return apiPost(`/api/auth/security-users/${encodeURIComponent(userId)}/access-link`, {
    sendEmail,
    rotate,
    resetPassword,
    ...(expiresAt ? { expiresAt } : {}),
  })
}

export function securityGateRequest(credential) {
  const body = typeof credential === 'string' ? { token: credential } : credential
  return apiPost('/api/auth/security-gate', body)
}

export function listSecurityUsersRequest(eventId) {
  return apiGet(`/api/auth/security-users?eventId=${encodeURIComponent(eventId)}`)
}

export function getSecurityAccessActivityRequest(eventId) {
  return apiGet(`/api/auth/security-users/access-activity?eventId=${encodeURIComponent(eventId)}`)
}

export function updateSecurityUserStatusRequest(userId, status) {
  return apiPatch(`/api/auth/security-users/${encodeURIComponent(userId)}/status`, { status })
}

/** Corregir nombre o mail de una cuenta de Seguridad: no toca su acceso. */
export function updateSecurityUserProfileRequest(userId, changes) {
  return apiPatch(`/api/auth/security-users/${encodeURIComponent(userId)}/profile`, changes)
}

// Zonas de seguridad del evento (puerta, pesaje, calentamiento, plataforma).
// Agrupan las cuentas de seguridad y les fijan alcance de escaneo y turno.
export function listSecurityZonesRequest(eventId) {
  return apiGet(`/api/security-zones?eventId=${encodeURIComponent(eventId)}`)
}

export function createSecurityZoneRequest(zone) {
  return apiPost('/api/security-zones', zone)
}

export function updateSecurityZoneRequest(zoneId, zone) {
  return apiPatch(`/api/security-zones/${encodeURIComponent(zoneId)}`, zone)
}

export function deleteSecurityZoneRequest(zoneId) {
  return apiDelete(`/api/security-zones/${encodeURIComponent(zoneId)}`)
}

export function presetSecurityZonesRequest({ eventId, eventSlug }) {
  return apiPost('/api/security-zones/preset', { eventId, eventSlug })
}

export function assignSecurityZoneRequest(userId, zoneId) {
  return apiPatch(`/api/security-zones/members/${encodeURIComponent(userId)}`, { zoneId })
}

// Cuentas de staff del panel (admin/operador/viewer). El alta manda un enlace
// firmado y de un solo uso para que la persona elija su contraseña.
export function listStaffUsersRequest() {
  return apiGet('/api/users')
}

export function createStaffUserRequest({ name, email, role, sendEmail = true, eventIds = [] }) {
  const cleanName = name?.trim()
  const cleanEmail = email?.trim()
  // Sin email es una invitación abierta: la persona completa nombre y email al
  // abrir el enlace. El panel siempre pide el enlace para poder compartirlo.
  // Organizador: los eventos van en el mismo alta (UserEventAccess).
  return apiPost('/api/users', {
    ...(cleanName ? { name: cleanName } : {}),
    ...(cleanEmail ? { email: cleanEmail } : {}),
    role,
    ...(Array.isArray(eventIds) && eventIds.length > 0 ? { eventIds } : {}),
    sendEmail: Boolean(sendEmail && cleanEmail),
    returnLink: true,
  })
}

/**
 * Corregir nombre o mail de una cuenta del panel. Si cambia el mail, el
 * servidor emite una invitación nueva al mail corregido (y devuelve el enlace).
 */
export function updateStaffUserProfileRequest(userId, changes, sendEmail = true) {
  return apiPatch(`/api/users/${encodeURIComponent(userId)}/profile`, {
    ...changes,
    sendEmail,
    returnLink: true,
  })
}

export function resetStaffPasswordRequest(userId, sendEmail = true) {
  return apiPost(`/api/users/${encodeURIComponent(userId)}/reset-password`, {
    sendEmail,
    returnLink: true,
  })
}

// `keepEventAccess`: al pasar a Administrador, conservar los eventos en los que
// figura en el equipo de Seguridad. La respuesta trae `removedEventAccess`.
export function updateStaffUserRoleRequest(userId, roleKey, eventIds, { keepEventAccess = false } = {}) {
  return apiPatch(`/api/users/${encodeURIComponent(userId)}/role`, {
    roleKey,
    ...(Array.isArray(eventIds) ? { eventIds } : {}),
    ...(keepEventAccess ? { keepEventAccess: true } : {}),
  })
}

// Un solo pedido para varias cuentas: devuelve un resultado por cuenta
// (`updated` | `unchanged` | `failed`) en vez de cortar en la primera que falla.
export function bulkUpdateStaffUserRoleRequest(userIds, roleKey) {
  return apiPost('/api/users/bulk-role', { userIds, roleKey })
}

export function updateStaffUserStatusRequest(userId, status) {
  return apiPatch(`/api/users/${encodeURIComponent(userId)}/status`, { status })
}

// Reemplaza el conjunto de eventos que un organizador puede gestionar. Solo quien
// administra usuarios; vale al instante (el servidor purga la caché de su sesión).
export function setStaffUserEventAccessRequest(userId, eventIds) {
  return apiPut(`/api/users/${encodeURIComponent(userId)}/event-access`, { eventIds })
}

// Función dentro de Seguridad de un evento asignado («Staff técnico»). Vacía la
// borra. No cambia permisos: solo cómo se muestra la persona en ese evento.
export function setStaffUserEventSecurityTitleRequest(userId, eventId, securityTitle) {
  return apiPut(
    `/api/users/${encodeURIComponent(userId)}/event-access/${encodeURIComponent(eventId)}/security-title`,
    { securityTitle: securityTitle || null },
  )
}

export function deleteStaffUserRequest(userId) {
  return apiDelete(`/api/users/${encodeURIComponent(userId)}`)
}

export function listAccessRolesRequest() {
  return apiGet('/api/access-control/roles')
}

export function createAccessRoleRequest({ name, description, permissionKeys = [] }) {
  return apiPost('/api/access-control/roles', { name, description, permissionKeys })
}

export function updateAccessRolePermissionsRequest(roleId, permissionKeys) {
  return apiPatch(`/api/access-control/roles/${encodeURIComponent(roleId)}/permissions`, {
    permissionKeys,
  })
}

export function updateAccessRoleStatusRequest(roleId, active) {
  return apiPatch(`/api/access-control/roles/${encodeURIComponent(roleId)}/status`, { active })
}

export function meRequest() {
  return apiRequest('/api/auth/me')
}

/** Staff autenticado → cookie de atleta (mismo email) sin cerrar el panel. */
export function createStaffAthleteSessionRequest() {
  return apiPost('/api/auth/athlete-session', {})
}

// Mi cuenta. `changeOwnPassword` es el único endpoint alcanzable mientras la
// cuenta arrastra una contraseña temporal; el resto del panel responde 403 con
// code `password_change_required` hasta que se resuelva.
export function changeOwnPasswordRequest({ currentPassword, password }) {
  return apiPost('/api/auth/me/password', { currentPassword, password })
}

export function requestEmailChangeRequest({ email, currentPassword }) {
  return apiPost('/api/auth/me/email', { email, currentPassword })
}

export function confirmEmailChangeRequest(token) {
  return apiPost('/api/auth/verify-email-change', { token })
}

export function logoutRequest() {
  return apiPost('/api/auth/logout', {})
}

export function oauthSessionRequest(accessToken) {
  return apiRequest('/api/auth/oauth/session', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({}),
  })
}
