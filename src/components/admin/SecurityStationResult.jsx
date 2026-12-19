import { useState } from 'react'
import { ArrowLeftRight, CalendarDays, Flame, GraduationCap, History, Ticket, UserRound, Users } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatScheduleDate, formatScheduleTime, formatStampTime } from '../../lib/eventSchedule.js'
import { enteredToday } from '../../../shared/securityZoneScope.js'

const ZERO_WIDTH = String.fromCharCode(0x200b)

/** Franja ámbar: entra con otra credencial de su juego que la que mostró. */
export function StationAdmitVia({ admitVia, t }) {
  return (
    <p className="station-result__via">
      <ArrowLeftRight size={18} aria-hidden />
      <span>
        <strong>{t('securityGate.station.admitVia.title', { credential: admitVia.credentialLabel })}</strong>
        {admitVia.scannedLabel ? (
          <span>{t('securityGate.station.admitVia.scanned', { scanned: admitVia.scannedLabel })}</span>
        ) : null}
      </span>
    </p>
  )
}

/** Fecha de hoy en Argentina (AAAA-MM-DD): el día del torneo es el de la sede, no el del teléfono. */
function todayInArgentina(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(now)
}

/**
 * Cuándo compite: "sáb 12 dic · Día 1 · Ronda 4.A" y, debajo, "Inicio 14:00 ·
 * Plataforma 1". Marca si es hoy: quien escanea ve al instante al que vino
 * otro día, y a quién mandar a qué plataforma.
 */
function StationSchedule({ schedule, locale, t }) {
  const date = formatScheduleDate({ dayDate: schedule.date }, locale)
  const main = [date, schedule.day, schedule.session].filter(Boolean).join(' · ')
  if (!main) return null
  const starts = formatScheduleTime(schedule.startsAt, locale)
  const weighIn = formatScheduleTime(schedule.weighInAt, locale)
  const detail = [
    weighIn && `${t('securityGate.station.schedule.weighIn')} ${weighIn}`,
    starts && `${t('securityGate.station.schedule.starts')} ${starts}`,
    schedule.platform,
  ]
    .filter(Boolean)
    .join(' · ')
  const today = schedule.date ? schedule.date === todayInArgentina() : null
  return (
    <div
      className="station-result__fact station-result__schedule"
      data-today={today === null ? undefined : String(today)}
    >
      <CalendarDays size={18} aria-hidden />
      <span>
        {t('securityGate.station.schedule.label')} <strong>{main}</strong>
        {today !== null ? (
          <span className="station-result__schedule-day">
            {t(`securityGate.station.schedule.${today ? 'today' : 'otherDay'}`)}
          </span>
        ) : null}
        {detail ? <span className="station-result__schedule-detail">{detail}</span> : null}
      </span>
    </div>
  )
}

/**
 * A quién entrena en este torneo (vínculo validado en el pesaje) y cuándo
 * compite cada uno: en la entrada en calor el entrenador entra por sus
 * atletas, y quien escanea ve al instante si alguno compite hoy y en qué tanda.
 */
