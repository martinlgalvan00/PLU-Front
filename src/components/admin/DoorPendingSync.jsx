import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { CloudOff, CloudUpload, RefreshCw, TriangleAlert, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import {
  countHeldCheckins,
  getAllowlist,
  listPending,
  listPendingPeople,
  listResolvedConflicts,
} from '../../lib/offlineCheckinDb.js'

function formatTime(iso, locale) {
  const at = Date.parse(String(iso ?? ''))
  if (!Number.isFinite(at)) return null
  return new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(at))
}

/** Por qué el servidor no registró un ingreso hecho sin señal. */
const REVIEW_REASON_KEYS = {
  PLU06: 'admin.checkin.offline.conflictReason.alreadyIn',
  previous_day: 'admin.checkin.offline.previousDay',
  offline_review: 'admin.checkin.offline.offlineReview',
  event_scope: 'admin.checkin.offline.conflictReason.otherEvent',
  not_found: 'admin.checkin.offline.queueStatus.not_found',
  PLU05: 'admin.checkin.offline.conflictReason.notPaid',
  PLU14: 'admin.checkin.offline.conflictReason.notValidNow',
  PLU15: 'admin.checkin.offline.conflictReason.notValidNow',
  PLU16: 'admin.checkin.offline.conflictReason.wrongZone',
}

// Lo de "para revisar" es de la jornada: lo de ayer ya se resolvió en la puerta.
const REVIEW_WINDOW_MS = 24 * 60 * 60 * 1000
const REVIEW_LIMIT = 30

function reviewSeenKey(eventSlug) {
  return `plu.door.reviewSeen.${eventSlug}`
}

function readReviewSeen(eventSlug) {
  try {
    return Number(window.localStorage.getItem(reviewSeenKey(eventSlug))) || 0
  } catch {
    return 0
  }
}

function writeReviewSeen(eventSlug, at) {
  try {
    window.localStorage.setItem(reviewSeenKey(eventSlug), String(at))
  } catch {
    // Sin almacenamiento el aviso vuelve a salir: mejor de más que de menos.
  }
}

/**
 * Ingresos hechos sin señal que el servidor no registró, con el nombre de la
 * lista descargada (la cola guarda sólo el código). Los de las últimas 24 h,
 * del más nuevo al más viejo.
 */
