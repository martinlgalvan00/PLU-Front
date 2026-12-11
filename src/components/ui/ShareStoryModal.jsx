import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AtSign,
  Check,
  Copy,
  Download,
  ImageDown,
  ImagePlus,
  Pause,
  Play,
  Share2,
  X,
} from 'lucide-react'
import PublicDialogFrame from './PublicDialogFrame.jsx'
import SegmentedSwitch from './SegmentedSwitch.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import {
  STORY_DESIGNS,
  STORY_DURATIONS,
  STORY_INTENSITIES,
  STORY_DEFAULT_INTENSITY,
  STORY_STYLES,
  STORY_DEFAULT_DURATION,
  STORY_DEFAULT_MODE,
  isEventStory,
  renderStoryCard,
  storyImageFromFile,
} from '../../services/storyCardService.js'
import {
  canRenderStoryVideo,
  renderStoryVideo,
  storyVideoFilename,
} from '../../services/storyVideoService.js'
import { cinematicTimeline } from '../../services/storyDesigns/cinematicTimeline.js'
import { downloadCard, inlineImageAsDataUrl } from '../../services/eventCardService.js'
import {
  isAppleMobile,
  resolveSaveTarget,
  saveToDevice,
} from '../../services/saveToDeviceService.js'
import '../../styles/components/share-story.css'

// "Compito en" tiene un solo video (decisión del usuario, 10/12, ronda 15):
// la gala cinematográfica sin foto, en atlántico y cinemático. No ofrece
// diseño, cierre, estilo, perfil ni foto; las demás piezas sí.
const EVENT_LOOK = Object.freeze({
  design: STORY_DESIGNS[0],
  mode: STORY_DEFAULT_MODE,
  style: STORY_STYLES[0],
  intensity: STORY_DEFAULT_INTENSITY,
})
const fixedLook = (design) => Boolean(design) && isEventStory(design.data)

function canShareFile(file) {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    Boolean(navigator.canShare?.({ files: [file] }))
  )
}

function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/**
 * Barra de la vista previa: tiempo corrido y total, y arrastrable para
 * adelantar o volver. Lleva su propio estado para que los cuatro avisos por
 * segundo del video no vuelvan a dibujar todo el modal.
 */
