import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, FileDown } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/**
 * Control compacto para descargar la plantilla PDF actualizada del padrón de
 * afiliados.
 *
 * Sin filtros activos descarga directamente el padrón completo en un toque.
 * Con filtros activos ofrece elegir entre todo el padrón o solo el recorte
 * filtrado, sin agregar otro botón permanente a la barra.
 */
export default function MembershipsPdfExportControl({
  busy = false,
  disabled = false,
  hasActiveFilters = false,
  filteredCount = 0,
  onExportAll,
  onExportFiltered,
  onExportExcel,
}) {
  const { t } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const containerRef = useRef(null)
  const triggerRef = useRef(null)
  const menuId = useId()

  useEffect(() => {
    if (!menuOpen) return undefined
    function handlePointerDown(event) {
      if (!containerRef.current?.contains(event.target)) {
        setMenuOpen(false)
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setMenuOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen])

  useEffect(() => {
    if (!hasActiveFilters && menuOpen) {
      setMenuOpen(false)
    }
  }, [hasActiveFilters, menuOpen])

  const label = busy
    ? t('admin.sections.memberships.exportPdf.downloading')
    : t('admin.sections.memberships.exportPdf.action')

  if (!hasActiveFilters) {
    return (
      <Button
        type="button"
        variant="ghost"
        className="btn--small"
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        onClick={() => onExportAll?.()}
      >
        <FileDown size={15} aria-hidden />
        <span>{label}</span>
      </Button>
    )
  }

  return (
    <div ref={containerRef} className="admin-pdf-export-menu">
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        className="btn--small"
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-controls={menuOpen ? menuId : undefined}
        onClick={() => setMenuOpen((open) => !open)}
      >
        <FileDown size={15} aria-hidden />
        <span>{label}</span>
        <ChevronDown
          size={14}
          aria-hidden
          className={`admin-pdf-export-menu__caret${menuOpen ? ' is-open' : ''}`}
        />
      </Button>

      {menuOpen ? (
        <div
          id={menuId}
          role="menu"
          className="admin-pdf-export-menu__popover"
          aria-label={t('admin.sections.memberships.exportPdf.menuAria')}
        >
          <button
            type="button"
            role="menuitem"
            className="admin-pdf-export-menu__item"
            onClick={() => {
              setMenuOpen(false)
              onExportAll?.()
            }}
          >
            <span className="admin-pdf-export-menu__item-title">
              {t('admin.sections.memberships.exportPdf.optionAll')}
            </span>
            <span className="admin-pdf-export-menu__item-hint">
              {t('admin.sections.memberships.exportPdf.optionAllHint')}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            className="admin-pdf-export-menu__item"
            disabled={filteredCount === 0}
            onClick={() => {
              setMenuOpen(false)
              onExportFiltered?.()
            }}
          >
            <span className="admin-pdf-export-menu__item-title">
              {t('admin.sections.memberships.exportPdf.optionFiltered', { count: filteredCount })}
            </span>
            <span className="admin-pdf-export-menu__item-hint">
              {t('admin.sections.memberships.exportPdf.optionFilteredHint')}
            </span>
          </button>

          {onExportExcel ? (
            <button
              type="button"
              role="menuitem"
              className="admin-pdf-export-menu__item"
              disabled={filteredCount === 0}
              onClick={() => {
                setMenuOpen(false)
                onExportExcel?.()
              }}
            >
              <span className="admin-pdf-export-menu__item-title">
                {t('admin.exportsCenter.formats.xlsx')}
              </span>
              <span className="admin-pdf-export-menu__item-hint">
                {t('admin.sections.memberships.exportPdf.optionFilteredHint')}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
