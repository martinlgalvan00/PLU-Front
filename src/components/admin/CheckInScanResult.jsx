import { useEffect, useState } from 'react'
import { Clock, ScanLine, XCircle } from 'lucide-react'
import AdminTicketAddonRedemption from './AdminTicketAddonRedemption.jsx'
import { StationAdmitVia } from './SecurityStationResult.jsx'
import DoorTicketDecision from './DoorTicketDecision.jsx'
import { StatusBadge } from '../ui/DataTable.jsx'
import {
  formatScheduleDate,
  formatScheduleTime,
  hasScheduledDay,
} from '../../lib/eventSchedule.js'
import { formatDocumentWithKind } from '../../lib/format.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { isCoachCheckinCredential, ticketEntryAllowance } from '../../services/checkinScanService.js'
import { credentialOpensZone, ZONE_SCOPES } from '../../services/securityZoneService.js'
import { TICKET_VALIDITY_STATUS, ticketValidityTiming } from '../../lib/ticketValidity.js'
import { speakDoorCode } from '../../lib/doorCodeSpeech.js'
import { bundleSiblings, formatBundleDay } from '../../lib/ticketBundle.js'
import { describeWarmupAccess, WARMUP_REASON } from '../../lib/warmupAccess.js'
import { doorNow } from '../../lib/doorClock.js'
import { ageOn, formatDoorDay, formatTournamentDays } from '../../lib/athleteDoorProfile.js'

// Decisiones que se leen de pie. El resto (sesión, cola, servidor) es un aviso
// y no tiene que ocupar el mismo cuerpo tipográfico.
const DECISION_OUTCOMES = new Set([
  'ready',
  'checked_in',
  'already_used',
  'not_found',
  'invalid',
  'wrong_zone',
  'not_yet_valid',
  'expired',
  'needs_online',
  'storage_failed',
])

// Rechazos que llevan debajo qué hacer (admin.checkin.scanner.next.*): el
// título dice qué pasó, la línea dice a dónde mandarlo.
const NEXT_STEP_OUTCOMES = new Set([
  'already_used',
  'wrong_zone',
  'not_found',
  'invalid',
  'other_event',
  'not_ready',
  'no_registration',
  'expired',
])

function isValidDate(value) {
  return Boolean(value) && Number.isFinite(Date.parse(value))
}

function formatRelativeValidityTime(milliseconds, direction, locale, { coarse = false } = {}) {
  const absolute = Math.max(0, Number(milliseconds) || 0)
  // `coarse`: sin segundos. Es lo que se anuncia al lector de pantalla: cambia
  // una vez por minuto, no en cada tic del reloj.
  const unit =
    absolute < 60_000 && !coarse
      ? ['second', 1_000]
      : absolute < 60 * 60_000
        ? ['minute', 60_000]
        : ['hour', 60 * 60_000]
  const amount = Math.max(1, Math.ceil(absolute / unit[1]))
  return new Intl.RelativeTimeFormat(locale, { numeric: 'always' }).format(
    direction === 'future' ? amount : -amount,
    unit[0],
  )
}

/**
 * Día de la grilla contra la fecha de hoy en Buenos Aires (reloj de la puerta):
 * 'today' | 'other' | null si no hay fecha.
 */
function scheduleDayStatus(schedule) {
  const day = String(schedule?.dayDate ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(new Date(doorNow()))
  return day === today ? 'today' : 'other'
}

/** Foto para cotejar la cara. Si no carga (sin foto, sin red), no ocupa lugar. */
function DoorPortrait({ alt, src }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <img
      className="admin-checkin-result__portrait"
      src={src}
      alt={alt}
      width={88}
      height={88}
      loading="eager"
      decoding="async"
      onError={() => setFailed(true)}
    />
  )
}

