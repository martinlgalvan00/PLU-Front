import '../../styles/components/ticket-door-code.css'
import { DoorOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { money } from '../../lib/format.js'
import { generateCredentialQr, peekCredentialQr } from '../../lib/credentialQr.js'
import { buildPurchaseScan } from '../../lib/purchaseScan.js'

/**
 * «En la puerta»: el código corto que quien compró sin pagar todavía
 * (efectivo en el lugar o transferencia) le muestra a Seguridad. La puerta
 * escanea el QR de la compra (PLUCOMPRA:<referencia>) y la abre en «Aprobar
 * QRs»; si la cámara no lo lee, tipea el código. Ese QR sólo identifica la
 * compra: no es la entrada ni abre la puerta.
 *
 * Una sola cosa grande (el código) y una línea de qué pasa en la puerta.
 * `door` sale de ticketDoorCode (src/lib/ticketDoorCode.js); sin él no se dibuja.
 */
export default function TicketDoorCode({ door, className = '' }) {
  const { locale, t } = useI18n()
  const qrText = door ? buildPurchaseScan(door.reference) : ''
  const [qr, setQr] = useState(() => ({ text: qrText, src: peekCredentialQr(qrText) }))
  const qrSrc = qr.text === qrText ? qr.src : peekCredentialQr(qrText)

  useEffect(() => {
    if (!qrText || peekCredentialQr(qrText)) return undefined
    let active = true
    // Sin QR queda el código: la puerta lo tipea igual.
    Promise.resolve(generateCredentialQr(qrText))
      .then((src) => active && setQr({ text: qrText, src }))
      .catch(() => {})
    return () => {
      active = false
    }
  }, [qrText])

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
      {qrSrc ? (
        <img
          className="ticket-door-code__qr"
          src={qrSrc}
          alt={t('pages.tickets.doorCode.qrAlt')}
          width={176}
          height={176}
        />
      ) : null}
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
