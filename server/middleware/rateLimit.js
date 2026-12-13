import rateLimit, { ipKeyGenerator } from 'express-rate-limit'
import { createSharedStore } from '../lib/defense/sharedRateLimitStore.js'

/**
 * rateLimit.js — PLU ARG
 *
 * Presets compartidos, nombrados por nivel de riesgo (no uno por endpoint) --
 * antes cada route file definía su propio `rateLimit(...)` inline, con
 * configs inconsistentes (ej. `payments.js` usaba `standardHeaders: 'draft-8'`
 * mientras el resto usaba `true`) y varios endpoints públicos quedaban sin
 * ningún límite (el más grave: GET /api/tickets/verify/:qrToken, que permitía
 * enumerar QR tokens sin fricción).
 *
 * ── Estado compartido ─────────────────────────────────────────────────────
 *
 * Estos límites corrían sobre el store en memoria de express-rate-limit, que no
 * comparte nada entre procesos. En Vercel cada request concurrente puede
 * aterrizar en una instancia nueva con el contador en cero, así que el límite
 * real no era el número configurado sino ese número por instancia -- y la
 * cantidad de instancias la elige quien ataca, subiendo la concurrencia. Los
 * números de acá estaban bien pensados y en producción no se aplicaban.
 *
 * Ahora cada preset lleva un store respaldado en Postgres
 * (`lib/defense/sharedRateLimitStore.js`), que cuenta primero en memoria y sólo
 * sincroniza cuando hace falta, para no pagar una consulta por request en el
 * plan gratuito. Cuando no hay Supabase configurado -- o en los tests -- cae al
 * store en memoria de siempre y el comportamiento no cambia.
 */

/**
 * Clave de conteo. `x-vercel-forwarded-for` la escribe el edge de Vercel y
 * pisa cualquier valor que mande el cliente, asi que no es falsificable; el
 * `X-Forwarded-For` crudo si lo es, y por eso no se lee directo. Fuera de
 * Vercel cae en req.ip, que es confiable segun el `trust proxy` de app.js.
 *
 * `ipKeyGenerator` normaliza IPv6 a subnet (/56 por default) para que un
 * cliente no evada el límite rotando dentro del mismo prefijo. express-rate-limit
 * v8 exige esto en keyGenerators custom que caen a IP.
 *
 * Sin esto -- y sin trust proxy -- todos los clientes compartian una unica
 * clave: el limite se volvia global y alcanzaba con que una sola IP lo agotara
 * para dejar sin login a todo el mundo.
 */
export function clientKey(req) {
  const vercelClientIp = String(req.get('x-vercel-forwarded-for') ?? '')
    .split(',')[0]
    .trim()

  if (vercelClientIp) return ipKeyGenerator(vercelClientIp)
  if (req.ip) return ipKeyGenerator(req.ip)
  return 'desconocido'
}

/**
 * Clave por cuenta para lo que corre DETRÁS de un guard de staff (`req.auth`
 * ya resuelto). El día del evento todos los puestos salen por el NAT del wifi
 * del estadio: contado por IP, un solo balde se repartía entre todos los
 * teléfonos de la puerta y el panel, y en la hora pico el 429 le llegaba a la
 * vez a todos los puestos. Por cuenta, cada guardia tiene su propio cupo; la
 * defensa contra una cuenta comprometida o un bucle sigue entera. Sin sesión
 * (ruta pública o guard que no corrió) cae a la IP de siempre.
 */
function accountOrClientKey(req) {
  const staffId = req.auth?.user?.id
  return staffId ? `staff:${staffId}` : clientKey(req)
}

/**
 * Clave por cuenta para "Mis entradas" (`/api/tickets/mine*`). Esas rutas no
 * pasan por un guard: la cuenta (atleta o staff) la resuelve la ruta desde la
 * cookie. La ruta arranca esa lectura ANTES del limiter y la deja en
 * `req.ticketAccountLookup` (la misma promesa que después usa el handler, así
 * que no hay una consulta extra). Con cuenta verificada, cada persona tiene su
 * cupo: el sábado el público que entra por el wifi del lugar sale por una sola
 * IP, y contado por IP el primer centenar de personas abriendo su entrada se
 * llevaba el balde de todos. Sin sesión, o si la lectura falla, cae a la IP.
 * Nunca se usa la cookie cruda como clave: rotar cookies inventadas no da
 * cupo nuevo, porque sin sesión válida no hay cuenta.
 */
