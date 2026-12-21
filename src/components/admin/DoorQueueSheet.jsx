import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Ban,
  Banknote,
  Camera,
  CheckCircle2,
  Copy,
  Download,
  Dumbbell,
  ExternalLink,
  DoorOpen,
  LoaderCircle,
  Mail,
  MailWarning,
  Paperclip,
  QrCode,
  RefreshCw,
  ScanLine,
  SearchX,
  Share2,
  Upload,
  X,
} from 'lucide-react'
import Button from '../ui/Button.jsx'
import TicketPdfSheet from '../ui/TicketPdfSheet.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { acquireDoorBusy } from '../../lib/doorActivity.js'
import { formatRelativeTime, money } from '../../lib/format.js'
import { buildDoorPurchaseLink } from '../../lib/ticketsRoute.js'
import { suggestEmailFix } from '../../lib/emailTypo.js'
import { guestPassPdfItem } from '../../lib/guestPassPdf.js'
import { useTicketPdfExport } from '../../hooks/useTicketPdfExport.js'
import { canShareFiles, saveTicketPdfFiles, shareFiles } from '../../services/ticketPdfService.js'
import {
  changeDoorQueueEmail,
  doorQueueProofUrl,
  enableDoorQueueOrder,
  fetchDoorQueuePasses,
  listDoorQueue,
  cancelDoorQueueOrder,
  reinstateDoorQueueOrder,
  rejectDoorQueueOrder,
  requestDoorQueueProofUpload,
  resendDoorQueueOrder,
} from '../../services/ticketApi.js'
import { uploadDoorQueueProof } from '../../services/ticketProofService.js'
import { UPLOAD_DOCUMENT_ACCEPT } from '../../lib/uploadFileUtils.js'
import AdminSheet from './AdminSheet.jsx'
import '../../styles/components/door-sale.css'

const SEARCH_DEBOUNCE_MS = 250
const REFRESH_MS = 15_000
const PROOF_ACCEPT = UPLOAD_DOCUMENT_ACCEPT

/**
 * Lo que la puerta hace con un DNI que no aparece (`dniStatus` del servidor):
 * ícono y tono de cada caso. Verde, ya puede entrar por otro lado; ámbar, falta
 * un paso de la persona o de la caja; rojo, esa compra no vale.
 */
const DNI_STATUS_VIEW = {
  has_ticket: { icon: CheckCircle2, tone: 'success' },
  athlete: { icon: Dumbbell, tone: 'success' },
  cash_pending: { icon: Banknote, tone: 'warning' },
  transfer_no_proof: { icon: Upload, tone: 'warning' },
  unpaid: { icon: Ban, tone: 'danger' },
  expired_transfer: { icon: Upload, tone: 'warning' },
  closed: { icon: Ban, tone: 'danger' },
  none: { icon: SearchX, tone: 'neutral' },
}

/** Los filtros de la fila, en el orden en que la puerta los usa. */
const FILTERS = ['all', 'proof', 'cash', 'no_proof']

/** «Todas las entradas»: filtros, tamaño de página y refresco (más liviano). */
const ALL_FILTERS = ['all', 'approved', 'pending', 'closed', 'mail']
const ALL_PAGE = 40
const ALL_REFRESH_MS = 60_000
const PENDING_KINDS = new Set(['proof', 'cash', 'no_proof'])
const SUMMARY_KEYS = ['approved', 'tickets', 'entered', 'pending', 'mailIssues']

function matchesAllFilter(order, key) {
  if (key === 'approved') return order.kind === 'approved'
  if (key === 'pending') return PENDING_KINDS.has(order.kind) || order.kind === 'online'
  if (key === 'closed') return order.kind === 'closed' || order.kind === 'expired'
  if (key === 'mail') return Boolean(order.mailIssue)
  return true
}

/** `TORD-4ea011ed6d889547` → `…6d889547`: lo que se lee en voz alta. */
function shortReference(reference) {
  const text = String(reference ?? '')
  return text.length > 12 ? `…${text.slice(-8)}` : text
}

function uploadQueueProof(orderId, file) {
  return uploadDoorQueueProof(orderId, file, { requestUpload: requestDoorQueueProofUpload })
}

/**
 * Un DNI a medio tipear no se busca: el servidor pide el número entero (6 a 8
 * cifras, como `canonicalDni`).
 */
function isPartialDni(query) {
  const text = query.trim()
  return /^[\d.\s-]+$/.test(text) && text.replace(/\D/g, '').replace(/^0+/, '').length < 6
}

/**
 * "Aprobar QRs": todo lo que la puerta puede resolver de un evento.
 * - Con comprobante: la persona la cargó desde el link; se mira la foto y se
 *   aprueba.
 * - Efectivo: se cobra en el lugar y se aprueba.
 * - Sin comprobante: transferencia que llegó sin foto; se le saca una a la
 *   pantalla de la persona (o se mira en su celular) y se aprueba.
 * - Aprobadas (buscando): reenviar el QR o corregir el mail.
 * Lo que no coincide no se rechaza desde la puerta: queda para Finanzas.
 */
