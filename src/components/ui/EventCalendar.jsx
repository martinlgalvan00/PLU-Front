import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { EVENT_STATUS } from '../../lib/events.js'
import { getStatusMeta } from '../../lib/status.js'
import MotionContentSwap from '../../motion/MotionContentSwap.tsx'

/** Tope de expansión de un evento multi-día: guarda ante startsAt/endsAt inconsistentes. */
const MAX_EVENT_SPAN_DAYS = 45
/** Semanas mínimas de la grilla, para que la altura no salte al cambiar de mes. */
const MIN_WEEKS = 5
/** Chips visibles por día antes de agrupar el resto en "+N". */
const MAX_CHIPS_PER_DAY = 2
/** Estados de la leyenda cuando no hay eventos que la definan. */
const DEFAULT_LEGEND = ['proximamente', 'inscripcion_abierta', 'cupos_limitados']
const CALENDAR_VIEWS = ['day', 'week', 'month']

/**
 * Tono de la ficha en la grilla. El rojo queda para errores: un evento con la
 * inscripción cerrada (que puede seguir vendiendo entradas) o con el cupo lleno
 * no es un peligro. Antes "Cerrado" pintaba el meet de rojo en el calendario.
 */
function chipTone(status) {
  if (status === 'cerrado' || status === 'finalizado') return 'neutral'
  if (status === 'agotado') return 'warning'
  return EVENT_STATUS[status]?.tone ?? 'neutral'
}

function intlLocale(locale) {
  return locale === 'en' ? 'en-US' : 'es-AR'
}

function getWeekdayLabels(locale) {
  const formatter = new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'short' })
  const monday = new Date(2026, 0, 5)
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday)
    date.setDate(monday.getDate() + index)
    return formatter.format(date).replace('.', '')
  })
}

function pad(value) {
  return String(value).padStart(2, '0')
}

function toDayKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * Día calendario de un ISO leído del string, no del `Date`: `new Date('2026-12-01')`
 * se interpreta como UTC y en AR (-03) cae el 30/11, lo que corría el mes del cursor.
 */