export async function ticketAccountOrClientKey(req) {
  const lookup = req.ticketAccountLookup
  if (lookup) {
    try {
      const account = await lookup
      if (account?.id) {
        req.ticketMineKeyedByAccount = true
        return `account:${account.kind ?? 'cuenta'}:${account.id}`
      }
    } catch {
      // La ruta devuelve su propio error; el conteo sigue por IP.
    }
  }
  return clientKey(req)
}

/**
 * @param {string} name Prefijo del balde compartido. Separa los presets entre sí
 *   en la tabla: sin esto, una IP que agota el límite de analítica se llevaría
 *   puesto también su cupo de login.
 * @param {'strict'|'sampled'} mode Cada cuánto se sincroniza con la base.
 *   `strict` va a la base en cada hit y se reserva para lo que se cuenta de a
 *   poco (login, checkout, código de acceso); `sampled` acumula y sincroniza por
 *   lotes, para el volumen alto donde interesa frenar abuso, no contar exacto.
 */
/**
 * Vitest corre con NODE_ENV=test. El server de Playwright no puede (con
 * NODE_ENV=test `app.js` deja sin cliente admin de Supabase), así que lo pide
 * con E2E_DISABLE_AUTH_RATE_LIMIT; con APP_PRODUCTION=true se ignora.
 */
function isAuthRateLimitSkipped() {
  if (process.env.NODE_ENV === 'test') return true
  return (
    process.env.E2E_DISABLE_AUTH_RATE_LIMIT === 'true' && process.env.APP_PRODUCTION !== 'true'
  )
}

function buildLimiter(
  windowMs,
  limit,
  message,
  { name, mode = 'sampled', skipInTest = false, perAccount = false, keyGenerator = null } = {},
) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: keyGenerator ?? (perAccount ? accountOrClientKey : clientKey),
    message: { error: message },
    store: name ? createSharedStore({ name, mode }) : undefined,
    // La suite entra decenas de veces desde la misma IP. El cupo de producción
    // (20 logins / 15 min) corta el archivo de eventos con 429 antes de llegar
    // al caso. En producción el skip no aplica.
    skip: skipInTest ? isAuthRateLimitSkipped : undefined,
  })
}

// Login de staff y /oauth/session -- ventana larga, límite bajo, ya calibrado.
export const authLimiter = buildLimiter(
  15 * 60 * 1000,
  20,
  'Demasiados intentos. Proba de nuevo en unos minutos.',
  { name: 'auth', mode: 'strict', skipInTest: true },
)

/**
 * Login de staff con contraseña (`POST /auth/login`): dos baldes.
 *
 * El cliente prueba este login primero en cada intento de /acceder, también
 * los de atletas (useAppData.login). Con un solo balde de 20 por IP, el día
 * del torneo unos 20 atletas logueándose desde el wifi del estadio dejaban a
 * los coordinadores de Seguridad sin poder entrar con su contraseña. Ahora:
 *  - por IP + email, 20 cada 15 min: el mismo freno de siempre por cuenta
 *    (además del bloqueo escalonado por identidad, que corre adentro);
 *  - por IP, 200 cada 15 min: el tope contra quien prueba muchas cuentas
 *    desde una sola salida.
 */
function clientAndEmailKey(req) {
  const email = String(req.body?.email ?? '').trim().toLowerCase().slice(0, 254)
  return `${clientKey(req)}|${email}`
}

/**
 * Balde por IP del login de staff, con la puerta aparte. El cliente prueba
 * primero este login y recién ante un 401 cae al de atleta (useAppData.login),
 * así que en el wifi de la sede cada atleta que entra por /acceder gasta un
 * cupo de esta IP. Con 200 compartidos, la contraseña de la puerta podía dar
 * 429 justo en la fila. El login de la puerta manda `eventSlug` y cuenta en
 * su propio balde (mismo tope): los atletas no se lo pueden comer.
 */
