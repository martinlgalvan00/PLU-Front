import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Ban, ExternalLink, FileWarning, Flag, BadgeCheck, Trash2, Undo2, X, XCircle } from 'lucide-react'
import Button from '../ui/Button.jsx'
import PaymentReviewInsights from './PaymentReviewInsights.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatRejectionActor } from '../../lib/paymentAudit.js'
import { getAthletePaymentProofUrl } from '../../services/athleteApi.js'
import { getTicketPaymentProofUrl } from '../../services/ticketApi.js'
import {
  PROOF_OVERRIDE_REASON_MIN_LENGTH,
  isProofOverrideReasonValid,
} from '../../services/paymentValidationService.js'
import { trapTab } from './useAdminModal.js'

function splitAttendeeLine(line) {
  const text = String(line ?? '').trim()
  const match = text.match(/^(.*)\s+\(([^)]+)\)\s*$/)
  if (!match) return { name: text, document: '' }
  return { name: match[1].trim(), document: match[2].trim() }
}

// Acciones que piden motivo antes de confirmar. Todas comparten el mismo
// formulario; cambia qué se avisa y qué handler recibe el motivo.
const REASON_MIN_LENGTH = 3
const REASON_MAX_LENGTH = 500
const CHECKLIST_KEYS = ['amount', 'recipient', 'date']
const EMPTY_CHECKLIST = Object.freeze({ amount: false, recipient: false, date: false })

function guessProofKind(...sources) {
  for (const source of sources) {
    const path = String(source ?? '')
      .split('?')[0]
      .toLowerCase()
    if (/\.(png|jpe?g|gif|webp|bmp|svg)$/.test(path)) return 'image'
    if (/\.pdf$/.test(path)) return 'pdf'
  }
  return 'unknown'
}

/**
 * Revisión de un pago desde la cola operativa.
 * `validate` muestra el comprobante y pide confirmación.
 * `view` solo inspecciona el adjunto; no acredita.
 * `settle` acredita a mano una orden que el proveedor dio por perdida: mismo
 * comprobante y misma revisión, pero exige motivo porque es la única acción del
 * panel que suma un cobro al reporte financiero sin confirmación de Mercado
 * Pago. Es un modo del mismo diálogo y no un componente aparte porque la
 * evidencia que hay que mirar antes de decidir es exactamente la misma.
 *
 * `onTrashProof` (opcional) ofrece, sólo en `view` y sólo si el item trae
 * `canTrashProof`, mover el comprobante de una orden ya resuelta a la papelera.
 * Es reversible mientras el archivo siga ahí, pero deja la orden sin archivo, así
 * que pide una confirmación en el mismo lugar. Quien lo pasa decide el permiso y
 * qué hacer después (normalmente cerrar y recargar); si rechaza, el mensaje se
 * muestra acá.
 *
 * Revisión de transferencias de atletas (opcionales, los pasa quien decide el
 * permiso y la elegibilidad de la orden):
 * - `loadReviewContext()` trae lo que se compara contra el comprobante
 *   (repetidos, datos esperados, historial). Cuando está, aprobar una
 *   transferencia con archivo exige tildar el checklist, que viaja a
 *   `onConfirm({ checklist })` y queda en la auditoría.
 * - `onCancelOrder(reason)` y `onFlagProof(reason)` cierran una orden abierta
 *   (modo `validate`); `onRevokeApproval({ reason, flagProof })` anula una
 *   aprobación (modo `view`). Igual que `onReject`, el resultado y el error los
 *   maneja quien los pasa, vía `busy` y `error`.
 */
