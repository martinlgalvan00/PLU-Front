import { useEffect, useRef, useState } from 'react'
import { Check, Download, ImageDown, Share2, X } from 'lucide-react'
import PublicDialogFrame from './PublicDialogFrame.jsx'
import SegmentedSwitch from './SegmentedSwitch.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { renderStoryCard } from '../../services/storyCardService.js'
import {
  canRenderStoryVideo,
  renderStoryVideo,
  storyVideoFilename,
} from '../../services/storyVideoService.js'
import { downloadCard, inlineImageAsDataUrl } from '../../services/eventCardService.js'
import {
  isAppleMobile,
  resolveSaveTarget,
  saveToDevice,
} from '../../services/saveToDeviceService.js'
import '../../styles/components/share-story.css'

function canShareFile(file) {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    Boolean(navigator.canShare?.({ files: [file] }))
  )
}

/**
 * Compartir en historias — PLU ARG
 *
 * Galería de piezas 9:16 listas para Instagram. Cada diseño se dibuja una vez
 * al abrir (canvas, storyCardService) y la vista previa ES el PNG final: lo
 * que se ve es lo que se sube. "Compartir" abre la hoja nativa del teléfono
 * (Instagram, WhatsApp…) con el archivo adjunto; donde no existe, descarga.
 *
 * Formato: video (MP4, storyVideoService) por defecto donde el navegador lo
 * codifica, si no imagen (PNG). El video del diseño elegido se prepara solo
 * apenas está su PNG (tarda unos segundos), una vez por diseño, y termina en
 * el mismo cuadro que la imagen: al tocar "Compartir" ya está listo.
 *
 * En iPhone la hoja nativa recibe el archivo SOLO (con texto, Instagram y
 * "Guardar" se esconden o lo tratan como contenido mixto) y el texto de la
 * pieza queda copiado para pegarlo. En el resto viaja como texto adjunto.
 *
 * Props:
 *   open, onClose
 *   designs   [{ id, label, caption, data, filename, shareText }]
 *             `data` es lo que recibe renderStoryCard, salvo la foto, que
 *             viaja como `photoUrl` y se inlinea acá una sola vez.
 *   photoUrl  foto de perfil (URL firmada) opcional.
 *   title     título del modal (por defecto "Compartí tu temporada").
 */
