import { ArrowRight } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/**
 * DashboardFederationFunnel — PLU ARG
 *
 * Embudo editorial de 4 etapas sobre toda la base de la federación:
 * Atletas registrados → Legajo DNI completo → Afiliados vigentes → Inscriptos confirmados.
 * Cada etapa muestra cifra exacta, tasa respecto a la base total y paso a paso,
 * y navega a la sección correspondiente.
 */
export default function DashboardFederationFunnel({ funnel, onNavigate }) {
  const { locale, t } = useI18n()
  if (!funnel) return null

  const stages = [
    {
      id: 'registered',
      label: t('admin.dashboard.funnel.registered'),
      value: funnel.registeredAthletes,
      section: 'athletes',
      tone: 'celeste',
    },
    {
      id: 'documents',
      label: t('admin.dashboard.funnel.documents'),
      value: funnel.documentsComplete,
      section: 'athletes',
      tone: 'default',
    },
    {
      id: 'members',
      label: t('admin.dashboard.funnel.members'),
      value: funnel.currentMembers,
      section: 'memberships',
      tone: 'gold',
    },
    {
      id: 'competitors',
      label: t('admin.dashboard.funnel.competitors'),
      value: funnel.confirmedCompetitors,
      section: 'registrations',
      tone: 'success',
    },
  ].filter((stage) => typeof stage.value === 'number')

  if (stages.length === 0) return null

  const maxBase = Math.max(stages[0].value, ...stages.map((s) => s.value), 1)
  const formatNumber = (value) =>
    new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR').format(value)

  return (
    <section className="admin-ops__funnel" aria-labelledby="admin-ops-funnel-title">
      <header className="admin-ops__section-head">
        <div className="admin-ops__chart-copy">
          <p className="admin-ops__eyebrow">{t('admin.dashboard.funnel.eyebrow')}</p>
          <h3 id="admin-ops-funnel-title">{t('admin.dashboard.funnel.title')}</h3>
        </div>
      </header>

      <ol className="admin-ops__funnel-list">
        {stages.map((stage, index) => {
          const basePct = maxBase > 0 ? Math.min(100, Math.round((stage.value / maxBase) * 100)) : 0
          const prev = index > 0 ? stages[index - 1].value : null
          const stepPct =
            prev != null && prev > 0 ? Math.min(100, Math.round((stage.value / prev) * 100)) : null
          const gapCount = prev != null && prev > stage.value ? prev - stage.value : 0

          return (
            <li key={stage.id} className={`admin-ops__funnel-item admin-ops__funnel-item--${stage.tone}`}>
              <button
                type="button"
                className="admin-ops__funnel-trigger"
                onClick={() => onNavigate?.(stage.section)}
              >
                <span className="admin-ops__funnel-top">
                  <span className="admin-ops__funnel-step">
                    <span className="admin-ops__funnel-index" aria-hidden>
                      0{index + 1}
                    </span>
                    <span className="admin-ops__funnel-label">{stage.label}</span>
                  </span>
                  <span className="admin-ops__funnel-figures">
                    <strong className="admin-ops__funnel-value">{formatNumber(stage.value)}</strong>
                    <span className="admin-ops__funnel-pct">
                      {stepPct !== null
                        ? `${stepPct}%${gapCount > 0 ? ` (−${formatNumber(gapCount)})` : ''}`
                        : '100%'}
                    </span>
                    <ArrowRight size={13} className="admin-ops__funnel-arrow" aria-hidden />
                  </span>
                </span>
                <span className="admin-ops__funnel-track" aria-hidden>
                  <span
                    className="admin-ops__funnel-bar"
                    style={{ '--funnel-fill': `${Math.max(basePct, stage.value > 0 ? 3 : 0)}%` }}
                  />
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
