/** Orden lógico de vistas para inferir dirección de transición (forward / back). */
export const VIEW_RANK = {
  home: 0,
  notFound: 5,
  members: 10,
  membership: 11,
  register: 12,
  pitbull: 20,
  tickets: 21,
  events: 30,
  competition: 31,
  // El Nacional vive en la pestaña Calendario y la Tienda va después de
  // Resultados: así, en mobile, la página entra del lado de su pestaña.
  national: 32,
  results: 40,
  records: 45,
  resources: 48,
  rulebook: 50,
  shop: 55,
  community: 60,
  faq: 70,
  contact: 80,
  login: 90,
  profile: 95,
  admin: 100,
}

export function getTransitionDirection(fromView, toView) {
  const fromRank = VIEW_RANK[fromView] ?? 50
  const toRank = VIEW_RANK[toView] ?? 50
  return toRank >= fromRank ? 'forward' : 'back'
}

/**
 * El documento tiene `scroll-behavior: smooth`. En un cambio de ruta ese
 * deslizamiento pelea con la entrada de la página. Acá el salto es seco;
 * las anclas de la misma pantalla siguen suaves.
 */
export function scrollWindowTo(top) {
  const root = document.documentElement
  const previous = root.style.scrollBehavior
  root.style.scrollBehavior = 'auto'
  // `instant` explícito: el estilo inline de arriba no alcanza en Chrome, que
  // no recalcula estilos antes del scrollTo y usaba el `smooth` del documento
  // (medido: ~700ms de scroll arrastrando la página saliente y la entrante).
  // El estilo queda para navegadores sin `instant`.
  window.scrollTo({ top, left: 0, behavior: 'instant' })
  root.style.scrollBehavior = previous
}

/** Tope de espera a que la página que vuelve tenga altura (chunk lazy + salida). */
const RESTORE_WAIT_MS = 1500

/**
 * Vuelve a la posición guardada al navegar hacia atrás. Mientras la página
 * saliente sigue montada (su fundido) o la que vuelve todavía carga, el
 * documento puede ser más corto que esa posición y el navegador la recorta:
 * se volvía a 997 en vez de 1400. Reintenta por cuadro hasta que alcance; la
 * corrección cae mientras la página entrante todavía está en opacidad 0.
 * Si la persona scrollea o toca una tecla, se respeta y no se reintenta.
 * Devuelve una función que cancela la espera.
 */
export function restoreScrollWhenReady(top) {
  if (typeof window === 'undefined') return () => {}
  const deadline = performance.now() + RESTORE_WAIT_MS
  let frame = 0
  let done = false
  const inputs = ['wheel', 'touchstart', 'keydown']
  function stop() {
    if (done) return
    done = true
    window.cancelAnimationFrame(frame)
    for (const type of inputs) window.removeEventListener(type, stop)
  }
  function step() {
    if (done) return
    const room = document.documentElement.scrollHeight - window.innerHeight
    scrollWindowTo(top)
    if (room >= top || performance.now() > deadline) {
      stop()
      return
    }
    frame = window.requestAnimationFrame(step)
  }
  for (const type of inputs) window.addEventListener(type, stop, { passive: true })
  step()
  return stop
}

/**
 * Lleva a quien tocó un aviso de la cuenta ("Subir documentos") al bloque que
 * resuelve ese aviso. Cambiar de ficha no alcanza: el bloque queda más abajo,
 * monta después de la transición, y si ya se estaba en esa ficha el clic no
 * hacía nada visible. Espera a que el destino exista, hace scroll hasta él y le
 * da foco; si nunca aparece, sube al principio de la cuenta para que el clic
 * tenga respuesta en vez de quedar mudo.
 */
export function revealAccountStep(selector, { timeoutMs = 1800 } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
  const behavior = reduceMotion ? 'auto' : 'smooth'
  const started = performance.now()
  const lastMatch = () => {
    const nodes = document.querySelectorAll(selector)
    return nodes.length ? nodes[nodes.length - 1] : null
  }
  const settle = (node) => {
    // La entrada de la ficha desplaza el panel unos píxeles: se verifica una
    // vez más cuando termina y se corrige si quedó corto.
    window.setTimeout(() => {
      const top = node.getBoundingClientRect().top
      if (top < 0 || top > window.innerHeight * 0.5) {
        node.scrollIntoView({ behavior: 'auto', block: 'start' })
      }
    }, 450)
  }
  const tick = () => {
    const node = lastMatch()
    if (node) {
      node.scrollIntoView({ behavior, block: 'start' })
      node.focus?.({ preventScroll: true })
      settle(node)
      return
    }
    if (performance.now() - started < timeoutMs) {
      window.requestAnimationFrame(tick)
      return
    }
    document.querySelector('.account-main')?.scrollIntoView({ behavior, block: 'start' })
  }
  window.requestAnimationFrame(tick)
}

const ATHLETE_DESTINATIONS = new Set(['profile', 'membership', 'competition'])

/**
 * Inicio: el resumen de la cuenta (credencial, pendientes, último resultado y
 * accesos). Es donde aterriza quien entra a la cuenta sin un destino puntual.
 * La credencial tiene su propia constante: los links que dicen "credencial"
 * (emails, la barra de ayuda, el pago aprobado) siguen yendo a la credencial.
 */
