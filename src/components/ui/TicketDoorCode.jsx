import '../../styles/components/ticket-door-code.css'
import { DoorOpen } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { money } from '../../lib/format.js'

/**
 * «En la puerta»: el código corto que quien compró sin pagar todavía
 * (efectivo en el lugar o transferencia) le muestra a Seguridad. La puerta lo
 * tipea en «Aprobar QRs», encuentra la compra y le habilita el QR ahí.
 *
 * Una sola cosa grande (el código) y una línea de qué pasa en la puerta.
 * `door` sale de ticketDoorCode (src/lib/ticketDoorCode.js); sin él no se dibuja.
 */
export default function TicketDoorCode({ door, className = '' }) {
  const { locale, t } = useI18n()
  if (!door) return null
  const amount = door.amount != null ? money(door.amount, locale, door.currency || 'ARS') : ''
  return (
    <section
      className={['ticket-door-code', className].filter(Boolean).join(' ')}
      aria-labelledby={`ticket-door-code-${door.code}`}
    >
      <p className="ticket-door-code__eyebrow">
        <DoorOpen size={14} aria-hidden />
        {t('pages.tickets.doorCode.eyebrow')}
      </p>
      <h3 id={`ticket-door-code-${door.code}`} className="ticket-door-code__title">
        {t('pages.tickets.doorCode.title')}
      </h3>
      {/* El lector de pantalla lo deletrea: "0 9 E 1 E E", no "novecientos…". */}
      <p className="ticket-door-code__code" data-long={door.code.length > 8 ? '' : undefined}>
        <span aria-hidden>{door.code}</span>
        <span className="visually-hidden">
          {t('pages.tickets.doorCode.codeAria', { code: door.code.split('').join(' ') })}
        </span>
      </p>
      <p className="ticket-door-code__hint">
        {t(`pages.tickets.doorCode.hint.${door.kind}`, { amount })}
      </p>
      <p className="ticket-door-code__meta">
        {t('pages.tickets.doorCode.meta', { reference: door.reference })}
      </p>
    </section>
  )
}