export function staffLoginIpKey(req) {
  const eventSlug = String(req.body?.eventSlug ?? '').trim()
  return eventSlug ? `${clientKey(req)}|puerta` : clientKey(req)
}

export const staffLoginIpLimiter = buildLimiter(
  15 * 60 * 1000,
  200,
  'Demasiados intentos. Proba de nuevo en unos minutos.',
  { name: 'staff-login-ip', mode: 'strict', skipInTest: true, keyGenerator: staffLoginIpKey },
)

export const staffLoginAccountLimiter = buildLimiter(
  15 * 60 * 1000,
  20,
  'Demasiados intentos. Proba de nuevo en unos minutos.',
  { name: 'staff-login-account', mode: 'strict', skipInTest: true, keyGenerator: clientAndEmailKey },
)

/**
 * Ingreso del equipo de Seguridad por su link (`POST /auth/security-gate`).
 * Balde propio y más amplio que `authLimiter`: el día del evento entra todo el
 * equipo (hasta 50 cuentas, `SECURITY_USERS_BULK_MAX`) desde el wifi del
 * estadio, con una sola IP de salida. Con los 20 del login de staff, a partir
 * del intento 21 la gente quedaba afuera con un link válido.
 *
 * El freno contra adivinar sigue: el código tiene 31^6 (~887 millones)
 * combinaciones y un evento tiene a lo sumo 50 vigentes, así que 120 intentos
 * por IP cada 15 minutos no dan una probabilidad práctica de acertar uno.
 */
export const securityGateLimiter = buildLimiter(
  15 * 60 * 1000,
  120,
  'Demasiados intentos. Proba de nuevo en unos minutos.',
  { name: 'security-gate', mode: 'strict', skipInTest: true },
)

/**
 * Login de atleta. Limiter propio y NO `authLimiter`: el cliente prueba
 * primero el login de staff y recién ante un 401 cae al de atleta
 * (useAppData.login), así que compartir la instancia hacía que cada intento
 * legítimo gastara dos cupos del mismo contador -- unos 10 logins por IP cada
 * 15 minutos para todo el padrón. Detrás del NAT de un gimnasio o del wifi de
 * un venue eso dejaba gente afuera, y el 429 se mostraba como "credenciales
 * inválidas".
 *
 * El volumen es más alto que el de staff porque la superficie es distinta: son
 * atletas compartiendo salida a internet, no un puñado de cuentas operativas.
 */
//
// Dos baldes, como el login de staff (11/12, víspera del Pitbull): con uno solo
// de 40 por IP, el público de la sede -- todos detrás del mismo wifi -- se lo
// comía en un pico ("abran la app") y el bloqueo escalonado de Postgres dejaba
// a TODA la sede sin login 15, 30, 60 minutos. Ahora:
//  - por IP, 200 cada 15 min: el tope contra quien prueba muchas cuentas;
//  - por IP + email, 20 cada 15 min: el freno de siempre por cuenta, además del
//    bloqueo por identidad (assertIdentityNotLocked) que corre adentro.
// Nombres de balde nuevos: no heredan el contador ni los strikes del viejo.
export const athleteAuthLimiter = buildLimiter(
  15 * 60 * 1000,
  200,
  'Demasiados intentos. Proba de nuevo en unos minutos.',
  { name: 'athlete-auth-ip', mode: 'strict', skipInTest: true },
)

export const athleteAuthAccountLimiter = buildLimiter(
  15 * 60 * 1000,
  20,
  'Demasiados intentos. Proba de nuevo en unos minutos.',
  {
    name: 'athlete-auth-account',
    mode: 'strict',
    skipInTest: true,
    keyGenerator: clientAndEmailKey,
  },
)

// Escritura pública sin auth: registro de atleta, alta de orden de membresía.
export const publicWriteLimiter = buildLimiter(
  10 * 60 * 1000,
  30,
  'Demasiadas solicitudes. Proba de nuevo en unos minutos.',
  { name: 'public-write', mode: 'strict' },
)

