import '../../styles/components/luxe-palette.css'
import '../../styles/components/credential-door-pass.css'
import { useEffect, useState } from 'react'
import { CheckCircle2, Clock, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import CompetitorFacts from './CompetitorFacts.jsx'
import CredentialQr from './CredentialQr.jsx'
import PublicDialogFrame from './PublicDialogFrame.jsx'
import { useScreenWakeLock } from '../../hooks/useScreenWakeLock.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import {
  DOOR_PASS_TONE,
  athleteInitials,
  competitorFacts,
  doorPassTone,
  initialDoorPassIndex,
} from '../../lib/doorPass.js'
import PhotoOrInitials from './PhotoOrInitials.jsx'

const TONE_ICON = {
  [DOOR_PASS_TONE.READY]: ShieldCheck,
  [DOOR_PASS_TONE.USED]: CheckCircle2,
  [DOOR_PASS_TONE.BLOCKED]: ShieldAlert,
  [DOOR_PASS_TONE.PENDING]: Clock,
}

/**
 * Hora con segundos que corre mientras el pase está abierto. Es la señal de
 * "pantalla en vivo" para Seguridad: una captura reenviada queda congelada.
 * No es una medida de seguridad (el QR se valida en el servidor), es un
 * cotejo visual rápido. Con movimiento reducido el reloj sigue: cambia texto,
 * no se mueve nada.
 */
function DoorPassLiveClock() {
  const { locale, t } = useI18n()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  const time = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(now)
  return (
    <p className="door-pass__live" title={t('account.qr.door.liveHint')}>
      <span className="door-pass__live-dot" aria-hidden />
      <span>{t('account.qr.door.live')}</span>
      {/* Sin aria-live: un lector de pantalla no tiene que anunciar cada segundo. */}
      <time className="door-pass__live-time">{time}</time>
    </p>
  )
}