function isoDayKey(value) {
  if (typeof value !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null
}

function dayKeyToDate(key) {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function addDaysToKey(key, amount) {
  const date = dayKeyToDate(key)
  date.setDate(date.getDate() + amount)
  return toDayKey(date)
}

function startOfWeekKey(key) {
  const date = dayKeyToDate(key)
  const offset = (date.getDay() + 6) % 7
  date.setDate(date.getDate() - offset)
  return toDayKey(date)
}

function shiftMonthKey(key, step) {
  const date = dayKeyToDate(key)
  const day = date.getDate()
  date.setDate(1)
  date.setMonth(date.getMonth() + step)
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  date.setDate(Math.min(day, last))
  return toDayKey(date)
}

/** Todos los días que ocupa un evento. Un meet de 2 jornadas aparece en ambas. */
function getEventDayKeys(event) {
  const startKey = isoDayKey(event.startsAt) ?? isoDayKey(event.dateISO)
  if (!startKey) return []

  const endKey = isoDayKey(event.endsAt) ?? startKey
  if (endKey <= startKey) return [startKey]

  const keys = []
  let cursor = startKey
  while (cursor <= endKey && keys.length <= MAX_EVENT_SPAN_DAYS) {
    keys.push(cursor)
    cursor = addDaysToKey(cursor, 1)
  }
  return keys
}

function buildMonthCells(year, month) {
  const startOffset = (new Date(year, month, 1).getDay() + 6) % 7
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const weeks = Math.max(MIN_WEEKS, Math.ceil((startOffset + daysInMonth) / 7))

  return Array.from({ length: weeks * 7 }, (_, index) => {
    const date = new Date(year, month, 1 - startOffset + index)
    return {
      date,
      key: toDayKey(date),
      day: date.getDate(),
      inMonth: date.getMonth() === month && date.getFullYear() === year,
      isWeekStart: index % 7 === 0,
    }
  })
}

function initialCursorKey(initialDate, todayKey) {
  return isoDayKey(initialDate) ?? todayKey
}

/**
 * El título va en el día de inicio, al empezar la semana o al entrar el mes.
 * El resto del tramo es solo la barra, para que no se repita en cada celda.
 */
function showChipLabel(cell, entry) {
  if (!entry.isSpan || entry.isStart || cell.isWeekStart) return true
  const previous = dayKeyToDate(addDaysToKey(cell.key, -1))
  return (
    previous.getMonth() !== cell.date.getMonth() ||
    previous.getFullYear() !== cell.date.getFullYear()
  )
}

function uniqueEvents(entries) {
  const seen = new Set()
  return entries.filter(({ event }) => {
    if (seen.has(event.slug)) return false
    seen.add(event.slug)
    return true
  })
}

export default function EventCalendar({
  events = [],
  onEventSelect,
  initialDate,
  focusDateISO,
  focusNonce = 0,
  selectedEventSlug,
}) {
  const { locale, t } = useI18n()
  const weekdays = useMemo(() => getWeekdayLabels(locale), [locale])
  const today = new Date()
  const todayKey = toDayKey(today)
  const [view, setView] = useState('month')
  const [cursorKey, setCursorKey] = useState(() => initialCursorKey(initialDate, todayKey))

  useEffect(() => {
    const next = isoDayKey(focusDateISO)
    if (!next) return
    setCursorKey(next)
  }, [focusDateISO, focusNonce])

  const eventsByDay = useMemo(() => {
    const map = new Map()
    events.forEach((event) => {
      const dayKeys = getEventDayKeys(event)
      dayKeys.forEach((key, index) => {
        const list = map.get(key) ?? []
        const date = dayKeyToDate(key)
        const mondayIndex = (date.getDay() + 6) % 7
        const daysLeftInWeek = 7 - mondayIndex
        const daysLeftInEvent = dayKeys.length - index
        list.push({
          event,
          isStart: index === 0,
          isEnd: index === dayKeys.length - 1,
          isSpan: dayKeys.length > 1,
          labelCols: Math.max(1, Math.min(daysLeftInWeek, daysLeftInEvent)),
        })
        map.set(key, list)
      })
    })
    return map
  }, [events])

  const cursorDate = dayKeyToDate(cursorKey)
  const cells = useMemo(() => {
    const date = dayKeyToDate(cursorKey)
    return buildMonthCells(date.getFullYear(), date.getMonth())
  }, [cursorKey])
  const weekStart = startOfWeekKey(cursorKey)
  const weekDays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) => {
        const key = addDaysToKey(weekStart, index)
        const date = dayKeyToDate(key)
        return { key, date, day: date.getDate() }
      }),
    [weekStart],
  )
  const legendStatuses = useMemo(() => {
    const present = new Set(events.map((event) => event?.status).filter(Boolean))
    const ordered = Object.keys(EVENT_STATUS).filter((key) => present.has(key))
    return ordered.length ? ordered : DEFAULT_LEGEND
  }, [events])

  const dayFormatter = new Intl.DateTimeFormat(intlLocale(locale), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
  const weekdayFormatter = new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'long' })
  const monthTitle = new Intl.DateTimeFormat(intlLocale(locale), { month: 'long' }).format(cursorDate)
  const weekEndDate = dayKeyToDate(addDaysToKey(weekStart, 6))
  const weekTitle = (() => {
    const sameMonth =
      cursorDate.getMonth() === weekEndDate.getMonth() &&
      dayKeyToDate(weekStart).getFullYear() === weekEndDate.getFullYear()
    if (sameMonth) {
      return `${dayKeyToDate(weekStart).getDate()}–${weekEndDate.getDate()} ${monthTitle}`
    }
    const startLabel = new Intl.DateTimeFormat(intlLocale(locale), {
      day: 'numeric',
      month: 'short',
    }).format(dayKeyToDate(weekStart))
    const endLabel = new Intl.DateTimeFormat(intlLocale(locale), {
      day: 'numeric',
      month: 'short',
    }).format(weekEndDate)
    return `${startLabel} – ${endLabel}`
  })()

  const title =
    view === 'day' ? (
      <>
        {cursorDate.getDate()} <span>{monthTitle} {cursorDate.getFullYear()}</span>
      </>
    ) : view === 'week' ? (
      <>
        {weekTitle} <span>{weekEndDate.getFullYear()}</span>
      </>
    ) : (
      <>
        {monthTitle} <span>{cursorDate.getFullYear()}</span>
      </>
    )

  const prevLabel =
    view === 'day'
      ? t('pages.events.calendarPrevDay')
      : view === 'week'
        ? t('pages.events.calendarPrevWeek')
        : t('pages.events.calendarPrev')
  const nextLabel =
    view === 'day'
      ? t('pages.events.calendarNextDay')
      : view === 'week'
        ? t('pages.events.calendarNextWeek')
        : t('pages.events.calendarNext')

  function shiftCursor(step) {
    setCursorKey((current) => {
      if (view === 'day') return addDaysToKey(current, step)
      if (view === 'week') return addDaysToKey(current, step * 7)
      return shiftMonthKey(current, step)
    })
  }

  function openDay(key, dayEntries) {
    setCursorKey(key)
    setView('day')
    if (dayEntries[0]) onEventSelect?.(dayEntries[0].event)
  }

  function openToday() {
    setCursorKey(todayKey)
    setView('day')
  }

  const dayEntries = uniqueEvents(eventsByDay.get(cursorKey) ?? [])

  return (
    <div className={`event-calendar event-calendar--premium event-calendar--${view}`}>
      <header className="event-calendar__header">
        <h3 className="event-calendar__title">{title}</h3>
        <div className="event-calendar__controls">
          <div className="event-calendar__views" role="tablist" aria-label={t('pages.events.calendarViewsAria')}>
            {CALENDAR_VIEWS.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={view === item}
                className={`event-calendar__view${view === item ? ' is-active' : ''}`}
                onClick={() => (item === 'day' ? openToday() : setView(item))}
              >
                {t(
                  item === 'day'
                    ? 'pages.events.calendarViewDay'
                    : item === 'week'
                      ? 'pages.events.calendarViewWeek'
                      : 'pages.events.calendarViewMonth',
                )}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="event-calendar__nav"
            onClick={() => shiftCursor(-1)}
            aria-label={prevLabel}
          >
            <ChevronLeft size={18} aria-hidden />
          </button>
          <button
            type="button"
            className="event-calendar__nav"
            onClick={() => shiftCursor(1)}
            aria-label={nextLabel}
          >
            <ChevronRight size={18} aria-hidden />
          </button>
        </div>
      </header>

      <MotionContentSwap swapKey={`${view}-${cursorKey}`}>
        {view === 'month' ? (
          <div>
            <div className="event-calendar__weekdays">
              {weekdays.map((day) => (
                <span key={day}>{day}</span>
              ))}
            </div>
            <div className="event-calendar__grid">
              {cells.map((cell) => {
                const cellEntries = eventsByDay.get(cell.key) ?? []
                const hasEvent = cellEntries.length > 0
                const isSelected = cellEntries.some(({ event }) => event.slug === selectedEventSlug)
                const className = [
                  'event-calendar__cell',
                  cell.inMonth ? '' : 'event-calendar__cell--outside',
                  cell.key === todayKey ? 'event-calendar__cell--today' : '',
                  hasEvent ? 'event-calendar__cell--event' : '',
                  isSelected ? 'event-calendar__cell--selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ')

                const dayNumber = <span className="event-calendar__day">{cell.day}</span>
                const visible = cellEntries.slice(0, MAX_CHIPS_PER_DAY)
                const hiddenCount = cellEntries.length - visible.length

                return (
                  <button
                    key={cell.key}
                    type="button"
                    className={className}
                    onClick={() => openDay(cell.key, cellEntries)}
                    aria-pressed={isSelected}
                    aria-label={
                      hasEvent
                        ? `${dayFormatter.format(cell.date)}: ${cellEntries
                            .map(({ event }) => event.title)
                            .join(', ')}`
                        : dayFormatter.format(cell.date)
                    }
                  >
                    {dayNumber}
                    {hasEvent ? (
                      <span className="event-calendar__chips">
                        {visible.map((entry) => {
                          const { event, isSpan, isStart, isEnd, labelCols } = entry
                          const tone = chipTone(event.status)
                          const labeled = showChipLabel(cell, entry)
                          const runsAcross = labeled && labelCols > 1
                          return (
                            <span
                              key={event.slug}
                              className={[
                                'event-calendar__chip',
                                `event-calendar__chip--${tone}`,
                                labeled ? 'event-calendar__chip--labeled' : '',
                                runsAcross ? 'event-calendar__chip--label-run' : '',
                                isSpan ? 'event-calendar__chip--span' : '',
                                isSpan && isStart ? 'event-calendar__chip--span-start' : '',
                                isSpan && isEnd ? 'event-calendar__chip--span-end' : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              style={runsAcross ? { '--label-cols': labelCols } : undefined}
                            >
                              {labeled ? (
                                <span className="event-calendar__chip-label">{event.title}</span>
                              ) : null}
                            </span>
                          )
                        })}
                        {hiddenCount > 0 ? (
                          <span className="event-calendar__chip-more">+{hiddenCount}</span>
                        ) : null}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        {view === 'week' ? (
          <div className="event-calendar__week">
            {weekDays.map((day) => {
              const cellEntries = uniqueEvents(eventsByDay.get(day.key) ?? [])
              const isSelected = cellEntries.some(({ event }) => event.slug === selectedEventSlug)
              return (
                <button
                  key={day.key}
                  type="button"
                  className={[
                    'event-calendar__week-day',
                    day.key === todayKey ? 'is-today' : '',
                    day.key === cursorKey ? 'is-cursor' : '',
                    isSelected ? 'is-selected' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => openDay(day.key, eventsByDay.get(day.key) ?? [])}
                  aria-label={
                    cellEntries.length
                      ? `${dayFormatter.format(day.date)}: ${cellEntries
                          .map(({ event }) => event.title)
                          .join(', ')}`
                      : dayFormatter.format(day.date)
                  }
                >
                  <span className="event-calendar__week-name">
                    {weekdays[(day.date.getDay() + 6) % 7]}
                  </span>
                  <span className="event-calendar__week-number">{day.day}</span>
                  <span className="event-calendar__week-events">
                    {cellEntries.map(({ event }) => (
                      <span
                        key={event.slug}
                        className={`event-calendar__chip event-calendar__chip--${chipTone(event.status)} event-calendar__chip--labeled`}
                      >
                        <span className="event-calendar__chip-label">{event.title}</span>
                      </span>
                    ))}
                  </span>
                </button>
              )
            })}
          </div>
        ) : null}

        {view === 'day' ? (
          <div className="event-calendar__agenda">
            <p className="event-calendar__agenda-date">
              {weekdayFormatter.format(cursorDate)}
              {cursorKey === todayKey ? ` · ${t('pages.events.calendarToday')}` : ''}
            </p>
            {dayEntries.length ? (
              <ul className="event-calendar__agenda-list">
                {dayEntries.map(({ event }) => (
                  <li key={event.slug}>
                    <button
                      type="button"
                      className={`event-calendar__agenda-event${
                        event.slug === selectedEventSlug ? ' is-selected' : ''
                      }`}
                      onClick={() => onEventSelect?.(event)}
                    >
                      <span
                        className={`event-calendar__dot event-calendar__dot--${chipTone(event.status)}`}
                      />
                      <span className="event-calendar__agenda-copy">
                        <strong>{event.title}</strong>
                        <span>
                          {[event.venue, event.location].filter(Boolean).join(', ')}
                        </span>
                        <span>{getStatusMeta(event.status, t).label}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="event-calendar__agenda-empty">{t('pages.events.calendarDayEmpty')}</p>
            )}
          </div>
        ) : null}
      </MotionContentSwap>

      <footer className="event-calendar__footer">
        <div className="event-calendar__legend event-calendar__legend--compact">
          {legendStatuses.map((key) => (
            <span key={key} className="event-calendar__legend-item">
              <span className={`event-calendar__dot event-calendar__dot--${chipTone(key)}`} />
              {getStatusMeta(key, t).label}
            </span>
          ))}
        </div>
      </footer>
    </div>
  )
}