// Compra de tickets -- más alto que publicWriteLimiter a propósito: una
// compra cubre hasta 10 asistentes en un solo flujo.
// 200 y no 40 (11/12): el balde es por IP y lo comparten crear la orden, pedir
// la subida del comprobante, registrarlo y la tienda. Una transferencia gasta
// 3; con 40, en el wifi de la sede (o detrás de la IP compartida de una
// operadora móvil) entraban ~13 compras cada 10 min y la siguiente quedaba
// bloqueada con la escalera de hasta 160 min. 200 sigue frenando un barrido
// anónimo (1 cada 3 s por IP).
export const ticketPublicWriteLimiter = buildLimiter(
  10 * 60 * 1000,
  200,
  'Demasiadas solicitudes. Proba de nuevo en unos minutos.',
  // La suite E2E hace decenas de compras desde una IP (40 por 10 min no alcanzan).
  // El skip solo corre con E2E_DISABLE_AUTH_RATE_LIMIT y nunca en producción.
  { name: 'ticket-write', mode: 'strict', skipInTest: true },
)

// Recuperar una entrada por referencia + mail (link del mail de confirmación,
// sin sesión). Mismo criterio que registrationAccessCodeLimiter: la
// referencia sola tiene 48 bits de entropía, pero exigir además el mail del
// comprador no evita que alguien la reintente -- el balde corta ese barrido
// sin frenar a quien perdió la pestaña original.
export const ticketOrderLookupLimiter = buildLimiter(
  15 * 60 * 1000,
  15,
  'Demasiados intentos. Proba de nuevo en unos minutos.',
  // Mismo motivo: la suite recupera órdenes por referencia más de 15 veces.
  { name: 'ticket-order-lookup', mode: 'strict', skipInTest: true },
)

/**
 * Abrir la entrada desde el link del MAIL (`GET /orders/lookup?reference=&k=`).
 * El link lleva `k`, una firma HMAC de la referencia y de la generación de la
 * compra: no se puede adivinar ni barrer, así que no necesita el balde chico
 * del lookup por mail. Con aquel (15 cada 15 min por IP, con bloqueo que
 * escala), la gente de la sede abriendo su mail desde el mismo wifi agotaba el
 * cupo y desde ahí nadie veía su QR por el link. 300 cada 15 min por IP.
 */
export const ticketOpenLinkLimiter = buildLimiter(
  15 * 60 * 1000,
  300,
  'Demasiados intentos. Proba de nuevo en unos minutos.',
  { name: 'ticket-open-link', mode: 'sampled', skipInTest: true },
)

/** El link firmado del mail va a su balde; la búsqueda con mail, al chico. */
export function ticketOrderLookupBucket(req, res, next) {
  const openKey = typeof req.query?.k === 'string' ? req.query.k.trim() : ''
  return (openKey ? ticketOpenLinkLimiter : ticketOrderLookupLimiter)(req, res, next)
}

// Entradas de la cuenta logueada. No comparte el balde corto del lookup
// público: quien ya tiene sesión no está adivinando una referencia.
//
// Por cuenta cuando hay sesión (ticketAccountOrClientKey): 60 por minuto por
// persona sobra para abrir la entrada, cambiar el día o pedir la billetera.
// Sin sesión estas rutas contestan 401, así que el balde por IP solo frena
// ruido; aun así se subió a 150 para que un wifi compartido con sesiones que
// fallan al leerse no deje a todos afuera.
// El keyGenerator corre antes que el límite (express-rate-limit v8) y marca el caso.
export function ticketMineLimitFor(req) {
  return req.ticketMineKeyedByAccount ? 60 : 150
}

export const ticketMineLimiter = buildLimiter(
  60 * 1000,
  ticketMineLimitFor,
  'Demasiadas solicitudes. Proba de nuevo en un momento.',
  { name: 'ticket-mine', mode: 'sampled', skipInTest: true, keyGenerator: ticketAccountOrClientKey },
)

