/**
 * Arranque de la aplicación: del escudo de index.html al sitio.
 *
 * index.html pinta, antes de que cargue el JS, el escudo de PLU Argentina
 * centrado sobre el fondo del tema (`#plu-boot`) y marca
 * `html[data-boot='hold']`. Mientras tanto el header queda en su primer cuadro
 * (la intro en pausa, ver "Header · intro" en institutional-shell.css).
 *
 * Cuando la primera página ya tiene contenido:
 * - Primera carga de la sesión (`data-mode='full'`): el escudo viaja hasta su
 *   lugar en el header y, al llegar, la cápsula se despliega desde él. El
 *   fondo del arranque se funde mientras viaja y deja ver la portada.
 * - Cargas siguientes, sin header visible (barra de pestañas mobile, paneles),
 *   "reducir movimiento" o modo Rendimiento: un fundido corto (o ninguno).
 *
 * Nada queda bloqueado si algo falla: index.html quita el arranque solo a los
 * 8 s, y acá hay un tope propio.
 */

const BOOT_ID = 'plu-boot'
// Desde que la página está lista hasta que el escudo aterriza.
const FLIGHT_MS = 640
// La intro del header dura ~1,4 s después del aterrizaje (ver la CSS).
const HEADER_INTRO_MS = 1450
const QUIET_FADE_MS = 260
// Primera visita sin traspaso al header (mobile): la portada entra sola y
// recién después aparece lo demás (aviso de cookies).
const HERO_ENTRANCE_MS = 1200
const READY_CAP_MS = 7000

let state = 'idle' // idle → waiting → revealed → settled
const revealedListeners = new Set()
const settledListeners = new Set()

function hasBoot() {
  return typeof document !== 'undefined' && Boolean(document.getElementById(BOOT_ID))
}

function emit(listeners) {
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      // Un listener roto no frena el arranque.
    }
  }
  listeners.clear()
}

/** true cuando ya no hay arranque en pantalla (o nunca lo hubo, como en tests). */
export function isBootRevealed() {
  return state === 'revealed' || state === 'settled' || (state === 'idle' && !hasBoot())
}

/** true cuando además terminó la intro del header: el sitio ya está quieto. */
export function isIntroSettled() {
  return state === 'settled' || (state === 'idle' && !hasBoot())
}

export function onBootRevealed(listener) {
  if (isBootRevealed()) {
    listener()
    return () => {}
  }
  revealedListeners.add(listener)
  return () => revealedListeners.delete(listener)
}

/** Para lo que no debe competir con la entrada (aviso de cookies, toasts). */
export function onIntroSettled(listener) {
  if (isIntroSettled()) {
    listener()
    return () => {}
  }
  settledListeners.add(listener)
  return () => settledListeners.delete(listener)
}

function prefersStillness() {
  const root = document.documentElement
  if (root.getAttribute('data-motion-preference') === 'performance') return 'still'
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 'reduced'
  return null
}

function pageIsReady(root) {
  if (!root.firstElementChild) return false
  // Fallback de Suspense: el esqueleto de sección (o el estado de carga viejo).
  if (document.querySelector('.page-skeleton, .page-load-fallback')) return false
  const main = document.getElementById('main-content')
  return main ? Boolean(main.firstElementChild) : true
}

function waitForReady(root) {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      observer.disconnect()
      window.clearTimeout(cap)
      resolve()
    }
    const check = () => {
      if (pageIsReady(root)) finish()
    }
    const observer = new MutationObserver(check)
    observer.observe(root, { childList: true, subtree: true })
    const cap = window.setTimeout(finish, READY_CAP_MS)
    check()
  })
}

function nextFrames(count = 2) {
  return new Promise((resolve) => {
    const step = (left) => (left ? requestAnimationFrame(() => step(left - 1)) : resolve())
    step(count)
  })
}

/** El escudo del header, si está en pantalla y tiene tamaño. */
function headerSeal() {
  const seal = document.querySelector('.plu-global-nav__emblem')
  if (!seal) return null
  const rect = seal.getBoundingClientRect()
  if (rect.width < 8 || rect.height < 8 || rect.bottom < 0 || rect.top > window.innerHeight) return null
  return rect
}

