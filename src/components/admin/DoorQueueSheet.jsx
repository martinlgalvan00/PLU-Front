import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  Ban,
  Banknote,
  CheckCircle2,
  Copy,
  Dumbbell,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  SearchX,
  Smartphone,
  Upload,
} from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { acquireDoorBusy } from '../../lib/doorActivity.js'
import { formatRelativeTime, money } from '../../lib/format.js'
import { buildDoorPurchaseLink } from '../../lib/ticketsRoute.js'
import { doorQueueProofUrl, enableDoorQueueOrder, listDoorQueue } from '../../services/ticketApi.js'
import AdminSheet from './AdminSheet.jsx'
import '../../styles/components/door-sale.css'

const SEARCH_DEBOUNCE_MS = 250

/**
 * Lo que la puerta hace con un DNI que no está en la fila (`dniStatus` del
 * servidor): ícono y tono de cada caso. Verde, ya puede entrar por otro lado;
 * ámbar, falta un paso de la persona o de la caja; rojo, esa compra no vale.
 */
const DNI_STATUS_VIEW = {
  has_ticket: { icon: CheckCircle2, tone: 'success' },
  athlete: { icon: Dumbbell, tone: 'success' },
  cash_pending: { icon: Banknote, tone: 'warning' },
  transfer_no_proof: { icon: Upload, tone: 'warning' },
  unpaid: { icon: Ban, tone: 'danger' },
  closed: { icon: Ban, tone: 'danger' },
  none: { icon: SearchX, tone: 'neutral' },
}
const REFRESH_MS = 15_000

/**
 * Un DNI a medio tipear no se busca: el servidor pide el número entero (6 a 8
 * cifras, como `canonicalDni`).
 */
function isPartialDni(query) {
  const text = query.trim()
  return /^[\d.\s-]+$/.test(text) && text.replace(/\D/g, '').replace(/^0+/, '').length < 6
}

/**
 * "Cargadas desde el celular": quien está en la fila compró por transferencia
 * desde el link del grupo y subió la foto. El guardia la busca por el DNI que
 * le muestran, mira el comprobante y la habilita (QR + mail). Si algo no
 * coincide no se rechaza: queda pendiente para Finanzas.
 */
