import '../../styles/components/luxe-palette.css'
import '../../styles/components/credential-door-pass.css'
import '../../styles/components/ticket-door-pass.css'
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import PublicDialogFrame from './PublicDialogFrame.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useScreenWakeLock } from '../../hooks/useScreenWakeLock.js'
import { generateCredentialQr } from '../../lib/credentialQr.js'

/**
 * Modo puerta de una entrada: el QR solo, grande y sobre blanco, para
 * mostrarlo en la fila sin buscar nada en la pantalla. Es la misma pieza que
 * el pase del atleta (`CredentialDoorPass`): mismo marco, misma pantalla
 * encendida, mismo código para dictar.
 *
 * `passes` ya viene filtrado a las entradas con QR vivo, y cada una trae el
 * texto del QR armado por quien la abre (`ticketQrText`): así esta vista, la
 * billetera y el PDF muestran exactamente el mismo código.
 *
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   eventTitle?: string,
 *   passes: { id: string, qrText: string, holder: string, access: string, dayLabel?: string, gateCode?: string }[],
 *   initialId?: string | null,
 * }} props
 */
export default function TicketDoorPass({ open, onClose, ...props }) {
  return (
    <PublicDialogFrame
      open={open}
      onClose={onClose}
      overlayClassName="door-pass__overlay"
      panelClassName="door-pass ticket-door-pass"
      labelledBy="ticket-door-pass-title"
      portal
    >
      <TicketDoorPassBody onClose={onClose} {...props} />
    </PublicDialogFrame>
  )
}

function TicketDoorPassBody({ onClose, eventTitle = '', passes = [], initialId = null }) {
  const { t } = useI18n()
  useScreenWakeLock()
  const [index, setIndex] = useState(() =>
    Math.max(0, passes.findIndex((pass) => pass.id === initialId)),
  )
  const pass = passes[Math.min(index, passes.length - 1)] ?? null
  const [qr, setQr] = useState({ text: '', src: '', failed: false })

  useEffect(() => {
    if (!pass?.qrText) return undefined
    let cancelled = false
    generateCredentialQr(pass.qrText)
      .then((src) => {
        if (!cancelled) setQr({ text: pass.qrText, src, failed: false })
      })
      .catch(() => {
        if (!cancelled) setQr({ text: pass.qrText, src: '', failed: true })
      })
    return () => {
      cancelled = true
    }
  }, [pass?.qrText])

  if (!pass) return null
  // Mientras se arma el QR de la entrada nueva no queda a la vista el de la
  // anterior: se mostraría un código con el nombre de otra persona.
  const current = qr.text === pass.qrText ? qr : { src: '', failed: false }
  const total = passes.length

  return (
    <div className="door-pass__inner">
      <header className="door-pass__head">
        <p className="door-pass__brand">
          <span>PLU</span>
          <small>Argentina</small>
        </p>
        <h2 className="door-pass__title" id="ticket-door-pass-title">
          {eventTitle || t('pages.tickets.doorPass.title')}
        </h2>
        <button
          type="button"
          className="door-pass__close"
          aria-label={t('pages.tickets.doorPass.close')}
          onClick={onClose}
        >
          <X size={20} aria-hidden />
        </button>
      </header>

      <section className="ticket-door-pass__who" aria-live="polite">
        {pass.access ? <p className="ticket-door-pass__access">{pass.access}</p> : null}
        <p className="ticket-door-pass__holder">{pass.holder}</p>
        {pass.dayLabel ? <p className="ticket-door-pass__day">{pass.dayLabel}</p> : null}
      </section>

      <section className="door-pass__qr-block">
        <div className="door-pass__qr" data-state={current.src ? 'ready' : current.failed ? 'failed' : 'loading'}>
          {current.src ? (
            <img src={current.src} alt={t('pages.tickets.doorPass.qrAlt', { name: pass.holder })} />
          ) : (
            <p>{current.failed ? t('pages.tickets.doorPass.qrFailed') : t('pages.tickets.doorPass.qrLoading')}</p>
          )}
        </div>
        {pass.gateCode ? (
          <p className="door-pass__spoken">
            <span>{t('pages.tickets.gateCodeLabel')}</span>
            <strong>{pass.gateCode}</strong>
          </p>
        ) : null}
      </section>

      {total > 1 ? (
        <nav className="ticket-door-pass__nav" aria-label={t('pages.tickets.doorPass.navAria')}>
          <button
            type="button"
            className="ticket-door-pass__step"
            onClick={() => setIndex((value) => (value - 1 + total) % total)}
            aria-label={t('pages.tickets.doorPass.previous')}
          >
            <ChevronLeft size={20} aria-hidden />
          </button>
          <p className="ticket-door-pass__count">
            {t('pages.tickets.doorPass.counter', { n: index + 1, total })}
          </p>
          <button
            type="button"
            className="ticket-door-pass__step"
            onClick={() => setIndex((value) => (value + 1) % total)}
            aria-label={t('pages.tickets.doorPass.next')}
          >
            <ChevronRight size={20} aria-hidden />
          </button>
        </nav>
      ) : null}

      <p className="door-pass__foot">{t('pages.tickets.doorPass.brightness')}</p>
    </div>
  )
}