function cssEase(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

function finishAnimation(animation, ms) {
  // `finished` no existe en navegadores viejos: el tope por tiempo cubre igual.
  return Promise.race([
    animation?.finished?.catch(() => {}) ?? Promise.resolve(),
    new Promise((resolve) => window.setTimeout(resolve, ms + 80)),
  ])
}

function markRevealed(boot, handoff) {
  const root = document.documentElement
  if (handoff) root.setAttribute('data-boot-handoff', handoff)
  root.setAttribute('data-boot', 'done')
  boot?.remove()
  state = 'revealed'
  emit(revealedListeners)
}

function markSettled(delay) {
  const settle = () => {
    state = 'settled'
    emit(settledListeners)
  }
  if (delay > 0) window.setTimeout(settle, delay)
  else settle()
}

async function release(boot) {
  // Desde acá el velo empieza a irse: lo que espera a verse (la entrada de la
  // foto de la portada) arranca ahora, no cuando termina el traspaso.
  document.documentElement.setAttribute('data-boot-release', '')
  const stillness = prefersStillness()
  const full = boot.getAttribute('data-mode') === 'full'
  const veil = boot.querySelector('.plu-boot__veil')
  const mark = boot.querySelector('.plu-boot__seal')
  // El sello del header está en pausa en el primer cuadro de su estampado
  // (escala 1,25): con el traspaso marcado no se estampa, y recién entonces
  // su caja es la del destino real.
  let target = null
  if (full && !stillness && headerSeal()) {
    document.documentElement.setAttribute('data-boot-handoff', 'seal')
    target = headerSeal()
    if (!target) document.documentElement.removeAttribute('data-boot-handoff')
  }

  if (stillness === 'still' || typeof boot.animate !== 'function') {
    markRevealed(boot)
    markSettled(0)
    return
  }

  if (!target || !mark) {
    const fade = boot.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: stillness ? 160 : QUIET_FADE_MS,
      easing: 'ease-out',
      fill: 'forwards',
    })
    await finishAnimation(fade, QUIET_FADE_MS)
    markRevealed(boot)
    markSettled(full && !stillness ? HERO_ENTRANCE_MS : 0)
    return
  }

  // El escudo viaja a su lugar en el header: traslado + escala, nada más.
  const from = mark.getBoundingClientRect()
  if (from.width < 8) {
    markRevealed(boot)
    markSettled(0)
    return
  }
  const dx = target.left + target.width / 2 - (from.left + from.width / 2)
  const dy = target.top + target.height / 2 - (from.top + from.height / 2)
  const scale = target.width / from.width
  const ease = cssEase('--ease-cinematic', 'cubic-bezier(0.22, 1, 0.36, 1)')
  // La hairline de carga se va primero: lo que viaja es el escudo.
  boot.querySelector('.plu-boot__line')?.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 160,
    fill: 'forwards',
  })
  const flight = mark.animate(
    [
      { transform: 'translate(0, 0) scale(1)' },
      { transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
    ],
    { duration: FLIGHT_MS, easing: ease, fill: 'forwards' },
  )
  veil?.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: FLIGHT_MS - 120,
    delay: 60,
    easing: 'ease-out',
    fill: 'forwards',
  })
  await finishAnimation(flight, FLIGHT_MS)
  markRevealed(boot, 'seal')
  markSettled(HEADER_INTRO_MS)
}

/** Lo llama main.jsx después de montar la app. */
export async function startBootReveal(root = document.getElementById('root')) {
  if (state !== 'idle') return
  const boot = document.getElementById(BOOT_ID)
  if (!boot || !root) {
    document.documentElement.setAttribute('data-boot', 'done')
    state = 'settled'
    emit(revealedListeners)
    emit(settledListeners)
    return
  }
  state = 'waiting'
  await waitForReady(root)
  // Sin más esperas: la entrada de la portada arranca al montarse, y el velo
  // tiene que irse mientras sucede, no después.
  await nextFrames(1)
  // El tope de index.html pudo haberlo quitado ya.
  if (!boot.isConnected) {
    markRevealed(null)
    markSettled(0)
    return
  }
  try {
    await release(boot)
  } catch {
    markRevealed(boot)
    markSettled(0)
  }
}