function StationCoaching({ coaching, more = 0, locale, t }) {
  const today = todayInArgentina()
  return (
    <div className="station-result__fact station-result__coaching">
      <Users size={18} aria-hidden />
      <div>
        <p className="station-result__coaching-label">{t('securityGate.station.coaching.label')}</p>
        <ul className="station-result__coaching-list">
          {coaching.map((item, index) => {
            const schedule = item.schedule
            const isToday = item.today || (schedule?.date ? schedule.date === today : false)
            const when = schedule
              ? [
                  formatScheduleDate({ dayDate: schedule.date }, locale),
                  schedule.day,
                  schedule.session,
                  formatScheduleTime(schedule.startsAt, locale),
                  schedule.platform,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : ''
            return (
              <li key={`${item.name}-${index}`} data-today={isToday ? 'true' : undefined}>
                <strong>{item.name}</strong>
                {isToday ? (
                  <span className="station-result__schedule-day">
                    {t('securityGate.station.coaching.today')}
                  </span>
                ) : null}
                {when ? <span className="station-result__schedule-detail">{when}</span> : null}
              </li>
            )
          })}
        </ul>
        {more > 0 ? (
          <p className="station-result__schedule-detail">
            {t('securityGate.station.coaching.more', { count: more })}
          </p>
        ) : null}
      </div>
    </div>
  )
}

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
 *
 * Cada escaneo además enmarca la pantalla entera con el color del estado: un
 * golpe que se ve con la vista periférica (quien escanea suele estar mirando
 * a la persona, no al teléfono) y que se asienta en un marco fino mientras el
 * veredicto siga en pantalla. `ref` llega al bloque del veredicto: el puesto
 * lo trae a la vista en cada escaneo.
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
  admitVia = null,
  ref = null,
}) {
  const { t, locale } = useI18n()
  const name = person?.name ?? t('securityGate.station.unnamed')
  const coaching = person?.coaching ?? []
  const kind = person
    ? person.kind === 'athlete'
      ? t(`securityGate.station.${coaching.length ? 'athleteCoach' : 'athlete'}`)
      : person.credential
    : null
  // Qué credencial es va aparte y arriba del nombre: es lo primero que
  // coteja quien escanea (atleta, entrenador, público). Una entrada nunca
  // trae foto: el recuadro muestra el ícono de entrada en vez de un avatar
  // vacío que parece una foto que no cargó.
  const KindIcon = person?.kind === 'ticket' ? Ticket : UserRound
  const meta = person?.detail ?? ''
  const time = previous ? formatScheduleTime(previous.at, locale) : ''
  // Un ingreso de otro día lleva el día: "Ingresó a las 10:32" de ayer se
  // leía como de hoy (12/12, pase de 1 día que volvía el día 2).
  const previousOtherDay = Boolean(time) && !enteredToday(previous.at)
  const previousWhen = previousOtherDay ? formatStampTime(previous.at, locale) : ''
  // La franja de práctica se anuncia antes del veredicto, salvo que el título
  // ya lo diga ("Práctica: no entró nadie"): no repetir la palabra.
  const practiceBadge = t('securityGate.station.practice.badge')
  const practicePrefix =
    person?.practice && !String(label ?? '').startsWith(practiceBadge) ? `${practiceBadge} · ` : ''

  return (
    <>
    {/* Fuera del bloque que se re-monta: una región viva nueva en cada
        escaneo no se anuncia. El carácter invisible alterna para que el mismo
        veredicto dos veces seguidas se vuelva a leer. */}
    <p className="visually-hidden" role="status" aria-live="polite">
      {status && status !== 'ready' && status !== 'loading'
        ? `${practicePrefix}${label}${person?.name ? ` · ${person.name}` : ''}${next ? `. ${next}` : ''}${scanId % 2 ? ZERO_WIDTH : ''}`
        : ''}
    </p>
    {/* Fuera del bloque que se re-monta y anima con transform: un hijo
        position: fixed de un elemento transformado queda atrapado en él. */}
    {scanId > 0 && status && status !== 'ready' && status !== 'loading' ? (
      <span key={`flash-${scanId}`} className="station-flash" data-outcome={status} data-scanned="true" aria-hidden />
    ) : null}
    <section
      key={scanId}
      ref={ref}
      className="station-result"
      data-outcome={status}
      data-scanned={scanId > 0 ? 'true' : undefined}
    >
      <div className="station-result__verdict">
        <span className="station-result__icon">
          <Icon size={34} aria-hidden />
        </span>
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
      {/* 12/12: el ENTRENADOR entra con el Espectador de su juego. */}
      {admitVia ? <StationAdmitVia admitVia={admitVia} t={t} /> : null}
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
          {person.schedule ? (
            <StationSchedule schedule={person.schedule} locale={locale} t={t} />
          ) : null}
          {coaching.length ? (
            <StationCoaching
              coaching={coaching}
              more={person.coachingMore ?? 0}
              locale={locale}
              t={t}
            />
          ) : null}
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
                {previousOtherDay
                  ? previous.gate
                    ? t('securityGate.station.previousDay', { when: previousWhen, gate: previous.gate })
                    : t('securityGate.station.previousDayNoGate', { when: previousWhen })
                  : previous.gate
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