export const ACCOUNT_HOME_TAB = 'account-home'
export const ACCOUNT_CREDENTIAL_TAB = 'account-qr'
export const DEFAULT_ACCOUNT_TAB = ACCOUNT_HOME_TAB
export const ACCOUNT_BENEFITS_TAB = 'account-benefits'
export const ACCOUNT_MEMBERSHIP_TAB = 'account-membership'
/** La remera sin cargo vive dentro de Afiliación: `?section=` del mail y su bloque. */
export const ACCOUNT_SHIRT_SECTION = 'remera'
export const ACCOUNT_SHIRT_STEP = '[data-account-shirt]'
export const ACCOUNT_EVENTS_TAB = 'account-events'
/**
 * Ficha condicional: existe sólo para quien canjeó un código secreto de oferta
 * exclusiva. Está en `ACCOUNT_TAB_IDS` porque el orden de la cinta y la
 * dirección de la transición se leen de ahí, pero `AccountNav` recibe aparte
 * qué fichas mostrar — una ficha vacía anunciando una oferta que no existe
 * sería peor que no tenerla.
 */
export const ACCOUNT_OFFER_TAB = 'account-offer'

/** Estado de los cobros de la cuenta: es a donde apuntan los emails de pago. */
export const ACCOUNT_PAYMENTS_TAB = 'account-payments'

export const ACCOUNT_TICKETS_TAB = 'account-tickets'

/**
 * Orden de las fichas de la cuenta, en un solo lugar. Lo consumen la cinta
 * (`AccountNav`, que lo recorre para dibujar los tabs) y la página
 * (`AthleteProfilePage`, que lo usa para saber si el panel entrante viene de la
 * izquierda o de la derecha). Con el orden duplicado, reordenar la cinta dejaría
 * el panel entrando por el lado contrario al del tab que lo abrió.
 */
export const ACCOUNT_TAB_IDS = [
  ACCOUNT_HOME_TAB,
  ACCOUNT_CREDENTIAL_TAB,
  // Condicional: la ficha del código-paquete existe sólo para quien canjeó uno.
  // Está en el orden porque de acá sale la dirección de la transición del
  // panel; qué fichas se dibujan lo decide `visibleIds` en AccountNav.
  ACCOUNT_OFFER_TAB,
  ACCOUNT_EVENTS_TAB,
  ACCOUNT_TICKETS_TAB,
  'account-history',
  ACCOUNT_MEMBERSHIP_TAB,
  ACCOUNT_PAYMENTS_TAB,
  'account-personal-data',
  'account-security',
]

/**
 * `?section=` de los emails transaccionales → ficha de la cuenta.
 *
 * Los emails linkean `/mi-cuenta?section=payments` desde que existen, pero nada
 * leía el parámetro: quien entraba desde "revisá el estado de tu pago" caía en
 * la ficha por defecto (la credencial) sin ninguna pista de dónde mirar.
 */
const ACCOUNT_TAB_BY_SECTION = Object.freeze({
  payments: ACCOUNT_PAYMENTS_TAB,
  membership: ACCOUNT_MEMBERSHIP_TAB,
  events: ACCOUNT_EVENTS_TAB,
  tickets: ACCOUNT_TICKETS_TAB,
  entradas: ACCOUNT_TICKETS_TAB,
  // Beneficios salió de la cinta: los links que ya se repartieron con
  // `?section=benefits` aterrizan donde hoy se canjea un código —Afiliación—,
  // en vez de resolver a una ficha que no se renderiza y caer en la credencial
  // sin ninguna pista.
  benefits: ACCOUNT_MEMBERSHIP_TAB,
  beneficios: ACCOUNT_MEMBERSHIP_TAB,
  [ACCOUNT_SHIRT_SECTION]: ACCOUNT_MEMBERSHIP_TAB,
  // La ficha del código-paquete volvió (20260926100000). Si el atleta no tiene
  // ninguno canjeado, `AthleteProfilePage` resuelve el destino a otra ficha en
  // vez de abrir una pestaña vacía.
  offer: ACCOUNT_OFFER_TAB,
  codigo: ACCOUNT_OFFER_TAB,
  bundle: ACCOUNT_OFFER_TAB,
  history: 'account-history',
  security: 'account-security',
  profile: 'account-personal-data',
  home: ACCOUNT_HOME_TAB,
  inicio: ACCOUNT_HOME_TAB,
  qr: ACCOUNT_CREDENTIAL_TAB,
  credential: ACCOUNT_CREDENTIAL_TAB,
})

/**
 * @param {string} [search] querystring (`window.location.search`)
 * @returns {string | null} id de ficha, o `null` si no viene o no se reconoce
 */
export function accountTabFromSectionParam(
  search = typeof window !== 'undefined' ? window.location.search : '',
) {
  if (!search) return null
  const section = new URLSearchParams(search).get('section')
  if (!section) return null
  return ACCOUNT_TAB_BY_SECTION[section.trim().toLowerCase()] ?? null
}

/**
 * El cobro de afiliación vive en la cuenta (`#account-membership`), no en un
 * checkout paralelo. `navigate('membership')` y el pending post-login siguen
 * usando esa vista para no perder la intención; acá se traduce al tab.
 */
export function resolveMembershipCheckout(view, options = {}) {
  if (view !== 'membership') return { view, options }
  return {
    view: 'profile',
    options: { ...options, tab: ACCOUNT_MEMBERSHIP_TAB },
  }
}

/**
 * Conserva la acción que llevó a una persona al login. El login del atleta
 * navega a `profile` por defecto; si antes había elegido afiliarse o
 * inscribirse, se retoma ese destino en vez de perder la intención.
 */
export function resolveAfterLoginDestination(nextView, role, pendingDestination) {
  if (
    nextView === 'profile' &&
    role === 'athlete_plu' &&
    ATHLETE_DESTINATIONS.has(pendingDestination?.view)
  ) {
    return pendingDestination
  }

  return { view: nextView, options: {} }
}
