import { useId } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import useModalDialog from '../../../hooks/useModalDialog.js'

/**
 * Visor de la galería: una foto a pantalla completa, con su descripción y la
 * posición. Flechas del teclado para recorrer, Escape o el velo para cerrar; el
 * foco queda adentro y vuelve a la foto que se tocó. Va al <body> porque los
 * bloques pueden tener transform (escena 3D) y romperían el `position: fixed`.
 */
export default function GalleryLightbox({ t, photos, index, onChange, onClose }) {
  const { panelRef, initialFocusRef, onKeyDown } = useModalDialog({ onClose })
  const captionId = useId()
  const total = photos.length
  const photo = photos[index]
  const go = (delta) => onChange((index + delta + total) % total)

  function handleKeyDown(event) {
    if (total > 1 && event.key === 'ArrowLeft') {
      event.preventDefault()
      go(-1)
      return
    }
    if (total > 1 && event.key === 'ArrowRight') {
      event.preventDefault()
      go(1)
      return
    }
    onKeyDown(event)
  }

  return createPortal(
    <div className="lb-lightbox">
      <button
        type="button"
        className="lb-lightbox__backdrop"
        tabIndex={-1}
        aria-hidden
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className="lb-lightbox__panel"
        role="dialog"
        aria-modal="true"
        aria-label={t('pages.events.landingGalleryDialog')}
        aria-describedby={captionId}
        onKeyDown={handleKeyDown}
      >
        <button
          ref={initialFocusRef}
          type="button"
          className="lb-lightbox__close"
          onClick={onClose}
        >
          <X size={20} aria-hidden />
          <span>{t('pages.events.landingGalleryClose')}</span>
        </button>
        <figure className="lb-lightbox__figure">
          <img key={photo.url} alt={photo.alt} className="lb-lightbox__image" src={photo.url} />
          <figcaption id={captionId} className="lb-lightbox__caption">
            <span aria-live="polite">
              {t('pages.events.landingGalleryCount', { n: index + 1, total })}
            </span>
            {photo.caption ? <span>{photo.caption}</span> : null}
          </figcaption>
        </figure>
        {total > 1 ? (
          <div className="lb-lightbox__nav">
            <button
              type="button"
              className="lb-lightbox__step"
              aria-label={t('pages.events.landingGalleryPrev')}
              onClick={() => go(-1)}
            >
              <ChevronLeft size={24} aria-hidden />
            </button>
            <button
              type="button"
              className="lb-lightbox__step"
              aria-label={t('pages.events.landingGalleryNext')}
              onClick={() => go(1)}
            >
              <ChevronRight size={24} aria-hidden />
            </button>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
