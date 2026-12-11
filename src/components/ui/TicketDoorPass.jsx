import '../../styles/components/luxe-palette.css'
import '../../styles/components/credential-door-pass.css'
import '../../styles/components/ticket-door-pass.css'
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, m } from 'motion/react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import CredentialQr from './CredentialQr.jsx'
import PublicDialogFrame from './PublicDialogFrame.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useScreenWakeLock } from '../../hooks/useScreenWakeLock.js'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { MOTION_EASE } from '../../motion/tokens.ts'
import { generateCredentialQr, peekCredentialQr } from '../../lib/credentialQr.js'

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
 * Con varias entradas, el paso entre una y otra es un deslizamiento corto en
 * la dirección elegida (flechas, teclado o gesto): titular y QR se mueven
 * juntos, para que nunca se lea el nombre de una con el código de otra. Los
 * QR de todas se generan al abrir, así que el siguiente ya está impreso.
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

/** Distancia mínima (px) para que un arrastre horizontal cuente como gesto. */
const SWIPE_THRESHOLD = 44

const slideVariants = {
  enter: (direction) => ({ opacity: 0, x: 28 * direction }),
  center: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.3, ease: MOTION_EASE.out, delay: 0.09 },
  },
  // Sale casi entero antes de que entre el siguiente y sin recibir clicks:
  // el saliente nunca convive legible con el entrante.
  exit: (direction) => ({
    opacity: 0,
    x: -14 * direction,
    pointerEvents: 'none',
    transition: { duration: 0.1, ease: 'linear' },
  }),
}

function TicketDoorPassBody({ onClose, eventTitle = '', passes = [], initialId = null }) {
  const { t } = useI18n()
  const { reducedMotion } = useMotionConfig()
  useScreenWakeLock()
  const [index, setIndex] = useState(() =>
    Math.max(0, passes.findIndex((pass) => pass.id === initialId)),
  )
  const [direction, setDirection] = useState(1)
  // La primera entrada entra con la coreografía del pase; las siguientes sólo
  // se deslizan (sin volver a esperar el settle del QR).
  const [swapped, setSwapped] = useState(false)
  // Abierto con el QR ya impreso (la billetera los precarga): nítido desde el
  // primer cuadro, sin esperar la impresión para poder escanear.
  const [qrAtOpen] = useState(() => {
    const first = passes[Math.max(0, passes.findIndex((item) => item.id === initialId))]
    return Boolean(peekCredentialQr(first?.qrText))
  })
  const pass = passes[Math.min(index, passes.length - 1)] ?? null
  const [qr, setQr] = useState({ text: '', src: '', failed: false })
  const swipeRef = useRef(null)
  const total = passes.length

  // Todas las entradas de la compra quedan impresas de entrada: pasar a la
  // siguiente en la fila no espera a nadie.
  const passesKey = passes.map((item) => item.qrText).join('|')
  useEffect(() => {
    passes.forEach((item) => {
      if (item.qrText) generateCredentialQr(item.qrText).catch(() => {})
    })
    // passesKey resume `passes`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passesKey])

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
  // anterior: se mostraría un código con el nombre de otra persona. Si ya está
  // en caché se pinta en el primer cuadro.
  const cached = peekCredentialQr(pass.qrText)
  const current =
    qr.text === pass.qrText ? qr : { src: cached ?? '', failed: false }

  function step(delta) {
    if (total < 2) return
    setDirection(delta)
    setSwapped(true)
    setIndex((value) => (value + delta + total) % total)
  }

  function handleKeyDown(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    if (total < 2) return
    event.preventDefault()
    step(event.key === 'ArrowRight' ? 1 : -1)
  }

  function handlePointerDown(event) {
    if (total < 2 || event.pointerType === 'mouse') return
    swipeRef.current = { x: event.clientX, y: event.clientY }
  }

  function handlePointerUp(event) {
    const start = swipeRef.current
    swipeRef.current = null
    if (!start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy) * 1.4) return
    step(dx < 0 ? 1 : -1)
  }

  const slide = (
    <>
      <section className="ticket-door-pass__who">
        {pass.access ? <p className="ticket-door-pass__access">{pass.access}</p> : null}
        <p className="ticket-door-pass__holder">{pass.holder}</p>
        {pass.dayLabel ? <p className="ticket-door-pass__day">{pass.dayLabel}</p> : null}
        {/* Con dos QRs cada uno abre un puesto: quien lo muestra sabe dónde,
            sin depender de que seguridad le diga "ese no es". */}
        {pass.zones ? (
          <p className="ticket-door-pass__zones">
            {t('pages.tickets.doorPass.zones', { zones: pass.zones })}
          </p>
        ) : null}
      </section>

      <section className="door-pass__qr-block">
        <div
          className="door-pass__qr-frame"
          data-state={current.src ? 'ready' : current.failed ? 'failed' : 'loading'}
        >
          <div
            className="door-pass__qr"
            data-state={current.src ? 'ready' : current.failed ? 'failed' : 'loading'}
          >
            <CredentialQr
              size="fill"
              src={current.src || null}
              failed={current.failed}
              instant={swapped || qrAtOpen}
              alt={t('pages.tickets.doorPass.qrAlt', { name: pass.holder })}
            />
          </div>
        </div>
        {current.failed ? (
          <p className="door-pass__qr-note">{t('pages.tickets.doorPass.qrFailed')}</p>
        ) : !current.src ? (
          <p className="visually-hidden">{t('pages.tickets.doorPass.qrLoading')}</p>
        ) : null}
        {pass.gateCode ? (
          <p className="door-pass__spoken">
            <span>{t('pages.tickets.gateCodeLabel')}</span>
            <strong>{pass.gateCode}</strong>
          </p>
        ) : null}
      </section>
    </>
  )

  return (
    // Las flechas del teclado pasan de entrada sin buscar los botones.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="door-pass__inner" onKeyDown={handleKeyDown}>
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

      <div
        className={`ticket-door-pass__stage${total > 1 ? ' is-swipeable' : ''}${swapped ? ' is-swapped' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          swipeRef.current = null
        }}
      >
        {reducedMotion ? (
          <div className="ticket-door-pass__slide">{slide}</div>
        ) : (
          <AnimatePresence initial={false} custom={direction}>
            <m.div
              key={pass.id}
              className="ticket-door-pass__slide"
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
            >
              {slide}
            </m.div>
          </AnimatePresence>
        )}
      </div>

      {total > 1 ? (
        <nav className="ticket-door-pass__nav" aria-label={t('pages.tickets.doorPass.navAria')}>
          <button
            type="button"
            className="ticket-door-pass__step"
            onClick={() => step(-1)}
            aria-label={t('pages.tickets.doorPass.previous')}
          >
            <ChevronLeft size={20} aria-hidden />
          </button>
          {/* Una sola región anunciada: cuál entrada y de quién. Los paneles que
              se deslizan no la llevan (el saliente se leería dos veces). */}
          <p className="ticket-door-pass__count" aria-live="polite">
            {t('pages.tickets.doorPass.counter', { n: index + 1, total })}
            <span className="visually-hidden"> · {pass.holder}</span>
          </p>
          <button
            type="button"
            className="ticket-door-pass__step"
            onClick={() => step(1)}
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
