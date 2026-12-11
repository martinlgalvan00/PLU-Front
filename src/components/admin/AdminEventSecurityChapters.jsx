import { useEffect, useId, useRef, useState } from 'react'
import { useActiveIndicator } from '../../motion/useActiveIndicator.ts'

/**
 * La pestaña Seguridad de un evento, partida en capítulos: cada uno responde a
 * un momento distinto (preparar el equipo, operar el día, contingencia en papel,
 * documentos, responsables). Antes eran hasta ocho bloques apilados en una
 * columna; ahora se ve uno por vez y la persona elige dónde está.
 *
 * Solo presenta: cada capítulo trae su contenido ya armado. Los que declaran
 * `keepAlive` quedan montados al salir (conservan formularios y lo cargado);
 * el resto se desmonta, así la consola en vivo no sigue consultando oculta.
 *
 * La pestaña activa se marca con el mismo indicador deslizante que los
 * capítulos del evento: viaja con `transform` de una pestaña a otra.
 *
 * `content` puede ser una función `({ openChapter }) => nodo`: así un capítulo
 * (Seguimiento) lleva a otro con un botón, y el foco queda en la pestaña nueva.
 */
export default function AdminEventSecurityChapters({ chapters, ariaLabel }) {
  const baseId = useId()
  const listRef = useRef(null)
  const movedRef = useRef(false)
  const [selected, setSelected] = useState(chapters[0]?.id ?? null)
  const [visited, setVisited] = useState(() => new Set([chapters[0]?.id]))

  // Si el capítulo elegido dejó de existir (cambió el permiso), vuelve al primero.
  const activeId = chapters.some((chapter) => chapter.id === selected)
    ? selected
    : (chapters[0]?.id ?? null)

  useActiveIndicator(listRef, activeId)

  // En pantallas angostas la tira scrollea: la pestaña elegida tiene que quedar a la vista.
  useEffect(() => {
    if (!movedRef.current) return
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [activeId])

  function select(id) {
    movedRef.current = true
    setSelected(id)
    setVisited((current) => (current.has(id) ? current : new Set(current).add(id)))
  }

  /** Desde el contenido de un capítulo: va a otro y deja el foco en su pestaña. */
  function openChapter(id) {
    const index = chapters.findIndex((chapter) => chapter.id === id)
    if (index < 0) return false
    select(id)
    listRef.current?.querySelectorAll('[role="tab"]')[index]?.focus()
    return true
  }

  function renderContent(chapter) {
    return typeof chapter.content === 'function' ? chapter.content({ openChapter }) : chapter.content
  }

  if (!chapters.length) return null
  // Con un solo capítulo no hay nada que elegir: va directo el contenido.
  if (chapters.length === 1) return <>{renderContent(chapters[0])}</>

  function onKeyDown(event) {
    const keys = { ArrowRight: 1, ArrowLeft: -1 }
    const home = event.key === 'Home'
    const end = event.key === 'End'
    if (!(event.key in keys) && !home && !end) return
    event.preventDefault()
    const index = chapters.findIndex((chapter) => chapter.id === activeId)
    const next = home
      ? 0
      : end
        ? chapters.length - 1
        : (index + keys[event.key] + chapters.length) % chapters.length
    select(chapters[next].id)
    listRef.current?.querySelectorAll('[role="tab"]')[next]?.focus()
  }

  return (
    <div className="admin-event-security-chapters">
      <div
        ref={listRef}
        className="admin-event-workspace__chapters admin-event-security-chapters__tabs"
        role="tablist"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
      >
        <span className="admin-event-workspace__chapters-indicator" aria-hidden />
        {chapters.map((chapter) => {
          const isActive = chapter.id === activeId
          return (
            <button
              key={chapter.id}
              type="button"
              role="tab"
              id={`${baseId}-tab-${chapter.id}`}
              aria-controls={`${baseId}-panel-${chapter.id}`}
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              className={`admin-event-workspace__chapter${isActive ? ' is-active' : ''}`}
              onClick={() => select(chapter.id)}
            >
              <strong>{chapter.label}</strong>
              {chapter.hint ? <em>{chapter.hint}</em> : null}
            </button>
          )
        })}
      </div>

      {chapters.map((chapter) => {
        const isActive = chapter.id === activeId
        if (!isActive && !(chapter.keepAlive && visited.has(chapter.id))) return null
        return (
          <div
            key={chapter.id}
            id={`${baseId}-panel-${chapter.id}`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-${chapter.id}`}
            hidden={!isActive}
            className="admin-event-security-chapters__panel"
          >
            {renderContent(chapter)}
          </div>
        )
      })}
    </div>
  )
}
