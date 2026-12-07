/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { adminTourFlag, adminTourSeenFlags, LEGACY_ADMIN_TOUR_FLAG } from '../../shared/uiTours.js'
import { claimUiFlag, markUiFlag } from '../services/uiFlagsService.js'

const AdminTourContext = createContext(null)

const SEEN_KEY_PREFIX = 'plu-admin-tour-seen:'
const PROGRESS_KEY_PREFIX = 'plu-tour-progress:'
const MODE_KEY = 'plu-tour-mode'

/** 'once' (default): se auto-abre una sola vez por cuenta -- ver
 * `accountGateFor`. 'always': se auto-abre cada vez que se entra a la sección.
 * 'off': nunca se auto-abre -- solo queda disponible a demanda (botón de
 * ayuda). El modo es una preferencia del navegador, no del tour puntual. */
export const TOUR_MODES = ['once', 'always', 'off']
const DEFAULT_MODE = 'once'

/**
 * El usuario pidió que el tutorial aparezca una vez por cuenta y nada más.
 * Los tours del panel comparten UNA marca: el primero que se abre solo
 * (normalmente la bienvenida del Dashboard) es el único; el resto de las
 * secciones queda a pedido desde el botón de ayuda. La orientación del modo
 * simple tiene la suya. Se guarda en la cuenta (`/api/ui-flags`), así no
 * vuelve en otro dispositivo.
 *
 * La marca del panel es por rol y versión (shared/uiTours.js): vuelve una
 * sola vez si a la persona le cambian el rol o si se publica una versión
 * nueva de los recorridos. Sin rol conocido se usa la marca vieja.
 */
function accountGateFor(tourId, roleKey) {
  if (tourId.startsWith('admin-')) {
    const flag = adminTourFlag(roleKey)
    return flag
      ? { kind: 'staff', flag, seenAs: adminTourSeenFlags(roleKey).filter((item) => item !== flag) }
      : { kind: 'staff', flag: LEGACY_ADMIN_TOUR_FLAG, seenAs: [] }
  }
  if (tourId.startsWith('public-orientation')) {
    return { kind: 'athlete', flag: 'assist_orientation', seenAs: [] }
  }
  return null
}

function hasSeenTour(tourId) {
  try {
    return window.localStorage.getItem(`${SEEN_KEY_PREFIX}${tourId}`) === '1'
  } catch {
    // Sin localStorage no hay forma de recordar que ya se vio -- mejor no
    // insistir con el tour en cada render que arriesgar mostrarlo siempre.
    return true
  }
}

function markTourSeen(tourId) {
  try {
    window.localStorage.setItem(`${SEEN_KEY_PREFIX}${tourId}`, '1')
  } catch {
    // Almacenamiento no disponible (modo privado, cuota) -- el tour va a
    // reaparecer la próxima vez, no es crítico.
  }
}

/**
 * Progreso de un recorrido que se abandonó a mitad. Un tutorial de trece
 * incisos se interrumpe -- suena el teléfono, hay que buscar el documento --
 * y volver a empezar de cero es motivo suficiente para no retomarlo.
 */
export function readTourProgress(tourId) {
  try {
    const raw = window.localStorage.getItem(`${PROGRESS_KEY_PREFIX}${tourId}`)
    const index = Number.parseInt(raw ?? '', 10)
    return Number.isInteger(index) && index > 0 ? index : null
  } catch {
    return null
  }
}

function saveTourProgress(tourId, index) {
  try {
    window.localStorage.setItem(`${PROGRESS_KEY_PREFIX}${tourId}`, String(index))
  } catch {
    // Sin storage el recorrido simplemente arranca de cero la próxima vez.
  }
}

function clearTourProgress(tourId) {
  try {
    window.localStorage.removeItem(`${PROGRESS_KEY_PREFIX}${tourId}`)
  } catch {
    // Idem.
  }
}

function readTourMode() {
  try {
    const stored = window.localStorage.getItem(MODE_KEY)
    return TOUR_MODES.includes(stored) ? stored : DEFAULT_MODE
  } catch {
    return DEFAULT_MODE
  }
}

function writeTourMode(mode) {
  try {
    window.localStorage.setItem(MODE_KEY, mode)
  } catch {
    // No persiste entre sesiones, pero no rompe la de ahora.
  }
}

/**
 * Motor de recorridos guiados de toda la app: un solo tour activo a la vez,
 * con pasos `{ target, placement, title, body, frame? }` (`target` es un
 * selector CSS resuelto por `AdminTourOverlay`). No depende de una sección en
 * particular -- cada pantalla arma sus propios pasos y los pasa a
 * `startTour`/`replayTour`.
 *
 * Dos modos, elegidos por el que arranca el tour:
 *
 * - `modal` (default): el resto de la pantalla no responde. Sirve para
 *   presentar una sección, que es lo que hace el panel admin.
 * - `coach`: el fondo se atenúa pero nada se bloquea, y no hay focus-trap ni
 *   scroll-lock. Es el tutorial campo por campo de los formularios públicos:
 *   la persona escribe en el campo señalado mientras la tarjeta le explica
 *   qué poner, y el paso espera a que su campo aparezca en pantalla en vez de
 *   saltearse (los campos de la segunda sección no existen hasta que avanza).
 */
