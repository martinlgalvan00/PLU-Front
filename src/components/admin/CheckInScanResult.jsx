import { useEffect, useState } from 'react'
import { Clock, ScanLine, XCircle } from 'lucide-react'
import AdminTicketAddonRedemption from './AdminTicketAddonRedemption.jsx'
import DoorTicketDecision from './DoorTicketDecision.jsx'
import { StatusBadge } from '../ui/DataTable.jsx'
import { formatScheduleSummary, formatSessionDetail } from '../../lib/eventSchedule.js'
import { formatDocumentWithKind } from '../../lib/format.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { checkinTypeLabel } from '../../services/checkinScanService.js'
import { TICKET_VALIDITY_STATUS, ticketValidityTiming } from '../../lib/ticketValidity.js'
import { speakDoorCode } from '../../lib/doorCodeSpeech.js'
import { bundleSiblings, formatBundleDay } from '../../lib/ticketBundle.js'
import { describeWarmupAccess } from '../../lib/warmupAccess.js'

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
])

function formatRelativeValidityTime(milliseconds, direction, locale) {
  const absolute = Math.max(0, Number(milliseconds) || 0)
  const unit = absolute < 60_000 ? ['second', 1_000] : absolute < 60 * 60_000 ? ['minute', 60_000] : ['hour', 60 * 60_000]
  const amount = Math.max(1, Math.ceil(absolute / unit[1]))
  return new Intl.RelativeTimeFormat(locale, { numeric: 'always' }).format(
    direction === 'future' ? amount : -amount,
    unit[0],
  )
}

