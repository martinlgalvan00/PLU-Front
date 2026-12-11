import { useMemo } from 'react'
import { Activity, AlertTriangle, RefreshCw, Repeat, WifiOff } from 'lucide-react'
import AdminApiConnectionNotice from './AdminApiConnectionNotice.jsx'
import AnalyticsStatTile from './AnalyticsStatTile.jsx'
import Button from '../ui/Button.jsx'
import Pill from '../ui/Pill.jsx'
import { useEventCommandCenter } from '../../hooks/useEventCommandCenter.js'
import AnimatedNumber from '../../motion/AnimatedNumber.tsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { getEventCommandCenter } from '../../services/ticketApi.js'
import { minutesSince, summarizeDoorRate, summarizeRejections } from '../../services/commandCenterRate.js'
import { stationState } from '../../services/securityTeamLive.js'
import '../../styles/pages/admin-event-security.css'

function percent(part, total) {
  return total > 0 ? Math.round((part / total) * 100) : 0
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
  const { data, error, loading, loadedAt, connected, reload, serverNow, stale } =
    useEventCommandCenter(eventSlug, onLoad)

  // El reloj de la pantalla re-renderiza cada 5 s: el formateador se arma una vez.
  const timeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Argentina/Buenos_Aires',
      }),
    [locale],
  )
  const people = data?.people ?? {}
  const attempts = data?.attempts ?? {}
  const series = data?.rate?.series ?? []
  // El último punto de la serie es el minuto en curso, a medio llenar: el
  // "último minuto" y el promedio salen de los minutos completos.
  const { lastMinute, perMinute, current: currentMinute } = summarizeDoorRate(series)
  const peak = Math.max(1, ...series.map((point) => point.count))
  const peakIndex = series.findIndex((point) => point.count === peak && peak > 1)
  const gateTotal = (data?.byGate ?? []).reduce((sum, gate) => sum + gate.count, 0)
  const conflicts = attempts.rejectedOffline ?? 0
  const paperRows = (attempts.paperAdmitted ?? 0) + (attempts.paperRejected ?? 0)
  const rejections = summarizeRejections(attempts)
  // Último ingreso que llegó al servidor: si la puerta se traba, se nota acá
  // antes que en el gráfico.
  const lastEntryMinutes = data?.lastCheckInAt ? minutesSince(data.lastCheckInAt, serverNow) : null
  // Los que compiten HOY (20280128150000). Con la función anterior en la base
  // no llega: se compara contra todos los confirmados, como antes.
  const expectedToday = Number.isFinite(people.competitorsExpectedToday)
    ? people.competitorsExpectedToday
    : null
  const competitorsTotal = expectedToday ?? people.competitorsConfirmed ?? 0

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
            onClick={() => void reload()}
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
          onRetry={() => void reload()}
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
              total={competitorsTotal}
              hint={t(
                expectedToday === null
                  ? 'admin.eventEditor.security.commandCenter.ofConfirmed'
                  : 'admin.eventEditor.security.commandCenter.ofExpectedToday',
                {
                  total: competitorsTotal,
                  percent: percent(people.competitorsInToday ?? 0, competitorsTotal),
                },
              )}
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
              hint={t('admin.eventEditor.security.commandCenter.rateHint', {
                perMinute,
                current: currentMinute,
              })}
              icon={Activity}
            />
            <AnalyticsStatTile
              label={t('admin.eventEditor.security.commandCenter.duplicates')}
              value={attempts.alreadyUsed ?? 0}
              // `deniedByStaff` llega con 20280121100000; con la función
              // anterior en la base no se inventa un cero.
              hint={t(
                Number.isFinite(attempts.deniedByStaff)
                  ? 'admin.eventEditor.security.commandCenter.rejectedHintWithDenied'
                  : 'admin.eventEditor.security.commandCenter.rejectedHint',
                {
                  invalid: attempts.invalid ?? 0,
                  notEligible: attempts.notEligible ?? 0,
                  denied: attempts.deniedByStaff,
                },
              )}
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
            {lastEntryMinutes !== null ? (
              <p className="admin-command-center__note">
                {t(
                  lastEntryMinutes < 1
                    ? 'admin.eventEditor.security.commandCenter.lastEntryJustNow'
                    : 'admin.eventEditor.security.commandCenter.lastEntry',
                  {
                    time: timeFormatter.format(new Date(data.lastCheckInAt)),
                    minutes: lastEntryMinutes,
                  },
                )}
              </p>
            ) : null}
            {rejections.top ? (
              <p className="admin-command-center__note">
                {t('admin.eventEditor.security.commandCenter.rejectionNote', {
                  rejected: rejections.rejected,
                  attempts: rejections.attempts,
                  percent: rejections.percent,
                  top: t(`admin.eventEditor.security.commandCenter.rejectionTop.${rejections.top}`),
                })}
              </p>
            ) : null}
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
                        <td>
                          {/* `admittedLast15` llega con 20280128150000. */}
                          {Number.isFinite(station.admittedLast15)
                            ? t('admin.eventEditor.security.commandCenter.last15Value', {
                                admitted: station.admittedLast15,
                                scans: station.scansLast15,
                              })
                            : station.scansLast15}
                        </td>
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
