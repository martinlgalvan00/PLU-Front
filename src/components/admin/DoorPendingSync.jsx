import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Check, Clock, CloudCheck, CloudOff, CloudUpload, RefreshCw, TriangleAlert, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { countHeldCheckins, listPending, listPendingPeople } from '../../lib/offlineCheckinDb.js'
import {
  DOOR_REVIEW_LIST_LIMIT,
  loadDoorReview,
  readDoorReviewSeen,
  writeDoorReviewSeen,
} from '../../services/doorReview.js'

const NO_REVIEW = { items: [], times: [], ids: [] }
// Mientras la lista está abierta, "Reintenta a las…" no puede quedar viejo.
const RETRY_TICK_MS = 15_000
// "Enviados recién": como la lista de descargas, lo último que salió del
// teléfono queda a la vista un rato, con la hora en que se envió.
const SENT_LIMIT = 12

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
 * Con `alwaysVisible` (el puesto) la nube está siempre en la esquina: tachada
 * sin señal, con flecha mientras hay ingresos por enviar y con tilde cuando
 * todo está en el sistema. La lista funciona como la de descargas: cada
 * persona con su estado (en espera, enviando, enviado a las…).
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
 * alguien abre la lista; después queda neutro mientras haya algo de las
 * últimas 24 h, para poder volver a buscar a esas personas. No se borra nada.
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
  alwaysVisible = false,
}) {
  const { t, locale } = useI18n()
  const [open, setOpen] = useState(false)
  const [people, setPeople] = useState([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [heldCount, setHeldCount] = useState(0)
  const [review, setReview] = useState(NO_REVIEW)
  const [reviewSeen, setReviewSeen] = useState(() => readDoorReviewSeen(eventSlug))
  const [retryAt, setRetryAt] = useState(() => new Map())
  const [now, setNow] = useState(() => Date.now())
  const [sent, setSent] = useState([])
  const previousRef = useRef(new Map())
  const onlineRef = useRef(isOnline)
  onlineRef.current = isOnline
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

  useEffect(() => {
    previousRef.current = new Map()
    setSent([])
  }, [eventSlug])

  // Lo rechazado aparece después de una pasada de envío: se relee con la cola.
  useEffect(() => {
    let live = true
    setReviewSeen(readDoorReviewSeen(eventSlug))
    Promise.resolve()
      .then(() => loadDoorReview(eventSlug))
      .then((next) => {
        if (live) setReview(next ?? NO_REVIEW)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [eventSlug, pendingCount, revision, syncing])

  const reviewTotal = review.times.length
  // Salir de la cola con señal no es haber entrado: lo que el servidor
  // rechazó al sincronizar va a "Para revisar" y no se anota como enviado.
  const reviewIds = new Set(review.ids ?? review.items.map((item) => item.localId))
  const sentShown = sent.filter((person) => !reviewIds.has(person.localId))
  const unseenReview = review.times.filter((at) => at > reviewSeen).length
  const reviewing = isOnline && unseenReview > 0
  const reviewPlural = unseenReview === 1 ? 'one' : 'other'
  // Lo de revisar mantiene el chip: visto o no, hay que poder volver a abrirlo.
  const visible = alwaysVisible || !isOnline || pendingCount > 0 || heldCount > 0 || reviewTotal > 0

  const load = useCallback(async () => {
    try {
      const all = await listPendingPeople(eventSlug)
      const next = includeForced ? all : all.filter((person) => !person.forced)
      // Quien estaba en la cola y ya no está, con señal, se envió: pasa a
      // "Enviados recién". Sin señal la cola no se vacía sola, así que una
      // baja sin señal no se anota como enviada.
      const nextIds = new Set(next.map((person) => person.localId))
      const gone = [...previousRef.current.values()].filter((person) => !nextIds.has(person.localId))
      previousRef.current = new Map(next.map((person) => [person.localId, person]))
      if (gone.length && onlineRef.current) {
        const sentAt = new Date().toISOString()
        setSent((current) =>
          [...gone.map((person) => ({ ...person, sentAt })), ...current].slice(0, SENT_LIMIT),
        )
      }
      setPeople(next)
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
    if (!open || !reviewTotal) return
    const latest = Math.max(...review.times)
    if (latest > reviewSeen) {
      writeDoorReviewSeen(eventSlug, latest)
      setReviewSeen(latest)
    }
  }, [open, review, reviewTotal, reviewSeen, eventSlug])

  useEffect(() => {
    if (!open) return undefined
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), RETRY_TICK_MS)
    return () => clearInterval(timer)
  }, [open])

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

  // El rojo solo no alcanza: quien usa lector de pantalla se entera igual.
  // Va fuera del chip y siempre montada: una región viva que nace con texto
  // no se anuncia, y el chip se desmonta un instante entre pasadas de envío.
  // Sin role="status": ese rol es el del veredicto del escaneo en el puesto.
  const announcement = (
    <p className="visually-hidden door-pending-sync__announce" aria-live="polite" aria-atomic="true">
      {reviewing
        ? t(`admin.checkin.offline.door.chipReview_${reviewPlural}`, { count: unseenReview })
        : ''}
    </p>
  )

  if (!visible) return announcement

  // El número de la cola manda: la lista puede tardar un instante en releerse.
  const count = Math.max(pendingCount, people.length)
  const heldPlural = heldCount === 1 ? 'one' : 'other'
  // Con señal y nada propio por mandar: el panel no habla de "por sincronizar".
  const ownEmpty = isOnline && count === 0
  // Todo en el sistema: la nube con tilde, sin cifra.
  const synced = ownEmpty && heldCount === 0 && reviewTotal === 0
  const heldLabel = t(`admin.checkin.offline.door.chipHeld_${heldPlural}`, { count: heldCount })
  // Sin señal y nada guardado: "(0)" no informa. Se dice solo el estado.
  const offlineIdle = !isOnline && count === 0
  const chipLabel = reviewing
    ? t(`admin.checkin.offline.door.chipReview_${reviewPlural}`, { count: unseenReview })
    : !isOnline
      ? t(
          offlineIdle
            ? 'admin.checkin.offline.door.chipOfflineIdle'
            : 'admin.checkin.offline.door.chipOffline',
          { count },
        )
      : count > 0
        ? t(`admin.checkin.offline.door.${syncing ? 'chipSending' : 'chipPending'}`, { count })
        : reviewTotal > 0
          ? t('admin.checkin.offline.door.reviewTitle', { count: reviewTotal })
          : synced
            ? t('admin.checkin.offline.door.chipSynced')
            : heldLabel
  const alertIcon = reviewing || (ownEmpty && reviewTotal > 0)
  const Icon = alertIcon
    ? TriangleAlert
    : !isOnline
      ? CloudOff
      : synced
        ? CloudCheck
        : syncing
          ? RefreshCw
          : CloudUpload
  const chipCount = reviewing ? unseenReview : !ownEmpty ? count : reviewTotal
  const panelTitle = offlineIdle
    ? t('admin.checkin.offline.door.offlineTitle')
    : !ownEmpty
    ? t('admin.checkin.offline.door.title', { count })
    : reviewTotal > 0
      ? t('admin.checkin.offline.door.allSent')
      : synced
        ? t('admin.checkin.offline.door.syncedTitle')
        : heldLabel
  const tone = reviewing ? 'review' : !isOnline ? 'offline' : synced ? 'synced' : 'online'

  return (
    <>
    {announcement}
    <div
      ref={rootRef}
      className={`door-pending-sync door-pending-sync--${isOnline ? 'online' : 'offline'}${reviewing ? ' door-pending-sync--review' : ''}${synced ? ' door-pending-sync--synced' : ''}`}
      data-tone={tone}
    >
      <button
        ref={toggleRef}
        type="button"
        className="door-pending-sync__chip"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={chipLabel}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon
          size={22}
          strokeWidth={2.1}
          aria-hidden
          className={syncing && !alertIcon && isOnline ? 'door-pending-sync__spin' : undefined}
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
            <span className="door-pending-sync__head-icon" aria-hidden>
              <Icon size={20} strokeWidth={2} />
            </span>
            <div className="door-pending-sync__head-copy">
              {/* Solo hay ingresos de otra cuenta: no hay nada propio por
                  sincronizar ni "enviándose solo"; el panel dice eso y nada más. */}
              <p className="door-pending-sync__title">{panelTitle}</p>
              {synced ? (
                <p className="door-pending-sync__hint">{t('admin.checkin.offline.door.syncedHint')}</p>
              ) : ownEmpty ? null : (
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
              <X size={18} aria-hidden />
            </button>
          </header>

          {reviewTotal > 0 ? (
            <div className="door-pending-sync__review">
              <p className="door-pending-sync__review-title">
                <TriangleAlert size={15} aria-hidden />
                {t('admin.checkin.offline.door.reviewTitle', { count: reviewTotal })}
              </p>
              <p className="door-pending-sync__hint">{t('admin.checkin.offline.door.reviewHint')}</p>
              {reviewTotal > review.items.length ? (
                <p className="door-pending-sync__hint">
                  {t('admin.checkin.offline.door.reviewTruncated', { shown: DOOR_REVIEW_LIST_LIMIT })}
                </p>
              ) : null}
              <ul className="door-pending-sync__list">
                {review.items.map((item) => {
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
                    <li key={item.localId} className="door-pending-sync__item" data-status="review">
                      <span className="door-pending-sync__status-icon" aria-hidden>
                        <TriangleAlert size={16} />
                      </span>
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
            heldCount > 0 || (ownEmpty && reviewTotal > 0) ? null : (
              synced ? null : <p className="door-pending-sync__empty">{t('admin.checkin.offline.door.empty')}</p>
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
                const retryLater = isOnline && Date.parse(retryAt.get(person.localId) ?? '') > now
                const status =
                  person.status === 'exhausted'
                    ? 'failed'
                    : isOnline && syncing && !retryLater
                      ? 'sending'
                      : 'waiting'
                const StatusIcon = status === 'failed' ? TriangleAlert : status === 'sending' ? RefreshCw : Clock
                return (
                  <li key={person.localId} className="door-pending-sync__item" data-status={status}>
                    <span className="door-pending-sync__status-icon" aria-hidden>
                      <StatusIcon
                        size={16}
                        className={status === 'sending' ? 'door-pending-sync__spin' : undefined}
                      />
                    </span>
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
                    ) : retryLater ? (
                      <span className="door-pending-sync__retry">
                        {t('admin.checkin.offline.door.retryAt', {
                          time: formatTime(retryAt.get(person.localId), locale),
                        })}
                      </span>
                    ) : (
                      <span className="door-pending-sync__state">
                        {t(
                          status === 'sending'
                            ? 'admin.checkin.offline.door.statusSending'
                            : 'admin.checkin.offline.door.statusWaiting',
                        )}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {sentShown.length > 0 ? (
            <div className="door-pending-sync__sent">
              <p className="door-pending-sync__section">{t('admin.checkin.offline.door.sentTitle')}</p>
              <ul className="door-pending-sync__list">
                {sentShown.map((person) => (
                  <li key={`${person.localId}-${person.sentAt}`} className="door-pending-sync__item" data-status="sent">
                    <span className="door-pending-sync__status-icon" aria-hidden>
                      <Check size={16} />
                    </span>
                    <span className="door-pending-sync__name">{person.name ?? person.label}</span>
                    <span className="door-pending-sync__kind">
                      {t(
                        person.kind === 'athlete'
                          ? 'admin.checkin.offline.door.athlete'
                          : 'admin.checkin.offline.door.ticket',
                      )}
                    </span>
                    <span className="door-pending-sync__state">
                      {t('admin.checkin.offline.door.statusSent', { time: formatTime(person.sentAt, locale) })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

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
    </>
  )
}