function DoorPassBody({
  athlete,
  memberCode,
  membershipCurrent,
  onClose,
  passes,
  qrFailed,
  qrSrc,
  spokenCode,
  validUntil,
}) {
  const { locale, t } = useI18n()
  const [index, setIndex] = useState(() => initialDoorPassIndex(passes))
  // Al cambiar de evento se renuevan veredicto y datos (el QR es el mismo: la
  // credencial identifica a la persona, no a la inscripción).
  const [switched, setSwitched] = useState(false)
  // Con el QR ya impreso al abrir (lo normal: es el mismo de la credencial),
  // se muestra nítido desde el primer cuadro. En la fila no se espera a una
  // animación para poder escanear.
  const [qrAtOpen] = useState(() => Boolean(qrSrc))
  useScreenWakeLock()

  const pass = passes[Math.min(index, Math.max(passes.length - 1, 0))] ?? null
  const registration = pass?.registration ?? null
  const tone = pass ? doorPassTone(pass.state) : DOOR_PASS_TONE.READY
  const Icon = TONE_ICON[tone]
  const competing = Boolean(registration)
  // "Competidor" sólo cuando la inscripción ya está habilitada: con el pago
  // pendiente o en revisión es una inscripción, no un competidor acreditado.
  const cleared = tone === DOOR_PASS_TONE.READY || tone === DOOR_PASS_TONE.USED
  // Lo esencial a la vista sin desplazarse: división · categoría · peso, y cuándo compite.
  const facts = registration
    ? competitorFacts(registration, {
        locale,
        labels: { weighIn: t('account.qr.door.weighIn'), starts: t('account.qr.door.starts') },
      })
    : null
  const summary = facts
    ? [facts.division, facts.categories.join(' + '), facts.weightClass?.label]
        .filter(Boolean)
        .join(' · ')
    : ''
  const eventDate = registration?.eventStartsAt
    ? new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
        day: 'numeric',
        month: 'long',
        timeZone: 'America/Argentina/Buenos_Aires',
      }).format(new Date(registration.eventStartsAt))
    : ''
  const verdict = pass ? t(`account.qr.passState.${pass.state}`) : t('account.qr.door.verdictMember')

  return (
    <div className="door-pass__inner" data-switched={switched || undefined}>
      <header className="door-pass__head">
        <p className="door-pass__brand">
          <span>PLU</span>
          <small>Argentina</small>
        </p>
        <h2 className="door-pass__title" id="door-pass-title">
          {t('account.qr.door.title')}
        </h2>
        <button
          type="button"
          className="door-pass__close"
          aria-label={t('account.qr.door.close')}
          onClick={onClose}
        >
          <X size={20} aria-hidden />
        </button>
      </header>

      {passes.length > 1 ? (
        <div className="door-pass__events" role="group" aria-label={t('account.qr.door.eventsAria')}>
          {passes.map((item, itemIndex) => (
            <button
              key={item.registration.id ?? item.registration.eventSlug ?? itemIndex}
              type="button"
              aria-pressed={itemIndex === index}
              onClick={() => {
                if (itemIndex === index) return
                setSwitched(true)
                setIndex(itemIndex)
              }}
            >
              {item.registration.event}
            </button>
          ))}
        </div>
      ) : null}

      <section className="door-pass__verdict" data-tone={tone} aria-live="polite">
        <span className="door-pass__verdict-icon" aria-hidden key={`icon-${index}`}>
          <Icon size={26} strokeWidth={1.8} />
        </span>
        {/* La clave vuelve a montar el texto para que el cambio se vea; la
            sección (región anunciada) queda fija. */}
        <p key={`verdict-${index}`}>
          <span className="door-pass__role">
            {competing
              ? cleared
                ? t('account.qr.door.roleCompetitor')
                : t('account.qr.door.roleRegistered')
              : t('account.qr.door.roleMember')}
          </span>
          <strong>{verdict}</strong>
        </p>
      </section>

      <div className="door-pass__body">
        <section className="door-pass__identity">
          <span className="door-pass__avatar" aria-hidden>
            <PhotoOrInitials
              src={athlete?.photoUrl}
              fallback={<span>{athleteInitials(athlete?.fullName)}</span>}
            />
          </span>
          <div>
            <p className="door-pass__name">{athlete?.fullName}</p>
            {memberCode ? <p className="door-pass__member">{memberCode}</p> : null}
            {summary ? (
              <p className="door-pass__summary" key={`summary-${index}`}>
                {summary}
              </p>
            ) : null}
            {facts ? (
              <p className="door-pass__when" key={`when-${index}`}>
                <span>{t('account.qr.door.facts.schedule')}</span>
                <strong>{facts.schedule || t('account.qr.door.scheduleTbd')}</strong>
                {facts.sessionDetail ? <small>{facts.sessionDetail}</small> : null}
              </p>
            ) : null}
          </div>
        </section>

        <section className="door-pass__qr-block">
          <div className="door-pass__qr-frame" data-state={qrSrc ? 'ready' : qrFailed ? 'failed' : 'loading'}>
            <div className="door-pass__qr" data-state={qrSrc ? 'ready' : qrFailed ? 'failed' : 'loading'}>
              <CredentialQr
                size="fill"
                src={qrSrc || null}
                failed={qrFailed}
                instant={qrAtOpen}
                alt={t('account.qr.imageAlt')}
              />
            </div>
          </div>
          {qrFailed ? (
            <p className="door-pass__qr-note">{t('account.qr.door.qrFailed')}</p>
          ) : !qrSrc ? (
            <p className="visually-hidden">{t('account.qr.door.qrLoading')}</p>
          ) : null}
          <p className="door-pass__qr-caption">{t('account.qr.door.qrCaption')}</p>
          {qrSrc ? <DoorPassLiveClock /> : null}
          {spokenCode ? (
            <p className="door-pass__spoken">
              <span>{t('account.qr.verifyLabel')}</span>
              <strong>{spokenCode.display}</strong>
            </p>
          ) : null}
        </section>

        <section className="door-pass__info" key={`info-${index}`}>
          {registration ? (
            <>
              <div className="door-pass__event">
                <span>{t('account.qr.door.facts.event')}</span>
                <strong>{registration.event}</strong>
                {/* Con día asignado la fecha ya va en "Día y tanda", junto al nombre. */}
                {!facts?.schedule && eventDate ? <small>{eventDate}</small> : null}
              </div>
              <CompetitorFacts registration={registration} omit={['schedule']} />
            </>
          ) : null}

          <dl className="competitor-facts competitor-facts--member">
            {memberCode ? (
              <div>
                <dt>{t('account.qr.door.facts.member')}</dt>
                <dd>{memberCode}</dd>
              </div>
            ) : null}
            {membershipCurrent ? (
              <div>
                <dt>{t('account.qr.door.facts.membership')}</dt>
                <dd>
                  {t('account.qr.door.membershipActive')}
                  {validUntil ? <small>{validUntil}</small> : null}
                </dd>
              </div>
            ) : null}
          </dl>
        </section>
      </div>

      <p className="door-pass__foot">{t('account.qr.door.brightness')}</p>
    </div>
  )
}

/**
 * Modo puerta: la credencial a pantalla completa, pensada para mostrársela a
 * seguridad. El QR va grande sobre blanco (contraste máximo para el lector) y,
 * al lado, lo que la persona necesita ver sin escanear: que compite, en qué
 * división, categoría y peso, y cuándo. Siempre oscuro, con el brillo al
 * máximo y la pantalla encendida.
 */
export default function CredentialDoorPass({ open, onClose, ...props }) {
  return (
    <PublicDialogFrame
      open={open}
      onClose={onClose}
      overlayClassName="door-pass__overlay"
      panelClassName="door-pass"
      labelledBy="door-pass-title"
      portal
    >
      <DoorPassBody onClose={onClose} {...props} />
    </PublicDialogFrame>
  )
}
