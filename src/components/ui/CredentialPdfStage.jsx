import CredentialPdfSheet from './CredentialPdfSheet.jsx'

/**
 * La hoja del PDF de la credencial existe solo mientras se arma: fuera de
 * pantalla, con layout real para que html2canvas la capture. `pdf` es lo que
 * devuelve `useCompetitorCredentialExport` (o `useTicketPdfExport`).
 */
export default function CredentialPdfStage({ pdf }) {
  if (!pdf?.job) return null
  return (
    <div className="ticket-pdf-stage" ref={pdf.stageRef} aria-hidden>
      {pdf.job.items.map((item) => (
        <CredentialPdfSheet key={item.ticket.id} {...item.props} heroSrc={pdf.job.heroSrc} />
      ))}
    </div>
  )
}
