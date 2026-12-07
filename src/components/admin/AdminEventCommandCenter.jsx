import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, AlertTriangle, RefreshCw, Repeat, WifiOff } from 'lucide-react'
import AdminApiConnectionNotice from './AdminApiConnectionNotice.jsx'
import AnalyticsStatTile from './AnalyticsStatTile.jsx'
import Button from '../ui/Button.jsx'
import Pill from '../ui/Pill.jsx'
import { useBroadcastTopic } from '../../hooks/useBroadcastTopic.js'
import AnimatedNumber from '../../motion/AnimatedNumber.tsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { getEventCommandCenter } from '../../services/ticketApi.js'
import '../../styles/pages/admin-event-security.css'

// Con Realtime conectado el aviso de cada ingreso relee (agrupado); el sondeo
// queda de respaldo. Sin Realtime, el sondeo es lo único que actualiza.
const POLL_LIVE_MS = 30_000
const POLL_FALLBACK_MS = 15_000
// Más viejo que esto, el tablero se marca "desactualizado" aunque se vea.
const STALE_AFTER_MS = 45_000
const STATION_ACTIVE_MS = 5 * 60_000
const STATION_IDLE_MS = 30 * 60_000

function percent(part, total) {
  return total > 0 ? Math.round((part / total) * 100) : 0
}

/** Estado del puesto según su último escaneo. No afirma "conectado": no se sabe. */
function stationState(lastScanAt, serverNow) {
  const age = serverNow - Date.parse(lastScanAt)
  if (!Number.isFinite(age)) return 'silent'
  if (age <= STATION_ACTIVE_MS) return 'active'
  if (age <= STATION_IDLE_MS) return 'idle'
  return 'silent'
}

const STATION_TONE = { active: 'success', idle: 'warning', silent: 'neutral' }

/** Cuántos de los esperados ya pasaron: número grande, barra y la cuenta al lado. */
function OccupancyMeter({ label, value, total, hint, tone, locale }) {
  const ratio = total > 0 ? Math.min(1, value / total) : 0
  return (
    <article className={`admin-command-center__meter admin-command-center__meter--${tone}`}>
      <p className="admin-command-center__meter-label">{label}</p>
      <p className="admin-command-center__meter-value">
        <AnimatedNumber value={value} locale={locale === 'en' ? 'en-US' : 'es-AR'} />
      </p>
      <div className="admin-command-center__meter-track" aria-hidden>
        <span style={{ '--fill': ratio }} />
      </div>
      <p className="admin-command-center__meter-hint">{hint}</p>
    </article>
  )
}

/**
 * Command Center del operativo: personas acreditadas (no intentos), ritmo por
 * minuto, puertas, rechazos y puestos. Lectura sola; nunca acredita.
 */
