import { useI18n } from '../../i18n/I18nProvider.jsx'
import { motion } from 'motion/react'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import '../../styles/pages/admin-people.css'

/**
 * Cascarón de navegación para el ítem de menú único "Personas": una fila de
 * pestañas (Atletas / Afiliaciones / Inscripciones según permisos) sobre el
 * panel activo. Cada pestaña sigue montando su sección especializada tal
 * cual (columnas, filtros, vistas guardadas y acciones propias) -- lo único
 * que cambia respecto de antes es el punto de entrada del menú.
 */
export default function PeopleSection({
  activeTab,
  onTabChange,
  tabs = [],
  // La vista la elige el submenú de la barra lateral: en lugar de pestañas,
  // el nombre de la vista como título de la página.
  navDriven = false,
  children,
}) {
  const { t } = useI18n()
  // Mismo criterio que SegmentedSwitch: sin movimiento, el indicador salta de
  // pestaña en pestaña en vez de deslizarse.
  const { reducedMotion } = useMotionConfig()

  if (tabs.length <= 1) return children

  if (navDriven) {
    const activeLabel = tabs.find((tab) => tab.id === activeTab)?.label ?? t('admin.nav.people')
    return (
      <div className="admin-people-section admin-people-section--nav">
        <div className="admin-people-section__bar">
          <h1 className="admin-people-section__title">{activeLabel}</h1>
          <div id="admin-people-section-actions" className="admin-people-section__actions" />
        </div>
        {children}
      </div>
    )
  }

  return (
    <div className="admin-people-section">
      <div className="admin-people-section__bar">
        <div
          className="admin-people-section__tabs"
          role="tablist"
          aria-label={t('admin.nav.people')}
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`admin-people-section__tab${isActive ? ' is-active' : ''}`}
                onClick={() => onTabChange(tab.id)}
              >
                {isActive && (
                  <motion.div
                    layoutId={reducedMotion ? undefined : 'people-tab-indicator'}
                    className="admin-people-section__tab-indicator"
                    initial={false}
                    transition={
                      reducedMotion ? { duration: 0 } : { type: 'spring', bounce: 0.15, duration: 0.4 }
                    }
                  />
                )}
                <span className="admin-people-section__tab-label">{tab.label}</span>
              </button>
            )
          })}
        </div>
        {/* Lugar de las acciones que acompañan a las pestañas (p. ej. el aviso de
          pagos sin derechos activados): las secciones hijas se montan acá por
          portal sin tener que subir su estado. */}
        <div id="admin-people-section-actions" className="admin-people-section__actions" />
      </div>
      {children}
    </div>
  )
}
