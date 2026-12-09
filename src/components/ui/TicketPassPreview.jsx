import '../../styles/components/ticket-pass-preview.css'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { m } from 'motion/react'
import BrandLogo from './BrandLogo.jsx'
import CredentialQr from './CredentialQr.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { buildCredentialUrl, generateCredentialQr, peekCredentialQr } from '../../lib/credentialQr.js'
import { normalizeGateCode } from '../../lib/ticketGateCode.js'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { getDeviceTier } from '../../motion/deviceTier.ts'
import { MOTION_DURATION, MOTION_EASE, MOTION_TIER_SCALE, TILT_MAX_DEG } from '../../motion/tokens.ts'
import { hasFinePointer } from '../../motion/useReducedMotion.ts'

/** Reposo elegante: la entrada queda apenas inclinada, como un objeto
 * fotografiado en ángulo, siempre dentro de TILT_MAX_DEG. */
const RESTING_TILT = { rx: TILT_MAX_DEG * 0.5, ry: -TILT_MAX_DEG * 0.66 }

function hashSeed(value) {
  let hash = 2166136261
  const text = String(value || 'plu')
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function buildPreviewCode(seed) {
  return `PREV-${hashSeed(seed).toString(36).toUpperCase().padStart(8, '0').slice(0, 8)}`
}

/**
 * Preview 3D de entrada digital.
 * Si no hay `qrCode`, genera un QR real de vista previa (no habilita ingreso).
 *
 * El QR usa la placa de la credencial (CredentialQr): trama mientras se
 * genera y una sola impresión al llegar. Si ya estaba generado (la billetera
 * los precarga) se pinta en el primer cuadro, sin ícono de por medio.
 * `entrance={false}` apaga la entrada propia cuando quien la monta ya anima
 * el cambio (el paso entre entradas de la billetera): dos entradas encimadas
 * se leían como un parpadeo.
 */
export default function TicketPassPreview({
  attendeeName = '',
  credentialLabel = '',
  date = '',
  dayPassLabel = '',
  entrance = true,
  eventSlug = '',
  displayCode = '',
  eventTitle = '',
  interactive = true,
  live = false,
  qrCode = '',
  quantity = 1,
  showHint = true,
  venue = '',
}) {
  const { t } = useI18n()
  const labelId = useId()
  const stageRef = useRef(null)
  const cardRef = useRef(null)
  const frameRef = useRef(0)
  // La preferencia del sitio (y del sistema), viva: antes se leía una sola vez.
  const { reducedMotion } = useMotionConfig()
  // Igual criterio que TiltCard: sin puntero fino no hay tracking (touch ya
  // tiene su propio gesto de scroll), y la amplitud se escala por tier para
  // no sostener el tracking a pleno en equipos limitados.
  const canTilt = useMemo(() => !reducedMotion && hasFinePointer(), [reducedMotion])
  const tiltScale = useMemo(() => MOTION_TIER_SCALE[getDeviceTier()], [])

  const displayName = attendeeName?.trim() || t('pages.ticketsPage.passGuest')
  const seed = `${eventTitle}|${displayName}|${dayPassLabel}|${quantity}|${eventSlug}|${qrCode}`
  const previewCode = useMemo(
    () => (qrCode ? String(qrCode) : buildPreviewCode(seed)),
    [qrCode, seed],
  )
  const isPreviewQr = !qrCode
  // El código de puerta real va grande bajo el QR, con qué hacer con él: es
  // lo que lleva la imagen descargada (una captura de este pase) cuando el QR
  // no se lee. El de muestra y el número de entrada siguen chicos en el pie.
  const gateCode = isPreviewQr ? null : normalizeGateCode(displayCode)
  const printedCode = gateCode ? '' : displayCode || (isPreviewQr ? previewCode : '')
  const qrUrl = useMemo(
    () => buildCredentialUrl({ code: previewCode, eventSlug: eventSlug || 'preview', type: 'ticket' }),
    [eventSlug, previewCode],
  )
  // `url` acompaña a la imagen: si cambia el código, la imagen anterior deja
  // de valer en el mismo render (nunca se ve el QR de otra entrada).
  const [qr, setQr] = useState(() => ({ url: qrUrl, src: peekCredentialQr(qrUrl) ?? '', failed: false }))
  // Montada dentro de un cambio de entrada (sin entrada propia) y con el QR ya
  // impreso: llega quieto con su tarjeta, sin volver a imprimirse.
  const [qrInstant] = useState(() => !entrance && Boolean(peekCredentialQr(qrUrl)))

  useEffect(() => {
    let cancelled = false
    generateCredentialQr(qrUrl)
      .then((dataUrl) => {
        if (!cancelled) setQr({ url: qrUrl, src: dataUrl, failed: false })
      })
      .catch(() => {
        if (!cancelled) setQr({ url: qrUrl, src: '', failed: true })
      })

    return () => {
      cancelled = true
    }
  }, [qrUrl])

  const qrSrc = qr.url === qrUrl ? qr.src : (peekCredentialQr(qrUrl) ?? '')
  const qrFailed = qr.url === qrUrl && qr.failed

  // La inclinación va directo a las variables CSS de la tarjeta, una vez por
  // cuadro: con estado de React, cada movimiento del puntero volvía a
  // renderizar la entrada entera (decenas de veces por segundo).
  function applyTilt({ rx, ry }) {
    cancelAnimationFrame(frameRef.current)
    frameRef.current = requestAnimationFrame(() => {
      const card = cardRef.current
      if (!card) return
      card.style.setProperty('--ticket-rx', `${rx.toFixed(2)}deg`)
      card.style.setProperty('--ticket-ry', `${ry.toFixed(2)}deg`)
    })
  }

  useEffect(() => () => cancelAnimationFrame(frameRef.current), [])

  function handlePointerMove(event) {
    if (!interactive || !canTilt || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const px = (event.clientX - rect.left) / rect.width
    const py = (event.clientY - rect.top) / rect.height
    const clampedX = Math.min(1, Math.max(0, px))
    const clampedY = Math.min(1, Math.max(0, py))
    // Amplitud tope TILT_MAX_DEG (6°) a cada lado del centro — pieza
    // protagonista, pero sin pasarse del presupuesto de 3D contenido.
    applyTilt({
      rx: (0.5 - clampedY) * TILT_MAX_DEG * 2 * tiltScale,
      ry: (clampedX - 0.5) * TILT_MAX_DEG * 2 * tiltScale,
    })
  }

  function handlePointerLeave() {
    if (!interactive || !canTilt) return
    applyTilt(RESTING_TILT)
  }

  const cardStyle = reducedMotion
    ? undefined
    : {
        '--ticket-rx': `${RESTING_TILT.rx.toFixed(2)}deg`,
        '--ticket-ry': `${RESTING_TILT.ry.toFixed(2)}deg`,
      }

  const animateEntrance = entrance && !reducedMotion
  const Root = animateEntrance ? m.div : 'div'
  const rootMotionProps = !animateEntrance
    ? {}
    : {
        initial: { opacity: 0, y: 24, scale: 0.96 },
        animate: { opacity: 1, y: 0, scale: 1 },
        transition: { duration: MOTION_DURATION.cinematic, ease: MOTION_EASE.cinematic },
      }

  return (
    <Root
      className={[
        'ticket-pass-preview',
        !isPreviewQr ? 'ticket-pass-preview--ready' : '',
        live ? 'ticket-pass-preview--live' : '',
        interactive && canTilt ? 'ticket-pass-preview--interactive' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      {...rootMotionProps}
    >
      <div
        ref={stageRef}
        className="ticket-pass-preview__stage"
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
      >
        <article
          ref={cardRef}
          className="ticket-pass-preview__card"
          style={cardStyle}
          aria-labelledby={labelId}
        >
          <div className="ticket-pass-preview__stub">
            <header className="ticket-pass-preview__stub-head">
              <div className="ticket-pass-preview__brand-row">
                <BrandLogo
                  variant="letterhead"
                  letterheadBlend
                  imgClassName="ticket-pass-preview__logo"
                  height={18}
                  crossOrigin="anonymous"
                />
                <span className="ticket-pass-preview__brand">
                  {t('pages.ticketsPage.passBrand')}
                </span>
              </div>
              <strong id={labelId} className="ticket-pass-preview__event">
                {eventTitle || t('pages.ticketsPage.eventFallback')}
              </strong>
            </header>

            {/* Con jornada de la entrada ("Día 1 · sáb, 12 dic") la fecha del
                evento sobraba: decían lo mismo dos veces. La jornada y la sede
                van a lo ancho, que en dos columnas se partían en tres renglones. */}
            <dl className="ticket-pass-preview__meta">
              {dayPassLabel ? (
                <div className="ticket-pass-preview__meta-wide">
                  <dt>{t('pages.tickets.day')}</dt>
                  <dd>{dayPassLabel}</dd>
                </div>
              ) : date ? (
                <div>
                  <dt>{t('pages.ticketsPage.date')}</dt>
                  <dd>{date}</dd>
                </div>
              ) : null}
              {credentialLabel ? (
                <div>
                  <dt>{t('pages.tickets.wallet.credential')}</dt>
                  <dd>{credentialLabel}</dd>
                </div>
              ) : null}
              {venue ? (
                // Sola con la fecha (vistas previas públicas) entra al lado.
                <div
                  className={
                    dayPassLabel || credentialLabel ? 'ticket-pass-preview__meta-wide' : undefined
                  }
                >
                  <dt>{t('pages.ticketsPage.venue')}</dt>
                  <dd>{venue}</dd>
                </div>
              ) : null}
            </dl>

            <footer className="ticket-pass-preview__stub-foot">
              <div className="ticket-pass-preview__guest-block">
                <span className="ticket-pass-preview__guest-label">
                  {t('pages.ticketsPage.passGuestLabel')}
                </span>
                <p className="ticket-pass-preview__guest">{displayName}</p>
                {quantity > 1 ? (
                  <span className="ticket-pass-preview__qty">
                    {t('pages.tickets.confirmationCount_other', { count: quantity })}
                  </span>
                ) : null}
              </div>
              {printedCode ? (
                <span className="ticket-pass-preview__code">{printedCode}</span>
              ) : null}
            </footer>
          </div>

          <div className="ticket-pass-preview__perforation" aria-hidden />

          <div className="ticket-pass-preview__qr-pane">
            <span className="ticket-pass-preview__qr-label">
              {t('pages.ticketsPage.passQrLabel')}
            </span>
            <div className="ticket-pass-preview__qr" aria-hidden>
              <CredentialQr
                size="fill"
                src={qrSrc || null}
                failed={qrFailed}
                instant={qrInstant}
                className="ticket-pass-preview__qr-plate"
              />
            </div>
            {gateCode ? (
              <span className="ticket-pass-preview__gate">
                <span className="ticket-pass-preview__gate-code">{gateCode}</span>
                <span className="ticket-pass-preview__gate-hint">
                  {t('pages.ticketsPage.passGateHint')}
                </span>
              </span>
            ) : (
              <span className="ticket-pass-preview__qr-hint">
                {isPreviewQr
                  ? live
                    ? t('pages.ticketsPage.passQrLive')
                    : t('pages.ticketsPage.passQrTeaser')
                  : t('pages.ticketsPage.passQrReady')}
              </span>
            )}
          </div>
        </article>
      </div>
      {interactive && showHint && canTilt ? (
        <p className="ticket-pass-preview__hint">{t('pages.ticketsPage.passMoveHint')}</p>
      ) : null}
    </Root>
  )
}
