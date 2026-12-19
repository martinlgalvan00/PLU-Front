import '../../styles/components/ticket-validity-note.css'

/**
 * Qué vale esta credencial y qué pasó con ella (`ticketValidityLines`): la
 * vigencia primero, el estado después y, en un par, para qué es cada QR.
 * Sin líneas no se monta.
 */
export default function TicketValidityNote({ lines = [] }) {
  if (!lines.length) return null
  return (
    <ul className="ticket-validity-note">
      {lines.map((line) => (
        <li key={line.key} className="ticket-validity-note__line" data-line={line.key}>
          {line.text}
        </li>
      ))}
    </ul>
  )
}