async function loadReview(eventSlug, now = Date.now()) {
  const conflicts = await listResolvedConflicts(eventSlug)
  const recent = (conflicts ?? [])
    .map((item) => ({ item, at: Date.parse(String(item?.resolvedAt ?? '')) }))
    .filter(({ at }) => Number.isFinite(at) && now - at <= REVIEW_WINDOW_MS)
    .sort((a, b) => b.at - a.at)
    .slice(0, REVIEW_LIMIT)
  if (!recent.length) return []
  const allowlist = await getAllowlist(eventSlug).catch(() => null)
  const registrations = new Map()
  for (const row of allowlist?.registrations ?? []) {
    if (row?.registrationId) registrations.set(row.registrationId, row)
  }
  const tickets = new Map()
  for (const row of allowlist?.tickets ?? []) {
    if (row?.ticketId) tickets.set(`i:${row.ticketId}`, row)
    if (row?.ticketCode) tickets.set(`c:${row.ticketCode}`, row)
  }
  return recent.map(({ item, at }) => {
    const athlete = item.kind === 'registration'
    const row = athlete
      ? registrations.get(item.registrationId)
      : (item.ticketId && tickets.get(`i:${item.ticketId}`)) ||
        (item.label && tickets.get(`c:${item.label}`)) ||
        null
    const name = String((athlete ? row?.athleteName : row?.attendeeName) ?? '').trim()
    return {
      localId: item.localId,
      kind: athlete ? 'athlete' : 'ticket',
      name: name || item.label || '—',
      reasonKey: REVIEW_REASON_KEYS[item.reason] ?? 'admin.checkin.offline.queueStatus.rejected',
      admittedAt: item.queuedAt ?? null,
      gate: item.gate ?? null,
      resolvedAt: at,
    }
  })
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
 *
 * "Para revisar": lo que entró sin señal y el servidor no registró al volver
 * (ya había entrado por otra puerta, fuera de vigencia…). Es lo único que
 * pide una acción en la puerta, así que el chip se pone en rojo hasta que
 * alguien abre la lista. No se borra nada desde acá.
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
  const [review, setReview] = useState([])
  const [reviewSeen, setReviewSeen] = useState(() => readReviewSeen(eventSlug))
  const [retryAt, setRetryAt] = useState(() => new Map())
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

  // Lo rechazado aparece después de una pasada de envío: se relee con la cola.
  useEffect(() => {
    let live = true
    setReviewSeen(readReviewSeen(eventSlug))
    Promise.resolve()
      .then(() => loadReview(eventSlug))
      .then((next) => {
        if (live) setReview(next)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [eventSlug, pendingCount, revision, syncing])

  const unseenReview = review.filter((item) => item.resolvedAt > reviewSeen).length
  // Abierta con algo para revisar sigue a la vista aunque ya se haya visto.
  const visible =
    !isOnline || pendingCount > 0 || heldCount > 0 || unseenReview > 0 || (open && review.length > 0)

  const load = useCallback(async () => {
    try {
      const next = await listPendingPeople(eventSlug)
      setPeople(includeForced ? next : next.filter((person) => !person.forced))
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
    // Cuándo se reintenta lo que ya falló una vez: dato de apoyo, si no se
    // puede leer la lista sale igual.
    try {
      const raw = await listPending(eventSlug)
      setRetryAt(
        new Map(
          (raw ?? [])
            .filter((item) => item?.localId && item.nextAttemptAt)
            .map((item) => [item.localId, item.nextAttemptAt]),
        ),
      )
    } catch {
      setRetryAt(new Map())
    }
  }, [eventSlug, includeForced])

  // Abrir la lista es haber visto lo que había para revisar.
  useEffect(() => {
    if (!open || !review.length) return
    const latest = review[0].resolvedAt
    if (latest > reviewSeen) {
      writeReviewSeen(eventSlug, latest)
      setReviewSeen(latest)
    }
  }, [open, review, reviewSeen, eventSlug])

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
  const onlyHeld = isOnline && count === 0 && heldCount > 0 && unseenReview === 0
  const reviewPlural = unseenReview === 1 ? 'one' : 'other'
  const heldPlural = heldCount === 1 ? 'one' : 'other'
  const reviewing = isOnline && unseenReview > 0
  // Todo salió y sólo queda lo rechazado: no hay "por sincronizar" que mostrar.
  const onlyReview = isOnline && count === 0 && heldCount === 0 && review.length > 0
  const chipLabel = reviewing
    ? t(`admin.checkin.offline.door.chipReview_${reviewPlural}`, { count: unseenReview })
    : onlyReview
      ? t('admin.checkin.offline.door.reviewTitle', { count: review.length })
      : onlyHeld
      ? t(`admin.checkin.offline.door.chipHeld_${heldPlural}`, { count: heldCount })
      : !isOnline
        ? t('admin.checkin.offline.door.chipOffline', { count })
        : syncing
          ? t('admin.checkin.offline.door.chipSending', { count })
          : t('admin.checkin.offline.door.chipPending', { count })
  const Icon = reviewing || onlyReview ? TriangleAlert : !isOnline ? CloudOff : syncing ? RefreshCw : CloudUpload
  const chipCount = reviewing ? unseenReview : onlyReview ? review.length : count
  const panelTitle = onlyHeld
    ? chipLabel
    : onlyReview
      ? t('admin.checkin.offline.door.allSent')
      : t('admin.checkin.offline.door.title', { count })
  const now = Date.now()

  return (
    <div
      ref={rootRef}
      className={`door-pending-sync door-pending-sync--${isOnline ? 'online' : 'offline'}${reviewing ? ' door-pending-sync--review' : ''}`}
    >
      {/* El rojo solo no alcanza: quien usa lector de pantalla se entera igual. */}
      <p className="visually-hidden" role="status" aria-live="polite">
        {reviewing
          ? t(`admin.checkin.offline.door.chipReview_${reviewPlural}`, { count: unseenReview })
          : ''}
      </p>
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
          className={syncing && isOnline && !reviewing ? 'door-pending-sync__spin' : undefined}
        />
        <span className="door-pending-sync__chip-text">{chipLabel}</span>
        {chipCount > 0 ? (
          <span className="door-pending-sync__count" aria-hidden>
            {chipCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <section
          id={panelId}
          className="door-pending-sync__panel"
          aria-label={panelTitle}
        >
          <header className="door-pending-sync__head">
            <div>
              {/* Solo hay ingresos de otra cuenta: no hay nada propio por
                  sincronizar ni "enviándose solo"; el panel dice eso y nada más. */}
              <p className="door-pending-sync__title">{panelTitle}</p>
              {onlyHeld || onlyReview ? null : (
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

          {review.length > 0 ? (
            <div className="door-pending-sync__review">
              <p className="door-pending-sync__review-title">
                <TriangleAlert size={15} aria-hidden />
                {t('admin.checkin.offline.door.reviewTitle', { count: review.length })}
              </p>
              <p className="door-pending-sync__hint">{t('admin.checkin.offline.door.reviewHint')}</p>
              <ul className="door-pending-sync__list">
                {review.map((item) => {
                  const meta = [
                    formatTime(item.admittedAt, locale)
                      ? t('admin.checkin.offline.door.admittedAt', {
                          time: formatTime(item.admittedAt, locale),
                        })
                      : null,
                    item.gate,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <li key={item.localId} className="door-pending-sync__item">
                      <span className="door-pending-sync__name">{item.name}</span>
                      <span className="door-pending-sync__kind">
                        {t(
                          item.kind === 'athlete'
                            ? 'admin.checkin.offline.door.athlete'
                            : 'admin.checkin.offline.door.ticket',
                        )}
                      </span>
                      <span className="door-pending-sync__flag">{t(item.reasonKey)}</span>
                      {meta ? <span className="door-pending-sync__meta">{meta}</span> : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}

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
            heldCount > 0 || onlyReview ? null : (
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
                    ) : isOnline && Date.parse(retryAt.get(person.localId) ?? '') > now ? (
                      <span className="door-pending-sync__retry">
                        {t('admin.checkin.offline.door.retryAt', {
                          time: formatTime(retryAt.get(person.localId), locale),
                        })}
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
