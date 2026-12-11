import { trackEvent } from './analyticsService.js'

/**
 * storyShareTracking.js — PLU ARG
 *
 * Embudo de las historias para Instagram: cuántos abren el modal, cuántos
 * llegan a tener el video y cuántos lo comparten o lo descargan. Sin esto no
 * se puede saber si una mejora de la pieza hace que se suba más.
 *
 * Pasa por `trackEvent`, así que respeta el consentimiento de cookies y las
 * rutas excluidas. Nunca viaja el nombre del atleta ni la foto: sólo el tipo
 * de historia y las opciones elegidas.
 */

export const STORY_STEPS = Object.freeze({
  OPENED: 'story_opened',
  VIDEO_READY: 'story_video_ready',
  VIDEO_FAILED: 'story_video_failed',
  SHARED: 'story_shared',
  DOWNLOADED: 'story_downloaded',
  CANCELLED: 'story_share_cancelled',
})

const KNOWN_STEPS = new Set(Object.values(STORY_STEPS))

/** Sólo opciones de la pieza, con valores acotados: nada libre ni personal. */
function storyMetadata({ kind, format, style, duration, withPhoto } = {}) {
  const metadata = {}
  if (typeof kind === 'string' && kind) metadata.kind = kind.slice(0, 24)
  if (format === 'image' || format === 'video') metadata.format = format
  if (typeof style === 'string' && style) metadata.style = style.slice(0, 24)
  if (Number.isFinite(duration)) metadata.duration = duration
  if (typeof withPhoto === 'boolean') metadata.withPhoto = withPhoto
  return metadata
}

/**
 * @param {string} step  uno de STORY_STEPS
 * @param {{ kind?: string, format?: 'image'|'video', style?: string, duration?: number,
 *   withPhoto?: boolean, seconds?: number }} [details]
 *   `seconds`: en VIDEO_READY, lo que tardó en armarse (mide la espera en teléfonos).
 */
export function trackStoryStep(step, details = {}) {
  if (!KNOWN_STEPS.has(step)) return
  const seconds = Number(details.seconds)
  trackEvent(step, {
    type: step === STORY_STEPS.VIDEO_FAILED ? 'error' : 'custom',
    value: Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 10) / 10 : undefined,
    metadata: storyMetadata(details),
  })
}
