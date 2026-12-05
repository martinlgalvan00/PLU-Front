import { useEffect, useRef, useState } from 'react'
import { Check, Download, Share2, X } from 'lucide-react'
import PublicDialogFrame from './PublicDialogFrame.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { renderStoryCard } from '../../services/storyCardService.js'
import { downloadCard, inlineImageAsDataUrl } from '../../services/eventCardService.js'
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
 * (Instagram, WhatsApp…) con la imagen adjunta; donde no existe, descarga.
 *
 * Props:
 *   open, onClose
 *   designs   [{ id, label, caption, data, filename, shareText }]
 *             `data` es lo que recibe renderStoryCard, salvo la foto, que
 *             viaja como `photoUrl` y se inlinea acá una sola vez.
 *   photoUrl  foto de perfil (URL firmada) opcional.
 */
export default function ShareStoryModal({ open, onClose, designs = [], photoUrl = null }) {
  const { t } = useI18n()
  const [activeId, setActiveId] = useState(designs[0]?.id ?? null)
  const [renders, setRenders] = useState({})
  const [status, setStatus] = useState('idle') // idle | busy | shared | saved | error
  const blobsRef = useRef({})
  const designsKey = designs.map((design) => design.id).join('|')

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    const urls = []
    setStatus('idle')
    setRenders({})
    blobsRef.current = {}
    setActiveId((current) =>
      designs.some((design) => design.id === current) ? current : designs[0]?.id ?? null,
    )

    ;(async () => {
      const photoDataUrl = photoUrl ? await inlineImageAsDataUrl(photoUrl) : null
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
    }
    // designsKey resume `designs`: se regenera solo si cambian los diseños.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, designsKey, photoUrl])

  const active = designs.find((design) => design.id === activeId) ?? designs[0]
  const activeSrc = active ? renders[active.id] : null
  const ready = Boolean(activeSrc) && activeSrc !== 'error'

  async function handleShare() {
    const blob = blobsRef.current[active.id]
    if (!blob) return
    const file = new File([blob], active.filename, { type: 'image/png' })
    if (!canShareFile(file)) {
      downloadCard(blob, active.filename)
      setStatus('saved')
      return
    }
    setStatus('busy')
    try {
      await navigator.share({ files: [file], text: active.shareText })
      setStatus('shared')
    } catch (error) {
      // Cerrar la hoja nativa sin elegir app no es un error.
      setStatus(error?.name === 'AbortError' ? 'idle' : 'error')
    }
  }

  function handleDownload() {
    const blob = blobsRef.current[active.id]
    if (!blob) return
    downloadCard(blob, active.filename)
    setStatus('saved')
  }

  const feedback =
    status === 'saved'
      ? t('shareStory.saved')
      : status === 'shared'
        ? t('shareStory.shared')
        : status === 'error' || activeSrc === 'error'
          ? t('shareStory.error')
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
        <div className={`share-story__preview${ready ? ' is-ready' : ''}`}>
          {ready ? (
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
        </div>
      </div>

      <div className="share-story__side">
        <div className="share-story__head">
          <div>
            <p className="share-story__eyebrow">{t('shareStory.eyebrow')}</p>
            <h2 id="share-story-title" className="share-story__title">
              {t('shareStory.title')}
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
          <div className="share-story__designs" role="radiogroup" aria-label={t('shareStory.designsAria')}>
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

        <div className="share-story__actions">
          <button
            type="button"
            className="btn btn--gold share-story__primary"
            onClick={handleShare}
            disabled={!ready || status === 'busy'}
            aria-busy={status === 'busy' || undefined}
          >
            <Share2 size={17} aria-hidden />
            {t('shareStory.share')}
          </button>
          <button
            type="button"
            className="btn btn--outline share-story__secondary"
            onClick={handleDownload}
            disabled={!ready}
          >
            <Download size={17} aria-hidden />
            {t('shareStory.download')}
          </button>
        </div>
        <p
          className={`share-story__feedback${status === 'error' ? ' is-error' : ''}`}
          role="status"
        >
          {feedback}
        </p>
      </div>
    </PublicDialogFrame>
  )
}