/**
 * Seguimiento de una orden recién hecha (`GET /orders/:id/pass`). La pestaña
 * lo consulta cada 8 s mientras espera la acreditación, y la consulta lleva el
 * token de la orden (32+ caracteres): no se puede barrer. Con el balde general
 * de lecturas (150/min por IP), veinte personas esperando en el wifi de la
 * sede lo agotaban y bloqueaban también el catálogo, `/verify` y el
 * cronograma de todos los que salen por esa IP. Balde propio y amplio.
 */
export const ticketPassLimiter = buildLimiter(
  60 * 1000,
  900,
  'Demasiadas solicitudes. Proba de nuevo en un momento.',
  { name: 'ticket-pass', mode: 'sampled', skipInTest: true },
)

// Lecturas públicas sin auth (verificación de QR, estado de pago con
// polling durante checkout, catálogo de planes) -- ventana corta y volumen
// generoso, pensado para no frenar el polling legítimo del frontend.
// 150 y no 60: es por IP, y el día de un torneo el público y los atletas que
// usan el wifi del lugar salen todos por la misma. Con 60, unas decenas de
// personas abriendo su entrada (`/orders/:id/pass`, `/verify`) o el
// cronograma a la vez se quedaban sin lectura. El freno contra un barrido
// anónimo sigue: 2,5 por segundo por IP.
export const publicReadLimiter = buildLimiter(
  60 * 1000,
  150,
  'Demasiadas solicitudes. Proba de nuevo en un momento.',
  // Toda la suite E2E sale de una sola IP: el catálogo, el polling de pago y la
  // verificación del QR agotaban las 60 lecturas/min y la pantalla mostraba
  // "No se pudo verificar" o un checkout sin medios de pago. Igual que el login,
  // el skip solo corre con E2E_DISABLE_AUTH_RATE_LIMIT y nunca en producción.
  { name: 'public-read', mode: 'sampled', skipInTest: true },
)

// Verificación pública de documentos oficiales (/verificar/:código). Un
// verificador honesto consulta de a uno; el código tiene 80 bits, así que este
// balde propio es el segundo freno contra quien quiera probar códigos, y no le
// resta cupo al catálogo público.
export const documentVerifyLimiter = buildLimiter(
  10 * 60 * 1000,
  60,
  'Demasiadas verificaciones. Esperá unos minutos y reintentá.',
  { name: 'document-verify', mode: 'sampled', skipInTest: true },
)

// Exportaciones de participantes: cada pedido es una foto entera del evento
// (miles de filas). Un balde chico evita que una pestaña con doble clic o un
// script compita con la puerta por la base el día del torneo.
export const eventExportLimiter = buildLimiter(
  10 * 60 * 1000,
  30,
  'Demasiadas exportaciones seguidas. Esperá unos minutos y reintentá.',
  { name: 'event-export', skipInTest: true },
)

// Checkout: preferencias de pago, checkout embebido, suscripciones.
export const checkoutLimiter = buildLimiter(
  15 * 60 * 1000,
  30,
  'Demasiados intentos de checkout. Probá nuevamente en unos minutos.',
  { name: 'checkout', mode: 'strict' },
)

/**
 * Telemetría del Brick. Limiter propio y NO `checkoutLimiter`: es diagnóstico
 * best-effort que se dispara justo cuando el checkout viene fallando, así que
 * compartir el balde con /preferences y /embedded/process hacía que cada error
 * de render gastara cupo de pago. Con el Brick reintentando, el atleta agotaba
 * el límite y recibía "Demasiados intentos de checkout" sin haber llegado a
 * enviar un solo pago: el reporte del problema se comía la posibilidad de
 * resolverlo.
 *
 * Ventana corta y volumen acotado -- alcanza para instrumentar una sesión de
 * checkout con problemas y sigue frenando un cliente que loopee reportando.
 */
export const paymentTelemetryLimiter = buildLimiter(
  5 * 60 * 1000,
  30,
  'Demasiados reportes de checkout. Proba de nuevo en unos minutos.',
  { name: 'payment-telemetry', mode: 'sampled' },
)

