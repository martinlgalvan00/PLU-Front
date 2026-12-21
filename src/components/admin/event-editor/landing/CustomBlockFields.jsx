import {
  customBlockImageKeys,
  imageUrlKey,
  isSafeLandingHref,
  isSafeLandingSocialHref,
  isSafeLandingVideoUrl,
  LANDING_BLOCK_LIMITS,
  LANDING_SOCIAL_KEYS,
} from '../../../../lib/eventLandingLayout.js'
import { UPLOAD_IMAGE_ACCEPT } from '../../../../lib/uploadFileUtils.js'
import { FormField } from '../parts.jsx'

const L = LANDING_BLOCK_LIMITS

/** Campos de texto de cada bloque propio, en el orden en que se editan. */
const FIELDS = {
  text: [
    { key: 'eyebrow', labelKey: 'landingBlockEyebrow', max: L.eyebrow },
    { key: 'title', labelKey: 'landingBlockTitle', max: L.title },
    { key: 'body', labelKey: 'landingBlockBody', max: L.body, multiline: true },
  ],
  image: [
    { key: 'alt', labelKey: 'landingBlockAlt', max: L.alt },
    { key: 'caption', labelKey: 'landingBlockCaption', max: L.caption },
  ],
  cta: [
    { key: 'title', labelKey: 'landingBlockTitle', max: L.title },
    { key: 'body', labelKey: 'landingBlockBody', max: L.body, multiline: true },
    { key: 'label', labelKey: 'landingBlockLabel', max: L.label },
    { key: 'href', labelKey: 'landingBlockHref', max: L.href, check: 'href' },
  ],
  gallery: [
    { key: 'title', labelKey: 'landingBlockTitle', max: L.title },
    { key: 'caption', labelKey: 'landingBlockCaption', max: L.caption },
  ],
  sponsors: [{ key: 'title', labelKey: 'landingBlockTitle', max: L.title }],
  video: [
    { key: 'title', labelKey: 'landingBlockTitle', max: L.title },
    { key: 'body', labelKey: 'landingBlockBody', max: L.body, multiline: true },
    { key: 'video', labelKey: 'landingBlockVideo', max: L.video, check: 'video' },
  ],
  map: [
    { key: 'title', labelKey: 'landingBlockTitle', max: L.title },
    { key: 'body', labelKey: 'landingBlockAddress', max: L.body, multiline: true },
    { key: 'href', labelKey: 'landingBlockMapHref', max: L.href, check: 'href' },
  ],
  // El contenido (medios y lugar del efectivo) sale del evento; el título y la
  // bajada se pueden cambiar.
  payments: [
    { key: 'title', labelKey: 'landingBlockTitle', max: L.title },
    { key: 'body', labelKey: 'landingBlockBody', max: L.body, multiline: true },
  ],
  social: [
    { key: 'title', labelKey: 'landingBlockTitle', max: L.title },
    ...LANDING_SOCIAL_KEYS.map((key) => ({
      key,
      labelKey: `landingBlockSocial_${key}`,
      max: L.href,
      check: 'social',
      type: 'url',
    })),
  ],
  document: [
    { key: 'title', labelKey: 'landingBlockTitle', max: L.title },
    { key: 'body', labelKey: 'landingBlockBody', max: L.body, multiline: true },
    { key: 'label', labelKey: 'landingBlockDocumentLabel', max: L.label },
  ],
  faqs: [{ key: 'title', labelKey: 'landingBlockTitle', max: L.title }],
}

/** Por qué no se acepta lo tipeado, si no se acepta. */
function fieldError(check, value, t) {
  if (!value || !check) return null
  if (check === 'href' && !isSafeLandingHref(value)) {
    return t('admin.eventEditor.landingBlockHrefInvalid')
  }
  if (check === 'social' && !isSafeLandingSocialHref(value)) {
    return t('admin.eventEditor.landingBlockSocialInvalid')
  }
  if (check === 'video' && !isSafeLandingVideoUrl(value)) {
    return t('admin.eventEditor.landingBlockVideoInvalid')
  }
  return null
}

/** Un campo de texto del bloque, con su error en línea si lo tipeado no sirve. */
function TextField({ t, canEdit, block, blockIndex, field, label, onPatch }) {
  const value = block.props?.[field.key] ?? ''
  const error = fieldError(field.check, value, t)
  const props = {
    id: `event-landing-block-${block.id}-${field.key}`,
    'data-field': `landing.layout.blocks.${blockIndex}.props.${field.key}`,
    maxLength: field.max,
    value,
    disabled: !canEdit,
    onChange: (event) => onPatch({ [field.key]: event.target.value }),
  }
  return (
    <FormField
      htmlFor={props.id}
      label={label ?? t(`admin.eventEditor.${field.labelKey}`)}
      error={error}
    >
      {field.multiline ? (
        <textarea {...props} rows={3} />
      ) : (
        <input {...props} type={field.type ?? 'text'} aria-invalid={Boolean(error) || undefined} />
      )}
    </FormField>
  )
}