export default function DoorQueueSheet({
  eventSlug,
  eventTitle = '',
  onClose,
  loadQueue = listDoorQueue,
  enableOrder = enableDoorQueueOrder,
  proofUrl = doorQueueProofUrl,
  uploadProof = uploadQueueProof,
  resendOrder = resendDoorQueueOrder,
  changeEmail = changeDoorQueueEmail,
  rejectOrder = rejectDoorQueueOrder,
  cancelOrder = cancelDoorQueueOrder,
  reinstateOrder = reinstateDoorQueueOrder,
  // Compartir entrada: los QR de la compra, quién arma los archivos y cómo
  // salen (los tests lo reemplazan; html2canvas no corre en jsdom).
  fetchPasses = fetchDoorQueuePasses,
  prepareFiles = null,
  shareReady = shareFiles,
  saveFiles = saveTicketPdfFiles,
  canShare = canShareFiles,
  // Desde la Lista de accesos: abre ya armando la entrada de esa compra.
  initialShareOrderId = null,
  // Desde el puesto: «Sin pagar» abre la hoja ya buscando a esa persona, y el
  // aviso de fotos sin revisar la abre en «Con comprobante».
  initialQuery = '',
  initialFilter = 'all',
  initialView = 'pending',
}) {
  const { t, locale } = useI18n()
  const searchId = useId()
  const searchRef = useRef(null)
  const [query, setQuery] = useState(initialQuery)
  const [filter, setFilter] = useState(initialFilter)
  // «Para aprobar» (la fila de siempre) o «Todas las entradas» del evento.
  const [view, setView] = useState(initialView)
  const [allFilter, setAllFilter] = useState('all')
  const [summary, setSummary] = useState(null)
  const [shown, setShown] = useState(ALL_PAGE)
  const [orders, setOrders] = useState([])
  const [dniStatus, setDniStatus] = useState(null)
  const [status, setStatus] = useState('loading')
  const [openId, setOpenId] = useState(null)
  const [workingId, setWorkingId] = useState(null)
  const [failures, setFailures] = useState({})
  const [notices, setNotices] = useState({})
  const [enabled, setEnabled] = useState([])
  const [setAside, setSetAside] = useState(() => new Set())
  const [failedProofs, setFailedProofs] = useState(() => new Set())
  const [photos, setPhotos] = useState({})
  const [emailDrafts, setEmailDrafts] = useState({})
  // Dar de baja: `{ [orderId]: { action: 'reject' | 'cancel', reason } }`.
  const [reasonDrafts, setReasonDrafts] = useState({})
  // Lo rechazado o dado de baja acá, con «Deshacer» por si fue un error.
  const [removed, setRemoved] = useState([])
  const [undoingId, setUndoingId] = useState(null)
  const [copied, setCopied] = useState(false)
  // `{ orderId, name, format, status: 'preparing' | 'ready', files }`.
  const [share, setShare] = useState(null)
  const sharingId = share?.status === 'preparing' ? share.orderId : null
  const pdf = useTicketPdfExport()
  const shareStartedRef = useRef(false)
  // Código de puerta copiado (para dictarlo o pegarlo en WhatsApp).
  const [copiedCode, setCopiedCode] = useState(null)
  const requestRef = useRef(null)
  // Lo aprobado acá no vuelve como pendiente aunque un refresco que salió
  // antes la traiga todavía así.
  const enabledIdsRef = useRef(new Set())
  // Abierta para una persona: si la búsqueda trae una sola compra por
  // resolver, queda desplegada con su botón. Una vez por búsqueda (la que
  // llega del escaneo o la que tipea el guardia), no en cada refresco: si la
  // cierra, el refresco de fondo no se la vuelve a abrir.
  const autoOpenRef = useRef(Boolean(initialQuery))

  const partialDni = isPartialDni(query)
  const searching = Boolean(query.trim()) && !partialDni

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
        const next = await loadQueue(eventSlug, query, { signal: controller.signal, view })
        if (controller.signal.aborted) return
        // En «Todas» lo resuelto vuelve con su estado nuevo; sólo se esconde
        // una pendiente que ya se aprobó o se rechazó acá.
        setOrders(
          next.orders.filter((order) =>
            view === 'all'
              ? !(PENDING_KINDS.has(order.kind) && enabledIdsRef.current.has(order.id))
              : order.kind === 'approved' || !enabledIdsRef.current.has(order.id),
          ),
        )
        setSummary(next.summary ?? null)
        setDniStatus(next.dniStatus ?? null)
        setStatus('ready')
        if (autoOpenRef.current) {
          autoOpenRef.current = false
          // Sólo lo que la puerta resuelve (efectivo, transferencia): en
          // «Todas» también vienen pagos online y compras cerradas.
          const open = next.orders.filter((order) => PENDING_KINDS.has(order.kind))
          if (open.length === 1) setOpenId(open[0].id)
        }
      } catch (error) {
        if (controller.signal.aborted || error?.name === 'AbortError') return
        if (!quiet) setStatus('error')
      } finally {
        if (requestRef.current === request) requestRef.current = null
      }
    },
    [eventSlug, loadQueue, query, view],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => refresh(), query ? SEARCH_DEBOUNCE_MS : 0)
    return () => window.clearTimeout(timer)
  }, [query, refresh])

  // La fila se mueve sola: alguien termina de subir la foto mientras el
  // guardia atiende a otro. Sin recargar a mano ni perder lo que está abierto.
  useEffect(() => {
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === 'visible') refresh({ quiet: true })
      },
      view === 'all' ? ALL_REFRESH_MS : REFRESH_MS,
    )
    return () => window.clearInterval(timer)
  }, [refresh, view])

  function changeView(next) {
    if (next === view || workingId) return
    requestRef.current?.controller.abort()
    requestRef.current = null
    setView(next)
    setOrders([])
    setSummary(null)
    setOpenId(null)
    setShown(ALL_PAGE)
    setStatus('loading')
  }

  useEffect(() => () => requestRef.current?.controller.abort(), [])

  function setFailure(orderId, message) {
    setFailures((current) => ({ ...current, [orderId]: message }))
  }

  function setNotice(orderId, message) {
    setNotices((current) => ({ ...current, [orderId]: message }))
  }

  async function runFor(order, task) {
    if (workingId) return
    const release = acquireDoorBusy()
    setWorkingId(order.id)
    setFailure(order.id, null)
    setNotice(order.id, null)
    try {
      await task()
    } finally {
      setWorkingId(null)
      release()
    }
  }

  function approve(order) {
    return runFor(order, async () => {
      try {
        const photo = photos[order.id]
        let body = {}
        if (order.kind === 'cash') body = { cashCollected: true }
        if (order.kind === 'no_proof') {
          body = photo ? { proofPath: await uploadProof(order.id, photo) } : { withoutProof: true }
        }
        await enableOrder(order.id, body)
        enabledIdsRef.current.add(order.id)
        setEnabled((current) => [
          { id: order.id, name: displayName(order), names: attendeeNames(order) },
          ...current,
        ])
        // En «Todas» queda en la lista con su estado nuevo.
        setOrders((current) =>
          view === 'all'
            ? current.map((item) =>
                item.id === order.id ? { ...item, kind: 'approved', status: 'aprobado' } : item,
              )
            : current.filter((item) => item.id !== order.id),
        )
        setOpenId(null)
        // Listo el que estaba: el buscador queda vacío para el próximo DNI.
        setQuery('')
        searchRef.current?.focus()
      } catch (error) {
        setFailure(order.id, error?.message || t('admin.ticketOrders.doorQueue.enableError'))
      }
    })
  }

  function resend(order) {
    return runFor(order, async () => {
      try {
        const result = await resendOrder(order.id)
        if (result?.mail === 'failed') {
          setFailure(order.id, t('admin.ticketOrders.doorQueue.resendError'))
          return
        }
        setNotice(
          order.id,
          t('admin.ticketOrders.doorQueue.resent', {
            email: result?.emailHint || order.emailHint || '',
          }),
        )
      } catch (error) {
        setFailure(order.id, error?.message || t('admin.ticketOrders.doorQueue.resendError'))
      }
    })
  }

  /**
   * Compartir entrada (12/12): si el mail no llega, la puerta le pasa la
   * entrada por WhatsApp. Primero se arma (imagen, que WhatsApp muestra en el
   * chat; o PDF) y después se envía con un toque aparte: el teléfono sólo
   * abre la hoja de compartir pegado a un toque, y armar lleva segundos.
   */
  async function startShare(orderId, name = '', format = 'png') {
    if (sharingId || pdf.busy) return
    setFailure(orderId, null)
    setShare({ orderId, name, format, status: 'preparing', files: [] })
    try {
      const passes = await fetchPasses(orderId)
      const items = passes
        .filter((pass) => pass.qrToken)
        .map((pass) => guestPassPdfItem(pass, { slug: eventSlug, title: eventTitle }, locale))
      if (items.length === 0) {
        setShare(null)
        setFailure(orderId, t('admin.ticketOrders.doorQueue.shareNone'))
        return
      }
      const holder = name || passes[0]?.attendeeName || ''
      const files = await (prepareFiles ?? pdf.run)({
        items,
        filename: items[0].filename,
        title: eventTitle,
        format,
        prepare: true,
      })
      if (!files?.length) throw new Error(t('admin.ticketOrders.doorQueue.shareError'))
      setShare({ orderId, name: holder, format, status: 'ready', files })
    } catch (error) {
      setShare(null)
      setFailure(orderId, error?.message || t('admin.ticketOrders.doorQueue.shareError'))
    }
  }

  async function sendShare() {
    if (!share?.files?.length) return
    const sent = await shareReady(share.files, { title: eventTitle })
    // Sin hoja de compartir o si el teléfono la negó: se descarga igual.
    if (!sent) await saveFiles(share.files)
  }

  // Desde la Lista de accesos: una sola vez al abrir.
  useEffect(() => {
    if (!initialShareOrderId || shareStartedRef.current) return
    shareStartedRef.current = true
    setOpenId(initialShareOrderId)
    void startShare(initialShareOrderId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialShareOrderId])

  function renderSharePanel() {
    if (!share) return null
    const count = share.files.length
    const ready = share.status === 'ready'
    const shareable = ready && canShare(share.files)
    const otherFormat = share.format === 'png' ? 'pdf' : 'png'
    return (
      <section
        className="door-queue__share-panel"
        aria-label={t('admin.ticketOrders.doorQueue.share')}
      >
        <div className="door-queue__share-head">
          {ready ? (
            <CheckCircle2 size={18} aria-hidden />
          ) : (
            <LoaderCircle size={18} className="door-queue__spin" aria-hidden />
          )}
          <p role="status">
            {ready
              ? t(
                  count > 1
                    ? 'admin.ticketOrders.doorQueue.shareReady_other'
                    : 'admin.ticketOrders.doorQueue.shareReady_one',
                  { name: share.name, count },
                )
              : t('admin.ticketOrders.doorQueue.sharePreparing', { name: share.name })}
          </p>
          <button
            type="button"
            className="door-queue__share-close"
            aria-label={t('admin.ticketOrders.doorQueue.shareClose')}
            onClick={() => setShare(null)}
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        {ready ? (
          <>
            <Button
              type="button"
              className="door-queue__share-send"
              onClick={shareable ? sendShare : () => saveFiles(share.files)}
            >
              {shareable ? <Share2 size={16} aria-hidden /> : <Download size={16} aria-hidden />}
              {shareable
                ? t('admin.ticketOrders.doorQueue.shareSend')
                : t('admin.ticketOrders.doorQueue.shareDownload')}
            </Button>
            <div className="door-queue__share-more">
              {shareable ? (
                <button
                  type="button"
                  className="door-sale__link"
                  onClick={() => saveFiles(share.files)}
                >
                  <Download size={14} aria-hidden />
                  {t('admin.ticketOrders.doorQueue.shareDownload')}
                </button>
              ) : null}
              <button
                type="button"
                className="door-sale__link"
                onClick={() => startShare(share.orderId, share.name, otherFormat)}
              >
                {t(
                  otherFormat === 'pdf'
                    ? 'admin.ticketOrders.doorQueue.shareAsPdf'
                    : 'admin.ticketOrders.doorQueue.shareAsImage',
                )}
              </button>
            </div>
          </>
        ) : null}
      </section>
    )
  }

  function saveEmail(order, event) {
    event.preventDefault()
    return submitEmail(order, String(emailDrafts[order.id] ?? '').trim())
  }

  function submitEmail(order, email) {
    if (!email) return undefined
    return runFor(order, async () => {
      try {
        const result = await changeEmail(order.id, email)
        const hint = result?.emailHint || email
        setOrders((current) =>
          current.map((item) =>
            item.id === order.id ? { ...item, emailHint: hint, mailIssue: null } : item,
          ),
        )
        setEmailDrafts((current) => ({ ...current, [order.id]: undefined }))
        setNotice(order.id, t('admin.ticketOrders.doorQueue.emailSaved', { email: hint }))
        if (result?.mail === 'failed') {
          setFailure(order.id, t('admin.ticketOrders.doorQueue.resendError'))
        }
      } catch (error) {
        setFailure(order.id, error?.message || t('admin.ticketOrders.doorQueue.emailError'))
      }
    })
  }

  function reinstate(order) {
    return runFor(order, async () => {
      try {
        await reinstateOrder(order.id)
        enabledIdsRef.current.delete(order.id)
        setOrders((current) =>
          current.map((item) =>
            item.id === order.id
              ? { ...item, kind: 'approved', status: 'aprobado', reinstatable: false }
              : item,
          ),
        )
        // Sale del filtro «Bajas»: el aviso va arriba, con los demás hechos.
        setRemoved((current) => [
          { id: order.id, name: displayName(order), action: 'cancel', state: 'undone' },
          ...current.filter((item) => item.id !== order.id),
        ])
      } catch (error) {
        setFailure(order.id, error?.message || t('admin.ticketOrders.doorQueue.reinstateError'))
      }
    })
  }

  function openReason(orderId, action, reason = '') {
    setReasonDrafts((current) => ({ ...current, [orderId]: { action, reason } }))
  }

  function closeReason(orderId) {
    setReasonDrafts((current) => ({ ...current, [orderId]: undefined }))
  }

  function remove(order, event) {
    event.preventDefault()
    const draft = reasonDrafts[order.id]
    const reason = String(draft?.reason ?? '').trim()
    if (!draft || reason.length < 3) return undefined
    const action = draft.action
    return runFor(order, async () => {
      try {
        if (action === 'reject') await rejectOrder(order.id, reason)
        else await cancelOrder(order.id, reason)
        enabledIdsRef.current.add(order.id)
        setRemoved((current) => [
          { id: order.id, name: displayName(order), action, state: 'done' },
          ...current.filter((item) => item.id !== order.id),
        ])
        setOrders((current) =>
          view === 'all'
            ? current.map((item) =>
                item.id === order.id
                  ? { ...item, kind: 'closed', reinstatable: action === 'cancel' }
                  : item,
              )
            : current.filter((item) => item.id !== order.id),
        )
        closeReason(order.id)
        setOpenId(null)
      } catch (error) {
        setFailure(
          order.id,
          error?.message ||
            t(
              action === 'reject'
                ? 'admin.ticketOrders.doorQueue.rejectError'
                : 'admin.ticketOrders.doorQueue.cancelError',
            ),
        )
      }
    })
  }

  async function undoRemoval(item) {
    if (undoingId || workingId) return
    const release = acquireDoorBusy()
    setUndoingId(item.id)
    try {
      await reinstateOrder(item.id)
      enabledIdsRef.current.delete(item.id)
      setOrders((current) =>
        current.map((order) =>
          order.id === item.id
            ? { ...order, kind: 'approved', status: 'aprobado', reinstatable: false }
            : order,
        ),
      )
      setRemoved((current) =>
        current.map((entry) =>
          entry.id === item.id ? { ...entry, state: 'undone', error: null } : entry,
        ),
      )
    } catch (error) {
      setRemoved((current) =>
        current.map((entry) =>
          entry.id === item.id ? { ...entry, error: error?.message || '' } : entry,
        ),
      )
    } finally {
      setUndoingId(null)
      release()
    }
  }

  function renderReasonForm(order) {
    const draft = reasonDrafts[order.id]
    const working = workingId === order.id
    const fieldId = `door-queue-reason-${order.id}`
    const reject = draft.action === 'reject'
    return (
      <form className="door-queue__email" onSubmit={(event) => remove(order, event)}>
        <label className="admin-sheet__label" htmlFor={fieldId}>
          {t('admin.ticketOrders.doorQueue.reasonLabel')}
        </label>
        <input
          id={fieldId}
          type="text"
          autoComplete="off"
          required
          minLength={3}
          maxLength={500}
          value={draft.reason}
          onChange={(event) =>
            setReasonDrafts((current) => ({
              ...current,
              [order.id]: { ...draft, reason: event.target.value },
            }))
          }
        />
        <div className="door-queue__actions">
          <Button
            type="submit"
            variant="secondary"
            className="door-queue__danger-btn"
            disabled={busy || draft.reason.trim().length < 3}
          >
            {working ? (
              <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
            ) : (
              <Ban size={16} aria-hidden />
            )}
            {t(
              reject
                ? 'admin.ticketOrders.doorQueue.rejectConfirm'
                : 'admin.ticketOrders.doorQueue.cancelConfirm',
            )}
          </Button>
          <button
            type="button"
            className="door-sale__link"
            disabled={busy}
            onClick={() => closeReason(order.id)}
          >
            {t('admin.ticketOrders.doorQueue.reasonBack')}
          </button>
        </div>
      </form>
    )
  }

  function markMismatch(orderId) {
    setSetAside((current) => new Set(current).add(orderId))
    setOpenId(null)
  }

  function pickPhoto(orderId, event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) setPhotos((current) => ({ ...current, [orderId]: file }))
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

  async function copyCode(code) {
    try {
      await navigator.clipboard.writeText(code)
      setCopiedCode(code)
      window.setTimeout(() => setCopiedCode((current) => (current === code ? null : current)), 2000)
    } catch {
      setCopiedCode(null)
    }
  }

  function renderGateCode(code) {
    const done = copiedCode === code
    return (
      <button
        type="button"
        className={`door-queue__code${done ? ' is-copied' : ''}`}
        onClick={() => copyCode(code)}
        aria-label={t('admin.ticketOrders.doorQueue.copyCode', { code })}
      >
        <span className="door-queue__gate-code">{code}</span>
        <span className="door-queue__code-action" aria-live="polite">
          {done ? <CheckCircle2 size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          {t(
            done
              ? 'admin.ticketOrders.doorQueue.codeCopied'
              : 'admin.ticketOrders.doorQueue.codeCopy',
          )}
        </span>
      </button>
    )
  }

  const pending = orders.filter(
    (order) => order.kind !== 'approved' && order.kind !== 'expired' && !setAside.has(order.id),
  )
  const approved = searching ? orders.filter((order) => order.kind === 'approved') : []
  // Vencidas: sólo buscando y sólo si la persona no tiene otra compra (servidor).
  const expired = searching ? orders.filter((order) => order.kind === 'expired') : []
  const counts = Object.fromEntries(
    FILTERS.map((key) => [
      key,
      key === 'all' ? pending.length : pending.filter((order) => order.kind === key).length,
    ]),
  )
  // Buscando a alguien no se filtra: el DNI puede ser de cualquier tipo.
  const visible =
    searching || filter === 'all' ? pending : pending.filter((order) => order.kind === filter)
  const busy = Boolean(workingId)
  const allView = view === 'all'
  const allCounts = Object.fromEntries(
    ALL_FILTERS.map((key) => [key, orders.filter((order) => matchesAllFilter(order, key)).length]),
  )
  const allVisible = allView ? orders.filter((order) => matchesAllFilter(order, allFilter)) : []

  // El link para la fila sirve para aprobar: en «Todas las entradas» no va.
  const footer = (
    <>
      {allView ? (
        <span aria-hidden />
      ) : (
        <button type="button" className="door-sale__link door-queue__copy" onClick={copyLink}>
          {copied ? <CheckCircle2 size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          <span>
            {copied
              ? t('admin.ticketOrders.doorQueue.copied')
              : t('admin.ticketOrders.doorQueue.copyLink')}
          </span>
        </button>
      )}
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

  function renderFailure(orderId) {
    return failures[orderId] ? (
      <div className="admin-sheet__alert door-sale__error" role="alert">
        <p>{failures[orderId]}</p>
      </div>
    ) : null
  }

  function renderPendingDetail(order, amount) {
    const proofBroken = failedProofs.has(order.id)
    const photo = photos[order.id]
    const working = workingId === order.id
    // Sus personas ya tienen entrada pagada en otra compra: el servidor no la
    // aprueba (409) y acá no se ofrece cobrarla de nuevo.
    const covered = Boolean(order.alreadyCovered)
    const coveredId = `door-queue-covered-${order.id}`
    return (
      <>
        {order.kind === 'proof' ? (
          <figure className="door-queue__proof">
            {proofBroken ? null : (
              <img
                src={proofUrl(order.id)}
                alt={t('admin.ticketOrders.doorQueue.proofAlt', { name: displayName(order) })}
                onError={() => setFailedProofs((current) => new Set(current).add(order.id))}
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
        ) : null}
        {covered ? (
          <p id={coveredId} className="door-queue__instruction door-queue__covered" role="note">
            <CheckCircle2 size={18} aria-hidden />
            {t(
              order.attendees.length > 1
                ? 'admin.ticketOrders.doorQueue.coveredGroup'
                : 'admin.ticketOrders.doorQueue.covered',
              { reference: order.coveredBy || t('admin.ticketOrders.doorQueue.coveredOther') },
            )}
          </p>
        ) : null}
        {order.kind === 'cash' && !covered ? (
          <p className="door-queue__instruction">
            <Banknote size={18} aria-hidden />
            {amount && order.attendees.length > 1
              ? t('admin.ticketOrders.doorQueue.cashCheckGroup', {
                  amount,
                  count: order.attendees.length,
                })
              : amount
                ? t('admin.ticketOrders.doorQueue.cashCheck', { amount })
                : t('admin.ticketOrders.doorQueue.cashCheckNoAmount')}
          </p>
        ) : null}
        {order.kind === 'no_proof' && !covered ? (
          <div className="door-queue__bare">
            <p className="door-queue__instruction">
              <ScanLine size={18} aria-hidden />
              {amount
                ? t('admin.ticketOrders.doorQueue.bareCheck', { amount })
                : t('admin.ticketOrders.doorQueue.bareCheckNoAmount')}
            </p>
            {photo ? (
              <p className="door-queue__photo">
                <CheckCircle2 size={16} aria-hidden />
                <span>{t('admin.ticketOrders.doorQueue.photoReady', { name: photo.name })}</span>
                <button
                  type="button"
                  className="door-sale__link"
                  disabled={busy}
                  onClick={() => setPhotos((current) => ({ ...current, [order.id]: null }))}
                >
                  <X size={14} aria-hidden />
                  {t('admin.ticketOrders.doorQueue.photoRemove')}
                </button>
              </p>
            ) : (
              <div className="door-sale__proof-actions">
                <label className="door-sale__proof-pick door-sale__proof-pick--camera">
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    disabled={busy}
                    onChange={(event) => pickPhoto(order.id, event)}
                  />
                  <Camera size={20} aria-hidden />
                  {t('admin.ticketOrders.doorQueue.photoTake')}
                </label>
                <label className="door-sale__proof-pick">
                  <input
                    type="file"
                    accept={PROOF_ACCEPT}
                    disabled={busy}
                    onChange={(event) => pickPhoto(order.id, event)}
                  />
                  <Paperclip size={18} aria-hidden />
                  {t('admin.ticketOrders.doorQueue.photoChoose')}
                </label>
              </div>
            )}
            <p className="door-queue__hint">{t('admin.ticketOrders.doorQueue.photoOptional')}</p>
          </div>
        ) : null}
        {order.duplicateOf ? (
          <p className="door-queue__duplicate" role="note">
            <Copy size={16} aria-hidden />
            <span>
              {t('admin.ticketOrders.doorQueue.duplicateNote', {
                reference: shortReference(order.duplicateOf.reference),
                when: order.duplicateOf.createdAt
                  ? formatRelativeTime(order.duplicateOf.createdAt, locale)
                  : '—',
                entered: order.duplicateOf.entered ?? 0,
                total: order.duplicateOf.total ?? 0,
              })}
            </span>
          </p>
        ) : null}
        {renderFailure(order.id)}
        {reasonDrafts[order.id] ? (
          renderReasonForm(order)
        ) : (
          <div className="door-queue__actions">
            {order.duplicateOf ? (
              <Button
                type="button"
                variant="secondary"
                className="door-queue__danger-btn"
                disabled={busy}
                onClick={() =>
                  openReason(
                    order.id,
                    'reject',
                    t('admin.ticketOrders.doorQueue.duplicateReason', {
                      reference: order.duplicateOf.reference ?? '',
                    }),
                  )
                }
              >
                <Ban size={16} aria-hidden />
                {t('admin.ticketOrders.doorQueue.duplicateReject')}
              </Button>
            ) : null}
            <Button
              type="button"
              variant={order.duplicateOf ? 'secondary' : undefined}
              onClick={() => approve(order)}
              disabled={busy || covered}
              aria-describedby={covered ? coveredId : undefined}
            >
              {working ? (
                <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
              ) : (
                <CheckCircle2 size={16} aria-hidden />
              )}
              {working
                ? t('admin.ticketOrders.doorQueue.enabling')
                : order.kind === 'cash'
                  ? amount && order.attendees.length > 1
                    ? t('admin.ticketOrders.doorQueue.enableCashGroup', {
                        amount,
                        count: order.attendees.length,
                      })
                    : amount
                      ? t('admin.ticketOrders.doorQueue.enableCash', { amount })
                      : t('admin.ticketOrders.doorQueue.enableCashNoAmount')
                  : t('admin.ticketOrders.doorQueue.enable')}
            </Button>
            <button
              type="button"
              className="door-sale__link"
              disabled={busy}
              onClick={() => markMismatch(order.id)}
            >
              {t('admin.ticketOrders.doorQueue.mismatch')}
            </button>
            {/* Con la duplicada, su rechazo ya está arriba con el motivo listo. */}
            {order.duplicateOf ? null : (
              <button
                type="button"
                className="door-sale__link door-queue__danger"
                disabled={busy}
                onClick={() => openReason(order.id, 'reject')}
              >
                {t('admin.ticketOrders.doorQueue.reject')}
              </button>
            )}
          </div>
        )}
      </>
    )
  }

  function renderApprovedDetail(order) {
    const working = workingId === order.id
    const draft = emailDrafts[order.id]
    const emailFieldId = `door-queue-email-${order.id}`
    // Con el mail completo (Administrador de Seguridad), un dominio mal
    // tipeado se arregla de un toque: se corrige y se reenvía.
    const typoFix =
      order.mailIssue && order.emailHint && !order.emailHint.includes('•')
        ? suggestEmailFix(order.emailHint)
        : null
    const draftFix = draft ? suggestEmailFix(draft) : null
    const shareButton = (
      <Button
        type="button"
        variant={order.mailIssue ? 'primary' : 'secondary'}
        onClick={() => startShare(order.id, displayName(order))}
        disabled={busy || Boolean(sharingId) || pdf.busy}
      >
        {sharingId === order.id ? (
          <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
        ) : (
          <Share2 size={16} aria-hidden />
        )}
        {sharingId === order.id
          ? t('admin.ticketOrders.doorQueue.sharing')
          : t('admin.ticketOrders.doorQueue.share')}
      </Button>
    )
    return (
      <>
        {order.mailIssue ? (
          <div className="admin-sheet__alert door-queue__mail-issue" role="note">
            <MailWarning size={18} aria-hidden />
            <p>
              {t(
                order.emailHint
                  ? 'admin.ticketOrders.doorQueue.mailIssue'
                  : 'admin.ticketOrders.doorQueue.mailIssueNoEmail',
                {
                  email: order.emailHint,
                  reason: t(
                    `admin.ticketOrders.doorQueue.mailReason.${order.mailIssue.status in MAIL_REASONS ? order.mailIssue.status : 'failed'}`,
                  ),
                },
              )}
            </p>
            {typoFix ? (
              <button
                type="button"
                className="door-sale__email-fix"
                disabled={busy}
                onClick={() => submitEmail(order, typoFix)}
              >
                {t('admin.ticketOrders.doorQueue.fixTypoResend', { email: typoFix })}
              </button>
            ) : null}
          </div>
        ) : (
          <p className="door-queue__instruction">
            <Mail size={18} aria-hidden />
            {order.emailHint
              ? t('admin.ticketOrders.doorQueue.approvedTo', { email: order.emailHint })
              : t('admin.ticketOrders.doorQueue.approvedNoEmail')}
          </p>
        )}
        {notices[order.id] ? (
          <p className="door-queue__notice" role="status">
            <CheckCircle2 size={16} aria-hidden />
            {notices[order.id]}
          </p>
        ) : null}
        {renderFailure(order.id)}
        {reasonDrafts[order.id] ? (
          renderReasonForm(order)
        ) : draft === undefined ? (
          <div className="door-queue__actions">
            {/* Mail rebotado: compartir por WhatsApp va primero (reenviar puede
                volver a rebotar). Sin problema de mail, reenviar es lo principal. */}
            {order.mailIssue ? shareButton : null}
            <Button
              type="button"
              variant={order.mailIssue ? 'secondary' : 'primary'}
              onClick={() => resend(order)}
              disabled={busy}
            >
              {working ? (
                <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
              ) : (
                <Mail size={16} aria-hidden />
              )}
              {working
                ? t('admin.ticketOrders.doorQueue.resending')
                : t(
                    order.mailIssue
                      ? 'admin.ticketOrders.doorQueue.resendAnyway'
                      : 'admin.ticketOrders.doorQueue.resend',
                  )}
            </Button>
            {order.mailIssue ? null : shareButton}
            <button
              type="button"
              className="door-sale__link"
              disabled={busy}
              onClick={() => setEmailDrafts((current) => ({ ...current, [order.id]: '' }))}
            >
              {t('admin.ticketOrders.doorQueue.fixEmail')}
            </button>
            <button
              type="button"
              className="door-sale__link door-queue__danger"
              disabled={busy}
              onClick={() => openReason(order.id, 'cancel')}
            >
              {t('admin.ticketOrders.doorQueue.cancelTicket')}
            </button>
          </div>
        ) : (
          <form className="door-queue__email" onSubmit={(event) => saveEmail(order, event)}>
            <label className="admin-sheet__label" htmlFor={emailFieldId}>
              {t('admin.ticketOrders.doorQueue.emailLabel')}
            </label>
            <input
              id={emailFieldId}
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={draft}
              onChange={(event) =>
                setEmailDrafts((current) => ({ ...current, [order.id]: event.target.value }))
              }
            />
            {draftFix ? (
              <button
                type="button"
                className="door-sale__email-fix"
                disabled={busy}
                onClick={() => setEmailDrafts((current) => ({ ...current, [order.id]: draftFix }))}
              >
                {t('admin.ticketOrders.doorSale.emailFix', { email: draftFix })}
              </button>
            ) : null}
            <div className="door-queue__actions">
              <Button type="submit" disabled={busy || !draft.trim()}>
                {working ? (
                  <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
                ) : (
                  <Mail size={16} aria-hidden />
                )}
                {t('admin.ticketOrders.doorQueue.emailSave')}
              </Button>
              <button
                type="button"
                className="door-sale__link"
                disabled={busy}
                onClick={() => setEmailDrafts((current) => ({ ...current, [order.id]: undefined }))}
              >
                {t('admin.ticketOrders.doorQueue.emailCancel')}
              </button>
            </div>
          </form>
        )}
      </>
    )
  }

  function renderExpiredDetail(order) {
    const transfer = order.channel !== 'cash_pitbull'
    return (
      <p className="door-queue__instruction">
        <Ban size={18} aria-hidden />
        {t(
          transfer
            ? 'admin.ticketOrders.doorQueue.expiredTransfer'
            : 'admin.ticketOrders.doorQueue.expiredCash',
        )}
      </p>
    )
  }

  function renderClosedDetail(order) {
    const working = workingId === order.id
    return (
      <>
        <p className="door-queue__instruction">
          <Ban size={18} aria-hidden />
          {t('admin.ticketOrders.doorQueue.closedDetail')}
        </p>
        {renderFailure(order.id)}
        {order.reinstatable ? (
          <div className="door-queue__actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => reinstate(order)}
              disabled={busy}
            >
              {working ? (
                <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
              ) : (
                <CheckCircle2 size={16} aria-hidden />
              )}
              {working
                ? t('admin.ticketOrders.doorQueue.reinstating')
                : t('admin.ticketOrders.doorQueue.reinstate')}
            </Button>
          </div>
        ) : null}
      </>
    )
  }

  function renderOnlineDetail() {
    return (
      <p className="door-queue__instruction">
        <Banknote size={18} aria-hidden />
        {t('admin.ticketOrders.doorQueue.onlineDetail')}
      </p>
    )
  }

  function renderItem(order) {
    const open = openId === order.id
    const panelId = `door-queue-${order.id}`
    const amount = Number.isFinite(Number(order.amount))
      ? money(Number(order.amount), locale, order.currency || 'ARS')
      : null
    const when = order.proofUploadedAt || order.createdAt
    const enteredCount = (order.attendees ?? []).filter((attendee) => attendee.entered).length
    const several = order.attendees.length > 1
    const single = several ? null : order.attendees[0]
    // Un solo estado por fila: el mail rebotado manda (hay algo que hacer),
    // después «Ya tiene entrada» (no se cobra), después quién ya entró; el tipo no se repite si el filtro ya lo dice.
    const badge = order.mailIssue
      ? { tone: 'mail', label: t('admin.ticketOrders.doorQueue.mailIssueBadge') }
      : order.alreadyCovered
        ? { tone: 'covered', label: t('admin.ticketOrders.doorQueue.coveredBadge') }
        : enteredCount > 0
          ? {
              tone: 'entered',
              label: `${t('admin.ticketOrders.doorQueue.entered')}${
                several ? ` ${enteredCount}/${order.attendees.length}` : ''
              }`,
            }
          : order.duplicateOf
            ? { tone: 'duplicate', label: t('admin.ticketOrders.doorQueue.duplicateBadge') }
            : allView && allFilter === order.kind
              ? null
              : { tone: order.kind, label: t(`admin.ticketOrders.doorQueue.kind.${order.kind}`) }
    // El monto es para cobrar: en la fila sólo si falta cobrarlo (una compra
    // ya cubierta no se cobra).
    const collect = PENDING_KINDS.has(order.kind) && !order.alreadyCovered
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
            {order.boughtByQuery ? (
              <small className="door-queue__buyer">
                {t('admin.ticketOrders.doorQueue.boughtBy', {
                  name: order.buyerName,
                  count: order.attendees.length,
                })}
              </small>
            ) : null}
            <small>{attendeeSummary(order)}</small>
          </span>
          <span className="door-queue__meta">
            {badge ? (
              <span className={`door-queue__kind door-queue__kind--${badge.tone}`}>
                {badge.label}
              </span>
            ) : null}
            {amount && collect ? <strong>{amount}</strong> : null}
            {when ? <small>{formatRelativeTime(when, locale)}</small> : null}
          </span>
        </button>
        {open ? (
          <div id={panelId} className="door-queue__detail">
            {amount && !collect ? (
              <p className="door-queue__total">
                {t('admin.ticketOrders.doorQueue.total', { amount })}
              </p>
            ) : null}
            {several ? (
              <ul className="door-queue__attendees">
                {order.attendees.map((attendee, index) => (
                  <li key={`${attendee.name}-${index}`}>
                    <span className="door-queue__attendee">
                      {attendee.name}
                      {attendee.dniTail ? ` · DNI\u00a0${attendee.dniTail}` : ''}
                    </span>
                    {attendee.gateCode ? renderGateCode(attendee.gateCode) : null}
                    {attendee.entered ? (
                      <span className="door-queue__entered">
                        <DoorOpen size={14} aria-hidden />
                        {t('admin.ticketOrders.doorQueue.entered')}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : single && (single.gateCode || single.entered) ? (
              // Una sola persona: el nombre ya está en la fila; queda el código.
              <div className="door-queue__code-line">
                {single.gateCode ? (
                  <span className="door-queue__code-label">
                    {t('admin.ticketOrders.doorQueue.gateCodeLabel')}
                  </span>
                ) : null}
                {single.gateCode ? renderGateCode(single.gateCode) : null}
                {single.entered ? (
                  <span className="door-queue__entered">
                    <DoorOpen size={14} aria-hidden />
                    {t('admin.ticketOrders.doorQueue.entered')}
                  </span>
                ) : null}
              </div>
            ) : null}
            {order.kind === 'approved'
              ? renderApprovedDetail(order)
              : order.kind === 'expired'
                ? renderExpiredDetail(order)
                : order.kind === 'closed'
                  ? renderClosedDetail(order)
                  : order.kind === 'online'
                    ? renderOnlineDetail()
                    : renderPendingDetail(order, amount)}
          </div>
        ) : null}
      </li>
    )
  }

  return (
    <AdminSheet
      className="door-sale door-queue"
      eyebrow={eventTitle || null}
      icon={QrCode}
      title={t(
        allView ? 'admin.ticketOrders.doorQueue.allTitle' : 'admin.ticketOrders.doorQueue.title',
      )}
      description={t(
        allView ? 'admin.ticketOrders.doorQueue.allLead' : 'admin.ticketOrders.doorQueue.lead',
      )}
      busy={busy}
      onClose={onClose}
      initialFocusRef={searchRef}
      footer={footer}
    >
      <div
        className="door-queue__views"
        role="group"
        aria-label={t('admin.ticketOrders.doorQueue.views.label')}
      >
        {['pending', 'all'].map((key) => (
          <button
            key={key}
            type="button"
            className={`door-queue__view${view === key ? ' is-active' : ''}`}
            aria-pressed={view === key}
            disabled={busy}
            onClick={() => changeView(key)}
          >
            {t(`admin.ticketOrders.doorQueue.views.${key}`)}
          </button>
        ))}
      </div>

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
          onChange={(event) => {
            autoOpenRef.current = true
            setQuery(event.target.value)
          }}
        />
        {partialDni ? (
          <p className="door-queue__hint">{t('admin.ticketOrders.doorQueue.partialDni')}</p>
        ) : null}
      </div>

      {allView && summary ? (
        <dl
          className="door-queue__summary"
          aria-label={t('admin.ticketOrders.doorQueue.summary.label')}
        >
          {SUMMARY_KEYS.map((key) => (
            <div
              key={key}
              className={`door-queue__stat${key === 'mailIssues' && summary[key] > 0 ? ' is-warning' : ''}`}
            >
              <dt>{t(`admin.ticketOrders.doorQueue.summary.${key}`)}</dt>
              <dd>{summary[key] ?? 0}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {allView ? (
        <div
          className="door-queue__filters"
          role="group"
          aria-label={t('admin.ticketOrders.doorQueue.filtersLabel')}
        >
          {ALL_FILTERS.map((key) => (
            <button
              key={key}
              type="button"
              className={`door-queue__filter${allFilter === key ? ' is-active' : ''}`}
              aria-pressed={allFilter === key}
              onClick={() => {
                setAllFilter(key)
                setShown(ALL_PAGE)
              }}
            >
              <span>{t(`admin.ticketOrders.doorQueue.allFilter.${key}`)}</span>
              <span className="door-queue__filter-count">{allCounts[key]}</span>
            </button>
          ))}
        </div>
      ) : (
        <div
          className="door-queue__filters"
          role="group"
          aria-label={t('admin.ticketOrders.doorQueue.filtersLabel')}
        >
          {FILTERS.map((key) => (
            <button
              key={key}
              type="button"
              className={`door-queue__filter${filter === key ? ' is-active' : ''}`}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              <span>{t(`admin.ticketOrders.doorQueue.filter.${key}`)}</span>
              <span className="door-queue__filter-count">{counts[key]}</span>
            </button>
          ))}
        </div>
      )}

      {removed.length > 0 ? (
        <ul className="door-queue__done" aria-label={t('admin.ticketOrders.doorQueue.doneLabel')}>
          {removed.map((item) => (
            <li
              key={item.id}
              role="status"
              className={item.state === 'undone' ? undefined : 'door-queue__removed'}
            >
              {item.state === 'undone' ? (
                <CheckCircle2 size={18} aria-hidden />
              ) : (
                <Ban size={18} aria-hidden />
              )}
              <span>
                {item.state === 'undone'
                  ? t('admin.ticketOrders.doorQueue.undone', { name: item.name })
                  : t(
                      item.action === 'reject'
                        ? 'admin.ticketOrders.doorQueue.rejected'
                        : 'admin.ticketOrders.doorQueue.cancelled',
                      { name: item.name },
                    )}
                {item.error !== undefined && item.error !== null ? (
                  <small className="door-queue__undo-error">
                    {t('admin.ticketOrders.doorQueue.undoError', { message: item.error })}
                  </small>
                ) : null}
              </span>
              {item.state === 'done' && item.action === 'cancel' ? (
                <button
                  type="button"
                  className="door-sale__link"
                  disabled={Boolean(undoingId) || busy}
                  onClick={() => undoRemoval(item)}
                >
                  {undoingId === item.id
                    ? t('admin.ticketOrders.doorQueue.undoing')
                    : t('admin.ticketOrders.doorQueue.undo')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {enabled.length > 0 ? (
        <ul className="door-queue__done" aria-label={t('admin.ticketOrders.doorQueue.doneLabel')}>
          {enabled.map((item) => (
            <li key={item.id} role="status">
              <CheckCircle2 size={18} aria-hidden />
              <span>
                {item.names?.length > 1
                  ? t('admin.ticketOrders.doorQueue.enabledGroup', {
                      count: item.names.length,
                      names: listNames(item.names, locale),
                    })
                  : t('admin.ticketOrders.doorQueue.enabled', { name: item.name })}
                {failures[item.id] ? (
                  <small className="door-queue__undo-error" role="alert">
                    {failures[item.id]}
                  </small>
                ) : null}
              </span>
              <button
                type="button"
                className="door-sale__link door-queue__share"
                disabled={busy || Boolean(sharingId) || pdf.busy}
                aria-label={t('admin.ticketOrders.doorQueue.shareFor', { name: item.name })}
                onClick={() => startShare(item.id, item.name)}
              >
                {sharingId === item.id ? (
                  <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
                ) : (
                  <Share2 size={16} aria-hidden />
                )}
                {t('admin.ticketOrders.doorQueue.shareShort')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {renderSharePanel()}

      {pdf.job
        ? createPortal(
            <div className="ticket-pdf-stage" ref={pdf.stageRef} aria-hidden>
              {pdf.job.items.map((item) => (
                <TicketPdfSheet key={item.ticket.id} {...item.props} heroSrc={pdf.job.heroSrc} />
              ))}
            </div>,
            document.body,
          )
        : null}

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
        ) : allView ? (
          allVisible.length === 0 && query.trim() && dniStatus && status === 'ready' ? (
            <DniStatusCard dniStatus={dniStatus} query={query.trim()} />
          ) : allVisible.length === 0 ? (
            <div className="door-queue__state">
              <p>
                <strong>
                  {query.trim()
                    ? t('admin.ticketOrders.doorQueue.noMatch', { query: query.trim() })
                    : orders.length === 0
                      ? t('admin.ticketOrders.doorQueue.allEmpty')
                      : t('admin.ticketOrders.doorQueue.allFilterEmpty')}
                </strong>
              </p>
              {query.trim() ? <p>{t('admin.ticketOrders.doorQueue.noMatchHint')}</p> : null}
            </div>
          ) : (
            <>
              <ul className="door-queue__list">{allVisible.slice(0, shown).map(renderItem)}</ul>
              {allVisible.length > shown ? (
                <button
                  type="button"
                  className="door-sale__link door-queue__more"
                  onClick={() => setShown((current) => current + ALL_PAGE)}
                >
                  {t('admin.ticketOrders.doorQueue.showMore', {
                    count: Math.min(ALL_PAGE, allVisible.length - shown),
                  })}
                </button>
              ) : null}
            </>
          )
        ) : visible.length === 0 &&
          approved.length === 0 &&
          expired.length === 0 &&
          query.trim() &&
          dniStatus &&
          status === 'ready' ? (
          <DniStatusCard dniStatus={dniStatus} query={query.trim()} />
        ) : visible.length === 0 && approved.length === 0 && expired.length === 0 ? (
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
          <>
            {visible.length > 0 ? (
              <ul className="door-queue__list">{visible.map(renderItem)}</ul>
            ) : null}
            {approved.length > 0 ? (
              <section
                className="door-queue__approved"
                aria-label={t('admin.ticketOrders.doorQueue.approvedLabel')}
              >
                <h3 className="door-queue__heading">
                  {t('admin.ticketOrders.doorQueue.approvedLabel')}
                </h3>
                <ul className="door-queue__list">{approved.map(renderItem)}</ul>
              </section>
            ) : null}
            {expired.length > 0 ? (
              <section
                className="door-queue__approved"
                aria-label={t('admin.ticketOrders.doorQueue.expiredLabel')}
              >
                <h3 className="door-queue__heading">
                  {t('admin.ticketOrders.doorQueue.expiredLabel')}
                </h3>
                <ul className="door-queue__list">{expired.map(renderItem)}</ul>
              </section>
            ) : null}
          </>
        )}
        {setAside.size > 0 ? (
          <p className="door-queue__hint">{t('admin.ticketOrders.doorQueue.mismatchNote')}</p>
        ) : null}
      </div>
    </AdminSheet>
  )
}

/**
 * Un DNI entero que no aparece: quién es y a dónde mandarlo. Sin el nombre (o
 * con "nadie") dice qué DNI se buscó, para que el guardia lo coteje.
 */
function DniStatusCard({ dniStatus, query }) {
  const { t, locale } = useI18n()
  const view = DNI_STATUS_VIEW[dniStatus.status] ?? DNI_STATUS_VIEW.none
  const key = DNI_STATUS_VIEW[dniStatus.status] ? dniStatus.status : 'none'
  const Icon = view.icon
  const amount =
    Number.isFinite(Number(dniStatus.amount)) && dniStatus.amount !== null
      ? money(Number(dniStatus.amount), locale, dniStatus.currency || 'ARS')
      : null
  const params = {
    name: dniStatus.name || t('admin.ticketOrders.doorQueue.dni.someone'),
    amount,
    query,
  }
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
            {t(
              `admin.ticketOrders.doorQueue.dni.${key}.${amount ? 'titleAmount' : 'title'}`,
              params,
            )}
          </strong>
        </p>
        <p>{t(`admin.ticketOrders.doorQueue.dni.${key}.hint`, params)}</p>
      </div>
    </div>
  )
}

const MAIL_REASONS = { bounced: true, suppressed: true, failed: true, rejected: true }

function displayName(order) {
  return order.attendees?.[0]?.name || order.buyerName || order.reference || ''
}

/**
 * La línea de la fila. Con una o dos personas, tipo y final del DNI de cada
 * una; con un grupo, los tipos contados ("5 × GENERAL"): el detalle por
 * persona ya está en la lista que se abre.
 */
function attendeeSummary(order) {
  const attendees = order.attendees ?? []
  if (attendees.length <= 2) {
    return attendees
      .map((attendee) =>
        // Espacio duro: «DNI» y sus dígitos no se separan en dos renglones.
        [attendee.ticketType, attendee.dniTail && `DNI\u00a0${attendee.dniTail}`]
          .filter(Boolean)
          .join(' · '),
      )
      .join(' / ')
  }
  const counts = new Map()
  for (const attendee of attendees) {
    const type = attendee.ticketType || '—'
    counts.set(type, (counts.get(type) ?? 0) + 1)
  }
  return [...counts].map(([type, count]) => `${count} × ${type}`).join(' / ')
}

function attendeeNames(order) {
  return (order.attendees ?? []).map((attendee) => attendee.name).filter(Boolean)
}

/** "Maira, Perla y Juan": la lista como se dice, en el idioma del panel. */
function listNames(names, locale) {
  try {
    return new Intl.ListFormat(locale === 'en' ? 'en' : 'es', {
      style: 'long',
      type: 'conjunction',
    }).format(names)
  } catch {
    return names.join(', ')
  }
}
