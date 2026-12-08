import { useState } from 'react'
import { customBlockImageKeys, imageUrlKey } from '../../../lib/eventLandingLayout.js'
import BlockShell from './BlockShell.jsx'
import GalleryLightbox from './GalleryLightbox.jsx'

/**
 * Galería de fotos: las que se subieron, en el orden de los lugares. Cada foto
 * se amplía en un visor con flechas, Escape y el foco atrapado.
 */
export default function CustomGalleryBlock({ block, ctx }) {
  const { t } = ctx
  const props = block.props ?? {}
  const [open, setOpen] = useState(null)
  const photos = customBlockImageKeys('gallery')
    .map((pathKey, index) => ({
      url: props[imageUrlKey(pathKey)],
      alt: props[`alt${index + 1}`] ?? '',
    }))
    .filter((photo) => photo.url)
  if (photos.length === 0) return null
  const name = props.title || props.caption || ''
  const altOf = (photo, index) => photo.alt || (name ? `${name} · ${index + 1}` : '')
  return (
    <BlockShell id={block.id} type="gallery" title={props.title || undefined}>
      <figure className="lb-gallery">
        <ul className="lb-gallery__grid" data-count={photos.length}>
          {photos.map((photo, index) => (
            <li key={photo.url}>
              <button
                type="button"
                className="lb-gallery__open"
                aria-label={t('pages.events.landingGalleryOpen', {
                  n: index + 1,
                  total: photos.length,
                })}
                aria-haspopup="dialog"
                onClick={() => setOpen(index)}
              >
                <img
                  alt={altOf(photo, index)}
                  className="lb-gallery__image"
                  loading="lazy"
                  src={photo.url}
                />
              </button>
            </li>
          ))}
        </ul>
        {props.caption ? <figcaption>{props.caption}</figcaption> : null}
      </figure>
      {open !== null ? (
        <GalleryLightbox
          t={t}
          index={open}
          photos={photos.map((photo, index) => ({
            url: photo.url,
            alt: altOf(photo, index),
            caption: photo.alt,
          }))}
          onChange={setOpen}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </BlockShell>
  )
}