/**
 * Ingesta de analitica. Volumen alto por diseño: un lote cada pocos segundos
 * por pestaña activa, y varias personas detras del mismo NAT (wifi del gimnasio
 * o del venue) comparten clave.
 *
 * El limite existe para frenar a alguien inflando metricas a mano, no para
 * regular navegacion legitima. Por eso es holgado, y por eso la ingesta jamas
 * comparte instancia con endpoints de negocio: un 429 de analitica no puede
 * dejar a nadie sin poder afiliarse ni pagar.
 */
export const analyticsIngestLimiter = buildLimiter(
  60 * 1000,
  120,
  'Demasiados eventos de analitica. Proba de nuevo en un momento.',
  { name: 'analytics', mode: 'sampled' },
)

/**
 * Reportes de errores del navegador (`/api/client-errors`). Store en memoria a
 * propósito (sin `name`): no escribe en Postgres, así reportar no suma carga a
 * la base justo cuando la base puede ser el problema. 60 por IP cada 10 min:
 * los teléfonos de la sede comparten el NAT del wifi y el cliente ya deduplica.
 */
export const clientErrorLimiter = buildLimiter(
  10 * 60 * 1000,
  60,
  'Demasiados reportes de error. Proba de nuevo en un momento.',
)

/**
 * Presencia en vivo del panel. Limiter propio y NO `staffLimiter`: es el único
 * endpoint staff que se consulta en bucle (auto-refresco cada 15s mientras dura
 * un evento), y compartir balde con el resto del panel hacía que una sola
 * pestaña abierta durante una hora se comiera 240 de los 900 cupos que usa todo
 * el equipo para escanear en puerta.
 *
 * El volumen tolera varias pestañas por operador y sigue frenando un cliente
 * que loopee sin intervalo.
 */
export const liveLimiter = buildLimiter(
  60 * 1000,
  60,
  'Demasiadas consultas en vivo. Proba de nuevo en un momento.',
  { name: 'live', mode: 'sampled' },
)

// Escrituras con cookie de atleta ya autenticada (editar perfil, foto) --
// más generoso que publicWriteLimiter porque ya pasó por requireAthleteSession.
export const athleteWriteLimiter = buildLimiter(
  10 * 60 * 1000,
  60,
  'Demasiadas solicitudes. Proba de nuevo en unos minutos.',
  { name: 'athlete-write', mode: 'sampled' },
)

/**
 * Verificación del código de una tanda privada. Limiter propio y estrecho, no
 * `athleteWriteLimiter`: este endpoint compara una contraseña compartida y
 * responde válido/inválido sin crear ninguna orden. Con el balde de escritura
 * de atleta (60 cada 10 min) alcanzaba para barrer un código débil; acá queda
 * en un puñado de intentos por IP. La otra superficie donde se prueban códigos
 * en loop —los promocionales— tiene su propio balde (`promotionCodeLimiter`).
 *
 * El límite es por IP y no por atleta a propósito: el código lo comparte la
 * organización, así que el abuso esperable es una sola máquina probando, no un
 * atleta olvidándose del suyo.
 */
export const registrationAccessCodeLimiter = buildLimiter(
  15 * 60 * 1000,
  15,
  'Demasiados intentos con el código de acceso. Proba de nuevo en unos minutos.',
  { name: 'access-code', mode: 'strict' },
)

/**
 * Validación y canje de códigos promocionales (`/me/discount-preview`,
 * `/me/codes/redeem`, `/me/offer-unlocks`). Limiter propio y NO
 * `publicWriteLimiter`, por las dos puntas del mismo problema:
 *
 *   - Enumeración: estos endpoints responden existe/no-existe (con motivo)
 *     para cualquier string, así que los 30 cada 10 minutos de la escritura
 *     pública dejaban un barrido de diccionario demasiado barato.
 *   - Auto-DoS: el balde compartido era el mismo del alta de órdenes; un
 *     atleta que probaba códigos se quedaba sin cupo para pagar.
 *
 * Más holgado que `registrationAccessCodeLimiter` porque el flujo legítimo es
 * charlatán: aplicar un código de combo son ~3 requests (resolvedor + dos
 * previews) y cada cambio de medio de pago recotiza. El corte fuerte contra
 * la enumeración es por cuenta (identityGuard, scope `access_code`), que
 * bloquea a los pocos intentos inexistentes sin importar cuántas IPs roten.
 */