function PreviewScrubber({ videoRef, label }) {
  const [clock, setClock] = useState({ time: 0, total: 0 })
  useEffect(() => {
    const element = videoRef.current
    if (!element) return undefined
    const sync = () =>
      setClock({
        time: element.currentTime,
        total: Number.isFinite(element.duration) ? element.duration : 0,
      })
    sync()
    const events = ['timeupdate', 'loadedmetadata', 'durationchange', 'seeked']
    events.forEach((name) => element.addEventListener(name, sync))
    return () => events.forEach((name) => element.removeEventListener(name, sync))
  }, [videoRef])

  return (
    <div className="share-story__scrub">
      <input
        type="range"
        className="share-story__scrub-range"
        min={0}
        max={clock.total || 1}
        step={0.05}
        value={Math.min(clock.time, clock.total || 1)}
        disabled={!clock.total}
        aria-label={label}
        aria-valuetext={`${formatClock(clock.time)} / ${formatClock(clock.total)}`}
        style={{ '--scrub': clock.total ? clock.time / clock.total : 0 }}
        onChange={(event) => {
          const element = videoRef.current
          if (element) element.currentTime = Number(event.target.value)
        }}
      />
      <span className="share-story__scrub-time" aria-hidden>
        {formatClock(clock.time)} / {formatClock(clock.total)}
      </span>
    </div>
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
 * codifica, si no imagen (PNG). Con `video={false}` la pieza es solo imagen
 * (las entradas de espectador y entrenador: el video queda para quien compite). El video dura 15 o 20 s, a elección. El del
 * diseño y la duración elegidos se prepara solo apenas está su PNG (tarda unos
 * segundos), una vez por combinación, y termina en la misma pieza que la
 * imagen: al tocar "Compartir" ya está listo.
 *
 * Personalización: "Compito en" no tiene (un solo video: EVENT_LOOK). Las
 * demás piezas ofrecen el estilo de luz (STORY_STYLES), el perfil del video
 * y, si hay foto de perfil, usarla o no (o cualquier imagen del teléfono). Cada combinación se dibuja una vez y
 * queda guardada mientras el modal está abierto: volver a una ya vista es
 * instantáneo.
 *
 * La mención a @pluarg no se puede pegar sola en la historia (Instagram no lo
 * permite desde la web): debajo de las acciones queda el usuario a la vista
 * con un botón para copiarlo y pegarlo en el sticker de mención.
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
 *   photoUrl  foto de perfil (URL firmada) opcional. Además, el atleta puede
 *             elegir cualquier imagen de su teléfono (storyImageFromFile): se
 *             prepara ahí mismo y no se sube a ningún lado.
 *   title     título del modal (por defecto "Compartí tu temporada").
 *   video     ofrecer la versión en video (por defecto, sí).
 */
export default function ShareStoryModal({
  open,
  onClose,
  designs = [],
  photoUrl = null,
  title = null,
  video = true,
}) {
  const { t, locale } = useI18n()
  const { reducedMotion } = useMotionConfig()
  const [activeId, setActiveId] = useState(designs[0]?.id ?? null)
  const videoAvailable = video && canRenderStoryVideo()
  const [format, setFormat] = useState(videoAvailable ? 'video' : 'image')
  const [duration, setDuration] = useState(STORY_DEFAULT_DURATION)
  // El peso de los golpes del video (no cambia los tiempos ni la imagen fija).
  const [intensity, setIntensity] = useState(STORY_DEFAULT_INTENSITY)
  const [style, setStyle] = useState(STORY_STYLES[0])
  const [withPhoto, setWithPhoto] = useState(true)
  // Sube con cada imagen elegida del teléfono (0: la foto de perfil, si hay).
  const [customPhoto, setCustomPhoto] = useState(0)
  const [imageError, setImageError] = useState(false)
  const fileInputRef = useRef(null)
  // Por diseño y variante ("event|obsidiana:foto"): la URL del PNG o 'error'.
  const [renders, setRenders] = useState({})
  // Sube cuando la foto de esta apertura ya está inlineada (o no hay foto).
  const [photoToken, setPhotoToken] = useState(0)
  // Por diseño y duración ("event:15"): { status: 'working' | 'ready' | 'error', progress, url, blob, extension }
  const [videos, setVideos] = useState({})
  const [status, setStatus] = useState('idle') // idle | busy | shared | saved | error
  const [handleCopied, setHandleCopied] = useState(false)
  const canCopy = typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.writeText)
  const blobsRef = useRef({})
  const photoDataUrlRef = useRef(null)
  const imageUrlsRef = useRef([])
  const videoUrlsRef = useRef([])
  // Estado de cada video fuera de React, para no relanzar ni cortar un trabajo
  // por el re-render que produce su propio progreso.
  const videoStatusRef = useRef({})
  const videoJobRef = useRef(null)
  const previewRef = useRef(null)
  // La vista previa del video: con movimiento reducido no arranca sola, pero
  // siempre se puede ver con el botón (antes quedaba la barra nativa en 0:00
  // sobre el último cuadro y parecía que el video no había cargado).
  // Qué video está corriendo (diseño y duración): al cambiar de video, el
  // nuevo arranca quieto hasta que avise que se reproduce.
  const [playingKey, setPlayingKey] = useState(null)
  // Clave del video cuyo navegador no pudo reproducir la vista previa (Safari
  // del iPhone, por ejemplo): se avisa y se ofrece abrirlo aparte en vez de
  // dejar un botón que no hace nada.
  const [issue, setIssue] = useState(null)
  // Safari exige `muted` como atributo (React solo lo asigna como propiedad).
  const setPreviewElement = useCallback((element) => {
    previewRef.current = element
    if (!element) return
    element.muted = true
    element.defaultMuted = true
    element.setAttribute('muted', '')
  }, [])
  const designsKey = designs.map((design) => design.id).join('|')

  const hasPhoto = Boolean(photoUrl) || customPhoto > 0
  const photoSuffix = withPhoto && hasPhoto ? (customPhoto ? `:img${customPhoto}` : ':foto') : ''
  const variantOf = (design) =>
    fixedLook(design) ? `${EVENT_LOOK.style}.${EVENT_LOOK.mode}` : `${style}${photoSuffix}`
  const renderKey = (id) => `${id}|${variantOf(designs.find((design) => design.id === id))}`
  const pieceData = (design) =>
    fixedLook(design)
      ? { ...design.data, ...EVENT_LOOK, photoDataUrl: null, locale }
      : {
          ...design.data,
          style,
          design: 'gala',
          photoDataUrl: withPhoto ? photoDataUrlRef.current : null,
          intensity,
          mode: STORY_DEFAULT_MODE,
          locale,
        }
  // Lo que cambia los PNG (para el efecto que los dibuja).
  const variant = `${style}|${locale}${photoSuffix}`

  // Al abrir (o si cambian los diseños o la foto): todo de cero y la foto
  // inlineada una sola vez.
  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    setStatus('idle')
    setHandleCopied(false)
    setRenders({})
    setVideos({})
    setPhotoToken(0)
    setCustomPhoto(0)
    setImageError(false)
    videoStatusRef.current = {}
    setFormat(video && canRenderStoryVideo() ? 'video' : 'image')
    blobsRef.current = {}
    photoDataUrlRef.current = null
    setActiveId((current) =>
      designs.some((design) => design.id === current) ? current : (designs[0]?.id ?? null),
    )

    ;(async () => {
      const photoDataUrl = photoUrl ? await inlineImageAsDataUrl(photoUrl) : null
      if (cancelled) return
      photoDataUrlRef.current = photoDataUrl
      setPhotoToken((value) => value + 1)
    })()

    return () => {
      cancelled = true
      imageUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      imageUrlsRef.current = []
      videoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      videoUrlsRef.current = []
    }
    // designsKey resume `designs`: se regenera solo si cambian los diseños.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, designsKey, photoUrl, video])

  // Los PNG de la variante elegida (estilo y foto), el diseño activo primero
  // para que la vista previa cambie enseguida. Las ya dibujadas se reusan.
  useEffect(() => {
    if (!open || !photoToken) return undefined
    let cancelled = false
    const ordered = [...designs].sort((a, b) => (b.id === activeId) - (a.id === activeId))
    ;(async () => {
      for (const design of ordered) {
        const key = renderKey(design.id)
        if (cancelled) return
        if (blobsRef.current[key]) continue
        try {
          const blob = await renderStoryCard(pieceData(design))
          if (cancelled) return
          const url = URL.createObjectURL(blob)
          imageUrlsRef.current.push(url)
          blobsRef.current[key] = blob
          setRenders((current) => ({ ...current, [key]: url }))
        } catch {
          if (!cancelled) setRenders((current) => ({ ...current, [key]: 'error' }))
        }
      }
    })()
    return () => {
      cancelled = true
    }
    // `activeId` solo ordena; `variant` resume estilo, diseño y foto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, photoToken, variant, designsKey])

  const active = designs.find((design) => design.id === activeId) ?? designs[0]
  const offersDesigns = fixedLook(active)
  const musicHint = offersDesigns
    ? t('shareStory.musicHintClimax', {
        count: Math.round(
          cinematicTimeline(duration, { count: Boolean(active.data.event?.countdown) }).climax,
        ),
      })
    : t(active?.data?.event?.countdown ? 'shareStory.musicHintDrop' : 'shareStory.musicHintChorus')

  // Una imagen del teléfono reemplaza la foto de la pieza (todas las piezas).
  const pickImage = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      photoDataUrlRef.current = await storyImageFromFile(file)
      setImageError(false)
      setWithPhoto(true)
      setCustomPhoto((value) => value + 1)
      setStatus('idle')
    } catch {
      setImageError(true)
    }
  }

  const activeSrc = active ? renders[renderKey(active.id)] : null
  const imageReady = Boolean(activeSrc) && activeSrc !== 'error'
  // Mientras se dibuja la variante nueva queda a la vista la anterior del
  // mismo diseño, velada (no un hueco que parpadea).
  const staleSrc =
    active && !imageReady
      ? Object.entries(renders).find(
          ([key, url]) => key.startsWith(`${active.id}|`) && url !== 'error',
        )?.[1]
      : null
  const videoKey = active
    ? `${renderKey(active.id)}:${duration}:${offersDesigns ? EVENT_LOOK.intensity : intensity}`
    : null
  const activeVideo = videoKey ? videos[videoKey] : null
  const wantsVideo = format === 'video' && videoAvailable

  // El video del diseño y la duración elegidos se prepara solo, apenas está su
  // PNG (la foto ya está inlineada), aunque se haya elegido "Imagen": así
  // queda listo para cuando lo pidan. Lo cancelan elegir otro diseño u otra
  // duración, o cerrar.
  useEffect(() => {
    if (!open || !videoAvailable || !active || !imageReady) return
    const id = videoKey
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
    renderStoryVideo(pieceData(active), {
      duration,
      signal: controller.signal,
      onProgress: (progress) => {
        if (!controller.signal.aborted) update({ status: 'working', progress })
      },
    })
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
    // `active` cambia de identidad en cada render del padre; alcanza con la
    // clave (id del diseño, variante y duración).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, videoAvailable, videoKey, imageReady])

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
  const playing = videoReady && playingKey === videoKey
  const previewIssue = videoReady && issue?.key === videoKey

  // El código que ayuda a diagnosticar desde un teléfono: error del video
  // (MediaError.code) o nombre del rechazo de play(), y readyState.
  function reportIssue(element, error) {
    setPlayingKey(null)
    const code = element?.error?.code ? `E${element.error.code}` : (error?.name ?? 'sin-error')
    setIssue({ key: videoKey, detail: `${code}/${element?.readyState ?? '?'}` })
  }

  async function togglePreview() {
    const element = previewRef.current
    if (!element) return
    if (!element.paused) {
      element.pause()
      return
    }
    let timer
    try {
      if (element.readyState === 0) element.load()
      // En iOS `play()` puede quedar pendiente sin rechazar nunca: si en 4 s
      // no arrancó, se trata como falla y se habilitan los controles nativos.
      await Promise.race([
        element.play(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'Timeout' })), 4000)
        }),
      ])
      setIssue(null)
    } catch (error) {
      if (error?.name !== 'AbortError') reportIssue(element, error)
    } finally {
      clearTimeout(timer)
    }
  }

  function currentFile() {
    if (!active) return null
    if (wantsVideo) {
      if (!videoReady) return null
      return {
        blob: activeVideo.blob,
        filename: storyVideoFilename(active.filename, activeVideo.extension),
      }
    }
    const blob = blobsRef.current[renderKey(active.id)]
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

  const handle = t('shareStory.footerRight')

  function copyHandle() {
    navigator.clipboard.writeText(handle).then(
      () => setHandleCopied(true),
      () => setHandleCopied(false),
    )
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
                    : wantsVideo
                      ? t('shareStory.videoHint', { count: duration })
                      : t('shareStory.hint')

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
            <>
              <video
                key={`${videoKey}:video`}
                ref={setPreviewElement}
                src={activeVideo.url}
                poster={activeSrc}
                className="share-story__image share-story__video"
                width={1080}
                height={1920}
                muted
                loop
                playsInline
                preload="auto"
                disablePictureInPicture
                onError={(event) => reportIssue(event.currentTarget)}
                // Si no pudo arrancar con el botón, quedan los controles nativos
                // del navegador: el toque directo sobre el video siempre cuenta.
                controls={previewIssue}
                // Con movimiento reducido no arranca solo: queda el póster y el botón.
                autoPlay={!reducedMotion}
                onPlay={() => setPlayingKey(videoKey)}
                onPlaying={() => setIssue(null)}
                onPause={() => setPlayingKey(null)}
                onClick={togglePreview}
                aria-label={t('shareStory.previewVideoAlt', { design: active.label })}
              />
              {previewIssue ? null : (
                <button
                  type="button"
                  className={`share-story__play${playing ? ' is-playing' : ''}`}
                  onClick={togglePreview}
                  aria-label={playing ? t('shareStory.pause') : undefined}
                >
                  {playing ? (
                    <Pause size={16} fill="currentColor" aria-hidden />
                  ) : (
                    <>
                      <span className="share-story__play-mark" aria-hidden>
                        <Play size={18} fill="currentColor" />
                      </span>
                      {t('shareStory.play')}
                    </>
                  )}
                </button>
              )}
            </>
          ) : imageReady ? (
            <img
              key={active.id}
              src={activeSrc}
              alt={t('shareStory.previewAlt', { design: active.label })}
              className="share-story__image"
              width={1080}
              height={1920}
            />
          ) : staleSrc ? (
            <img
              src={staleSrc}
              alt=""
              className="share-story__image is-stale"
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
        {videoReady && !previewIssue ? (
          <PreviewScrubber
            key={videoKey}
            videoRef={previewRef}
            label={t('shareStory.scrubAria')}
          />
        ) : null}
        {videoReady ? (
          previewIssue ? (
            <p className="share-story__preview-note is-issue" role="alert">
              {t('shareStory.previewIssue')}{' '}
              <a href={activeVideo.url} target="_blank" rel="noopener noreferrer">
                {t('shareStory.previewOpen')}
              </a>
              <span className="share-story__preview-code">{issue.detail}</span>
            </p>
          ) : (
            <p className="share-story__preview-note">{t('shareStory.previewMuted')}</p>
          )
        ) : null}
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
              const thumb = renders[renderKey(design.id)]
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
            <div className="share-story__field">
              <span className="share-story__field-label" aria-hidden>
                {t('shareStory.formatLabel')}
              </span>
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
            {wantsVideo ? (
              <div className="share-story__field">
                <span className="share-story__field-label" aria-hidden>
                  {t('shareStory.durationLabel')}
                </span>
                <SegmentedSwitch
                  active={String(duration)}
                  ariaLabel={t('shareStory.durationAria')}
                  onChange={(next) => {
                    setDuration(Number(next))
                    setStatus('idle')
                  }}
                  options={STORY_DURATIONS.map((seconds) => [
                    String(seconds),
                    t('shareStory.durationOption', { count: seconds }),
                  ])}
                />
              </div>
            ) : null}
            {wantsVideo && !offersDesigns ? (
              <div className="share-story__field">
                <span className="share-story__field-label" aria-hidden>
                  {t('shareStory.intensityLabel')}
                </span>
                <SegmentedSwitch
                  active={intensity}
                  ariaLabel={t('shareStory.intensityAria')}
                  onChange={(next) => {
                    setIntensity(next)
                    setStatus('idle')
                  }}
                  options={STORY_INTENSITIES.map((value) => [
                    value,
                    t(`shareStory.intensities.${value}`),
                  ])}
                />
              </div>
            ) : null}
            {wantsVideo ? (
              // La música la pone el atleta en Instagram: le decimos desde dónde,
              // según dónde explota el video (de entrada, en el drop del número o,
              // en el estético, en el golpe del cierre).
              <p className="share-story__music">{musicHint}</p>
            ) : null}
          </div>
        ) : null}

        {offersDesigns ? null : (
          <div className="share-story__look">
            <div
              className="share-story__styles"
              role="radiogroup"
              aria-label={t('shareStory.styleAria')}
            >
              {STORY_STYLES.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={style === key}
                  aria-label={t(`shareStory.styles.${key}`)}
                  title={t(`shareStory.styles.${key}`)}
                  className={`share-story__style share-story__style--${key}${style === key ? ' is-selected' : ''}`}
                  onClick={() => {
                    setStyle(key)
                    setStatus('idle')
                  }}
                >
                  <span className="share-story__swatch" aria-hidden />
                </button>
              ))}
              <span className="share-story__style-name" aria-hidden>
                {t(`shareStory.styles.${style}`)}
              </span>
            </div>
            {hasPhoto ? (
              <button
                type="button"
                role="switch"
                aria-checked={withPhoto}
                className={`share-story__photo${withPhoto ? ' is-on' : ''}`}
                onClick={() => {
                  setWithPhoto((value) => !value)
                  setStatus('idle')
                }}
              >
                <span className="share-story__switch" aria-hidden />
                {t(customPhoto ? 'shareStory.withImage' : 'shareStory.withPhoto')}
              </button>
            ) : null}
            <button
              type="button"
              className="share-story__photo share-story__pick"
              onClick={() => fileInputRef.current?.click()}
              disabled={!photoToken}
            >
              <ImagePlus size={16} aria-hidden />
              {t(customPhoto ? 'shareStory.changeImage' : 'shareStory.pickImage')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              hidden
              data-testid="share-story-image-input"
              onChange={pickImage}
            />
          </div>
        )}
        {imageError && !offersDesigns ? (
          <p className="share-story__image-error" role="alert">
            {t('shareStory.imageError')}
          </p>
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
        <div className="share-story__tag">
          <AtSign className="share-story__tag-icon" size={18} aria-hidden />
          <p className="share-story__tag-copy">
            <span className="share-story__tag-title">{t('shareStory.tagTitle', { handle })}</span>
            <span className="share-story__tag-hint">{t('shareStory.tagHint')}</span>
          </p>
          {canCopy ? (
            <button
              type="button"
              className="share-story__tag-copy-button"
              onClick={copyHandle}
              aria-label={t('shareStory.tagCopyAria', { handle })}
            >
              {handleCopied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
              <span aria-live="polite">
                {handleCopied ? t('shareStory.tagCopied') : t('shareStory.tagCopy')}
              </span>
            </button>
          ) : null}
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