export default function PaymentValidationDialog({
  item,
  mode = 'validate',
  busy = false,
  error = '',
  onCancel,
  onConfirm,
  onReject,
  onTrashProof,
  loadReviewContext,
  onCancelOrder,
  onFlagProof,
  onRevokeApproval,
}) {
  const { locale, t } = useI18n()
  const titleId = useId()
  const descriptionId = useId()
  const reasonId = useId()
  const settleReasonId = useId()
  const settleReferenceId = useId()
  const overrideReasonId = useId()
  const panelRef = useRef(null)
  const checklistId = useId()
  const flagOnRevokeId = useId()
  const dialogStateRef = useRef({ busy, onCancel, pendingAction: null, confirmingTrash: false })

  const proofPath =
    typeof item?.paymentProofPath === 'string'
      ? item.paymentProofPath.trim()
      : item?.paymentProofPath
  const hasProof = Boolean(item?.hasProof || proofPath)
  // La bandeja ya firmó la URL de las filas abiertas: cuando viaja en el item,
  // el comprobante se dibuja en el primer render y no hay spinner que esperar.
  const preloadedProofUrl = item?.proofUrl ?? null
  const [proofUrl, setProofUrl] = useState(preloadedProofUrl)
  const [proofLoading, setProofLoading] = useState(hasProof && !preloadedProofUrl)
  const [proofError, setProofError] = useState('')
  const [imageFailed, setImageFailed] = useState(false)
  const [imageExpanded, setImageExpanded] = useState(false)
  // null | 'reject' | 'cancel' | 'flag' | 'revoke'
  const [pendingAction, setPendingAction] = useState(null)
  const [confirmingTrash, setConfirmingTrash] = useState(false)
  const [trashing, setTrashing] = useState(false)
  const [trashError, setTrashError] = useState('')
  const [actionReason, setActionReason] = useState('')
  const [flagOnRevoke, setFlagOnRevoke] = useState(false)
  const [checklist, setChecklist] = useState(EMPTY_CHECKLIST)
  const [review, setReview] = useState(loadReviewContext ? { status: 'loading' } : null)
  const [settleReason, setSettleReason] = useState('')
  const [settleReference, setSettleReference] = useState('')
  const [overrideReason, setOverrideReason] = useState('')
  const actionReasonValid = actionReason.trim().length >= REASON_MIN_LENGTH
  const settleReasonValid = settleReason.trim().length >= 3
  const overrideReasonValid = isProofOverrideReasonValid(overrideReason)
  dialogStateRef.current = { busy: busy || trashing, onCancel, pendingAction, confirmingTrash }

  useEffect(() => {
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.querySelector('.payment-validation-dialog__actions button')?.focus()

    function handleKeyDown(event) {
      if (event.key === 'Escape' && !dialogStateRef.current.busy) {
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        if (dialogStateRef.current.pendingAction) {
          setPendingAction(null)
          return
        }
        // Escape cierra primero la confirmación pendiente, no todo el diálogo.
        if (dialogStateRef.current.confirmingTrash) {
          setConfirmingTrash(false)
          return
        }
        dialogStateRef.current.onCancel()
        return
      }

      trapTab(event, panelRef.current)
    }

    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', handleKeyDown, true)
      previousFocus?.focus?.()
    }
  }, [])

  useEffect(() => {
    if (!item || !hasProof) {
      setProofLoading(false)
      return undefined
    }

    setImageFailed(false)
    setImageExpanded(false)
    if (preloadedProofUrl) {
      setProofUrl(preloadedProofUrl)
      setProofLoading(false)
      setProofError('')
      return undefined
    }

    let cancelled = false
    setProofLoading(true)
    setProofError('')
    setProofUrl(null)

    const load = item.paymentId
      ? getAthletePaymentProofUrl(item.paymentId)
      : getTicketPaymentProofUrl(item.orderId)

    void load
      .then((url) => {
        if (cancelled) return
        setProofUrl(url)
      })
      .catch((loadError) => {
        if (cancelled) return
        setProofError(loadError?.message ?? t('admin.paymentValidation.proofError'))
      })
      .finally(() => {
        if (!cancelled) setProofLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [hasProof, item, preloadedProofUrl, t])

  // El formulario de la acción aparece debajo del comprobante: llevar el foco
  // al motivo lo deja a la vista y evita buscarlo scrolleando.
  useEffect(() => {
    if (!pendingAction) return
    document.getElementById(reasonId)?.focus()
  }, [pendingAction, reasonId])

  // El contexto se pide una vez por orden; `loadReviewContext` suele ser una
  // flecha nueva en cada render del padre, por eso no entra en las dependencias.
  const reviewLoaderRef = useRef(loadReviewContext)
  reviewLoaderRef.current = loadReviewContext
  const reviewOrderId = item?.paymentId ?? null
  const reviewEnabled = Boolean(loadReviewContext)
  useEffect(() => {
    if (!reviewEnabled || !reviewOrderId) return undefined
    let cancelled = false
    setReview({ status: 'loading' })
    Promise.resolve()
      .then(() => reviewLoaderRef.current())
      .then((data) => {
        if (!cancelled) setReview({ status: 'ready', data })
      })
      .catch((loadError) => {
        if (!cancelled) setReview({ status: 'error', error: loadError?.message ?? '' })
      })
    return () => {
      cancelled = true
    }
  }, [reviewEnabled, reviewOrderId])

  // Entradas: con el comprobante ya abierto el foco pasa a Confirmar, así la
  // cola se valida mirando y apretando Enter (arrancaba en Cancelar: un Enter
  // cerraba el diálogo). Una vez por orden; si la persona movió el foco o abrió
  // rechazar, no se lo saca.
  const ticketQueueItem =
    mode === 'validate' &&
    (item?.type === 'ticket' || item?.type === 'ticket_order') &&
    !item?.requiresProofOverride
  const ticketProofReady =
    (hasProof && !proofLoading && Boolean(proofUrl) && !proofError) || Boolean(item?.cashAtPitbull)
  const confirmFocusedRef = useRef(false)
  useEffect(() => {
    if (!ticketQueueItem || !ticketProofReady || pendingAction || busy) return
    if (confirmFocusedRef.current) return
    const panel = panelRef.current
    const active = document.activeElement
    // Sólo si el foco sigue donde lo dejó la apertura (el pie o el panel).
    if (active && panel?.contains(active) && !active.closest('.payment-validation-dialog__actions')) {
      return
    }
    const confirm = panel?.querySelector('[data-approve-action]')
    if (confirm && !confirm.disabled) {
      confirmFocusedRef.current = true
      confirm.focus()
    }
  }, [busy, pendingAction, ticketProofReady, ticketQueueItem])

  if (!item) return null

  const isView = mode === 'view'
  const isSettle = mode === 'settle'
  const canTrashProof =
    Boolean(onTrashProof) && isView && hasProof && item.canTrashProof === true

  async function handleTrashProof() {
    setTrashing(true)
    setTrashError('')
    try {
      await onTrashProof()
    } catch (trashFailure) {
      setTrashError(trashFailure?.message || t('admin.paymentValidation.trashProofError'))
      setConfirmingTrash(false)
    } finally {
      setTrashing(false)
    }
  }
  const needsProofOverride = Boolean(item.requiresProofOverride) && !isSettle && !isView
  const isTicket = item.type === 'ticket' || item.type === 'ticket_order'
  const typeLabel = t(`admin.actionQueue.types.${item.type}`)
  const attendeeLines = Array.isArray(item.subjects)
    ? item.subjects.map((line) => String(line ?? '').trim()).filter(Boolean)
    : []
  const previewKind = guessProofKind(item.paymentProofPath, proofUrl)
  const showImage = Boolean(
    proofUrl && !imageFailed && (previewKind === 'image' || previewKind === 'unknown'),
  )
  const showEmbed = Boolean(
    proofUrl && (previewKind === 'pdf' || (previewKind === 'unknown' && imageFailed)),
  )
  const showFallback = Boolean(proofUrl && previewKind === 'image' && imageFailed)
  // El archivo tiene que haberse abierto correctamente antes de permitir una
  // decisión. La existencia de una ruta no alcanza como prueba revisada.
  const proofReadyForReview = hasProof && !proofLoading && Boolean(proofUrl) && !proofError
  // Acreditar a mano siempre exige comprobante abierto. Validar transferencia
  // sin archivo exige motivo de override (≥ 8); efectivo no pide archivo.
  const canDecide = isSettle
    ? proofReadyForReview && settleReasonValid
    : item.cashAtPitbull || proofReadyForReview || (needsProofOverride && overrideReasonValid)
  // Sin proof: efectivo, override o declaración — el rechazo sigue pidiendo
  // motivo en el formulario de abajo; no bloqueamos el botón solo por falta
  // de archivo.
  // Entradas: la base sólo rechaza una orden con comprobante
  // (`reject_ticket_payment_order`); sin archivo el botón terminaba en 409. Una
  // orden de entradas sin comprobante se cierra con «Cancelar» desde la fila.
  const showReject =
    Boolean(onReject) &&
    !isSettle &&
    (hasProof || (!isTicket && (item.cashAtPitbull || needsProofOverride)))
  const isDeciding = !isView && !isSettle && !isTicket
  const canCancelOrder = Boolean(onCancelOrder) && isDeciding
  const canFlagProof = Boolean(onFlagProof) && isDeciding && hasProof && !item.cashAtPitbull
  const canRevoke = Boolean(onRevokeApproval) && isView
  // El checklist acompaña solo a la aprobación de una transferencia con archivo:
  // efectivo no tiene comprobante que mirar y el override ya pide su motivo.
  const checklistRequired =
    reviewEnabled && isDeciding && hasProof && !item.cashAtPitbull && !needsProofOverride
  const checklistDone = CHECKLIST_KEYS.every((key) => checklist[key])
  const canApprove = canDecide && (!checklistRequired || checklistDone)

  function startAction(action) {
    setActionReason('')
    setFlagOnRevoke(false)
    setPendingAction(action)
  }

  function confirmPendingAction() {
    const reason = actionReason.trim()
    if (pendingAction === 'reject') onReject(reason)
    else if (pendingAction === 'cancel') onCancelOrder(reason)
    else if (pendingAction === 'flag') onFlagProof(reason)
    else if (pendingAction === 'revoke') onRevokeApproval({ reason, flagProof: flagOnRevoke })
  }
  const noProofLead = isSettle
    ? t('admin.paymentValidation.settleNoProofLead')
    : isTicket && item.cashAtPitbull
      ? t('admin.paymentValidation.ticketCashLead')
      : isTicket && needsProofOverride
        ? t('admin.paymentValidation.ticketOverrideLead')
        : item.cashAtPitbull
          ? 'Confirmá que el efectivo fue recibido en la sede antes de acreditar la orden.'
          : needsProofOverride
            ? t('admin.paymentValidation.overrideNoProofLead')
            : isView
              ? t('admin.paymentValidation.viewNoProofLead')
              : t('admin.paymentValidation.noProofLead')

  const panelClassName = [
    'payment-validation-dialog__panel',
    'payment-validation-dialog__panel--workspace',
    isView ? 'payment-validation-dialog__panel--view' : '',
    !hasProof ? 'payment-validation-dialog__panel--empty-proof' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const proofBlock = (
    <div className="payment-validation-dialog__proof" aria-live="polite">
      {/* Arriba y aparte de la vista previa a propósito: un comprobante que no carga (el
          archivo falta en Storage) es justo el que hay que poder dar de baja, y al
          final del panel quedaba detrás de la barra de acciones fija. */}
      {canTrashProof && !proofLoading ? (
        <div className="payment-validation-dialog__trash-zone">
          {confirmingTrash ? (
            <div className="payment-validation-dialog__trash-confirm" role="alert">
              <p>{t('admin.paymentValidation.trashProofLead')}</p>
              <div className="payment-validation-dialog__trash-actions">
                <Button
                  type="button"
                  variant="outline"
                  className="btn--small"
                  disabled={trashing}
                  onClick={() => void handleTrashProof()}
                >
                  {trashing
                    ? t('admin.paymentValidation.trashProofBusy')
                    : t('admin.paymentValidation.trashProofConfirm')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="btn--small"
                  disabled={trashing}
                  onClick={() => setConfirmingTrash(false)}
                >
                  {t('admin.paymentValidation.trashProofCancel')}
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="payment-validation-dialog__trash"
              onClick={() => {
                setTrashError('')
                setConfirmingTrash(true)
              }}
            >
              <Trash2 size={14} aria-hidden />
              {t('admin.paymentValidation.trashProof')}
            </button>
          )}
          {trashError ? (
            <p className="payment-validation-dialog__error" role="alert">
              {trashError}
            </p>
          ) : null}
        </div>
      ) : null}

      {!hasProof ? (
        <div className="payment-validation-dialog__empty payment-validation-dialog__empty--workspace" role="status">
          <span className="payment-validation-dialog__empty-icon" aria-hidden>
            <FileWarning size={20} />
          </span>
          <div>
            {isView ? (
              <span className="payment-validation-dialog__empty-state">
                {t('admin.paymentValidation.proofPending')}
              </span>
            ) : null}
            <strong>
              {item.cashAtPitbull
                ? 'Cobro presencial en Pitbull'
                : t('admin.paymentValidation.noProofTitle')}
            </strong>
            {isTicket && !isView && !isSettle ? null : <p>{noProofLead}</p>}
          </div>
        </div>
      ) : null}

      {hasProof && proofLoading ? (
        <div className="payment-validation-dialog__loading" role="status">
          <span className="plu-spinner plu-spinner--lg" aria-hidden="true" />
          <span>{t('admin.paymentValidation.proofLoading')}</span>
        </div>
      ) : null}

      {hasProof && !proofLoading && proofError ? (
        <div className="payment-validation-dialog__empty" role="alert">
          <FileWarning size={18} aria-hidden />
          <div>
            <strong>{t('admin.paymentValidation.proofErrorTitle')}</strong>
            <p>{proofError}</p>
          </div>
        </div>
      ) : null}

      {hasProof && !proofLoading && proofUrl ? (
        <div className="payment-validation-dialog__preview">
          <div className="payment-validation-dialog__proof-toolbar">
            <a
              className="payment-validation-dialog__open"
              href={proofUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={14} aria-hidden />
              {t('admin.paymentValidation.openTab')}
            </a>
          </div>
          <div className="payment-validation-dialog__stage">
            {showImage ? (
              <button
                type="button"
                className={`payment-validation-dialog__image-btn${imageExpanded ? ' is-expanded' : ''}`}
                aria-expanded={imageExpanded}
                aria-label={
                  imageExpanded
                    ? t('admin.paymentValidation.collapseProof')
                    : t('admin.paymentValidation.expandProof')
                }
                onClick={() => setImageExpanded((current) => !current)}
              >
                <img
                  src={proofUrl}
                  alt={t('admin.paymentValidation.proofAlt')}
                  className="payment-validation-dialog__image"
                  onError={() => setImageFailed(true)}
                />
              </button>
            ) : null}
            {showEmbed ? (
              <iframe
                title={t('admin.paymentValidation.proofAlt')}
                src={proofUrl}
                className="payment-validation-dialog__frame"
              />
            ) : null}
            {showFallback ? (
              <p className="payment-validation-dialog__preview-fallback">
                {t('admin.paymentValidation.previewFallback')}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )

  const railBlock = (
    <div className="payment-validation-dialog__rail">
      <header className="payment-validation-dialog__head">
        <div className="payment-validation-dialog__head-copy">
          <span className="payment-validation-dialog__eyebrow">{typeLabel}</span>
          <h2 id={titleId}>
            {isSettle
              ? t('admin.paymentValidation.settleTitle')
              : isView
                ? t('admin.paymentValidation.viewTitle')
                : isTicket
                  ? t('admin.paymentValidation.ticketTitle')
                  : t('admin.paymentValidation.title')}
          </h2>
          <p id={descriptionId} className="payment-validation-dialog__lead">
            {isSettle
              ? t('admin.paymentValidation.settleLead')
              : isView
                ? t('admin.paymentValidation.viewLead')
                : isTicket
                  ? item.cashAtPitbull
                    ? t('admin.paymentValidation.ticketCashLead')
                    : needsProofOverride
                      ? t('admin.paymentValidation.ticketOverrideLead')
                      : t('admin.paymentValidation.ticketLead')
                  : t('admin.paymentValidation.lead')}
          </p>
        </div>
        <button
          type="button"
          className="payment-validation-dialog__dismiss"
          disabled={busy}
          aria-label={t('admin.paymentValidation.close')}
          onClick={onCancel}
        >
          <X size={18} aria-hidden />
        </button>
      </header>

      <dl className="payment-validation-dialog__meta payment-validation-dialog__meta--rail">
        <div className={attendeeLines.length > 1 ? 'payment-validation-dialog__people-row' : undefined}>
          <dt>{isTicket ? t('admin.paymentValidation.ticketSubject') : t('admin.paymentValidation.subject')}</dt>
          <dd>
            {attendeeLines.length > 1 ? (
              <ul className="payment-validation-dialog__people">
                {attendeeLines.map((person) => {
                  const { name, document } = splitAttendeeLine(person)
                  return (
                    <li key={person}>
                      <span className="payment-validation-dialog__person-name">{name}</span>
                      {document ? (
                        <span className="payment-validation-dialog__person-doc">{document}</span>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            ) : (
              item.subject
            )}
          </dd>
        </div>
        {item.method ? (
          <div>
            <dt>{t('admin.columns.method')}</dt>
            <dd>{item.method}</dd>
          </div>
        ) : null}
        {item.meta ? (
          <div>
            <dt>{t('admin.paymentValidation.amount')}</dt>
            <dd className="payment-validation-dialog__amount">{item.meta}</dd>
          </div>
        ) : null}
        {item.detail ? (
          <div>
            <dt>{t('admin.paymentValidation.detail')}</dt>
            <dd>{item.detail}</dd>
          </div>
        ) : null}
        {item.documentId ? (
          <div>
            <dt>{t('admin.paymentValidation.document')}</dt>
            <dd className="payment-validation-dialog__id" title={item.documentId}>
              {item.documentId}
            </dd>
          </div>
        ) : null}
        {item.notes ? (
          <div>
            <dt>{t('admin.paymentValidation.notes')}</dt>
            <dd>{item.notes}</dd>
          </div>
        ) : null}
        {item.paymentProofUploadedAt ? (
          <div>
            <dt>{t('admin.paymentValidation.proofReceivedAt')}</dt>
            <dd>
              {new Date(item.paymentProofUploadedAt).toLocaleString(
                locale === 'en' ? 'en-US' : 'es-AR',
              )}
            </dd>
          </div>
        ) : null}
        {/* Órdenes ya rechazadas: la decisión previa queda a la vista antes
            de cualquier acción nueva — mismo dato que la bandeja. */}
        {item.rejectedBy || item.rejectionReason ? (
          <div className="payment-validation-dialog__rejection-row">
            <dt>{t('admin.paymentValidation.rejectedByLabel')}</dt>
            <dd>
              <strong>{formatRejectionActor(item.rejectedBy, t)}</strong>
              {item.rejectionReason ? <span>{item.rejectionReason}</span> : null}
            </dd>
          </div>
        ) : null}
      </dl>

      {review ? <PaymentReviewInsights state={review} cash={item.cashAtPitbull} /> : null}

      {proofBlock}

      {error ? (
        <p className="payment-validation-dialog__error" role="alert">
          {error}
        </p>
      ) : null}

      {isSettle ? (
        <div className="payment-validation-dialog__settle-form">
          <p className="payment-validation-dialog__settle-note" role="note">
            {t('admin.paymentValidation.settleAuditNote')}
          </p>
          <label htmlFor={settleReasonId}>{t('admin.paymentValidation.settleReasonLabel')}</label>
          <textarea
            id={settleReasonId}
            rows={3}
            value={settleReason}
            disabled={busy}
            required
            aria-describedby={`${settleReasonId}-hint`}
            placeholder={t('admin.paymentValidation.settleReasonPlaceholder')}
            onChange={(event) => setSettleReason(event.target.value)}
          />
          <span id={`${settleReasonId}-hint`} className="payment-validation-dialog__settle-hint">
            {t('admin.paymentValidation.settleReasonHint')}
          </span>
          <label htmlFor={settleReferenceId}>
            {t('admin.paymentValidation.settleReferenceLabel')}
          </label>
          <input
            id={settleReferenceId}
            type="text"
            value={settleReference}
            disabled={busy}
            maxLength={120}
            placeholder={t('admin.paymentValidation.settleReferencePlaceholder')}
            onChange={(event) => setSettleReference(event.target.value)}
          />
        </div>
      ) : null}

      {needsProofOverride && !pendingAction ? (
        <div className="payment-validation-dialog__settle-form">
          <p className="payment-validation-dialog__settle-note" role="note">
            {isTicket
              ? t('admin.paymentValidation.ticketOverrideAuditNote')
              : t('admin.paymentValidation.overrideAuditNote')}
          </p>
          <label htmlFor={overrideReasonId}>
            {t('admin.paymentValidation.overrideReasonLabel')}
          </label>
          <textarea
            id={overrideReasonId}
            rows={3}
            value={overrideReason}
            disabled={busy}
            required
            minLength={PROOF_OVERRIDE_REASON_MIN_LENGTH}
            aria-describedby={`${overrideReasonId}-hint`}
            placeholder={t(
              isTicket
                ? 'admin.paymentValidation.ticketOverrideReasonPlaceholder'
                : 'admin.paymentValidation.overrideReasonPlaceholder',
            )}
            onChange={(event) => setOverrideReason(event.target.value)}
          />
          <span id={`${overrideReasonId}-hint`} className="payment-validation-dialog__settle-hint">
            {t('admin.paymentValidation.overrideReasonHint')}
          </span>
        </div>
      ) : null}

      {checklistRequired && !pendingAction ? (
        <fieldset className="payment-validation-dialog__checklist" aria-describedby={`${checklistId}-hint`}>
          <legend>{t('admin.paymentReview.checklistLegend')}</legend>
          {CHECKLIST_KEYS.map((key) => (
            <label key={key} className="payment-validation-dialog__check">
              <input
                type="checkbox"
                checked={checklist[key]}
                disabled={busy}
                onChange={(event) =>
                  setChecklist((current) => ({ ...current, [key]: event.target.checked }))
                }
              />
              <span>{t(`admin.paymentReview.checklist.${key}`)}</span>
            </label>
          ))}
          <span id={`${checklistId}-hint`} className="payment-validation-dialog__settle-hint">
            {checklistDone
              ? t('admin.paymentReview.checklistDone')
              : t('admin.paymentReview.checklistHint')}
          </span>
        </fieldset>
      ) : null}

      {pendingAction ? (
        <div className="payment-validation-dialog__reject-form">
          {pendingAction === 'reject' && item.financingAllowed && item.financedEntitlementsAt ? (
            <p className="payment-validation-dialog__financing-warning" role="alert">
              <FileWarning size={16} aria-hidden />
              {t('admin.paymentValidation.rejectRevokesFinancing')}
            </p>
          ) : null}
          {pendingAction === 'reject' ? null : (
            <p className="payment-validation-dialog__financing-warning" role="note">
              <FileWarning size={16} aria-hidden />
              {t(`admin.paymentReview.actions.${pendingAction}.note`)}
            </p>
          )}
          <label htmlFor={reasonId}>
            {pendingAction === 'reject'
              ? t('admin.paymentValidation.rejectReasonLabel')
              : t(`admin.paymentReview.actions.${pendingAction}.reasonLabel`)}
          </label>
          <textarea
            id={reasonId}
            rows={3}
            value={actionReason}
            disabled={busy}
            maxLength={REASON_MAX_LENGTH}
            aria-describedby={`${reasonId}-hint`}
            placeholder={
              pendingAction === 'reject'
                ? t('admin.paymentValidation.rejectReasonPlaceholder')
                : t(`admin.paymentReview.actions.${pendingAction}.reasonPlaceholder`)
            }
            onChange={(event) => setActionReason(event.target.value)}
          />
          <span id={`${reasonId}-hint`} className="payment-validation-dialog__settle-hint">
            {t('admin.paymentReview.reasonHint')}
          </span>
          {pendingAction === 'revoke' && hasProof ? (
            <label htmlFor={flagOnRevokeId} className="payment-validation-dialog__check">
              <input
                id={flagOnRevokeId}
                type="checkbox"
                checked={flagOnRevoke}
                disabled={busy}
                onChange={(event) => setFlagOnRevoke(event.target.checked)}
              />
              <span>{t('admin.paymentReview.actions.revoke.flagProof')}</span>
            </label>
          ) : null}
        </div>
      ) : null}

      {(canCancelOrder || canFlagProof) && !pendingAction ? (
        <div className="payment-validation-dialog__more">
          <span className="payment-validation-dialog__more-label">
            {t('admin.paymentReview.moreActions')}
          </span>
          {canCancelOrder ? (
            <button
              type="button"
              className="payment-validation-dialog__more-action"
              disabled={busy}
              onClick={() => startAction('cancel')}
            >
              <Ban size={14} aria-hidden />
              {t('admin.paymentReview.actions.cancel.open')}
            </button>
          ) : null}
          {canFlagProof ? (
            <button
              type="button"
              className="payment-validation-dialog__more-action payment-validation-dialog__more-action--danger"
              disabled={busy || !proofReadyForReview}
              onClick={() => startAction('flag')}
            >
              <Flag size={14} aria-hidden />
              {t('admin.paymentReview.actions.flag.open')}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="payment-validation-dialog__actions">
        {pendingAction ? (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => setPendingAction(null)}
            >
              {pendingAction === 'reject'
                ? t('admin.paymentValidation.cancel')
                : t('admin.paymentReview.back')}
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={busy || !actionReasonValid}
              onClick={confirmPendingAction}
            >
              {busy ? (
                <span className="plu-spinner plu-spinner--sm" aria-hidden="true" />
              ) : pendingAction === 'revoke' ? (
                <Undo2 size={15} aria-hidden />
              ) : (
                <XCircle size={15} aria-hidden />
              )}
              {pendingAction === 'reject'
                ? busy
                  ? t('admin.paymentValidation.rejecting')
                  : t('admin.paymentValidation.rejectConfirm')
                : busy
                  ? t('admin.paymentReview.working')
                  : t(`admin.paymentReview.actions.${pendingAction}.confirm`)}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
              {isView ? t('admin.paymentValidation.close') : t('admin.paymentValidation.cancel')}
            </Button>
            {canRevoke ? (
              <Button
                type="button"
                variant="danger"
                disabled={busy}
                onClick={() => startAction('revoke')}
              >
                <Undo2 size={15} aria-hidden />
                {t('admin.paymentReview.actions.revoke.open')}
              </Button>
            ) : null}
            {isView ? null : (
              <>
                {showReject ? (
                  <Button
                    type="button"
                    variant="danger"
                    disabled={
                      busy ||
                      !(item.cashAtPitbull || needsProofOverride || proofReadyForReview)
                    }
                    onClick={() => startAction('reject')}
                  >
                    <XCircle size={15} aria-hidden />
                    {t('admin.paymentValidation.reject')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  data-approve-action
                  disabled={busy || !canApprove}
                  aria-describedby={checklistRequired ? `${checklistId}-hint` : undefined}
                  onClick={() =>
                    isSettle
                      ? onConfirm({
                          reason: settleReason.trim(),
                          reference: settleReference.trim(),
                        })
                      : needsProofOverride
                        ? onConfirm({ overrideReason: overrideReason.trim() })
                        : checklistRequired
                          ? onConfirm({ checklist: { amount: true, recipient: true, date: true } })
                          : onConfirm()
                  }
                >
                  {busy ? (
                    <span className="plu-spinner plu-spinner--sm" aria-hidden="true" />
                  ) : (
                    <BadgeCheck size={15} aria-hidden />
                  )}
                  {busy
                    ? t(
                        isTicket && !isSettle
                          ? 'admin.paymentValidation.ticketConfirming'
                          : 'admin.paymentValidation.confirming',
                      )
                    : isSettle
                      ? t('admin.paymentValidation.settleConfirm')
                      : isTicket
                        ? t('admin.paymentValidation.ticketConfirm')
                        : t('admin.paymentValidation.confirm')}
                </Button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )

  return createPortal(
    <div className="payment-validation-dialog">
      <button
        type="button"
        className="payment-validation-dialog__backdrop"
        aria-label={t('admin.paymentValidation.closeOverlay')}
        disabled={busy}
        onClick={onCancel}
      />
      <section
        ref={panelRef}
        className={panelClassName}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        {railBlock}
      </section>
    </div>,
    document.body,
  )
}