export default function CheckInScanResult({
  canCheckIn,
  canEnableTickets = false,
  canForceCheckIn = false,
  /**
   * Administrador de Seguridad o admin: una entrada pagada rechazada por
   * vigencia se deja vigente hasta el final del día (vigencia individual).
   */
  canEnableToday = false,
  locale,
  onDismiss,
  onEnableTicket,
  onEnableToday = null,
  /**
   * Cuenta de puerta sin permiso de Finanzas: una entrada sin pagar se
   * resuelve en «Aprobar QRs» (comprobante a la vista, QR por mail), igual
   * que en el puesto. Recibe lo que se busca: el nombre de la persona.
   */
  onOpenDoorQueue = null,
  onForceCheckIn,
  onRedeemAddon,
  onRejectTicket,
  onScanCheckIn,
  onSelectMatch,
  redeemBusyId,
  redeemError,
  scanBusy,
  scanPersonDoc,
  scanPersonName,
  scanResult,
  scanTicketPaid,
  scanVerdict,
  kiosk = false,
  turnstileGate = 'idle',
  onRetryTurnstile = null,
}) {
  const { t } = useI18n()
  // Hora corregida con la del servidor: el reloj del teléfono no decide.
  const [clockNow, setClockNow] = useState(() => doorNow())
  const [decision, setDecision] = useState(null)
  const [decisionError, setDecisionError] = useState('')
  const hasTicketWindow = Boolean(
    scanResult?.kind === 'ticket' && scanResult.row?.validFrom && scanResult.row?.validUntil,
  )

  useEffect(() => {
    if (!hasTicketWindow) return undefined
    setClockNow(doorNow())
    const intervalId = window.setInterval(() => setClockNow(doorNow()), 1_000)
    return () => window.clearInterval(intervalId)
  }, [hasTicketWindow, scanResult?.row?.validFrom, scanResult?.row?.validUntil])

  if (!scanResult || !scanVerdict) return null

  const isTicket = scanResult.kind === 'ticket'
  const timing = isTicket && hasTicketWindow ? ticketValidityTiming(scanResult.row, new Date(clockNow)) : null
  const timingOverridesReady =
    scanResult.outcome === 'ready' &&
    [TICKET_VALIDITY_STATUS.UPCOMING, TICKET_VALIDITY_STATUS.EXPIRED].includes(timing?.status)
  const timedOutcome = timingOverridesReady
    ? timing.status === TICKET_VALIDITY_STATUS.EXPIRED
      ? 'expired'
      : 'not_yet_valid'
    : scanResult.outcome
  // «Habilitar para hoy» ya grabado: la vigencia que trae la ficha es la de
  // antes. La tarjeta pasa a "habilitada" (lista para registrar, como un
  // `ready`) y deja de decir que no pasa. Los demás rechazos no cambian.
  const enabledToday = Boolean(
    isTicket && scanResult.enabledToday && (timedOutcome === 'expired' || timedOutcome === 'not_yet_valid'),
  )
  const effectiveOutcome = enabledToday ? 'ready' : timedOutcome
  const effectiveVerdict = enabledToday
    ? { Icon: ScanLine, tone: 'action' }
    : timingOverridesReady
      ? {
          Icon: effectiveOutcome === 'expired' ? XCircle : Clock,
          tone: effectiveOutcome === 'expired' ? 'danger' : 'warning',
        }
      : scanVerdict

  const ScanVerdictIcon = effectiveVerdict.Icon
  const isAthleteScan = scanResult.kind === 'registration' && scanResult.row?.type === 'atleta'
  const credentialLabel = scanResult.row?.credentialLabel
  const audienceLabel = isAthleteScan
    ? t(scanResult.row.warmup?.reason === WARMUP_REASON.COACH ? 'admin.checkin.athleteCoach' : 'admin.checkin.athlete')
    : t(isCoachCheckinCredential(credentialLabel) ? 'admin.checkin.coach' : 'admin.checkin.spectator')
  // Entrada de público: cuántos ingresos da y si le queda el de ahora.
  // Recién registrado, la fila todavía no trae el ingreso: el veredicto ya lo dice.
  const allowance = isTicket ? ticketEntryAllowance(scanResult.row) : null
  const entryAllowance = allowance
    ? {
        ...allowance,
        used:
          allowance.used || effectiveOutcome === 'checked_in' || effectiveOutcome === 'already_used',
      }
    : null
  const showCredentialLabel = credentialLabel && credentialLabel.toLowerCase() !== audienceLabel.toLowerCase()
  const ticketZones = isTicket && scanResult.row
    ? ZONE_SCOPES.filter((zone) => credentialOpensZone(scanResult.row.credentialScopes, zone))
    : []
  // Cuándo compite, en piezas: el día con su fecha se lee primero y grande,
  // la plataforma en su propio renglón (partida al final de "dom 13 dic ·"
  // se leía como un dato cortado) y tanda, inicio y pesaje en columnas.
  const schedule = scanResult.row?.schedule
  const scheduleDay = hasScheduledDay(schedule)
    ? [schedule.dayLabel, formatScheduleDate(schedule, locale)].filter(Boolean).join(' · ')
    : ''
  const schedulePlatform = scheduleDay ? schedule.platform || '' : ''
  const scheduleFacts = schedule?.sessionId
    ? [
        ['session', t('admin.checkin.sessionLabel'), schedule.sessionName],
        ['starts', t('admin.checkin.sessionStarts'), formatScheduleTime(schedule.startsAt, locale)],
        ['weighIn', t('admin.checkin.weighIn'), formatScheduleTime(schedule.weighInAt, locale)],
      ].filter(([, , value]) => Boolean(value))
    : []
  // Ficha del competidor: lo que seguridad coteja contra la persona y su DNI.
  const athleteAge = isAthleteScan ? ageOn(scanResult.row.birthDate, new Date(doorNow())) : null
  const athleteCoaches = isAthleteScan ? scanResult.row.coaches : null
  const competesToday = isAthleteScan ? scheduleDayStatus(scanResult.row.schedule) : null
  const validityFormatter = new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
  })

  const validityLabel = (options) =>
    timing?.status === TICKET_VALIDITY_STATUS.VALID
      ? timing.isExpiringSoon
        ? t('admin.checkin.validity.expiresIn', {
            time: formatRelativeValidityTime(timing.remainingMs, 'future', locale, options),
          })
        : t('admin.checkin.validity.validUntil', {
            time: validityFormatter.format(new Date(scanResult.row.validUntil)),
          })
      : timing?.status === TICKET_VALIDITY_STATUS.EXPIRED
        ? t('admin.checkin.validity.expiredAgo', {
            time: formatRelativeValidityTime(timing.expiredForMs, 'past', locale, options),
          })
        : timing?.status === TICKET_VALIDITY_STATUS.UPCOMING
          ? t('admin.checkin.validity.startsIn', {
              time: formatRelativeValidityTime(timing.startsInMs, 'future', locale, options),
            })
          : null
  const liveValidityLabel = validityLabel()
  const announcedValidityLabel = validityLabel({ coarse: true })

  // La fecha se resuelve pegada a la decisión sólo cuando el motivo del
  // veredicto ES la vigencia -- si no, sigue como un dato más entre los
  // metadatos generales de la entrada.
  // Credencial del competidor: abre la puerta sólo los días del torneo.
  const doorWindow = isAthleteScan ? scanResult.row.doorWindow : null
  const tournamentDays = doorWindow ? formatTournamentDays(doorWindow, locale) : ''
  const validityReason =
    isAthleteScan && doorWindow && effectiveOutcome === 'expired'
      ? t('admin.checkin.tournamentEnded', { date: formatDoorDay(doorWindow.lastDay, locale) })
      : isAthleteScan && doorWindow && effectiveOutcome === 'not_yet_valid'
        ? t('admin.checkin.tournamentNotStarted', {
            date: formatDoorDay(doorWindow.firstDay, locale),
          })
        : scanResult.kind === 'ticket' && effectiveOutcome === 'expired' && scanResult.row?.validUntil
      ? t('admin.checkin.expiredOn', {
          date: validityFormatter.format(new Date(scanResult.row.validUntil)),
        })
      : scanResult.kind === 'ticket' &&
          effectiveOutcome === 'not_yet_valid' &&
          scanResult.row?.validFrom
        ? t('admin.checkin.validFromOn', {
            date: validityFormatter.format(new Date(scanResult.row.validFrom)),
          })
        : null

  // El molinete no tiene a nadie a quien indicarle nada. Una búsqueda por DNI
  // sin resultado ya trae su propia línea, y lo pendiente de sincronizar
  // también.
  const nextStepKey =
    kiosk || !NEXT_STEP_OUTCOMES.has(effectiveOutcome)
      ? null
      : effectiveOutcome === 'not_found'
        ? scanResult.manualQuery
          ? null
          : 'admin.checkin.scanner.next.not_found_search'
        : effectiveOutcome === 'already_used' && scanResult.localPending
          ? null
          : `admin.checkin.scanner.next.${effectiveOutcome}`

  const resultKey = `${effectiveOutcome}:${scanResult.row?.id ?? ''}:${scanResult.offline ? 'local' : 'net'}`
  const doorCode = scanResult.gateCode || scanResult.row?.gateCode || scanResult.ticket?.gateCode || ''
  const memberCode = scanResult.row?.memberCode || scanResult.membership?.memberCode || ''
  const humanCode = isTicket ? doorCode : memberCode
  const humanCodeLabel = isTicket
    ? t('admin.checkin.scanner.doorCode')
    : t('admin.checkin.scanner.memberCode')

  return (
    <div
      key={resultKey}
      className={`admin-checkin-result admin-checkin-result--${effectiveVerdict.tone}${
        DECISION_OUTCOMES.has(effectiveOutcome) ? ' admin-checkin-result--decision' : ''
      }${scanResult.offline ? ' admin-checkin-result--offline' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className="admin-checkin-result__header">
        <ScanVerdictIcon size={22} aria-hidden />
        <div>
          <strong>
            {t(
              enabledToday
                ? 'admin.checkin.scanner.outcome.enabled_today'
                : scanResult.kind === 'ticket' && effectiveOutcome === 'expired'
                  ? 'admin.checkin.scanner.outcome.credential_expired'
                  : `admin.checkin.scanner.outcome.${effectiveOutcome}`,
            )}
          </strong>
          {enabledToday ? (
            <span className="admin-checkin-result__reason">{t('admin.checkin.enabledToday')}</span>
          ) : null}
          {validityReason ? (
            <span className="admin-checkin-result__reason">{validityReason}</span>
          ) : null}
          {/* Habilitado todavía no es ingreso: lo que falta es el toque. */}
          {effectiveOutcome === 'ready' && scanResult.canCheckIn && canCheckIn && !kiosk ? (
            <span className="admin-checkin-result__reason">{t('admin.checkin.scanner.readyHint')}</span>
          ) : null}
          {effectiveOutcome === 'already_used' && scanResult.localPending ? (
            <span className="admin-checkin-result__reason">
              {t('admin.checkin.scanner.alreadyUsedLocal')}
            </span>
          ) : null}
          {nextStepKey ? (
            <span className="admin-checkin-result__reason admin-checkin-result__next">
              {t(nextStepKey)}
            </span>
          ) : null}
        </div>
      </div>

      {/* 12/12: el ENTRENADOR entra con el Espectador de su juego. */}
      {scanResult.admitVia && effectiveOutcome === 'ready' ? (
        <StationAdmitVia admitVia={scanResult.admitVia} t={t} />
      ) : null}

      {/* La decisión salió de la lista guardada en el teléfono, no del
          servidor: se dice en texto, no sólo con el borde punteado. */}
      {scanResult.offline && scanResult.localList && scanResult.row ? (
        <p className="admin-checkin-result__source">{t('admin.checkin.scanner.localVerdict')}</p>
      ) : null}

      {scanResult.manualQuery && effectiveOutcome === 'not_found' ? (
        <p className="admin-checkin-result__reason admin-checkin-result__manual-hint">
          {scanResult.manualQuery.kind === 'dni'
            ? t('admin.checkin.manual.notFoundDni', { dni: scanResult.manualQuery.dni })
            : t('admin.checkin.manual.notFoundCode', { code: scanResult.manualQuery.ticketCode })}
        </p>
      ) : null}

      {/* Un DNI con varias credenciales (entrenador, o entrada + inscripción):
          el guardia elige cuál está validando. Cada opción sigue después por
          el mismo carril que un escaneo. */}
      {effectiveOutcome === 'multiple_matches' && Array.isArray(scanResult.matches) ? (
        <ul className="admin-checkin-result__matches">
          {scanResult.matches.map((match) => (
            <li key={`${match.kind}-${match.code}`}>
              <button
                type="button"
                className="admin-checkin-result__match"
                disabled={scanBusy || !onSelectMatch}
                onClick={() => onSelectMatch?.(match)}
              >
                <span className="admin-checkin-result__match-main">
                  <strong>{match.name}</strong>
                  <span>
                    {match.kind === 'registration'
                      ? t('admin.checkin.athlete')
                      : match.label || t('admin.checkin.spectator')}
                    {match.ticketCode ? (
                      <>
                        {' · '}
                        <span className="admin-checkin-result__match-code">{match.ticketCode}</span>
                      </>
                    ) : null}
                  </span>
                </span>
                <StatusBadge value={match.status} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {scanPersonName ? (
        <div className="admin-checkin-result__identity">
          {isAthleteScan && scanResult.row?.portraitUrl ? (
            <DoorPortrait
              alt={t('admin.checkin.portraitAlt', { name: scanPersonName })}
              src={scanResult.row.portraitUrl}
            />
          ) : null}
          <p className="admin-checkin-result__person">
            {/* Del competidor, la credencial es el rótulo de la ficha (como en
                un pase impreso): arriba del nombre, no un titular suelto
                entre el cronograma y los datos. */}
            {isAthleteScan ? (
              <span className="admin-checkin-result__role">{audienceLabel}</span>
            ) : null}
            <strong className="admin-checkin-result__person-name">{scanPersonName}</strong>
            {/* DNI y edad en piezas que no se parten: "DNI 40111222 ·" en un
                renglón y "28 años" en otro se leía como un número cortado. */}
            {scanPersonDoc || athleteAge !== null ? (
              <span className="admin-checkin-result__person-doc">
                {scanPersonDoc ? <span>{formatDocumentWithKind(scanPersonDoc)}</span> : null}
                {athleteAge !== null ? (
                  <span>{t('admin.checkin.ageYears', { count: athleteAge })}</span>
                ) : null}
              </span>
            ) : null}
          </p>
        </div>
      ) : null}

      {/* Lo primero que se resuelve con un competidor: si hoy le toca, en qué
          tanda y a qué hora. Sale del cronograma importado a la grilla. Sin
          grilla se dice explícitamente en vez de omitirse. */}
      {isAthleteScan && scanResult.row ? (
        <section
          className={`admin-checkin-result__compete${
            competesToday ? ` admin-checkin-result__compete--${competesToday}` : ''
          }`}
          aria-labelledby={`compete-${scanResult.row.id}`}
        >
          <div className="admin-checkin-result__compete-head">
            <h3 id={`compete-${scanResult.row.id}`}>{t('admin.checkin.scheduleLabel')}</h3>
            {competesToday ? (
              <span
                className={`admin-checkin-result__day-chip admin-checkin-result__day-chip--${competesToday}`}
              >
                {t(`admin.checkin.competes_${competesToday}`)}
              </span>
            ) : null}
          </div>
          <p className="admin-checkin-result__compete-day">
            {scheduleDay || t('admin.checkin.scheduleUnassigned')}
            {schedulePlatform ? (
              <>
                <span className="visually-hidden"> · </span>
                <span className="admin-checkin-result__compete-platform">{schedulePlatform}</span>
              </>
            ) : null}
          </p>
          {scheduleFacts.length > 0 ? (
            <dl className="admin-checkin-result__compete-facts">
              {scheduleFacts.map(([key, label, value]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </section>
      ) : null}

      {scanResult.row && (
        <dl className="admin-checkin-result__meta">
          {isAthleteScan ? null : (
          <div>
            <dt>{t('admin.checkin.type')}</dt>
            <dd className="admin-checkin-result__credential">
              {audienceLabel}
              {entryAllowance ? (
                <span className="admin-checkin-result__allowance">
                  {t(entryAllowance.perDay ? 'admin.checkin.allowance.perDay' : 'admin.checkin.allowance.once')}
                  {' · '}
                  {t(
                    `admin.checkin.allowance.${entryAllowance.perDay ? 'today' : 'total'}_${
                      entryAllowance.used ? 'used' : 'available'
                    }`,
                  )}
                </span>
              ) : null}
            </dd>
          </div>
          )}
          {showCredentialLabel ? (
            <div>
              <dt>{t('admin.checkin.credentialFilter')}</dt>
              <dd>{credentialLabel}</dd>
            </div>
          ) : null}
          {/* Torneo, qué día y en qué ronda compite, y quién lo entrena: lo
              primero que seguridad necesita resolver en la puerta. Sin grilla
              se dice explícitamente en vez de omitirse. */}
          {isAthleteScan && scanResult.row?.eventTitle ? (
            <div className="admin-checkin-result__wide">
              <dt>{t('admin.checkin.tournamentLabel')}</dt>
              <dd>
                {scanResult.row.eventTitle}
                {tournamentDays ? (
                  <span className="admin-checkin-result__schedule-detail">
                    {t('admin.checkin.tournamentDays', { days: tournamentDays })}
                  </span>
                ) : null}
              </dd>
            </div>
          ) : null}
          {isAthleteScan && athleteCoaches ? (
            <div className="admin-checkin-result__wide">
              <dt>{t('admin.checkin.coachLabel')}</dt>
              <dd>
                {athleteCoaches.names.length > 0 ? (
                  <>
                    {athleteCoaches.names.join(', ')}
                    <span className="admin-checkin-result__schedule-detail">
                      {t(`admin.checkin.coachSource_${athleteCoaches.source}`)}
                    </span>
                  </>
                ) : athleteCoaches.selfCoached ? (
                  t('admin.checkin.coachSelf')
                ) : (
                  t('admin.checkin.coachNone')
                )}
              </dd>
            </div>
          ) : null}
          {ticketZones.length > 0 ? (
            <div>
              <dt>{t('admin.checkin.allowedZones')}</dt>
              <dd>{ticketZones.map((zone) => t(`admin.eventZones.scope.${zone}`)).join(' · ')}</dd>
            </div>
          ) : null}
          {scanResult.kind === 'ticket' &&
          (scanResult.row.ticketTypeName || scanResult.row.meta) ? (
            <div>
              <dt>{t('admin.checkin.ticketTypeLabel')}</dt>
              <dd>{scanResult.row.ticketTypeName || scanResult.row.meta}</dd>
            </div>
          ) : null}
          {scanResult.kind === 'ticket' && scanResult.row.ticketTypeDescription ? (
            <div>
              <dt>{t('admin.eventEditor.supabase.ticketTypeDescription')}</dt>
              <dd>{scanResult.row.ticketTypeDescription}</dd>
            </div>
          ) : null}
          {/* Las dos credenciales de una compra de entrenador son UNA entrada:
              escaneando una, seguridad ve qué pasó con la otra y qué día quedó
              fijado. Es lo que explica un "vencido" en el QR que nunca se
              escaneó: su par ya entró otro día. */}
          {scanResult.kind === 'ticket' && scanResult.row.bundle ? (
            <div className="admin-checkin-result__bundle">
              <dt>{t('admin.checkin.bundle.title', { count: scanResult.row.bundle.size })}</dt>
              <dd>
                <ul>
                  {bundleSiblings(scanResult.row.bundle).map((item, index) => (
                    <li key={`${item.label}-${index}`}>
                      {item.lastEntryAt
                        ? t('admin.checkin.bundle.entered', {
                            label: item.label,
                            time: `${validityFormatter.format(new Date(item.lastEntryAt))}${
                              item.lastEntryGate ? ` · ${item.lastEntryGate}` : ''
                            }`,
                          })
                        : t('admin.checkin.bundle.notEntered', { label: item.label })}
                    </li>
                  ))}
                  {scanResult.row.bundle.lockedDay ? (
                    <li>
                      {scanResult.row.bundle.firstEntry?.label
                        ? t('admin.checkin.bundle.lockedDay', {
                            day: formatBundleDay(scanResult.row.bundle.lockedDay, locale),
                            label: scanResult.row.bundle.firstEntry.label,
                          })
                        : t('admin.checkin.bundle.lockedDayPlain', {
                            day: formatBundleDay(scanResult.row.bundle.lockedDay, locale),
                          })}
                    </li>
                  ) : scanResult.row.validityMode === 'first_entry_day' ? (
                    <li>{t('admin.checkin.bundle.locksOnEntry', { count: scanResult.row.bundle.size })}</li>
                  ) : null}
                </ul>
              </dd>
            </div>
          ) : null}
          {/* Competidor que también entrena: por qué entra (o no) hoy a la
              entrada en calor y a quién entrena. En otro puesto aparece sólo
              si entrena a alguien. */}
          {isAthleteScan && scanResult.row?.warmup ? (
            <div className="admin-checkin-result__bundle admin-checkin-result__warmup">
              <dt>{t('admin.checkin.warmup.title')}</dt>
              <dd>
                <ul>
                  {describeWarmupAccess(scanResult.row.warmup, t, locale).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </dd>
            </div>
          ) : null}
          {isAthleteScan && scanResult.row?.meta ? (
            <div>
              <dt>{t('admin.columns.category')}</dt>
              <dd>{scanResult.row.meta}</dd>
            </div>
          ) : null}
          {scanResult.status && (
            <div>
              <dt>{t('admin.columns.status')}</dt>
              <dd>
                <StatusBadge value={scanResult.status} />
              </dd>
            </div>
          )}
          {/* "Ya ingresó" sin decir cuándo ni por dónde obliga al guardia a
              discutir en la puerta. Con la hora y el puesto, la discusión se
              resuelve sola: la misma persona dos veces, o un QR compartido. */}
          {effectiveOutcome === 'already_used' && isValidDate(scanResult.row?.checkedInAt) ? (
            <div>
              <dt>{t('admin.checkin.admittedAt')}</dt>
              <dd>
                {validityFormatter.format(new Date(scanResult.row.checkedInAt))}
                {scanResult.row.checkedInGate ? ` · ${scanResult.row.checkedInGate}` : ''}
              </dd>
            </div>
          ) : null}
          {/* Habilitada para hoy: la ventana vieja de la credencial confunde con la de hoy. */}
          {scanResult.kind === 'ticket' && scanResult.row?.validFrom && !validityReason && !enabledToday ? (
            <div>
              <dt>{t('admin.checkin.validFrom')}</dt>
              <dd>{validityFormatter.format(new Date(scanResult.row.validFrom))}</dd>
            </div>
          ) : null}
          {scanResult.kind === 'ticket' && scanResult.row?.validUntil && !validityReason && !enabledToday ? (
            <div>
              <dt>{t('admin.checkin.validUntil')}</dt>
              <dd>{validityFormatter.format(new Date(scanResult.row.validUntil))}</dd>
            </div>
          ) : null}
          {scanResult.kind === 'registration' && scanResult.row?.membershipStatus && (
            <div>
              <dt>{t('admin.checkin.membershipLabel')}</dt>
              <dd>
                <StatusBadge value={scanResult.row.membershipStatus} />
              </dd>
            </div>
          )}
        </dl>
      )}

      {/* Habilitada para hoy: el "venció hace…" de la ficha ya no es lo que vale. */}
      {liveValidityLabel && !enabledToday ? (
        <p
          className={`admin-checkin-result__live-validity${timing?.isExpiringSoon ? ' is-expiring' : ''}${
            timing?.status === TICKET_VALIDITY_STATUS.EXPIRED ? ' is-expired' : ''
          }`}
>
          <Clock size={16} aria-hidden />
          {/* El reloj corre cada segundo y no se anuncia; lo que se anuncia
              (dentro de la tarjeta, que ya es región viva) cambia por minuto. */}
          <span aria-hidden="true">{liveValidityLabel}</span>
          <span className="visually-hidden">{announcedValidityLabel}</span>
        </p>
      ) : null}

      {scanResult.kind === 'ticket' && (scanResult.ticket?.addons?.length ?? 0) > 0 ? (
        <AdminTicketAddonRedemption
          addons={scanResult.ticket.addons}
          canRedeem={canCheckIn}
          locale={locale}
          onRedeem={onRedeemAddon}
          redeemBusyId={redeemBusyId}
          redeemError={redeemError}
          ticketPaid={scanTicketPaid}
        />
      ) : null}

      {scanResult.outcome === 'door_malformed' ? (
        <p className="admin-checkin-result__reason">
          {scanResult.reason === 'ambiguous'
            ? t('admin.checkin.scanner.malformedAmbiguous')
            : t('admin.checkin.scanner.malformedLength', { count: scanResult.heard ?? 0 })}
        </p>
      ) : null}

      {Array.isArray(scanResult.repairs) && scanResult.repairs.length > 0 ? (
        <ul className="admin-checkin-result__repairs">
          {scanResult.repairs.map((key) => (
            <li key={key}>{t(`admin.checkin.scanner.repair.${key}`)}</li>
          ))}
        </ul>
      ) : null}

      {humanCode && scanResult.outcome !== 'door_malformed' ? (
        <p className="admin-checkin-result__human-code">
          <span>{humanCodeLabel}</span>
          <strong>{humanCode}</strong>
          {isTicket ? (
            <button type="button" className="admin-checkin-result__text-action" onClick={() => speakDoorCode(doorCode)}>
              {t('admin.checkin.scanner.speakCode')}
            </button>
          ) : (
            <span className="admin-checkin-result__human-hint">{t('admin.checkin.scanner.memberCodeHint')}</span>
          )}
        </p>
      ) : null}

      {(() => {
        const ticketStatus = scanResult.row?.status ?? scanResult.ticket?.status ?? scanResult.status
        const paid =
          (ticketStatus === 'pagada' || scanTicketPaid) &&
          ticketStatus !== 'usada' &&
          ticketStatus !== 'cancelada' &&
          effectiveOutcome !== 'checked_in' &&
          effectiveOutcome !== 'already_used'
        const orderId = scanResult.row?.orderId ?? scanResult.ticket?.orderId ?? null
        const forceKind =
          effectiveOutcome === 'wrong_zone'
            ? 'zone'
            : effectiveOutcome === 'not_yet_valid' || effectiveOutcome === 'expired'
              ? 'validity'
              : null
        const showForce = Boolean(canForceCheckIn && isTicket && paid && forceKind && onForceCheckIn)
        const ticketId = scanResult.ticket?.id ?? scanResult.row?.ticketId ?? null
        // Ya habilitada, el veredicto es `ready`: sin "Forzar" ni "Habilitar".
        const showToday = Boolean(
          canEnableToday && !kiosk && isTicket && paid && forceKind === 'validity' && ticketId && onEnableToday,
        )
        const showEnable = Boolean(
          canEnableTickets && isTicket && ticketStatus === 'pendiente_pago' && orderId && onEnableTicket,
        )
        const showQueue = Boolean(
          !showEnable && onOpenDoorQueue && isTicket && ticketStatus === 'pendiente_pago',
        )
        const queueQuery = String(scanPersonName || scanResult.row?.name || '').trim()
        if (!showForce && !showToday && !showEnable && !showQueue) return null
        return (
          <>
            {decision ? (
              <DoorTicketDecision
                busy={scanBusy}
                error={decisionError}
                kind={decision}
                proofOrderId={
                  decision === 'enable' && (scanResult.row?.paymentProofPath || scanResult.ticket?.paymentProofPath)
                    ? orderId
                    : null
                }
                onCancel={() => {
                  setDecision(null)
                  setDecisionError('')
                }}
                onConfirm={async (reason) => {
                  try {
                    if (decision === 'force') await onForceCheckIn(forceKind, reason)
                    else if (decision === 'today') await onEnableToday(reason)
                    else await onEnableTicket(orderId, reason)
                    setDecision(null)
                  } catch (error) {
                    setDecisionError(error?.message || t('admin.checkin.decisionShort'))
                  }
                }}
                onReject={
                  showEnable && onRejectTicket
                    ? async (reason) => {
                        try {
                          await onRejectTicket(orderId, reason)
                          setDecision(null)
                        } catch (error) {
                          setDecisionError(error?.message || t('admin.checkin.decisionShort'))
                        }
                      }
                    : null
                }
              />
            ) : (
              <div className="admin-checkin-result__actions">
                {showForce ? (
                  <button
                    type="button"
                    className={showEnable ? 'btn btn--secondary btn--sm' : 'btn btn--primary btn--sm'}
                    disabled={scanBusy}
                    onClick={() => {
                      setDecisionError('')
                      setDecision('force')
                    }}
                  >
                    {t('admin.checkin.forceEntry')}
                  </button>
                ) : null}
                {showToday ? (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    disabled={scanBusy}
                    onClick={() => {
                      setDecisionError('')
                      setDecision('today')
                    }}
                  >
                    {t('admin.checkin.enableToday')}
                  </button>
                ) : null}
                {showEnable ? (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    disabled={scanBusy}
                    onClick={() => {
                      setDecisionError('')
                      setDecision('enable')
                    }}
                  >
                    {t('admin.checkin.enableEntry')}
                  </button>
                ) : null}
                {showQueue ? (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    disabled={scanBusy}
                    onClick={() => onOpenDoorQueue(queueQuery)}
                  >
                    {t('securityGate.station.unpaidApprove')}
                  </button>
                ) : null}
              </div>
            )}
          </>
        )
      })()}

      {kiosk && turnstileGate === 'failed' && (
        <p className="admin-checkin-result__turnstile" role="alert">
          {t('admin.checkin.kiosk.registeredNoPulse')}
        </p>
      )}
      {kiosk && turnstileGate === 'opening' && (
        <p className="admin-checkin-result__turnstile" role="status">
          {t('admin.checkin.kiosk.opening')}
        </p>
      )}

      <div className="admin-checkin-result__actions">
        {kiosk && turnstileGate === 'failed' && (
          <button type="button" className="btn btn--primary btn--sm" onClick={onRetryTurnstile}>
            {t('admin.checkin.kiosk.retryPulse')}
          </button>
        )}
        {scanResult.canCheckIn && !kiosk && (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={!canCheckIn || scanBusy || timingOverridesReady}
            onClick={onScanCheckIn}
          >
            <ScanLine size={15} aria-hidden />
            {t('admin.checkin.markEntry')}
          </button>
        )}
        <button type="button" className="btn btn--ghost btn--sm" onClick={onDismiss}>
          {t('admin.checkin.scanner.dismiss')}
        </button>
      </div>
    </div>
  )
}
