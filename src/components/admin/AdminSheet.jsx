import { useEffect, useId } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useAdminModal } from './useAdminModal.js'
import '../../styles/components/admin-sheet.css'

/**
 * AdminSheet — hoja lateral de las altas manuales del panel (afiliación,
 * inscripción, venta de entradas, staff).
 *
 * Una sola forma para los cuatro trámites: cabecera con el título, cuerpo que
 * scrollea y pie fijo con el resumen y la acción. En mobile ocupa la pantalla
 * entera y el pie queda siempre a la vista: antes la acción principal quedaba
 * debajo del pliegue y había que scrollear para cobrar.
 *
 * Foco, Escape, Tab atrapado y bloqueo de scroll vienen de `useAdminModal`.
 * Con `busy` no se cierra: un alta a medio guardar no se abandona por un
 * Escape o un toque en el velo.
 */
export default function AdminSheet({
  title,
  description = null,
  eyebrow = null,
  icon: Icon = null,
  busy = false,
  onClose,
  footer = null,
  initialFocusRef = null,
  className = '',
  children,
}) {
  const { t } = useI18n()
  const titleId = useId()
  const descriptionId = useId()
  const close = () => {
    if (!busy) onClose?.()
  }
  const panelRef = useAdminModal(close)

  // El primer dato que se pide, no el botón de cerrar (que es lo primero en el DOM).
  useEffect(() => {
    if (!initialFocusRef) return undefined
    const frame = window.requestAnimationFrame(() => initialFocusRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [initialFocusRef])

  return createPortal(
    <div className={`admin-sheet ${className}`.trim()}>
      <button
        type="button"
        className="admin-sheet__scrim"
        aria-hidden
        tabIndex={-1}
        onClick={close}
      />
      <section
        ref={panelRef}
        className="admin-sheet__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        aria-busy={busy || undefined}
      >
        <header className="admin-sheet__head">
          {Icon ? (
            <span className="admin-sheet__icon" aria-hidden>
              <Icon size={18} />
            </span>
          ) : null}
          <div className="admin-sheet__titles">
            {eyebrow ? <p className="admin-sheet__eyebrow">{eyebrow}</p> : null}
            <h2 id={titleId}>{title}</h2>
            {description ? (
              <p id={descriptionId} className="admin-sheet__lead">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="admin-sheet__close"
            onClick={close}
            disabled={busy}
            aria-label={t('common.close')}
          >
            <X size={18} aria-hidden />
          </button>
        </header>
        <div className="admin-sheet__body">{children}</div>
        {footer ? <footer className="admin-sheet__footer">{footer}</footer> : null}
      </section>
    </div>,
    document.body,
  )
}

/**
 * Un tramo del trámite: número de orden, título y una ayuda breve. No es una
 * tarjeta: un filete arriba y aire alcanzan para separar los tramos.
 */
export function AdminSheetSection({ step = null, title, hint = null, children, className = '' }) {
  const headingId = useId()
  return (
    <section className={`admin-sheet__section ${className}`.trim()} aria-labelledby={headingId}>
      <header className="admin-sheet__section-head">
        {step ? (
          <span className="admin-sheet__step" aria-hidden>
            {String(step).padStart(2, '0')}
          </span>
        ) : null}
        <div>
          <h3 id={headingId}>{title}</h3>
          {hint ? <p className="admin-sheet__section-hint">{hint}</p> : null}
        </div>
      </header>
      <div className="admin-sheet__section-body">{children}</div>
    </section>
  )
}