export default function AdminEventCommandCenter({ eventSlug, onLoad = getEventCommandCenter }) {
  const { t, locale } = useI18n()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadedAt, setLoadedAt] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const inflightRef = useRef(false)
  const skewRef = useRef(0)

  const load = useCallback(async () => {
    if (inflightRef.current || document.visibilityState === 'hidden') return
    inflightRef.current = true
    try {
      const next = await onLoad(eventSlug)
      const serverNow = Date.parse(next?.serverNow)
      skewRef.current = Number.isFinite(serverNow) ? serverNow - Date.now() : 0
      setData(next)
      setError(null)
      setLoadedAt(Date.now())
    } catch (loadError) {
      // Se conserva la última foto: el aviso de desactualizado lo deja claro.
      setError(loadError)
    } finally {
      inflightRef.current = false
      setLoading(false)
    }
  }, [eventSlug, onLoad])

  const { connected } = useBroadcastTopic(
    eventSlug ? `event-checkin:${eventSlug}` : null,
    ['checkin-changed', 'tickets-changed', 'registrations-changed'],
    load,
    { debounceMs: 800, maxWaitMs: 3000 },
  )

  useEffect(() => {
    void load()
    const poll = setInterval(() => void load(), connected ? POLL_LIVE_MS : POLL_FALLBACK_MS)
    return () => clearInterval(poll)
  }, [connected, load])

  // Reloj de la pantalla para "hace X s" y el aviso de desactualizado.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 5_000)
    return () => clearInterval(tick)
  }, [])

  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  const serverNow = now + skewRef.current
  const stale = Boolean(loadedAt) && now - loadedAt > STALE_AFTER_MS
  const people = data?.people ?? {}
  const attempts = data?.attempts ?? {}
  const series = data?.rate?.series ?? []
  const lastMinute = series.length ? series[series.length - 1].count : 0
  const lastTen = series.slice(-10)
  const perMinute = lastTen.length
    ? Math.round((lastTen.reduce((sum, point) => sum + point.count, 0) / lastTen.length) * 10) / 10
    : 0
  const peak = Math.max(1, ...series.map((point) => point.count))
  const peakIndex = series.findIndex((point) => point.count === peak && peak > 1)
  const gateTotal = (data?.byGate ?? []).reduce((sum, gate) => sum + gate.count, 0)
  const conflicts = attempts.rejectedOffline ?? 0
  const paperRows = (attempts.paperAdmitted ?? 0) + (attempts.paperRejected ?? 0)

  return (
    <section
      className="admin-event-security admin-command-center"
      aria-labelledby="admin-command-center-title"
    >
      <header className="admin-event-security__head">
        <div className="admin-event-security__head-copy">
          <h3 id="admin-command-center-title">{t('admin.eventEditor.security.commandCenter.title')}</h3>
          <p className="admin-event-security__lead">
            {t('admin.eventEditor.security.commandCenter.lead')}
          </p>
        </div>
        <div className="admin-command-center__live" role="status">
          {stale ? (
            <Pill tone="warning">
              {t('admin.eventEditor.security.commandCenter.stale', {
                time: timeFormatter.format(new Date(loadedAt)),
              })}
            </Pill>
          ) : loadedAt ? (
            <Pill tone={connected ? 'success' : 'neutral'}>
              {t(
                connected
                  ? 'admin.eventEditor.security.commandCenter.live'
                  : 'admin.eventEditor.security.commandCenter.polling',
                { time: timeFormatter.format(new Date(loadedAt)) },
              )}
            </Pill>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="btn--small"
            disabled={loading}
            onClick={() => void load()}
          >
            <RefreshCw size={14} aria-hidden />
            {t('admin.eventEditor.security.commandCenter.refresh')}
          </Button>
        </div>
      </header>

      {error && (
        <AdminApiConnectionNotice
          error={
            error?.body?.code === 'command_center_unavailable'
              ? { status: error.status, message: t('admin.eventEditor.security.commandCenter.unavailable') }
              : error
          }
          retrying={loading}
          onRetry={() => void load()}
        />
      )}

      {loading && !data ? (
        <p className="admin-event-security__empty">
          {t('admin.eventEditor.security.commandCenter.loading')}
        </p>
      ) : data ? (
        <>
          <div
            className="admin-command-center__occupancy"
            role="group"
            aria-label={t('admin.eventEditor.security.commandCenter.peopleTitle')}
          >
            <OccupancyMeter
              tone="spectators"
              locale={locale}
              label={t('admin.eventEditor.security.commandCenter.spectatorsToday')}
              value={people.spectatorsInToday ?? 0}
              total={people.ticketsIssued ?? 0}
              hint={t('admin.eventEditor.security.commandCenter.ofIssued', {
                total: people.ticketsIssued ?? 0,
                percent: percent(people.spectatorsInToday ?? 0, people.ticketsIssued ?? 0),
              })}
            />
            <OccupancyMeter
              tone="competitors"
              locale={locale}
              label={t('admin.eventEditor.security.commandCenter.competitorsToday')}
              value={people.competitorsInToday ?? 0}
              total={people.competitorsConfirmed ?? 0}
              hint={t('admin.eventEditor.security.commandCenter.ofConfirmed', {
                total: people.competitorsConfirmed ?? 0,
                percent: percent(people.competitorsInToday ?? 0, people.competitorsConfirmed ?? 0),
              })}
            />
          </div>

          <div
            className="admin-command-center__kpis"
            role="group"
            aria-label={t('admin.eventEditor.security.commandCenter.attemptsTitle')}
          >
            <AnalyticsStatTile
              label={t('admin.eventEditor.security.commandCenter.rate')}
              value={lastMinute}
              hint={t('admin.eventEditor.security.commandCenter.rateHint', { perMinute })}
              icon={Activity}
            />
            <AnalyticsStatTile
              label={t('admin.eventEditor.security.commandCenter.duplicates')}
              value={attempts.alreadyUsed ?? 0}
              hint={t('admin.eventEditor.security.commandCenter.rejectedHint', {
                invalid: attempts.invalid ?? 0,
                notEligible: attempts.notEligible ?? 0,
              })}
              tone={(attempts.alreadyUsed ?? 0) > 0 ? 'alert' : 'default'}
              icon={Repeat}
            />
            <AnalyticsStatTile
              label={t('admin.eventEditor.security.commandCenter.offline')}
              value={attempts.offline ?? 0}
              hint={t('admin.eventEditor.security.commandCenter.conflicts', { count: conflicts })}
              tone={conflicts > 0 ? 'alert' : 'default'}
              icon={conflicts > 0 ? AlertTriangle : WifiOff}
            />
          </div>

          <div className="admin-command-center__notes">
            <p className="admin-command-center__note">
              {t('admin.eventEditor.security.commandCenter.peopleNote', {
                spectators: people.spectatorsInTotal ?? 0,
                competitors: people.competitorsInTotal ?? 0,
              })}
            </p>
            {paperRows > 0 ? (
              <p className="admin-command-center__note">
                {t('admin.eventEditor.security.commandCenter.paperNote', {
                  admitted: attempts.paperAdmitted ?? 0,
                  rejected: attempts.paperRejected ?? 0,
                })}
              </p>
            ) : null}
          </div>

          <div className="admin-command-center__grid">
            <figure className="admin-command-center__rate">
              <figcaption>
                <span>
                  {t('admin.eventEditor.security.commandCenter.rateTitle', {
                    minutes: data.rate?.minutes ?? series.length,
                  })}
                </span>
                {peakIndex >= 0 ? (
                  <em>{t('admin.eventEditor.security.commandCenter.ratePeak', { count: peak })}</em>
                ) : null}
              </figcaption>
              <div className="admin-command-center__chart" aria-hidden>
                <div className="admin-command-center__bars">
                  {series.map((point, index) => (
                    <span
                      key={point.minute}
                      style={{ '--bar': point.count / peak }}
                      data-peak={index === peakIndex || undefined}
                      data-empty={point.count === 0 || undefined}
                      title={`${timeFormatter.format(new Date(point.minute))} · ${point.count}`}
                    />
                  ))}
                </div>
                {perMinute > 0 ? (
                  <i className="admin-command-center__avg" style={{ '--avg': Math.min(1, perMinute / peak) }}>
                    <b>{t('admin.eventEditor.security.commandCenter.rateAverage', { perMinute })}</b>
                  </i>
                ) : null}
              </div>
              {series.length ? (
                <div className="admin-command-center__axis" aria-hidden>
                  <span>{timeFormatter.format(new Date(series[0].minute))}</span>
                  <span>{timeFormatter.format(new Date(series[Math.floor(series.length / 2)].minute))}</span>
                  <span>{t('admin.eventEditor.security.commandCenter.rateNow')}</span>
                </div>
              ) : null}
              <p className="visually-hidden">
                {t('admin.eventEditor.security.commandCenter.rateSummary', {
                  lastMinute,
                  perMinute,
                  peak: series.length ? Math.max(...series.map((point) => point.count)) : 0,
                })}
              </p>
            </figure>

            <div className="admin-command-center__gates">
              <h4>{t('admin.eventEditor.security.commandCenter.gatesTitle')}</h4>
              {data.byGate?.length ? (
                <ul>
                  {data.byGate.map((gate) => (
                    <li key={gate.gate} style={{ '--share': percent(gate.count, gateTotal) / 100 }}>
                      <span>{gate.gate}</span>
                      <strong>{gate.count}</strong>
                      <i aria-hidden />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="admin-event-security__empty">
                  {t('admin.eventEditor.security.commandCenter.gatesEmpty')}
                </p>
              )}
            </div>
          </div>

          <div className="admin-command-center__stations">
            <h4>{t('admin.eventEditor.security.commandCenter.stationsTitle')}</h4>
            {data.stations?.length ? (
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('admin.eventEditor.security.commandCenter.station')}</th>
                    <th scope="col">{t('admin.eventEditor.security.commandCenter.gate')}</th>
                    <th scope="col">{t('admin.eventEditor.security.commandCenter.lastScan')}</th>
                    <th scope="col">{t('admin.eventEditor.security.commandCenter.last15')}</th>
                    <th scope="col">{t('admin.eventEditor.security.commandCenter.today')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.stations.map((station) => {
                    const state = stationState(station.lastScanAt, serverNow)
                    return (
                      <tr key={station.station}>
                        <th scope="row">{station.label || station.station}</th>
                        <td>{station.gate || '—'}</td>
                        <td>
                          <Pill tone={STATION_TONE[state]}>
                            {t(`admin.eventEditor.security.commandCenter.stationState.${state}`, {
                              time: timeFormatter.format(new Date(station.lastScanAt)),
                            })}
                          </Pill>
                        </td>
                        <td>{station.scansLast15}</td>
                        <td>
                          {station.admittedToday}
                          {station.offlineToday
                            ? ` · ${t('admin.eventEditor.security.commandCenter.offlineCount', {
                                count: station.offlineToday,
                              })}`
                            : ''}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              <p className="admin-event-security__empty">
                {t('admin.eventEditor.security.commandCenter.stationsEmpty')}
              </p>
            )}
            <p className="admin-command-center__note">
              {t('admin.eventEditor.security.commandCenter.stationsNote')}
            </p>
          </div>
        </>
      ) : null}
    </section>
  )
}