export default function ShareStoryModal({
  open,
  onClose,
  designs = [],
  photoUrl = null,
  title = null,
}) {
  const { t } = useI18n()
  const { reducedMotion } = useMotionConfig()
  const [activeId, setActiveId] = useState(designs[0]?.id ?? null)
  const videoAvailable = canRenderStoryVideo()
  const [format, setFormat] = useState(videoAvailable ? 'video' : 'image')
  const [renders, setRenders] = useState({})
  // Por diseño: { status: 'working' | 'ready' | 'error', progress, url, blob, extension }
  const [videos, setVideos] = useState({})
  const [status, setStatus] = useState('idle') // idle | busy | shared | saved | error
  const blobsRef = useRef({})
  const photoDataUrlRef = useRef(null)
  const videoUrlsRef = useRef([])
  // Estado de cada video fuera de React, para no relanzar ni cortar un trabajo
  // por el re-render que produce su propio progreso.
  const videoStatusRef = useRef({})
  const videoJobRef = useRef(null)
  const designsKey = designs.map((design) => design.id).join('|')

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    const urls = []
    setStatus('idle')
    setRenders({})
    setVideos({})
    videoStatusRef.current = {}
    setFormat(canRenderStoryVideo() ? 'video' : 'image')
    blobsRef.current = {}
    photoDataUrlRef.current = null
    setActiveId((current) =>
      designs.some((design) => design.id === current) ? current : (designs[0]?.id ?? null),
    )

    ;(async () => {
      const photoDataUrl = photoUrl ? await inlineImageAsDataUrl(photoUrl) : null
      photoDataUrlRef.current = photoDataUrl
      for (const design of designs) {
        if (cancelled) return
        try {
          const blob = await renderStoryCard({ ...design.data, photoDataUrl })
          if (cancelled) return
          const url = URL.createObjectURL(blob)
          urls.push(url)
          blobsRef.current[design.id] = blob
          setRenders((current) => ({ ...current, [design.id]: url }))
        } catch {
          if (!cancelled) setRenders((current) => ({ ...current, [design.id]: 'error' }))
        }
      }
    })()

    return () => {
      cancelled = true
      urls.forEach((url) => URL.revokeObjectURL(url))
      videoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      videoUrlsRef.current = []
    }
    // designsKey resume `designs`: se regenera solo si cambian los diseños.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, designsKey, photoUrl])

  const active = designs.find((design) => design.id === activeId) ?? designs[0]
  const activeSrc = active ? renders[active.id] : null
  const imageReady = Boolean(activeSrc) && activeSrc !== 'error'
  const activeVideo = active ? videos[active.id] : null
  const wantsVideo = format === 'video' && videoAvailable

  // El video del diseño elegido se prepara solo, apenas está su PNG (la foto
  // ya está inlineada), aunque se haya elegido "Imagen": así queda listo para
  // cuando lo pidan. Lo cancelan elegir otro diseño o cerrar.
  useEffect(() => {
    if (!open || !videoAvailable || !active || !imageReady) return
    const id = active.id
    if (videoStatusRef.current[id]) return
    if (videoJobRef.current && videoJobRef.current.id !== id) videoJobRef.current.controller.abort()

    const controller = new AbortController()
    videoJobRef.current = { id, controller }
    const update = (value) => {
      videoStatusRef.current[id] = value?.status
      setVideos((current) => {
        const next = { ...current }
        if (value) next[id] = value
        else delete next[id]
        return next
      })
    }
    update({ status: 'working', progress: 0 })
    renderStoryVideo(
      { ...active.data, photoDataUrl: photoDataUrlRef.current },
      {
        signal: controller.signal,
        onProgress: (progress) => {
          if (!controller.signal.aborted) update({ status: 'working', progress })
        },
      },
    )
      .then(({ blob, extension }) => {
        if (controller.signal.aborted) return
        const url = URL.createObjectURL(blob)
        videoUrlsRef.current.push(url)
        update({ status: 'ready', url, blob, extension })
      })
      // Cancelado: vuelve a estar sin generar y se retoma si lo piden otra vez.
      .catch((error) => update(error?.name === 'AbortError' ? null : { status: 'error' }))
      .finally(() => {
        if (videoJobRef.current?.controller === controller) videoJobRef.current = null
      })
    // `active` cambia de identidad en cada render del padre; alcanza con su id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, videoAvailable, active?.id, imageReady])

  // Cerrar el modal corta el video que se esté generando.
  useEffect(() => {
    if (!open) return undefined
    return () => {
      videoJobRef.current?.controller.abort()
      videoJobRef.current = null
    }
  }, [open])

  const videoReady = wantsVideo && activeVideo?.status === 'ready'
  const videoWorking = wantsVideo && activeVideo?.status === 'working'
  const videoFailed = wantsVideo && activeVideo?.status === 'error'
  const ready = wantsVideo ? videoReady : imageReady

  function currentFile() {
    if (!active) return null
    if (wantsVideo) {
      if (!videoReady) return null
      return {
        blob: activeVideo.blob,
        filename: storyVideoFilename(active.filename, activeVideo.extension),
      }
    }
    const blob = blobsRef.current[active.id]
    return blob ? { blob, filename: active.filename } : null
  }

  async function handleShare() {
    const current = currentFile()
    if (!current) return
    const file = new File([current.blob], current.filename, { type: current.blob.type })
    if (!canShareFile(file)) {
      downloadCard(current.blob, current.filename)
      setStatus('saved')
      return
    }
    // iPhone: el archivo solo; el texto, al portapapeles en el mismo toque
    // (sin `await` antes de `share`: iOS exige que el gesto siga activo).
    const apple = isAppleMobile()
    let copied = false
    if (apple && active.shareText && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(active.shareText).then(
        () => {
          copied = true
        },
        () => {},
      )
    }
    setStatus('busy')
    try {
      await navigator.share(apple ? { files: [file] } : { files: [file], text: active.shareText })
      setStatus(copied ? 'sharedCopied' : 'shared')
    } catch (error) {
      // Cerrar la hoja nativa sin elegir app no es un error.
      setStatus(error?.name === 'AbortError' ? 'idle' : 'error')
    }
  }

  // Dónde termina "Guardar" en este dispositivo: Fotos (iPhone), la galería
  // (Android) o una descarga común. Se resuelve con el tipo de archivo real,
  // porque un iOS viejo comparte imágenes pero no videos.
  const pending = currentFile()
  const saveTarget = resolveSaveTarget(
    pending ? new File([pending.blob], pending.filename, { type: pending.blob.type }) : null,
  )

  async function handleSave() {
    const current = currentFile()
    if (!current) return
    // Sin `await` antes de esta llamada: iOS exige que el toque siga activo
    // para abrir la hoja nativa.
    const { target, outcome } = await saveToDevice(current)
    if (outcome === 'cancelled') {
      setStatus('idle')
      return
    }
    setStatus(target === 'photos' ? 'photos' : target === 'gallery' ? 'gallery' : 'saved')
  }

  const percent = Math.round((activeVideo?.progress ?? 0) * 100)
  const feedback = videoFailed
    ? t('shareStory.videoError')
    : videoWorking
      ? t('shareStory.videoWorking')
      : status === 'photos'
        ? t(wantsVideo ? 'shareStory.photosOpenedVideo' : 'shareStory.photosOpenedImage')
        : status === 'gallery'
          ? t(wantsVideo ? 'shareStory.gallerySavedVideo' : 'shareStory.gallerySavedImage')
          : status === 'saved'
            ? t(wantsVideo ? 'shareStory.videoSaved' : 'shareStory.saved')
            : status === 'sharedCopied'
              ? t('shareStory.sharedCopied')
              : status === 'shared'
                ? t('shareStory.shared')
                : status === 'error' || activeSrc === 'error'
                  ? t('shareStory.error')
                  : saveTarget === 'photos'
                    ? t(wantsVideo ? 'shareStory.photosHintVideo' : 'shareStory.photosHintImage')
                    : t(wantsVideo ? 'shareStory.videoHint' : 'shareStory.hint')

  return (
    <PublicDialogFrame
      open={open}
      onClose={onClose}
      overlayClassName="share-story-overlay"
      panelClassName="share-story surface-dark-island"
      labelledBy="share-story-title"
      portal
    >
      <div className="share-story__stage">
        <div className={`share-story__preview${imageReady ? ' is-ready' : ''}`}>
          {videoReady ? (
            <video
              key={`${active.id}:video`}
              src={activeVideo.url}
              poster={activeSrc}
              className="share-story__image share-story__video"
              width={1080}
              height={1920}
              muted
              loop
              playsInline
              // Con movimiento reducido no arranca solo: queda el póster y los controles.
              autoPlay={!reducedMotion}
              controls={reducedMotion}
              aria-label={t('shareStory.previewVideoAlt', { design: active.label })}
            />
          ) : imageReady ? (
            <img
              key={active.id}
              src={activeSrc}
              alt={t('shareStory.previewAlt', { design: active.label })}
              className="share-story__image"
              width={1080}
              height={1920}
            />
          ) : (
            <span className="share-story__skeleton" aria-hidden />
          )}
          {/* El porcentaje es sólo visual: la región de estado anuncia una vez
              "Generando el video…" en vez de cada número. */}
          {videoWorking ? (
            <span className="share-story__progress" aria-hidden>
              <span className="share-story__progress-value">{percent}%</span>
              <span className="share-story__progress-track">
                <span
                  className="share-story__progress-bar"
                  style={{ transform: `scaleX(${activeVideo.progress ?? 0})` }}
                />
              </span>
            </span>
          ) : null}
        </div>
      </div>

      <div className="share-story__side">
        <div className="share-story__head">
          <div>
            <p className="share-story__eyebrow">{t('shareStory.eyebrow')}</p>
            <h2 id="share-story-title" className="share-story__title">
              {title ?? t('shareStory.title')}
            </h2>
          </div>
          <button
            type="button"
            className="share-story__close"
            onClick={onClose}
            aria-label={t('shareStory.close')}
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        {designs.length > 1 ? (
          <div
            className="share-story__designs"
            role="radiogroup"
            aria-label={t('shareStory.designsAria')}
          >
            {designs.map((design) => {
              const selected = design.id === active?.id
              const thumb = renders[design.id]
              return (
                <button
                  key={design.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`share-story__design${selected ? ' is-selected' : ''}`}
                  onClick={() => {
                    setActiveId(design.id)
                    setStatus('idle')
                  }}
                >
                  <span className="share-story__thumb" aria-hidden>
                    {thumb && thumb !== 'error' ? <img src={thumb} alt="" /> : null}
                  </span>
                  <span className="share-story__design-copy">
                    <span className="share-story__design-label">{design.label}</span>
                    <span className="share-story__design-caption">{design.caption}</span>
                  </span>
                  <span className="share-story__check" aria-hidden>
                    {selected ? <Check size={14} strokeWidth={3} /> : null}
                  </span>
                </button>
              )
            })}
          </div>
        ) : null}

        {videoAvailable ? (
          <div className="share-story__format">
            <SegmentedSwitch
              active={format}
              ariaLabel={t('shareStory.formatAria')}
              onChange={(next) => {
                setFormat(next)
                setStatus('idle')
              }}
              options={[
                ['image', t('shareStory.formatImage')],
                ['video', t('shareStory.formatVideo')],
              ]}
            />
          </div>
        ) : null}

        <div className="share-story__actions">
          <button
            type="button"
            className="btn btn--gold share-story__primary"
            onClick={handleShare}
            disabled={!ready || status === 'busy'}
            aria-busy={status === 'busy' || videoWorking || undefined}
          >
            <Share2 size={17} aria-hidden />
            {t('shareStory.share')}
          </button>
          <button
            type="button"
            className="btn btn--outline share-story__secondary"
            onClick={handleSave}
            disabled={!ready}
          >
            {saveTarget === 'download' ? (
              <Download size={17} aria-hidden />
            ) : (
              <ImageDown size={17} aria-hidden />
            )}
            {saveTarget === 'photos'
              ? t('shareStory.saveToPhotos')
              : saveTarget === 'gallery'
                ? t('shareStory.saveToGallery')
                : t('shareStory.download')}
          </button>
        </div>
        <p
          className={`share-story__feedback${status === 'error' || videoFailed ? ' is-error' : ''}`}
          role="status"
        >
          {feedback}
        </p>
      </div>
    </PublicDialogFrame>
  )
}
