import { ArrowRight, ScanLine, ShieldAlert, ShieldCheck, Ticket } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/**
 * Diagrama operativo del circuito de seguridad del evento:
 * Entradas/Accesos → Puestos y zonas → Control de puerta → Escaneos y alertas.
 *
 * Cada etapa muestra el estado vivo real y permite saltar directo al capítulo
 * correspondiente sin perder contexto.
 */
export default function AdminEventSecurityDiagram({
  metrics,
  canViewDoor = false,
  canViewSales = false,
  locale = 'es',
  onOpenChapter,
}) {
  const { t } = useI18n()
  const fmt = (value) => new Intl.NumberFormat(locale).format(value ?? 0)

  const sales = metrics?.sales ?? null
  const team = metrics?.team ?? null
  const door = metrics?.door ?? null
  const rejections = metrics?.rejections ?? null

  const nodes = []

  if (canViewSales) {
    const sold = sales?.sold ?? 0
    const limit = sales?.eventLimit
    const pending = sales?.pending ?? 0
    nodes.push({
      id: 'access',
      step: '01',
      icon: Ticket,
      title: t('admin.eventWatch.diagram.accessTitle'),
      value: limit != null ? `${fmt(sold)} / ${fmt(limit)}` : fmt(sold),
      meta:
        pending > 0
          ? t('admin.eventWatch.diagram.accessPending', { count: fmt(pending) })
          : t('admin.eventWatch.diagram.accessMeta'),
      tone: pending > 0 ? 'warn' : sold > 0 ? 'ok' : 'idle',
      chapter: null,
    })
  }

  if (canViewDoor) {
    const active = team?.active ?? 0
    const total = team?.total ?? 0
    const quiet = team?.quiet ?? 0
    nodes.push({
      id: 'stations',
      step: String(nodes.length + 1).padStart(2, '0'),
      icon: ShieldCheck,
      title: t('admin.eventWatch.diagram.stationsTitle'),
      value: total > 0 ? `${fmt(active)} / ${fmt(total)}` : fmt(active),
      meta:
        total === 0
          ? t('admin.eventWatch.diagram.stationsNone')
          : quiet > 0
            ? t('admin.eventWatch.diagram.stationsQuiet', { count: fmt(quiet) })
            : t('admin.eventWatch.diagram.stationsOk'),
      tone: total === 0 || quiet > 0 ? 'warn' : active > 0 ? 'ok' : 'idle',
      chapter: total === 0 ? 'prepare' : 'team',
      actionLabel:
        total === 0
          ? t('admin.eventWatch.diagram.actionPrepare')
          : t('admin.eventWatch.diagram.actionTeam'),
    })

    const inToday = door?.inToday ?? 0
    const spectators = door?.spectators ?? 0
    const competitors = door?.competitors ?? 0
    nodes.push({
      id: 'gate',
      step: String(nodes.length + 1).padStart(2, '0'),
      icon: ScanLine,
      title: t('admin.eventWatch.diagram.gateTitle'),
      value: t('admin.eventWatch.diagram.gateValue', { count: fmt(inToday) }),
      meta: t('admin.eventWatch.diagram.gateMeta', {
        spectators: fmt(spectators),
        competitors: fmt(competitors),
      }),
      tone: inToday > 0 ? 'ok' : 'idle',
      chapter: 'live',
      actionLabel: t('admin.eventWatch.diagram.actionLive'),
    })

    const rejected = rejections?.rejected ?? 0
    const totalScans = rejections?.total ?? 0
    const rejectRate = totalScans > 0 ? Math.round((rejected / totalScans) * 100) : 0
    nodes.push({
      id: 'scans',
      step: String(nodes.length + 1).padStart(2, '0'),
      icon: ShieldAlert,
      title: t('admin.eventWatch.diagram.scansTitle'),
      value: t('admin.eventWatch.diagram.scansValue', { count: fmt(rejected) }),
      meta:
        totalScans === 0
          ? t('admin.eventWatch.diagram.scansEmpty')
          : t('admin.eventWatch.diagram.scansMeta', {
              total: fmt(totalScans),
              percent: rejectRate,
            }),
      tone: rejected === 0 ? 'ok' : rejectRate >= 15 ? 'danger' : 'warn',
      chapter: 'scans',
      actionLabel: t('admin.eventWatch.diagram.actionScans'),
    })
  }

  if (nodes.length === 0) return null

  return (
    <section
      className="admin-security-diagram"
      aria-labelledby="admin-security-diagram-title"
    >
      <header className="admin-security-diagram__head">
        <div>
          <span className="admin-security-diagram__eyebrow">
            {t('admin.eventWatch.diagram.eyebrow')}
          </span>
          <h4 id="admin-security-diagram-title">{t('admin.eventWatch.diagram.title')}</h4>
        </div>
        <p>{t('admin.eventWatch.diagram.lead')}</p>
      </header>

      <ol className="admin-security-diagram__flow">
        {nodes.map((node, index) => {
          const Icon = node.icon
          const interactive = Boolean(node.chapter && onOpenChapter)
          const Body = (
            <>
              <div className="admin-security-diagram__node-top">
                <span className="admin-security-diagram__step">{node.step}</span>
                <span className="admin-security-diagram__icon" aria-hidden="true">
                  <Icon size={14} />
                </span>
                <span className="admin-security-diagram__dot" aria-hidden="true" />
              </div>
              <span className="admin-security-diagram__label">{node.title}</span>
              <strong className="admin-security-diagram__value">{node.value}</strong>
              <span className="admin-security-diagram__meta">{node.meta}</span>
              {interactive && node.actionLabel ? (
                <span className="admin-security-diagram__cta">
                  {node.actionLabel}
                  <ArrowRight size={11} aria-hidden="true" />
                </span>
              ) : null}
            </>
          )

          return (
            <li
              key={node.id}
              className={`admin-security-diagram__item admin-security-diagram__item--${node.tone}`}
            >
              {interactive ? (
                <button
                  type="button"
                  className="admin-security-diagram__node admin-security-diagram__node--interactive"
                  onClick={() => onOpenChapter(node.chapter)}
                >
                  {Body}
                </button>
              ) : (
                <div className="admin-security-diagram__node">{Body}</div>
              )}
              {index < nodes.length - 1 ? (
                <span className="admin-security-diagram__connector" aria-hidden="true">
                  <ArrowRight size={14} />
                </span>
              ) : null}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
