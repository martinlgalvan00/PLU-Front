import { FileText, ImageDown } from 'lucide-react'

/**
 * Las dos descargas de la credencial, mismo QR: PDF (hoja A4, como una
 * entrada de estadio) para imprimir o reenviar, e imagen para la galería del
 * teléfono. Las usan Mi QR y Mis tickets con el estado de
 * `useCompetitorCredentialExport`.
 */
export default function CredentialDownloadButtons({
  downloadState,
  onDownload,
  onDownloadIntent,
  onDownloadPdf,
  pdfState,
  qrReady,
  t,
}) {
  const imageBusy = downloadState === 'busy'
  // iPhone: la imagen tardó más que el toque y Safari pide uno nuevo para
  // abrir la hoja de guardar.
  const imageReady = downloadState === 'ready'
  const pdfBusy = pdfState === 'busy'
  const anyBusy = imageBusy || pdfBusy
  const hint =
    pdfState === 'error'
      ? t('account.qr.downloadPdfError')
      : downloadState === 'error'
        ? t('account.qr.downloadError')
        : downloadState === 'ready'
          ? t('account.qr.downloadReadyHint')
          : t('account.qr.downloadFormatsHint')
  const hintIsError = pdfState === 'error' || downloadState === 'error'
  return (
    <>
      <div
        className="account-qr__downloads"
        role="group"
        aria-label={t('account.qr.downloadGroup')}
      >
        <button
          type="button"
          className="account-qr__download"
          onClick={onDownloadPdf}
          disabled={!qrReady || anyBusy}
          aria-busy={pdfBusy || undefined}
          aria-label={pdfBusy ? undefined : t('account.qr.downloadPdfAria')}
        >
          <FileText size={17} aria-hidden />
          {pdfBusy ? t('account.qr.downloadPdfBusy') : t('account.qr.downloadPdf')}
        </button>
        <button
          type="button"
          className="account-qr__download"
          onClick={onDownload}
          onPointerDown={onDownloadIntent}
          onPointerEnter={onDownloadIntent}
          onFocus={onDownloadIntent}
          disabled={!qrReady || anyBusy}
          aria-busy={imageBusy || undefined}
          aria-label={imageBusy || imageReady ? undefined : t('account.qr.downloadImageAria')}
        >
          <ImageDown size={17} aria-hidden />
          {imageBusy
            ? t('account.qr.downloadBusy')
            : imageReady
              ? t('account.qr.downloadReady')
              : t('account.qr.downloadImage')}
        </button>
      </div>
      <p
        className={`account-qr__actions-hint${hintIsError ? ' account-qr__actions-hint--error' : ''}`}
        role="status"
      >
        {hint}
      </p>
    </>
  )
}