/**
 * Galería y sponsors: un lugar por foto o logo. Cada uno se sube o se quita por
 * separado; el orden de los lugares es el de la página.
 */
function ImageSlots({ t, canEdit, busy, hasSlug, block, onUpload, onRemove }) {
  const keys = customBlockImageKeys(block.type)
  const itemKey = block.type === 'sponsors' ? 'landingBlockLogo' : 'landingBlockPhoto'
  return (
    <div className="admin-landing-slots">
      <p className="admin-landing-slots__label">
        {t(
          `admin.eventEditor.${block.type === 'sponsors' ? 'landingBlockLogos' : 'landingBlockPhotos'}`,
        )}
      </p>
      <ul className="admin-landing-slots__grid">
        {keys.map((pathKey, index) => {
          const url = block.props?.[imageUrlKey(pathKey)]
          const name = t(`admin.eventEditor.${itemKey}`, { n: index + 1 })
          return (
            <li key={pathKey} className="admin-landing-slots__slot">
              {url ? (
                <>
                  <img alt="" src={url} />
                  <button
                    type="button"
                    className="admin-event-form__text-btn"
                    aria-label={t('admin.eventEditor.landingBlockImageRemoveNamed', { name })}
                    disabled={!canEdit || busy}
                    onClick={() => onRemove(pathKey)}
                  >
                    {t('admin.eventEditor.landingBlockImageRemove')}
                  </button>
                </>
              ) : (
                <label className="admin-landing-slots__upload">
                  <span>{name}</span>
                  <input
                    type="file"
                    accept={UPLOAD_IMAGE_ACCEPT}
                    aria-label={t('admin.eventEditor.landingBlockImageUploadNamed', { name })}
                    disabled={!canEdit || busy || !hasSlug}
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file) onUpload(file, pathKey)
                    }}
                  />
                </label>
              )}
            </li>
          )
        })}
      </ul>
      {!hasSlug ? (
        <p className="admin-event-form__section-note">
          {t('admin.eventEditor.landingHeroNeedsSlug')}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Lo que acompaña a cada foto o logo ya subido: la descripción de la foto, o
 * el nombre y el link del sponsor. Sólo se listan los lugares con imagen.
 */
function SlotDetails({ t, canEdit, block, blockIndex, onPatch }) {
  const sponsors = block.type === 'sponsors'
  const filled = customBlockImageKeys(block.type)
    .map((pathKey, index) => ({ n: index + 1, url: block.props?.[imageUrlKey(pathKey)] }))
    .filter((slot) => slot.url)
  if (filled.length === 0) return null
  const itemKey = sponsors ? 'landingBlockLogo' : 'landingBlockPhoto'
  return (
    <ul className="admin-landing-items">
      {filled.map(({ n, url }) => {
        const name = t(`admin.eventEditor.${itemKey}`, { n })
        return (
          <li key={n} className="admin-landing-items__item">
            <img alt="" src={url} />
            <fieldset className="admin-landing-items__fields">
              <legend>{name}</legend>
              {sponsors ? (
                <>
                  <TextField
                    block={block}
                    blockIndex={blockIndex}
                    canEdit={canEdit}
                    field={{ key: `name${n}`, max: L.name }}
                    label={t('admin.eventEditor.landingBlockSponsorName')}
                    t={t}
                    onPatch={onPatch}
                  />
                  <TextField
                    block={block}
                    blockIndex={blockIndex}
                    canEdit={canEdit}
                    field={{ key: `link${n}`, max: L.href, check: 'href', type: 'url' }}
                    label={t('admin.eventEditor.landingBlockSponsorLink')}
                    t={t}
                    onPatch={onPatch}
                  />
                </>
              ) : (
                <TextField
                  block={block}
                  blockIndex={blockIndex}
                  canEdit={canEdit}
                  field={{ key: `alt${n}`, max: L.alt }}
                  label={t('admin.eventEditor.landingBlockPhotoAlt')}
                  t={t}
                  onPatch={onPatch}
                />
              )}
            </fieldset>
          </li>
        )
      })}
    </ul>
  )
}

function ImagePicker({ t, canEdit, busy, hasSlug, url, onUpload, onRemove }) {
  return (
    <div className="admin-event-form__landing-hero">
      {url ? (
        <div className="admin-event-form__landing-hero-preview">
          <img alt="" height={120} src={url} width={214} />
          <button
            type="button"
            className="admin-event-form__text-btn"
            disabled={!canEdit || busy}
            onClick={onRemove}
          >
            {t('admin.eventEditor.landingBlockImageRemove')}
          </button>
        </div>
      ) : null}
      <label className="admin-event-form__file">
        <span>{t('admin.eventEditor.landingBlockImageUpload')}</span>
        <input
          type="file"
          accept={UPLOAD_IMAGE_ACCEPT}
          disabled={!canEdit || busy || !hasSlug}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) onUpload(file)
          }}
        />
      </label>
      {!hasSlug ? (
        <p className="admin-event-form__section-note">
          {t('admin.eventEditor.landingHeroNeedsSlug')}
        </p>
      ) : null}
    </div>
  )
}

