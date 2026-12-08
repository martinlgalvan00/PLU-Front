import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { CloudOff, CloudUpload, RefreshCw, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { countHeldCheckins, listPendingPeople } from '../../lib/offlineCheckinDb.js'

function formatTime(iso, locale) {
  const at = Date.parse(String(iso ?? ''))
  if (!Number.isFinite(at)) return null
  return new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(at))
}

/**
 * DoorPendingSync — PLU ARG
 *
 * Chip de la esquina superior derecha del puesto: sin señal, o con ingresos
 * todavía en el teléfono, dice cuántos esperan sincronizar y abre la lista de
 * quiénes son (nombre y últimos cuatro del documento, de la lista descargada).
 * No frena el escaneo: es lectura; la cola se manda sola al volver la señal.
 *
 * `revision` cambia cada vez que la cola cambia (otro escaneo, otra pasada de
 * sincronización) para releer la lista abierta.
 *
 * Ingresos que registró otra cuenta en este teléfono no salen con esta sesión
 * (H9): el chip dice cuántos son, sin nombres ni códigos, y que se envían
 * cuando esa cuenta vuelva a entrar.
 */
export default function DoorPendingSync({
  eventSlug,
  isOnline,
  pendingCount = 0,
  syncing = false,
  revision = 0,
  // El puesto de Seguridad no manda las excepciones forzadas del panel: no
  // las cuenta como suyas.
  includeForced = true,
  onSync = null,
}) {
  const { t, locale } = useI18n()
  const [open, setOpen] = useState(false)
  const [people, setPeople] = useState([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [heldCount, setHeldCount] = useState(0)
  const rootRef = useRef(null)
  const toggleRef = useRef(null)
  const panelId = useId()

  useEffect(() => {
    let live = true
    // Un IndexedDB trabado no puede tirar el chip: sin el número, no se muestra.
    Promise.resolve()
      .then(() => countHeldCheckins(eventSlug))
      .then((count) => {
        if (live) setHeldCount(count)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [eventSlug, pendingCount, revision])

  const visible = !isOnline || pendingCount > 0 || heldCount > 0

  const load = useCallback(async () => {
    try {
      const next = await listPendingPeople(eventSlug)
      setPeople(includeForced ? next : next.filter((person) => !person.forced))
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [eventSlug, includeForced])

  useEffect(() => {
    if (!visible) {
      setOpen(false)
      setPeople([])
      return
    }
    void load()
  }, [visible, load, pendingCount, revision])

  const close = useCallback((restoreFocus = true) => {
    setOpen(false)
    if (restoreFocus) toggleRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!open) return undefined
    function onKey(event) {
      if (event.key === 'Escape') close()
    }
    function onPointer(event) {
      if (!rootRef.current?.contains(event.target)) close(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open, close])

  if (!visible) return null

  // El número de la cola manda: la lista puede tardar un instante en releerse.
  const count = Math.max(pendingCount, people.length)
  const onlyHeld = isOnline && count === 0 && heldCount > 0
  const heldPlural = heldCount === 1 ? 'one' : 'other'
  const chipLabel = onlyHeld
    ? t(`admin.checkin.offline.door.chipHeld_${heldPlural}`, { count: heldCount })
    : !isOnline
      ? t('admin.checkin.offline.door.chipOffline', { count })
      : syncing
        ? t('admin.checkin.offline.door.chipSending', { count })
        : t('admin.checkin.offline.door.chipPending', { count })
  const Icon = !isOnline ? CloudOff : syncing ? RefreshCw : CloudUpload

  return (
    <div
      ref={rootRef}
      className={`door-pending-sync door-pending-sync--${isOnline ? 'online' : 'offline'}`}
    >
      <button
        ref={toggleRef}
        type="button"
        className="door-pending-sync__chip"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon
          size={15}
          aria-hidden
          className={syncing && isOnline ? 'door-pending-sync__spin' : undefined}
        />
        <span className="door-pending-sync__chip-text">{chipLabel}</span>
        {count > 0 ? (
          <span className="door-pending-sync__count" aria-hidden>
            {count}
          </span>
        ) : null}
      </button>

      {open ? (
        <section
          id={panelId}
          className="door-pending-sync__panel"
          aria-label={onlyHeld ? chipLabel : t('admin.checkin.offline.door.title', { count })}
        >
          <header className="door-pending-sync__head">
            <div>
              {/* Solo hay ingresos de otra cuenta: no hay nada propio por
                  sincronizar ni "enviándose solo"; el panel dice eso y nada más. */}
              <p className="door-pending-sync__title">
                {onlyHeld ? chipLabel : t('admin.checkin.offline.door.title', { count })}
              </p>
              {onlyHeld ? null : (
                <p className="door-pending-sync__hint">
                  {t(
                    isOnline
                      ? 'admin.checkin.offline.door.hintOnline'
                      : 'admin.checkin.offline.door.hintOffline',
                  )}
                </p>
              )}
            </div>
            <button
              type="button"
              className="door-pending-sync__close"
              aria-label={t('admin.checkin.offline.door.close')}
              onClick={() => close()}
            >
              <X size={16} aria-hidden />
            </button>
          </header>

          {heldCount > 0 ? (
            <p className="door-pending-sync__hint">
              {t(`admin.checkin.offline.door.heldOtherAccount_${heldPlural}`, { count: heldCount })}
            </p>
          ) : null}

          {loadFailed ? (
            <p className="door-pending-sync__empty" role="alert">
              {t('admin.checkin.offline.storageFailed')}
            </p>
          ) : people.length === 0 ? (
            heldCount > 0 ? null : (
              <p className="door-pending-sync__empty">{t('admin.checkin.offline.door.empty')}</p>
            )
          ) : (
            <ul className="door-pending-sync__list">
              {people.map((person) => {
                const meta = [
                  person.documentLast4
                    ? t('admin.checkin.offline.door.document', { last4: person.documentLast4 })
                    : null,
                  person.detail,
                  formatTime(person.at, locale),
                  person.gate,
                ]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <li key={person.localId} className="door-pending-sync__item">
                    <span className="door-pending-sync__name">{person.name ?? person.label}</span>
                    <span className="door-pending-sync__kind">
                      {t(
                        person.kind === 'athlete'
                          ? 'admin.checkin.offline.door.athlete'
                          : 'admin.checkin.offline.door.ticket',
                      )}
                    </span>
                    {meta ? <span className="door-pending-sync__meta">{meta}</span> : null}
                    {person.status === 'exhausted' ? (
                      <span className="door-pending-sync__flag">
                        {t('admin.checkin.offline.queueStatus.exhausted')}
                      </span>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}

          {isOnline && onSync && people.length > 0 ? (
            <button
              type="button"
              className="btn btn--small door-pending-sync__sync"
              onClick={() => void onSync()}
              disabled={syncing}
            >
              <RefreshCw size={14} aria-hidden />
              {syncing
                ? t('admin.checkin.offline.syncing')
                : t('admin.checkin.offline.door.syncNow')}
            </button>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}