export default function CheckInScanResult({
  canCheckIn,
  canEnableTickets = false,
  canForceCheckIn = false,
  locale,
  onDismiss,
  onEnableTicket,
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
  const [clockNow, setClockNow] = useState(() => Date.now())
  const [decision, setDecision] = useState(null)
  const [decisionError, setDecisionError] = useState('')
  const hasTicketWindow = Boolean(
    scanResult?.kind === 'ticket' && scanResult.row?.validFrom && scanResult.row?.validUntil,
  )

  useEffect(() => {
    if (!hasTicketWindow) return undefined
    setClockNow(Date.now())
    const intervalId = window.setInterval(() => setClockNow(Date.now()), 1_000)
    return () => window.clearInterval(intervalId)
  }, [hasTicketWindow, scanResult?.row?.validFrom, scanResult?.row?.validUntil])

  if (!scanResult || !scanVerdict) return null

  const isTicket = scanResult.kind === 'ticket'
  const timing = isTicket && hasTicketWindow ? ticketValidityTiming(scanResult.row, new Date(clockNow)) : null
  const timingOverridesReady =
    scanResult.outcome === 'ready' &&
    [TICKET_VALIDITY_STATUS.UPCOMING, TICKET_VALIDITY_STATUS.EXPIRED].includes(timing?.status)
  const effectiveOutcome = timingOverridesReady
    ? timing.status === TICKET_VALIDITY_STATUS.EXPIRED
      ? 'expired'
      : 'not_yet_valid'
    : scanResult.outcome
  const effectiveVerdict = timingOverridesReady
    ? {
        Icon: effectiveOutcome === 'expired' ? XCircle : Clock,
        tone: effectiveOutcome === 'expired' ? 'danger' : 'warning',
      }
    : scanVerdict

  const ScanVerdictIcon = effectiveVerdict.Icon
  const isAthleteScan = scanResult.kind === 'registration' && scanResult.row?.type === 'atleta'
  const scheduleSummary = formatScheduleSummary(scanResult.row?.schedule, locale)
  const sessionDetail = formatSessionDetail(scanResult.row?.schedule, locale, {
    weighIn: t('admin.checkin.weighIn'),
    starts: t('admin.checkin.sessionStarts'),
  })
  const validityFormatter = new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
  })

  const liveValidityLabel =
    timing?.status === TICKET_VALIDITY_STATUS.VALID
      ? timing.isExpiringSoon
        ? t('admin.checkin.validity.expiresIn', {
            time: formatRelativeValidityTime(timing.remainingMs, 'future', locale),
          })
        : t('admin.checkin.validity.validUntil', {
            time: validityFormatter.format(new Date(scanResult.row.validUntil)),
          })
      : timing?.status === TICKET_VALIDITY_STATUS.EXPIRED
        ? t('admin.checkin.validity.expiredAgo', {
            time: formatRelativeValidityTime(timing.expiredForMs, 'past', locale),
          })
        : timing?.status === TICKET_VALIDITY_STATUS.UPCOMING
          ? t('admin.checkin.validity.startsIn', {
              time: formatRelativeValidityTime(timing.startsInMs, 'future', locale),
            })
          : null

  // La fecha se resuelve pegada a la decisión sólo cuando el motivo del
  // veredicto ES la vigencia -- si no, sigue como un dato más entre los
  // metadatos generales de la entrada.
  const validityReason =
    scanResult.kind === 'ticket' && effectiveOutcome === 'expired' && scanResult.row?.validUntil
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
              scanResult.kind === 'ticket' && effectiveOutcome === 'expired'
                ? 'admin.checkin.scanner.outcome.credential_expired'
                : `admin.checkin.scanner.outcome.${effectiveOutcome}`,
            )}
          </strong>
          {validityReason ? (
            <span className="admin-checkin-result__reason">{validityReason}</span>
          ) : null}
        </div>
      </div>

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
        <p className="admin-checkin-result__person">
          <strong className="admin-checkin-result__person-name">{scanPersonName}</strong>
          {scanPersonDoc ? (
            <span className="admin-checkin-result__person-doc">
              {formatDocumentWithKind(scanPersonDoc)}
            </span>
          ) : null}
        </p>
      ) : null}

      {scanResult.row && (
        <dl className="admin-checkin-result__meta">
          <div>
            <dt>{t('admin.checkin.type')}</dt>
            {/* La credencial concreta antes que la categoría: una compra de
                entrenador emite dos con el mismo nombre y el mismo DNI, y
                "Espectador" en las dos era justo lo que impedía diferenciarlas
                en la puerta.
                Cuando lo que se leyó ES una credencial nombrada, se marca para
                que el estilo la destaque: es el dato sobre el que actúa quien
                está en la puerta, y estaba siendo el más chico de la tarjeta. */}
            <dd
              className={
                scanResult.row.type !== 'atleta' && scanResult.row.credentialLabel
                  ? 'admin-checkin-result__credential'
                  : undefined
              }
            >
              {checkinTypeLabel(scanResult.row, t)}
            </dd>
          </div>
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
          {effectiveOutcome === 'already_used' && scanResult.row?.checkedInAt ? (
            <div>
              <dt>{t('admin.checkin.admittedAt')}</dt>
              <dd>
                {validityFormatter.format(new Date(scanResult.row.checkedInAt))}
                {scanResult.row.checkedInGate ? ` · ${scanResult.row.checkedInGate}` : ''}
              </dd>
            </div>
          ) : null}
          {scanResult.kind === 'ticket' && scanResult.row?.validFrom && !validityReason ? (
            <div>
              <dt>{t('admin.checkin.validFrom')}</dt>
              <dd>{validityFormatter.format(new Date(scanResult.row.validFrom))}</dd>
            </div>
          ) : null}
          {scanResult.kind === 'ticket' && scanResult.row?.validUntil && !validityReason ? (
            <div>
              <dt>{t('admin.checkin.validUntil')}</dt>
              <dd>{validityFormatter.format(new Date(scanResult.row.validUntil))}</dd>
            </div>
          ) : null}
          {/* Qué día compite: es lo que seguridad necesita resolver en la
              puerta, y sin asignar se dice explícitamente en vez de omitirse. */}
          {isAthleteScan && (
            <div>
              <dt>{t('admin.checkin.scheduleLabel')}</dt>
              <dd>
                {scheduleSummary ? (
                  <>
                    <strong>{scheduleSummary}</strong>
                    {sessionDetail && (
                      <span className="admin-checkin-result__schedule-detail">{sessionDetail}</span>
                    )}
                  </>
                ) : (
                  t('admin.checkin.scheduleUnassigned')
                )}
              </dd>
            </div>
          )}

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

      {liveValidityLabel ? (
        <p
          className={`admin-checkin-result__live-validity${timing?.isExpiringSoon ? ' is-expiring' : ''}${
            timing?.status === TICKET_VALIDITY_STATUS.EXPIRED ? ' is-expired' : ''
          }`}
          role="status"
        >
          <Clock size={16} aria-hidden />
          <span>{liveValidityLabel}</span>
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
        const showEnable = Boolean(
          canEnableTickets && isTicket && ticketStatus === 'pendiente_pago' && orderId && onEnableTicket,
        )
        if (!showForce && !showEnable) return null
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
                    className="btn btn--primary btn--sm"
                    disabled={scanBusy}
                    onClick={() => {
                      setDecisionError('')
                      setDecision('force')
                    }}
                  >
                    {t('admin.checkin.forceEntry')}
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