export function AdminTourProvider({ children }) {
  const [activeTour, setActiveTour] = useState(null)
  const [stepIndex, setStepIndex] = useState(0)
  const [tourMode, setTourModeState] = useState(readTourMode)
  // El último recorrido automático pedido mientras se consultaba la cuenta:
  // si se cambió de sección en el medio, se muestra el de la pantalla vigente.
  const latestRequestRef = useRef(null)
  // Rol de la sesión del panel. Lo fija AdminPage en un layout effect, que
  // corre antes de los effects de las secciones que arrancan el tour.
  const audienceRef = useRef(null)

  const setTourAudience = useCallback((roleKey) => {
    audienceRef.current = roleKey ?? null
  }, [])

  const setTourMode = useCallback((mode) => {
    if (!TOUR_MODES.includes(mode)) return
    writeTourMode(mode)
    setTourModeState(mode)
    // Elegir "Nunca" también cancela el recorrido que está en pantalla: el
    // usuario está pidiendo dejar de verlo ahora, no recién la próxima vez.
    if (mode === 'off') {
      setActiveTour(null)
      setStepIndex(0)
    }
  }, [])

  const startTour = useCallback(
    async (tourId, steps, { mode = 'modal', startIndex = 0 } = {}) => {
      if (!steps?.length || tourMode === 'off') return false
      const gate = tourMode === 'once' ? accountGateFor(tourId, audienceRef.current) : null
      if (gate) {
        latestRequestRef.current = { tourId, steps, mode, startIndex }
        if (!(await claimUiFlag(gate.kind, gate.flag, { seenAs: gate.seenAs }))) return false
        ;({ tourId, steps, mode, startIndex } = latestRequestRef.current)
        latestRequestRef.current = null
      } else if (tourMode === 'once' && hasSeenTour(tourId)) {
        return false
      }
      // Se marca "visto" apenas arranca, no solo al cerrarlo: si la sección
      // se desmonta o la página se recarga a mitad del tour (navegación
      // rápida entre secciones, hot-reload), antes el flag nunca se
      // persistía y el tour volvía a arrancar de cero en la próxima visita
      // -- de ahí la sensación de que se repite todo el tiempo.
      markTourSeen(tourId)
      setActiveTour({ id: tourId, steps, mode })
      setStepIndex(Math.min(Math.max(startIndex, 0), steps.length - 1))
      return true
    },
    [tourMode],
  )

  const replayTour = useCallback((tourId, steps, { mode = 'modal', startIndex = 0 } = {}) => {
    if (!steps?.length) return false
    // Verlo a mano también cuenta: después no se abre solo.
    const gate = accountGateFor(tourId, audienceRef.current)
    if (gate) void markUiFlag(gate.kind, gate.flag)
    setActiveTour({ id: tourId, steps, mode })
    setStepIndex(Math.min(Math.max(startIndex, 0), steps.length - 1))
    return true
  }, [])

  const closeTour = useCallback(() => {
    if (activeTour) {
      markTourSeen(activeTour.id)
      // Salir a mitad guarda el paso; salir en el primero no, porque no hay
      // nada que retomar y ofrecerlo sería ruido.
      if (stepIndex > 0) saveTourProgress(activeTour.id, stepIndex)
      else clearTourProgress(activeTour.id)
    }
    setActiveTour(null)
    setStepIndex(0)
  }, [activeTour, stepIndex])

  const nextStep = useCallback(() => {
    if (!activeTour) return
    if (stepIndex + 1 >= activeTour.steps.length) {
      // Terminarlo borra el progreso: la próxima vez arranca del principio.
      markTourSeen(activeTour.id)
      clearTourProgress(activeTour.id)
      setActiveTour(null)
      setStepIndex(0)
      return
    }
    setStepIndex(stepIndex + 1)
  }, [activeTour, stepIndex])

  // Un paso puede quedar sin blanco (viewport angosto, sección no montada);
  // el overlay llama a `skipStep` en vez de trabarse mostrando una tarjeta
  // apuntando a nada.
  const skipStep = nextStep

  const prevStep = useCallback(() => {
    setStepIndex((current) => Math.max(0, current - 1))
  }, [])

  const value = useMemo(
    () => ({
      activeTour,
      stepIndex,
      isLastStep: activeTour ? stepIndex >= activeTour.steps.length - 1 : false,
      tourMode,
      setTourMode,
      setTourAudience,
      startTour,
      replayTour,
      closeTour,
      nextStep,
      prevStep,
      skipStep,
      hasSeenTour,
      readTourProgress,
    }),
    [
      activeTour,
      stepIndex,
      tourMode,
      setTourMode,
      setTourAudience,
      startTour,
      replayTour,
      closeTour,
      nextStep,
      prevStep,
      skipStep,
    ],
  )

  return <AdminTourContext.Provider value={value}>{children}</AdminTourContext.Provider>
}

// Fallback estable (misma referencia siempre) para secciones que se
// renderizan sueltas -- Storybook, tests unitarios de una sola sección --
// sin el `AdminTourProvider` real que solo monta `App`. El tour es una
// mejora opcional: ninguna pantalla debería depender de él para renderizar.
const NOOP_TOUR_CONTEXT = {
  activeTour: null,
  stepIndex: 0,
  isLastStep: false,
  tourMode: DEFAULT_MODE,
  setTourMode: () => {},
  setTourAudience: () => {},
  startTour: () => false,
  replayTour: () => false,
  closeTour: () => {},
  nextStep: () => {},
  prevStep: () => {},
  skipStep: () => {},
  hasSeenTour,
  readTourProgress,
}

export function useAdminTour() {
  const ctx = useContext(AdminTourContext)
  return ctx ?? NOOP_TOUR_CONTEXT
}