export const promotionCodeLimiter = buildLimiter(
  15 * 60 * 1000,
  30,
  'Demasiados intentos con códigos. Proba de nuevo en unos minutos.',
  { name: 'promotion-code', mode: 'strict' },
)

/**
 * Preview de precio SIN código: la consulta de la promo pública que el
 * checkout dispara en cada montaje y en cada cambio de canal o de paquete.
 * No viaja ningún código, así que no puede enumerar nada — y compartir el
 * balde estricto de arriba hacía que mirar el checkout y alternar medios de
 * pago un rato agotara los 30 intentos por IP: el canje legítimo que venía
 * después respondía 429. Balde propio, ventana corta y volumen de lectura,
 * como las demás consultas de sólo lectura del checkout.
 */
export const publicPromoPreviewLimiter = buildLimiter(
  60 * 1000,
  30,
  'Demasiadas consultas de precio. Proba de nuevo en un momento.',
  { name: 'promo-preview', mode: 'sampled' },
)

/**
 * Webhook de Mercado Pago. No tenía límite: un request con `id`/`data.id`
 * que pasa el schema pero falla la firma igual dispara un insert de
 * auditoría (`rejectWebhook`) antes de rechazarse, así que spam sin
 * autenticar podía amplificarse en escrituras. Ventana corta y volumen
 * generoso a propósito -- MP reintenta agresivo desde su propia infraestructura
 * y varios merchants pueden compartir salida, así que el límite es para frenar
 * abuso externo, no para regular el tráfico real de MP.
 */
export const webhookLimiter = buildLimiter(
  60 * 1000,
  120,
  'Demasiadas notificaciones. Proba de nuevo en un momento.',
  { name: 'webhook', mode: 'sampled' },
)

/**
 * Telemetría de escaneos rechazados (`POST /api/tickets/checkin/scan-events`).
 * Limiter propio y NO `staffLimiter`, mismo motivo que `liveLimiter`: el
 * dispositivo de puerta manda esto en lotes cada pocos segundos además de
 * escanear, y compartir balde con el resto del panel dejaría a un operador
 * sin cupo para el check-in real por reportar sus propios rechazos.
 */
export const scanTelemetryLimiter = buildLimiter(
  60 * 1000,
  120,
  'Demasiados reportes de escaneo. Proba de nuevo en un momento.',
  { name: 'scan-telemetry', mode: 'sampled', perAccount: true },
)

/**
 * Lookup del código hablado XXX-XXX. No comparte balde con el resto del
 * panel: una cuenta que pruebe códigos no tiene que dejar sin cupo al escaneo
 * de QR, y el QR no tiene que poder esconder una ráfaga contra este alias.
 * El freno por cuenta (doorCodeAttempts) corta antes que este techo, que
 * también es por cuenta: por IP, todos los puestos del wifi del estadio
 * compartían 90 búsquedas por minuto en la hora pico.
 * La búsqueda por DNI o número de entrada (`POST /checkin/lookup`) usa este
 * mismo balde: todo lo que se tipea en la puerta comparte un presupuesto.
 */
export const doorCodeLookupLimiter = buildLimiter(
  60 * 1000,
  90,
  'Demasiados códigos de puerta. Esperá un momento y reintentá.',
  { name: 'door-code', mode: 'sampled', perAccount: true },
)

// Todo lo staff-only: ya protegido por rol (requireRole), este límite es
// defensa en profundidad ante una cuenta comprometida o un script/bug de
// polling descontrolado en el panel admin, no control de abuso primario --
// de ahí el volumen alto. Cuenta por cuenta de staff (`perAccount`): un puesto
// escaneando a su cooldown máximo (~27/min, ver SCAN_COOLDOWN_MS en
// AdminQrScanner.jsx) con vista previa, ingreso y foto queda lejos del techo,
// y los demás puestos detrás del mismo NAT del estadio no le restan cupo.
export const staffLimiter = buildLimiter(
  5 * 60 * 1000,
  900,
  'Demasiadas solicitudes. Proba de nuevo en unos minutos.',
  { name: 'staff', mode: 'sampled', perAccount: true },
)