/** El PDF del bloque "Documento": se sube, se abre para revisarlo o se quita. */
function DocumentPicker({ t, canEdit, busy, hasSlug, url, onUpload, onRemove }) {
  return (
    <div className="admin-event-form__landing-hero">
      {url ? (
        <p className="admin-landing-document">
          <a href={url} target="_blank" rel="noreferrer noopener">
            {t('admin.eventEditor.landingBlockDocumentOpen')}
          </a>
          <button
            type="button"
            className="admin-event-form__text-btn"
            disabled={!canEdit || busy}
            onClick={onRemove}
          >
            {t('admin.eventEditor.landingBlockDocumentRemove')}
          </button>
        </p>
      ) : null}
      <label className="admin-event-form__file">
        <span>
          {t(
            url
              ? 'admin.eventEditor.landingBlockDocumentReplace'
              : 'admin.eventEditor.landingBlockDocumentUpload',
          )}
        </span>
        <input
          type="file"
          accept="application/pdf"
          disabled={!canEdit || busy || !hasSlug}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) onUpload(file, 'file')
          }}
        />
      </label>
      <p className="admin-event-form__section-note">
        {t(
          hasSlug
            ? 'admin.eventEditor.landingBlockDocumentHint'
            : 'admin.eventEditor.landingHeroNeedsSlug',
        )}
      </p>
    </div>
  )
}

/**
 * Preguntas frecuentes: se muestran los pares cargados y uno vacío para sumar
 * el siguiente, hasta el tope.
 */
function FaqPairs({ t, canEdit, block, blockIndex, onPatch }) {
  let last = 0
  for (let n = 1; n <= L.faqItems; n += 1) {
    if (block.props?.[`q${n}`] || block.props?.[`a${n}`]) last = n
  }
  const shown = Math.min(last + 1, L.faqItems)
  return (
    <ol className="admin-landing-faqs">
      {Array.from({ length: shown }, (_, index) => {
        const n = index + 1
        return (
          <li key={n}>
            <fieldset className="admin-landing-items__fields">
              <legend>{t('admin.eventEditor.landingBlockFaqItem', { n })}</legend>
              <TextField
                block={block}
                blockIndex={blockIndex}
                canEdit={canEdit}
                field={{ key: `q${n}`, max: L.question }}
                label={t('admin.eventEditor.landingBlockFaqQuestion')}
                t={t}
                onPatch={onPatch}
              />
              <TextField
                block={block}
                blockIndex={blockIndex}
                canEdit={canEdit}
                field={{ key: `a${n}`, max: L.answer, multiline: true }}
                label={t('admin.eventEditor.landingBlockFaqAnswer')}
                t={t}
                onPatch={onPatch}
              />
            </fieldset>
          </li>
        )
      })}
    </ol>
  )
}

/**
 * Contenido de un bloque propio. Lo tipeado se guarda tal cual: el link
 * inválido se marca acá y se descarta recién al guardar.
 */
export default function CustomBlockFields({
  t,
  canEdit,
  block,
  blockIndex,
  hasSlug,
  imageUploading,
  onPatch,
  onUploadImage,
}) {
  return (
    <>
      {block.type === 'image' ? (
        <ImagePicker
          busy={imageUploading}
          canEdit={canEdit}
          hasSlug={hasSlug}
          t={t}
          url={block.props?.url}
          onRemove={() => onPatch({ path: '', url: '' })}
          onUpload={onUploadImage}
        />
      ) : null}

      {block.type === 'gallery' || block.type === 'sponsors' ? (
        <>
          <ImageSlots
            block={block}
            busy={imageUploading}
            canEdit={canEdit}
            hasSlug={hasSlug}
            t={t}
            onRemove={(pathKey) => onPatch({ [pathKey]: '', [imageUrlKey(pathKey)]: '' })}
            onUpload={onUploadImage}
          />
          <SlotDetails
            block={block}
            blockIndex={blockIndex}
            canEdit={canEdit}
            t={t}
            onPatch={onPatch}
          />
        </>
      ) : null}

      {block.type === 'document' ? (
        <DocumentPicker
          busy={imageUploading}
          canEdit={canEdit}
          hasSlug={hasSlug}
          t={t}
          url={block.props?.fileUrl}
          onRemove={() => onPatch({ file: '', fileUrl: '' })}
          onUpload={onUploadImage}
        />
      ) : null}

      {(FIELDS[block.type] ?? []).map((field) => (
        <TextField
          key={field.key}
          block={block}
          blockIndex={blockIndex}
          canEdit={canEdit}
          field={field}
          t={t}
          onPatch={onPatch}
        />
      ))}

      {block.type === 'faqs' ? (
        <FaqPairs block={block} blockIndex={blockIndex} canEdit={canEdit} t={t} onPatch={onPatch} />
      ) : null}
    </>
  )
}
