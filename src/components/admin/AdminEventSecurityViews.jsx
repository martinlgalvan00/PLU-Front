import { useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import DetailTabs from './DetailTabs.jsx'

const VIEW_ORDER = ['prepare', 'live', 'documents']

/**
 * Durante el evento lo que se mira es el operativo; antes y después, la
 * preparación. Sin fecha confiable, Preparar.
 */
function initialView(available, startsAt, endsAt, now = Date.now()) {
  const start = Date.parse(startsAt ?? '')
  const end = Date.parse(endsAt ?? '') || start + 86_400_000
  const live = Number.isFinite(start) && now >= start && now <= end
  if (live && available.includes('live')) return 'live'
  return available[0]
}

/**
 * "Zonas y seguridad" en tres momentos: preparar el operativo, seguirlo en
 * vivo y emitir los papeles. Antes eran nueve bloques en una sola página de
 * ~3300px. Una vista sin contenido (por permisos) no se ofrece; con una sola
 * vista no hay selector.
 *
 * @param {{ views: Partial<Record<'prepare'|'live'|'documents', import('react').ReactNode>>,
 *   eventStartsAt?: string, eventEndsAt?: string }} props
 */
export default function AdminEventSecurityViews({ views, eventStartsAt, eventEndsAt }) {
  const { t } = useI18n()
  const available = VIEW_ORDER.filter((id) => views[id])
  const [active, setActive] = useState(() => initialView(available, eventStartsAt, eventEndsAt))
  const current = available.includes(active) ? active : available[0]

  if (!current) return null

  const tabs = available.map((id) => ({ id, label: t(`admin.eventConsole.securityViews.${id}`) }))

  return (
    <div className="admin-event-security-views">
      {tabs.length > 1 ? (
        <DetailTabs
          tabs={tabs}
          activeTab={current}
          onChange={setActive}
          variant="editorial"
          ariaLabel={t('admin.eventConsole.securityViews.label')}
        />
      ) : null}
      <div
        className="admin-event-workspace__security-stack"
        role={tabs.length > 1 ? 'tabpanel' : undefined}
        aria-label={tabs.length > 1 ? t(`admin.eventConsole.securityViews.${current}`) : undefined}
        data-view={current}
      >
        {views[current]}
      </div>
    </div>
  )
}
