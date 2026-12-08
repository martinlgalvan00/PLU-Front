import { useState } from 'react'
import { Flame, GraduationCap, History, Ticket, UserRound } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatScheduleTime } from '../../lib/eventSchedule.js'

const ZERO_WIDTH = String.fromCharCode(0x200b)

/**
 * Resultado del puesto de Seguridad: el veredicto a escala y, debajo, a quién
 * se escaneó para cotejarlo (foto, nombre, credencial), si entra a la entrada
 * en calor y, si ya había entrado, cuándo y por dónde.
 *
 * `scanId` cambia en cada escaneo: re-monta el bloque y la entrada se ve otra
 * vez aunque el veredicto sea el mismo que el anterior.
 *
 * `clearMs` dibuja una barra que se vacía hasta que la pantalla vuelve a
 * "Listo": quien está en la puerta sabe cuánto le queda para cotejar la foto.
 *
 * `next` es qué hacer ahora (pasa y sigue, o a dónde derivar): el veredicto
 * solo dice qué pasó, y en la puerta no hay tiempo de deducir el resto.
 */
export default function SecurityStationResult({
  status,
  label,
  Icon,
  person = null,
  previous = null,
  scanId = 0,
  clearMs = 0,
  note = '',
  next = '',
}) {
  const { t, locale } = useI18n()
  const name = person?.name ?? t('securityGate.station.unnamed')
  const kind = person
    ? person.kind === 'athlete'
      ? t('securityGate.station.athlete')
      : person.credential
    : null
  // Qué credencial es va aparte y arriba del nombre: es lo primero que
  // coteja quien escanea (atleta, entrenador, público). Una entrada nunca
  // trae foto: el recuadro muestra el ícono de entrada en vez de un avatar
  // vacío que parece una foto que no cargó.
  const KindIcon = person?.kind === 'ticket' ? Ticket : UserRound
  const meta = person?.detail ?? ''
  const time = previous ? formatScheduleTime(previous.at, locale) : ''

  return (
    <>
    {/* Fuera del bloque que se re-monta: una región viva nueva en cada
        escaneo no se anuncia. El carácter invisible alterna para que el mismo
        veredicto dos veces seguidas se vuelva a leer. */}
    <p className="visually-hidden" role="status" aria-live="polite">
      {status && status !== 'ready' && status !== 'loading'
        ? `${person?.practice ? `${t('securityGate.station.practice.badge')} · ` : ''}${label}${person?.name ? ` · ${person.name}` : ''}${scanId % 2 ? ZERO_WIDTH : ''}`
        : ''}
    </p>
    <section
      key={scanId}
      className="station-result"
      data-outcome={status}
      data-scanned={scanId > 0 ? 'true' : undefined}
    >
      <div className="station-result__verdict">
        <Icon className="station-result__icon" size={34} aria-hidden />
        <strong>{label}</strong>
      </div>
      {next && <p className="station-result__next">{next}</p>}
      {/* QR de la hoja de práctica: la ficha es real, el ingreso no. */}
      {person?.practice && (
        <p className="station-result__practice">
          <GraduationCap size={18} aria-hidden />
          <span>
            <strong>{t('securityGate.station.practice.badge')}</strong>
            {' · '}
            {t('securityGate.station.practice.note')}
          </span>
        </p>
      )}
      {/* Sin señal: contra qué lista se validó y que falta confirmarlo. */}
      {note && <p className="station-result__note">{note}</p>}
      {clearMs > 0 && (
        <span
          className="station-result__timer"
          style={{ '--station-clear-ms': `${clearMs}ms` }}
          aria-hidden
        />
      )}
      {person && (
        <div className="station-result__body">
          <div className="station-result__person">
            {person.portraitUrl ? (
              <StationPortrait
                key={person.portraitUrl}
                src={person.portraitUrl}
                alt={t('securityGate.station.portraitAlt', { name })}
              />
            ) : (
              <span className="station-result__avatar" data-kind={person.kind} aria-hidden>
                <KindIcon size={30} />
              </span>
            )}
            <div className="station-result__who">
              {kind && <p className="station-result__kind">{kind}</p>}
              <p className="station-result__name">{name}</p>
              {meta && <p className="station-result__meta">{meta}</p>}
            </div>
          </div>
          {person.warmup && (
            <p className="station-result__fact" data-allowed={String(person.warmup.allowed)}>
              <Flame size={18} aria-hidden />
              <span>
                {t('securityGate.station.warmup.label')}{' '}
                <strong>
                  {t(`securityGate.station.warmup.${person.warmup.allowed ? 'yes' : 'no'}`)}
                  {' · '}
                  {t(`securityGate.station.warmup.${person.warmup.reason}`)}
                </strong>
              </span>
            </p>
          )}
          {time && (
            <p className="station-result__fact">
              <History size={18} aria-hidden />
              <strong>
                {previous.gate
                  ? t('securityGate.station.previous', { time, gate: previous.gate })
                  : t('securityGate.station.previousNoGate', { time })}
              </strong>
            </p>
          )}
        </div>
      )}
    </section>
    </>
  )
}

/** Si la foto no carga (venció el enlace, sin red), queda el avatar neutro. */
function StationPortrait({ src, alt }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span className="station-result__avatar" aria-hidden>
        <UserRound size={30} />
      </span>
    )
  }
  return (
    <img
      className="station-result__portrait"
      src={src}
      alt={alt}
      width={96}
      height={96}
      decoding="async"
      onError={() => setFailed(true)}
    />
  )
}