export default function DoorQueueSheet({
  eventSlug,
  eventTitle = '',
  onClose,
  loadQueue = listDoorQueue,
  enableOrder = enableDoorQueueOrder,
  proofUrl = doorQueueProofUrl,
}) {
  const { t, locale } = useI18n()
  const searchId = useId()
  const searchRef = useRef(null)
  const [query, setQuery] = useState('')
  const [orders, setOrders] = useState([])
  const [dniStatus, setDniStatus] = useState(null)
  const [status, setStatus] = useState('loading')
  const [openId, setOpenId] = useState(null)
  const [enablingId, setEnablingId] = useState(null)
  const [failures, setFailures] = useState({})
  const [enabled, setEnabled] = useState([])
  const [setAside, setSetAside] = useState(() => new Set())
  const [failedProofs, setFailedProofs] = useState(() => new Set())
  const [copied, setCopied] = useState(false)
  const requestRef = useRef(null)
  // Lo habilitado acá no vuelve aunque un refresco que salió antes la traiga
  // todavía pendiente.
  const enabledIdsRef = useRef(new Set())

  const partialDni = isPartialDni(query)

  const refresh = useCallback(
    async ({ quiet = false } = {}) => {
      if (isPartialDni(query)) return
      // El refresco de fondo no pisa una búsqueda que el guardia está esperando.
      if (quiet && requestRef.current && !requestRef.current.quiet) return
      requestRef.current?.controller.abort()
      const controller = new AbortController()
      const request = { controller, quiet }
      requestRef.current = request
      if (!quiet) setStatus('loading')
      try {
        const next = await loadQueue(eventSlug, query, { signal: controller.signal })
        if (controller.signal.aborted) return
        setOrders(next.orders.filter((order) => !enabledIdsRef.current.has(order.id)))
        setDniStatus(next.dniStatus ?? null)
        setStatus('ready')
      } catch (error) {
        if (controller.signal.aborted || error?.name === 'AbortError') return
        if (!quiet) setStatus('error')
      } finally {
        if (requestRef.current === request) requestRef.current = null
      }
    },
    [eventSlug, loadQueue, query],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => refresh(), query ? SEARCH_DEBOUNCE_MS : 0)
    return () => window.clearTimeout(timer)
  }, [query, refresh])

  // La fila se mueve sola: alguien termina de subir la foto mientras el
  // guardia atiende a otro. Sin recargar a mano ni perder lo que está abierto.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh({ quiet: true })
    }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => () => requestRef.current?.controller.abort(), [])

  async function enable(order) {
    if (enablingId) return
    const release = acquireDoorBusy()
    setEnablingId(order.id)
    setFailures((current) => ({ ...current, [order.id]: null }))
    try {
      await enableOrder(order.id)
      enabledIdsRef.current.add(order.id)
      setEnabled((current) => [{ id: order.id, name: displayName(order) }, ...current])
      setOrders((current) => current.filter((item) => item.id !== order.id))
      setOpenId(null)
      // Listo el que estaba: el buscador queda vacío para el próximo DNI.
      setQuery('')
      searchRef.current?.focus()
    } catch (error) {
      setFailures((current) => ({
        ...current,
        [order.id]: error?.message || t('admin.ticketOrders.doorQueue.enableError'),
      }))
    } finally {
      setEnablingId(null)
      release()
    }
  }

  function markMismatch(orderId) {
    setSetAside((current) => new Set(current).add(orderId))
    setOpenId(null)
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(buildDoorPurchaseLink(window.location.origin, eventSlug))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setCopied(false)
    }
  }

  const visible = orders.filter((order) => !setAside.has(order.id))

  const footer = (
    <>
      <button type="button" className="door-sale__link door-queue__copy" onClick={copyLink}>
        {copied ? <CheckCircle2 size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
        <span>
          {copied
            ? t('admin.ticketOrders.doorQueue.copied')
            : t('admin.ticketOrders.doorQueue.copyLink')}
        </span>
      </button>
      <Button
        type="button"
        variant="secondary"
        onClick={() => refresh()}
        disabled={status === 'loading' || partialDni}
      >
        <RefreshCw size={16} aria-hidden />
        {t('admin.ticketOrders.doorQueue.refresh')}
      </Button>
    </>
  )

  return (
    <AdminSheet
      className="door-sale door-queue"
      eyebrow={eventTitle || null}
      icon={Smartphone}
      title={t('admin.ticketOrders.doorQueue.title')}
      description={t('admin.ticketOrders.doorQueue.lead')}
      busy={Boolean(enablingId)}
      onClose={onClose}
      initialFocusRef={searchRef}
      footer={footer}
    >
      <div className="admin-sheet__field door-queue__search">
        <label className="admin-sheet__label" htmlFor={searchId}>
          {t('admin.ticketOrders.doorQueue.searchLabel')}
        </label>
        <input
          ref={searchRef}
          id={searchId}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder={t('admin.ticketOrders.doorQueue.searchPlaceholder')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {partialDni ? (
          <p className="door-queue__hint">{t('admin.ticketOrders.doorQueue.partialDni')}</p>
        ) : null}
      </div>

      {enabled.length > 0 ? (
        <ul className="door-queue__done" aria-label={t('admin.ticketOrders.doorQueue.doneLabel')}>
          {enabled.map((item) => (
            <li key={item.id} role="status">
              <CheckCircle2 size={18} aria-hidden />
              <span>{t('admin.ticketOrders.doorQueue.enabled', { name: item.name })}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="door-queue__results" aria-live="polite" aria-busy={status === 'loading'}>
        {partialDni ? null : status === 'loading' && orders.length === 0 ? (
          <p className="door-queue__state">
            <LoaderCircle size={18} className="door-queue__spin" aria-hidden />
            {t('admin.ticketOrders.doorQueue.loading')}
          </p>
        ) : status === 'error' ? (
          <div className="admin-sheet__alert door-sale__error" role="alert">
            <p>{t('admin.ticketOrders.doorQueue.loadError')}</p>
            <button type="button" className="door-sale__link" onClick={() => refresh()}>
              {t('admin.ticketOrders.doorQueue.retry')}
            </button>
          </div>
        ) : visible.length === 0 && query.trim() && dniStatus && status === 'ready' ? (
          <DniStatusCard dniStatus={dniStatus} query={query.trim()} />
        ) : visible.length === 0 ? (
          <div className="door-queue__state">
            <p>
              <strong>
                {query.trim()
                  ? t('admin.ticketOrders.doorQueue.noMatch', { query: query.trim() })
                  : t('admin.ticketOrders.doorQueue.empty')}
              </strong>
            </p>
            <p>
              {query.trim()
                ? t('admin.ticketOrders.doorQueue.noMatchHint')
                : t('admin.ticketOrders.doorQueue.emptyHint')}
            </p>
          </div>
        ) : (
          <ul className="door-queue__list">
            {visible.map((order) => {
              const open = openId === order.id
              const panelId = `door-queue-${order.id}`
              const amount = Number.isFinite(Number(order.amount))
                ? money(Number(order.amount), locale, order.currency || 'ARS')
                : null
              const failure = failures[order.id]
              const proofBroken = failedProofs.has(order.id)
              return (
                <li key={order.id} className={`door-queue__item${open ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="door-queue__row"
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={() => setOpenId(open ? null : order.id)}
                  >
                    <span className="door-queue__who">
                      <strong>{displayName(order)}</strong>
                      <small>
                        {order.attendees
                          .map((attendee) =>
                            [attendee.ticketType, attendee.dniTail && `DNI ${attendee.dniTail}`]
                              .filter(Boolean)
                              .join(' · '),
                          )
                          .join(' / ')}
                      </small>
                    </span>
                    <span className="door-queue__meta">
                      {amount ? <strong>{amount}</strong> : null}
                      <small>{formatRelativeTime(order.proofUploadedAt, locale)}</small>
                    </span>
                  </button>
                  {open ? (
                    <div id={panelId} className="door-queue__detail">
                      {order.attendees.length > 1 ? (
                        <ul className="door-queue__attendees">
                          {order.attendees.map((attendee, index) => (
                            <li key={`${attendee.name}-${index}`}>
                              {attendee.name}
                              {attendee.dniTail ? ` · DNI ${attendee.dniTail}` : ''}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <figure className="door-queue__proof">
                        {proofBroken ? null : (
                          <img
                            src={proofUrl(order.id)}
                            alt={t('admin.ticketOrders.doorQueue.proofAlt', {
                              name: displayName(order),
                            })}
                            onError={() =>
                              setFailedProofs((current) => new Set(current).add(order.id))
                            }
                          />
                        )}
                        <figcaption>
                          {amount ? t('admin.ticketOrders.doorQueue.proofCheck', { amount }) : null}{' '}
                          <a
                            href={proofUrl(order.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="door-sale__link"
                          >
                            {t('admin.ticketOrders.doorQueue.proofOpen')}
                            <ExternalLink size={14} aria-hidden />
                          </a>
                        </figcaption>
                      </figure>
                      {failure ? (
                        <div className="admin-sheet__alert door-sale__error" role="alert">
                          <p>{failure}</p>
                        </div>
                      ) : null}
                      <div className="door-queue__actions">
                        <Button
                          type="button"
                          onClick={() => enable(order)}
                          disabled={Boolean(enablingId)}
                        >
                          {enablingId === order.id ? (
                            <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
                          ) : (
                            <CheckCircle2 size={16} aria-hidden />
                          )}
                          {enablingId === order.id
                            ? t('admin.ticketOrders.doorQueue.enabling')
                            : t('admin.ticketOrders.doorQueue.enable')}
                        </Button>
                        <button
                          type="button"
                          className="door-sale__link"
                          disabled={Boolean(enablingId)}
                          onClick={() => markMismatch(order.id)}
                        >
                          {t('admin.ticketOrders.doorQueue.mismatch')}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
        {setAside.size > 0 ? (
          <p className="door-queue__hint">{t('admin.ticketOrders.doorQueue.mismatchNote')}</p>
        ) : null}
      </div>
    </AdminSheet>
  )
}

/**
 * Un DNI entero que no está en la fila: quién es y a dónde mandarlo. Sin el
 * nombre (o con "nadie") dice qué DNI se buscó, para que el guardia lo coteje.
 */
function DniStatusCard({ dniStatus, query }) {
  const { t, locale } = useI18n()
  const view = DNI_STATUS_VIEW[dniStatus.status] ?? DNI_STATUS_VIEW.none
  const key = DNI_STATUS_VIEW[dniStatus.status] ? dniStatus.status : 'none'
  const Icon = view.icon
  const amount = Number.isFinite(Number(dniStatus.amount)) && dniStatus.amount !== null
    ? money(Number(dniStatus.amount), locale, dniStatus.currency || 'ARS')
    : null
  const params = { name: dniStatus.name || t('admin.ticketOrders.doorQueue.dni.someone'), amount, query }
  return (
    <div
      className={`door-queue__dni door-queue__dni--${view.tone}`}
      role="group"
      aria-label={t('admin.ticketOrders.doorQueue.dni.label', { query })}
    >
      <Icon size={20} aria-hidden />
      <div>
        <p>
          <strong>
            {t(`admin.ticketOrders.doorQueue.dni.${key}.${amount ? 'titleAmount' : 'title'}`, params)}
          </strong>
        </p>
        <p>{t(`admin.ticketOrders.doorQueue.dni.${key}.hint`, params)}</p>
      </div>
    </div>
  )
}

function displayName(order) {
  return order.attendees?.[0]?.name || order.buyerName || order.reference || ''
}
