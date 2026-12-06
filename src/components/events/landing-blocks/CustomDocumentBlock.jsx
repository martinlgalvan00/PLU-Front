import { FileText } from 'lucide-react'
import BlockShell from './BlockShell.jsx'

/** Documento para descargar (el reglamento, por ejemplo): un PDF de event-media. */
export default function CustomDocumentBlock({ block, ctx }) {
  const { t } = ctx
  const { title, body, label, fileUrl } = block.props ?? {}
  if (!fileUrl || !/^https:\/\//i.test(fileUrl)) return null
  return (
    <BlockShell id={block.id} type="document" title={title || undefined} lead={body || undefined}>
      <p className="lb-document">
        <a className="lb-button" href={fileUrl} target="_blank" rel="noreferrer noopener">
          <FileText size={18} aria-hidden />
          {label || t('pages.events.landingDocumentDefaultLabel')}
        </a>
        <span className="lb-document__hint">{t('pages.events.landingDocumentHint')}</span>
      </p>
    </BlockShell>
  )
}
