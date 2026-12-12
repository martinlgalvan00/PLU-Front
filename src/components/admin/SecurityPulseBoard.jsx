import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BellRing, CheckCircle2, Clock3, RefreshCw, WifiOff } from 'lucide-react'
import AdminApiConnectionNotice from './AdminApiConnectionNotice.jsx'
import AnalyticsStatTile from './AnalyticsStatTile.jsx'
import Button from '../ui/Button.jsx'
import Pill from '../ui/Pill.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useStaffPulseBoard } from '../../hooks/useStaffPulseBoard.js'
import { pulseVerdict } from '../../lib/staffPulseVerdict.js'
import {
  getStaffPulseBoard,
  requestStaffPulse,
  resolveStaffPulse,
} from '../../services/staffPulseApi.js'
import '../../styles/pages/admin-event-security.css'
import '../../styles/components/security-pulse-board.css'

const STATE_TONE = { ok: 'success', issue: 'danger', late: 'warning', gone: 'neutral' }

/** "Pedir chequeo ahora" + cómo va el último pedido. */
function PulseRequestPanel({ eventSlug, lastRequest, now, timeFormatter, onRequest, onDone, t }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const noteId = useId()

  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      const result = await onRequest(eventSlug, note.trim())
      setNote('')
      setMessage({
        tone: 'ok',
        text: t(result?.recent ? 'admin.pulseBoard.requestRecent' : 'admin.pulseBoard.requestSent'),
      })
      await onDone()
    } catch (requestError) {
      setMessage({
        tone: 'error',
        text:
          requestError?.body?.code === 'pulse_request_unavailable'
            ? t('admin.pulseBoard.requestUnavailable')
            : requestError?.message || t('admin.pulseBoard.requestError'),
      })
    } finally {
      setBusy(false)
    }
  }

  const minutes = lastRequest ? minutesSince(lastRequest.requestedAt, now) : null
  return (
    <div className="security-pulse__request">
      <form className="security-pulse__request-form" onSubmit={submit}>
        <label htmlFor={noteId}>{t('admin.pulseBoard.requestNoteLabel')}</label>
        <div className="security-pulse__request-row">
          <input
            id={noteId}
            type="text"
            maxLength={200}
            value={note}
            placeholder={t('admin.pulseBoard.requestNotePlaceholder')}
            onChange={(event) => setNote(event.target.value)}
          />
          <Button type="submit" className="btn--small" disabled={busy}>
            <BellRing size={14} aria-hidden />
            {t('admin.pulseBoard.requestNow')}
          </Button>
        </div>
        {message ? (
          <p
            className={`security-pulse__request-msg security-pulse__request-msg--${message.tone}`}
            role={message.tone === 'error' ? 'alert' : 'status'}
          >
            {message.text}
          </p>
        ) : null}
      </form>
      {lastRequest ? (
        <div className="security-pulse__request-status">
          <p>
            {t('admin.pulseBoard.requestStatus', {
              time: timeFormatter.format(new Date(lastRequest.requestedAt)),
              name: lastRequest.requestedBy,
              minutes: minutes ?? 0,
            })}
            {lastRequest.note ? <span> · {lastRequest.note}</span> : null}
          </p>
          <p>
            <strong>
              {t('admin.pulseBoard.requestAnswered', {
                answered: lastRequest.answered,
                expected: lastRequest.expected,
              })}
            </strong>
            {lastRequest.issues
              ? ` · ${t('admin.pulseBoard.issuesCount', { count: lastRequest.issues })}`
              : ''}
          </p>
          {lastRequest.missing?.length ? (
            <p className="security-pulse__request-missing">
              {t('admin.pulseBoard.requestMissing', {
                names: lastRequest.missing
                  .map((person) => (person.gate ? `${person.name} (${person.gate})` : person.name))
                  .join(', '),
              })}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="admin-command-center__note">{t('admin.pulseBoard.requestNone')}</p>
      )}
    </div>
  )
}

function minutesSince(iso, now) {
  const at = Date.parse(iso)
  return Number.isFinite(at) ? Math.max(0, Math.round((now - at) / 60_000)) : null
}

/** Un "No" abierto: quién, dónde, qué dijo y el botón para darlo por resuelto. */
function OpenIssue({ issue, now, timeFormatter, onResolve, t }) {
  const [resolving, setResolving] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const noteId = useId()
  const minutes = minutesSince(issue.answeredAt, now)
  const topicsText = (issue.topics ?? [])
    .map((topic) => t(`staffPulse.topics.${topic}`))
    .join(' · ')

  const confirm = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onResolve(issue.id, note.trim())
    } catch (resolveError) {
      setError(resolveError?.message || t('admin.pulseBoard.resolveError'))
    } finally {
      // Si se resolvió pero la relectura falló, el problema sigue a la vista:
      // el botón no puede quedar trabado.
      setBusy(false)
    }
  }

  return (
    <li className="security-pulse__issue">
      <div className="security-pulse__issue-body">
        <div className="security-pulse__issue-head">
          <strong>{issue.name}</strong>
          <span>
            {[issue.gate, timeFormatter.format(new Date(issue.answeredAt))]
              .filter(Boolean)
              .join(' · ')}
            {minutes !== null ? ` · ${t('admin.pulseBoard.minutesAgo', { count: minutes })}` : ''}
          </span>
        </div>
        {issue.topics?.length ? (
          <ul className="security-pulse__topics" aria-label={t('admin.pulseBoard.topicsLabel')}>
            {issue.topics.map((topic) => (
              <li key={topic}>{t(`staffPulse.topics.${topic}`)}</li>
            ))}
          </ul>
        ) : null}
        {/* Un aviso mandado solo con temas lleva los temas como texto: no repetirlos. */}
        {issue.note && issue.note !== topicsText ? (
          <p className="security-pulse__issue-note">{issue.note}</p>
        ) : null}
        {issue.pendingOffline > 0 || issue.online === false ? (
          <p className="security-pulse__issue-meta">
            <WifiOff size={14} aria-hidden />
            {issue.online === false
              ? t('admin.pulseBoard.answeredOffline', { count: issue.pendingOffline ?? 0 })
              : t('admin.pulseBoard.pendingOffline', { count: issue.pendingOffline })}
          </p>
        ) : null}
      </div>
      {resolving ? (
        <form className="security-pulse__resolve" onSubmit={confirm}>
          <label htmlFor={noteId}>{t('admin.pulseBoard.resolutionLabel')}</label>
          <textarea
            id={noteId}
            rows={2}
            maxLength={300}
            value={note}
            placeholder={t('admin.pulseBoard.resolutionPlaceholder')}
            onChange={(event) => setNote(event.target.value)}
          />
          {error ? (
            <p className="security-pulse__error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="security-pulse__resolve-actions">
            <Button type="submit" className="btn--small" disabled={busy}>
              {t('admin.pulseBoard.resolveConfirm')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="btn--small"
              disabled={busy}
              onClick={() => setResolving(false)}
            >
              {t('admin.pulseBoard.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="btn--small security-pulse__issue-action"
          onClick={() => setResolving(true)}
        >
          <CheckCircle2 size={14} aria-hidden />
          {t('admin.pulseBoard.resolve')}
        </Button>
      )}
    </li>
  )
}

/**
 * Pulso del equipo de Seguridad: cada 40 min quien opera la puerta contesta
 * "¿Está todo OK?". Acá se ve en vivo quién dijo que sí, quién dijo que no (y
 * qué pasa), quién dejó de contestar y cuántos ingresos esperan señal en los
 * teléfonos. Los "No" quedan abiertos hasta que alguien los marca resueltos.
 */
/**
 * Una fila por área (zona del evento): de un vistazo qué puesto está en orden,
 * cuál se atrasó y cuál quedó en silencio. Sigue el orden del evento para que
 * cada puesto esté siempre en el mismo lugar.
 */
function PulseAreas({ areas, timeFormatter, t }) {
  return (
    <section className="security-pulse__areas" aria-labelledby="security-pulse-areas-title">
      <h4 id="security-pulse-areas-title">{t('admin.pulseBoard.areasTitle')}</h4>
      {areas.length ? (
        <ul aria-label={t('admin.pulseBoard.areasLabel')}>
          {areas.map((area) => {
            const counts = [
              area.assigned
                ? t('admin.pulseBoard.areaAnswered', {
                    active: area.active,
                    assigned: area.assigned,
                  })
                : area.zone
                  ? t('admin.pulseBoard.areaNobody')
                  : t('admin.pulseBoard.areaActive', { active: area.active }),
              area.late ? t('admin.pulseBoard.areaLate', { count: area.late }) : null,
              area.openIssues ? t('admin.pulseBoard.areaOpen', { count: area.openIssues }) : null,
              area.lastAnsweredAt
                ? t('admin.pulseBoard.areaLast', {
                    time: timeFormatter.format(new Date(area.lastAnsweredAt)),
                  })
                : null,
            ].filter(Boolean)
            return (
              <li
                key={`${area.zone ? 'z' : 'g'}:${area.name ?? ''}`}
                className="security-pulse__area"
                data-state={area.state}
              >
                <div className="security-pulse__area-head">
                  <strong>{area.name ?? t('admin.pulseBoard.areaLoose')}</strong>
                  <span className="security-pulse__area-state">
                    <i aria-hidden />
                    {t(`admin.pulseBoard.areaState.${area.state}`)}
                  </span>
                </div>
                <p className="security-pulse__area-meta">{counts.join(' · ')}</p>
                {area.silentMembers?.length && area.state !== 'idle' ? (
                  <p className="security-pulse__area-missing">
                    {t('admin.pulseBoard.areaMissing', { names: area.silentMembers.join(', ') })}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="admin-event-security__empty">{t('admin.pulseBoard.areasEmpty')}</p>
      )}
    </section>
  )
}

export default function SecurityPulseBoard({
  eventSlug,
  onLoad = getStaffPulseBoard,
  onResolve = resolveStaffPulse,
  onRequest = requestStaffPulse,
}) {
  const { t, locale } = useI18n()
  const { data, error, loading, loadedAt, connected, reload, serverNow, stale } =
    useStaffPulseBoard(eventSlug, onLoad)
  const [announcement, setAnnouncement] = useState('')
  const seenIssuesRef = useRef(null)

  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  })

  // Un problema nuevo se anuncia (lector de pantalla) y queda resaltado arriba.
  const openIssues = useMemo(() => data?.openIssues ?? [], [data])
  useEffect(() => {
    if (!data) return
    const ids = new Set(openIssues.map((issue) => issue.id))
    const previous = seenIssuesRef.current
    seenIssuesRef.current = ids
    if (!previous) return
    const fresh = openIssues.filter((issue) => !previous.has(issue.id))
    if (fresh.length) {
      setAnnouncement(t('admin.pulseBoard.newIssue', { name: fresh[0].name }))
    }
  }, [data, openIssues, t])

  const totals = data?.totals ?? {}
  const series = data?.series ?? []
  const people = data?.people ?? []
  const resolvedIssues = (data?.issues ?? []).filter((issue) => issue.status === 'resolved')
  const verdict = pulseVerdict(data)
  const peak = Math.max(1, ...series.map((point) => point.ok + point.issues))
  const answersInWindow = series.reduce((sum, point) => sum + point.ok + point.issues, 0)

  const resolve = async (pulseId, note) => {
    await onResolve(eventSlug, pulseId, note)
    await reload()
  }

  return (
    <section className="admin-event-security security-pulse" aria-labelledby="security-pulse-title">
      <header className="admin-event-security__head">
        <div className="admin-event-security__head-copy">
          <h3 id="security-pulse-title">{t('admin.pulseBoard.title')}</h3>
          <p className="admin-event-security__lead">
            {t('admin.pulseBoard.lead', { minutes: data?.intervalMinutes ?? 40 })}
          </p>
        </div>
        <div className="admin-command-center__live" role="status">
          {stale ? (
            <Pill tone="warning">
              {t('admin.pulseBoard.stale', { time: timeFormatter.format(new Date(loadedAt)) })}
            </Pill>
          ) : loadedAt ? (
            <Pill tone={connected ? 'success' : 'neutral'}>
              {t(connected ? 'admin.pulseBoard.live' : 'admin.pulseBoard.polling', {
                time: timeFormatter.format(new Date(loadedAt)),
              })}
            </Pill>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="btn--small"
            disabled={loading}
            onClick={() => void reload()}
          >
            <RefreshCw size={14} aria-hidden />
            {t('admin.pulseBoard.refresh')}
          </Button>
        </div>
      </header>

      <p className="visually-hidden" role="status" aria-live="assertive">
        {announcement}
      </p>

      {error && (
        <AdminApiConnectionNotice
          error={
            error?.body?.code === 'pulse_unavailable'
              ? { status: error.status, message: t('admin.pulseBoard.unavailable') }
              : error
          }
          retrying={loading}
          onRetry={() => void reload()}
        />
      )}

      {loading && !data ? (
        <p className="admin-event-security__empty">{t('admin.pulseBoard.loading')}</p>
      ) : data ? (
        <>
          <div className="security-pulse__verdict" data-tone={verdict.tone}>
            <span className="security-pulse__verdict-icon" aria-hidden>
              {verdict.tone === 'ok' ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
            </span>
            <div>
              <p className="security-pulse__verdict-title">
                {t(`admin.pulseBoard.verdict.${verdict.tone}`)}
              </p>
              {verdict.reasons.length ? (
                <ul className="security-pulse__verdict-reasons">
                  {verdict.reasons.map((reason) => (
                    <li key={reason.key} data-tone={reason.tone}>
                      {t(`admin.pulseBoard.reason.${reason.key}`, { count: reason.count })}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="security-pulse__verdict-sub">
                  {verdict.tone === 'ok'
                    ? t('admin.pulseBoard.verdictOkSub', { count: totals.activePeople ?? 0 })
                    : t('admin.pulseBoard.verdictEmptySub')}
                </p>
              )}
            </div>
          </div>

          <div className="security-pulse__issues">
            <div className="security-pulse__issues-head">
              <h4>{t('admin.pulseBoard.openIssuesTitle')}</h4>
              {Number.isFinite(totals.oldestOpenMinutes) ||
              Number.isFinite(totals.resolveMedianMinutes) ? (
                <p>
                  {[
                    Number.isFinite(totals.oldestOpenMinutes)
                      ? t('admin.pulseBoard.oldestOpen', { minutes: totals.oldestOpenMinutes })
                      : null,
                    Number.isFinite(totals.resolveMedianMinutes)
                      ? t('admin.pulseBoard.resolveMedian', {
                          minutes: totals.resolveMedianMinutes,
                          count: totals.resolvedInWindow,
                        })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ) : null}
            </div>
            {openIssues.length ? (
              <ul>
                {openIssues.map((issue) => (
                  <OpenIssue
                    key={issue.id}
                    issue={issue}
                    now={serverNow}
                    timeFormatter={timeFormatter}
                    onResolve={resolve}
                    t={t}
                  />
                ))}
              </ul>
            ) : (
              <p className="admin-event-security__empty">{t('admin.pulseBoard.noIssues')}</p>
            )}
          </div>

          <PulseRequestPanel
            eventSlug={eventSlug}
            lastRequest={data.lastRequest ?? null}
            now={serverNow}
            timeFormatter={timeFormatter}
            onRequest={onRequest}
            onDone={reload}
            t={t}
          />

          <PulseAreas areas={data.areas ?? []} timeFormatter={timeFormatter} t={t} />

          <div
            className="admin-command-center__kpis security-pulse__kpis"
            role="group"
            aria-label={t('admin.pulseBoard.kpisLabel')}
          >
            <AnalyticsStatTile
              label={t('admin.pulseBoard.okRate')}
              value={Number.isFinite(totals.okRateLastHour) ? `${totals.okRateLastHour} %` : '—'}
              hint={
                totals.answersLastHour
                  ? t('admin.pulseBoard.okRateHint', {
                      ok: totals.okLastHour,
                      total: totals.answersLastHour,
                    })
                  : t('admin.pulseBoard.okRateEmpty')
              }
              tone={totals.issuesLastHour > 0 ? 'gold' : 'default'}
              icon={CheckCircle2}
            />
            <AnalyticsStatTile
              label={t('admin.pulseBoard.openIssues')}
              value={totals.openIssues ?? 0}
              hint={t('admin.pulseBoard.openIssuesHint')}
              tone={totals.openIssues > 0 ? 'alert' : 'default'}
              icon={AlertTriangle}
            />
            <AnalyticsStatTile
              label={t('admin.pulseBoard.late')}
              value={totals.latePeople ?? 0}
              hint={t('admin.pulseBoard.lateHint', {
                active: totals.activePeople ?? 0,
                minutes: (data.intervalMinutes ?? 40) + (data.graceMinutes ?? 10),
              })}
              tone={totals.latePeople > 0 ? 'gold' : 'default'}
              icon={Clock3}
            />
            <AnalyticsStatTile
              label={t('admin.pulseBoard.pendingOfflineTitle')}
              value={totals.pendingOffline ?? 0}
              hint={t('admin.pulseBoard.pendingOfflineHint')}
              tone={totals.pendingOffline > 0 ? 'gold' : 'default'}
              icon={WifiOff}
            />
          </div>

          <figure className="admin-command-center__rate security-pulse__chart">
            <figcaption>
              <span>
                {t('admin.pulseBoard.chartTitle', {
                  minutes: data.bucketMinutes ?? 20,
                  hours: data.windowHours ?? 8,
                })}
              </span>
              <span className="security-pulse__legend" aria-hidden>
                <i data-kind="ok" />
                {t('admin.pulseBoard.legendOk')}
                <i data-kind="issue" />
                {t('admin.pulseBoard.legendIssue')}
              </span>
            </figcaption>
            <div className="security-pulse__bars" aria-hidden>
              {series.map((point) => (
                <span
                  key={point.start}
                  title={`${timeFormatter.format(new Date(point.start))} · ${point.ok} OK · ${point.issues} ${t(
                    'admin.pulseBoard.legendIssue',
                  )}`}
                  data-empty={point.ok + point.issues === 0 || undefined}
                >
                  <b style={{ '--part': point.issues / peak }} data-kind="issue" />
                  <b style={{ '--part': point.ok / peak }} data-kind="ok" />
                </span>
              ))}
            </div>
            {series.length ? (
              <div className="admin-command-center__axis" aria-hidden>
                <span>{timeFormatter.format(new Date(series[0].start))}</span>
                <span>
                  {timeFormatter.format(new Date(series[Math.floor(series.length / 2)].start))}
                </span>
                <span>{t('admin.pulseBoard.now')}</span>
              </div>
            ) : null}
            <p className="visually-hidden">
              {t('admin.pulseBoard.chartSummary', {
                total: answersInWindow,
                issues: series.reduce((sum, point) => sum + point.issues, 0),
                hours: data.windowHours ?? 8,
              })}
            </p>
          </figure>

          <div className="admin-command-center__stations security-pulse__people">
            <h4>{t('admin.pulseBoard.peopleTitle')}</h4>
            {people.length ? (
              <div className="security-pulse__table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('admin.pulseBoard.person')}</th>
                      <th scope="col">{t('admin.pulseBoard.gate')}</th>
                      <th scope="col">{t('admin.pulseBoard.lastAnswer')}</th>
                      <th scope="col">{t('admin.pulseBoard.pendingColumn')}</th>
                      <th scope="col">{t('admin.pulseBoard.errorsColumn')}</th>
                      <th scope="col">{t('admin.pulseBoard.answers')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {people.map((person) => {
                      const minutes = minutesSince(person.lastAnsweredAt, serverNow)
                      return (
                        <tr key={person.accountId} data-state={person.state}>
                          <th scope="row">
                            {person.name}
                            {person.role ? <small>{person.role}</small> : null}
                          </th>
                          <td>{person.gate || '—'}</td>
                          <td>
                            <Pill tone={STATE_TONE[person.state]}>
                              {t(`admin.pulseBoard.state.${person.state}`, {
                                time: timeFormatter.format(new Date(person.lastAnsweredAt)),
                                count: minutes ?? 0,
                              })}
                            </Pill>
                          </td>
                          <td>
                            {person.pendingOffline ?? '—'}
                            {person.online === false
                              ? ` · ${t('admin.pulseBoard.offlineShort')}`
                              : ''}
                          </td>
                          <td data-warn={person.errorsLastHour > 0 || undefined}>
                            {person.errorsLastHour ?? 0}
                          </td>
                          <td>
                            {person.answers}
                            {person.issues
                              ? ` · ${t('admin.pulseBoard.issuesCount', { count: person.issues })}`
                              : ''}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="admin-event-security__empty">{t('admin.pulseBoard.peopleEmpty')}</p>
            )}
            <p className="admin-command-center__note">{t('admin.pulseBoard.peopleNote')}</p>
          </div>

          {resolvedIssues.length ? (
            <details className="security-pulse__resolved">
              <summary>
                {t('admin.pulseBoard.resolvedTitle', { count: resolvedIssues.length })}
              </summary>
              <ul>
                {resolvedIssues.map((issue) => (
                  <li key={issue.id}>
                    <strong>{issue.name}</strong>
                    <span>
                      {timeFormatter.format(new Date(issue.answeredAt))} · {issue.note}
                    </span>
                    <em>
                      {t('admin.pulseBoard.resolvedBy', {
                        name: issue.resolvedBy ?? '—',
                        time: issue.resolvedAt
                          ? timeFormatter.format(new Date(issue.resolvedAt))
                          : '—',
                      })}
                      {issue.resolutionNote ? ` · ${issue.resolutionNote}` : ''}
                    </em>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
