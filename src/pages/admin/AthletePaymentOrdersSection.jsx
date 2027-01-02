import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BadgeCheck,
  Download,
  HandCoins,
  Paperclip,
  Route,
  ScanSearch,
  Trash2,
  Undo2,
} from 'lucide-react'
import AdminDataTable from '../../components/admin/AdminDataTable.jsx'
import AdminDeleteConfirmDialog from '../../components/admin/AdminDeleteConfirmDialog.jsx'
import { PaymentStateCell, SaleReadingBadge } from '../../components/admin/AdminStateCell.jsx'
import AdminIconButton from '../../components/admin/AdminIconButton.jsx'
import AdminAppliedFilters from '../../components/admin/AdminAppliedFilters.jsx'
import AdminEmptyState from '../../components/admin/AdminEmptyState.jsx'
import AdminFilterChipGroup from '../../components/admin/AdminFilterChipGroup.jsx'
import AdminFilterDateRange from '../../components/admin/AdminFilterDateRange.jsx'
import AdminRefineToggle from '../../components/admin/AdminRefineToggle.jsx'
import AdminOrderTotals from '../../components/admin/AdminOrderTotals.jsx'
import AdminFilterSearch from '../../components/admin/AdminFilterSearch.jsx'
import AdminFilterSelect from '../../components/admin/AdminFilterSelect.jsx'
import {
  AdminActionOverflow,
  AdminIdentityCell,
  AdminMonoCell,
  AdminTableActions,
} from '../../components/admin/AdminTableCells.jsx'
import ErrorState from '../../components/ui/ErrorState.jsx'
import Pill from '../../components/ui/Pill.jsx'
import TableSkeleton from '../../components/ui/TableSkeleton.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { PAYMENT_METHODS } from '../../lib/constants.js'
import { notifyError } from '../../lib/adminToast.js'
import { EMPTY_DATE_RANGE } from '../../lib/adminDateRangeFilter.js'
import { omitDefault, readAllowedParam, writeSearchParams } from '../../lib/publicListQuery.js'
import { isFilterActive, neutralValue } from '../../lib/adminFilterValue.js'
import { money, tidyPersonName } from '../../lib/format.js'
import { formatRejectionActor } from '../../lib/paymentAudit.js'
import { derivePaymentProgress } from '../../lib/paymentProgress.js'
import {
  cancelAthletePaymentOrderAsStaff,
  flagAthletePaymentProof,
  getAthletePaymentReviewContext,
  listAthletePaymentOrders,
  revokeAthletePaymentApproval,
} from '../../services/athleteApi.js'
import { fetchAdminEvents } from '../../services/eventAdminService.js'
import { createXlsx } from '../../services/exportService.js'
import { publishAthleteSnapshotInvalidation } from '../../services/liveSyncService.js'
import {
  OPEN_ORDER_STATUSES,
  PROOF_TRASHABLE_STATUSES,
  buildPaymentValidationItem,
  canDeleteAthleteOrder,
  canForceSettleOrder,
  canValidateConcept,
  canValidateManualOrder,
  requiresProofOverride,
} from '../../services/paymentValidationService.js'
import { VALIDATION_DISABLED_CODES } from '../../services/platformSettingsAdminService.js'
import { deleteAthletePaymentOrder, revalidatePaymentOrder } from '../../services/paymentService.js'
import { trashOrderProof } from '../../services/paymentProofsAdminService.js'
import PaymentValidationDialog from '../../components/admin/PaymentValidationDialog.jsx'
import PaymentTraceDialog from '../../components/admin/PaymentTraceDialog.jsx'

/**
 * AthletePaymentOrdersSection — PLU ARG
 *
 * Órdenes de afiliación e inscripción en Finanzas. Antes solo existían las de
 * entradas: para aprobar una transferencia de afiliación había que entrar
 * atleta por atleta desde el padrón, y el acceso directo del dashboard llevaba
 * a una sección que ni siquiera las renderizaba.
 *
 * `highlightOrderId` es justamente ese acceso directo: la cola de pendientes
 * pasa el id y la fila queda marcada al llegar.
 */

const STATUS_FILTERS = [
  ['pending', 'admin.athletePayments.filterPending'],
  ['validacion_manual', 'admin.athletePayments.filterManual'],
  // Combo financiado: derechos ya otorgados con la deuda abierta. Es el unico
  // grupo donde el club esta expuesto, asi que tiene su propia vista en vez de
  // quedar mezclado entre las pendientes.
  ['financed', 'admin.athletePayments.filterFinanced'],
  // Un rechazo de Mercado Pago puede ser el ultimo estado que recibimos antes
  // de una falla de webhook o retorno. Tenerlo a un click deja a la vista la
  // accion de revalidar contra el proveedor, sin mezclarlo con las ordenes que
  // realmente esperan una validacion manual.
  ['rechazado', 'admin.athletePayments.filterRejected'],
  // Mismo argumento que el filtro de arriba, pero "cancelado" tapaba motivos
  // que no tienen nada que ver entre si (checkout vencido sin que nadie
  // pagara, o una baja de afiliacion que cancela la orden a proposito). Sin
  // su propio filtro quedaban mezcladas con "todas" y nadie las miraba juntas.
  ['cancelado', 'admin.athletePayments.filterCancelled'],
  ['aprobado', 'admin.athletePayments.filterApproved'],
  ['all', 'admin.athletePayments.filterAll'],
]

/**
 * Estados de la base detras de cada chip. "Pendientes" son dos, y el filtro
 * viaja a la consulta en vez de descartarse en el navegador: quien mira
 * pendientes no necesita que le lleguen todas las aprobadas de la temporada.
 */
const DB_STATUSES_BY_FILTER = Object.freeze({
  pending: ['pendiente', 'validacion_manual'],
  validacion_manual: ['validacion_manual'],
  financed: ['pendiente', 'validacion_manual'],
  rechazado: ['rechazado'],
  cancelado: ['cancelado'],
  aprobado: ['aprobado'],
  all: null,
})

/**
 * Filtro por canal manual: el efectivo se cobra en la puerta y no deja
 * adjunto, la transferencia se acredita contra comprobante — separarlos hace
 * que cada circuito vea sólo lo suyo.
 */
const CHANNEL_FILTERS = [
  ['all', 'admin.athletePayments.channelAll'],
  ['bank_transfer', 'admin.athletePayments.channelBankTransfer'],
  ['cash_pitbull', 'admin.athletePayments.channelCash'],
  ['wise_transfer', 'admin.athletePayments.channelWise'],
]

const ATHLETE_STATUS_VALUES = STATUS_FILTERS.map(([value]) => value)
const ATHLETE_CHANNEL_VALUES = CHANNEL_FILTERS.map(([value]) => value)

/**
 * Orden de la cola por vista. "Por validar" prioriza lo declarado más viejo
 * —quien avisó primero lleva más tiempo esperando—, y "Financiadas" ordena la
 * deuda por vencimiento: el riesgo del club es la que vence primero. El resto
 * conserva la cronología inversa.
 */
const SORT_BY_STATUS_FILTER = Object.freeze({
  pending: 'aging',
  validacion_manual: 'aging',
  financed: 'financing_due',
})

/**
 * Fecha corta para la cola ("6 oct, 22:42"): la fecha completa con año y
 * "p. m." partía la celda en tres renglones y no aporta en una cola que se
 * mira por antigüedad.
 */
function formatShortDateTime(value, locale) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: locale === 'en',
  })
}

/** Fecha completa para la planilla, en hora argentina como el resto del recuento. */
function formatExportDateTime(value, locale) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

/**
 * A cuántos días de calendario está el vencimiento del plazo de financiamiento.
 *
 * Se cuenta por fecha y no por múltiplos de 24 h: el plazo es un timestamptz,
 * así que dividir la diferencia por 86.400.000 corría todas las etiquetas un
 * casillero —un vencimiento de esta tarde daba `ceil(0,4) = 1` y el panel decía
 * "vence mañana", y uno de esta mañana daba `ceil(-0,4) = 0` y decía "vence
 * hoy" cuando ya estaba vencido—. Normalizar a medianoche local hace que "hoy",
 * "mañana" y "ayer" signifiquen lo que dicen para quien mira el panel.
 */
function calendarDaysUntil(due, now) {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const to = new Date(due.getFullYear(), due.getMonth(), due.getDate())
  // `round` y no división exacta: un cambio de horario de verano entre las dos
  // fechas deja la diferencia en 23 o 25 horas.
  return Math.round((to.getTime() - from.getTime()) / 86_400_000)
}

function financingDueInfo(dueAt, t) {
  if (!dueAt) return null
  const due = new Date(dueAt)
  if (Number.isNaN(due.getTime())) return null
  const days = calendarDaysUntil(due, new Date())
  if (days === 0) {
    return { tone: 'warning', label: t('admin.athletePayments.financingDueToday') }
  }
  if (days === 1) {
    return { tone: 'warning', label: t('admin.athletePayments.financingDueTomorrow') }
  }
  if (days === -1) {
    return { tone: 'danger', label: t('admin.athletePayments.financingOverdueYesterday') }
  }
  if (days < 0) {
    return { tone: 'danger', label: t('admin.athletePayments.financingOverdue', { days: -days }) }
  }
  return { tone: 'info', label: t('admin.athletePayments.financingDueIn', { days }) }
}

// Estados en los que la base acepta cada acción de revisión. Son las mismas
// guardas de las RPC (20271212100000): acá solo deciden qué se ofrece.
const CONCEPT_FILTERS = [
  ['all', 'admin.athletePayments.recount.conceptAll'],
  ['membership', 'admin.athletePayments.recount.conceptMembership'],
  ['registration', 'admin.athletePayments.recount.conceptRegistration'],
  ['combo', 'admin.athletePayments.recount.conceptCombo'],
]

/** Medio de cobro legible: el mismo criterio que la columna de la tabla. */
function paymentMethodLabel(order, t) {
  if (order.manualPaymentChannel === 'cash_pitbull') return t('formOptions.payment.cashPitbull')
  if (order.manualPaymentChannel === 'wise_transfer') return t('formOptions.payment.wiseTransfer')
  if (order.method === 'manual_link') return t('admin.athletePayments.methodTransfer')
  return PAYMENT_METHODS[order.method]?.label ?? order.method
}

const STAFF_CANCELLABLE_STATUSES = Object.freeze(['creado', 'pendiente', 'validacion_manual'])
const PROOF_FLAGGABLE_STATUSES = Object.freeze(['pendiente', 'validacion_manual'])

function canRevokeApproval(row) {
  return row?.method === 'manual_link' && row.status === 'aprobado'
}

const TOGGLE_KEY_BY_CODE = {
  [VALIDATION_DISABLED_CODES.membership]: 'membership',
  [VALIDATION_DISABLED_CODES.registration]: 'registration',
  [VALIDATION_DISABLED_CODES.ticket]: 'ticket',
}

export default function AthletePaymentOrdersSection({
  canEdit,
  canForceSettle = false,
  highlightOrderId = null,
  onApprovePayment,
  onForceSettlePayment,
  onRejectPayment,
  onSummaryChange,
  onValidationStale,
  refreshKey = 0,
  statusFilter = null,
  validationEnabled = { membership: true, registration: true, ticket: true },
}) {
  const { locale, t } = useI18n()
  const [orders, setOrders] = useState([])
  const paymentSearch = typeof window !== 'undefined' ? window.location.search : ''
  const [status, setStatus] = useState(() =>
    readAllowedParam('pagoEstado', ATHLETE_STATUS_VALUES, 'pending', paymentSearch),
  )
  const [channel, setChannel] = useState(() =>
    readAllowedParam('pagoCanal', ATHLETE_CHANNEL_VALUES, 'all', paymentSearch),
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [approvingId, setApprovingId] = useState(null)
  const [reviewRow, setReviewRow] = useState(null)
  const [traceOrderId, setTraceOrderId] = useState(null)
  const [revalidatingId, setRevalidatingId] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [revalidation, setRevalidation] = useState(null)
  const [serverCounts, setServerCounts] = useState(null)
  const [query, setQuery] = useState('')
  // Recuento: período de creación, evento y concepto viajan a la base, igual
  // que estado y canal; los totales suman el filtro entero, no la página.
  const [period, setPeriod] = useState(EMPTY_DATE_RANGE)
  const [refineOpen, setRefineOpen] = useState(false)
  const [eventId, setEventId] = useState('all')
  const [concept, setConcept] = useState('all')
  const [totals, setTotals] = useState(null)
  const [events, setEvents] = useState([])
  const [exporting, setExporting] = useState(false)
  // URL estable del proxy: no se precargan binarios al listar (egress).
  // El comprobante se pide recién al abrir el diálogo de validación.
  const [proofUrls, setProofUrls] = useState({})
  const loadedRef = useRef(false)

  const ensureProofUrl = useCallback(async (orderId, paymentProofPath) => {
    if (!orderId || !paymentProofPath) return null
    if (proofUrls[orderId]) return proofUrls[orderId]
    // Path estable: no hace falta firmar Storage. Si falla el GET binario,
    // el diálogo sigue mostrando el estado sin imagen.
    const url = `/api/athletes/admin/payment-orders/${orderId}/proof`
    setProofUrls((current) => ({ ...current, [orderId]: url }))
    return url
  }, [proofUrls])

  const recount = useMemo(
    () => ({
      from: period.from || undefined,
      to: period.to || undefined,
      eventId: eventId === 'all' ? undefined : eventId,
      concept: concept === 'all' ? undefined : concept,
    }),
    [concept, eventId, period.from, period.to],
  )

  // Eventos para el filtro. Si la lista no se puede leer, el filtro no se
  // muestra: el resto de la bandeja no depende de ella.
  useEffect(() => {
    let cancelled = false
    fetchAdminEvents()
      .then((list) => {
        if (!cancelled) setEvents(Array.isArray(list) ? list : [])
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const buildFilters = useCallback(
    (statusFilterKey, channelFilterKey, recountFilters) => ({
      statuses: DB_STATUSES_BY_FILTER[statusFilterKey] ?? undefined,
      financed: statusFilterKey === 'financed' ? true : undefined,
      // El canal viaja a la consulta: traer los dos canales y descartar
      // en el navegador era transferencia que nadie miraba.
      channel: channelFilterKey === 'all' ? undefined : channelFilterKey,
      sort: SORT_BY_STATUS_FILTER[statusFilterKey] ?? 'recent',
      ...recountFilters,
    }),
    [],
  )

  const load = useCallback(
    async (statusFilterKey, channelFilterKey = 'all', recountFilters = {}) => {
      // El esqueleto es solo para la primera carga: cambiar de chip o releer
      // despues de aprobar deja las filas en pantalla, para no hacer
      // parpadear la tabla que el operador esta mirando.
      if (!loadedRef.current) setLoading(true)
      setError('')
      try {
        const result = await listAthletePaymentOrders({
          ...buildFilters(statusFilterKey, channelFilterKey, recountFilters),
          limit: 200,
          withCounts: true,
          withTotals: true,
        })
        loadedRef.current = true
        setOrders(result.orders)
        if (result.counts) setServerCounts(result.counts)
        setTotals(result.totals ?? null)
        setProofUrls({})
      } catch (loadError) {
        setError(loadError?.message ?? t('admin.athletePayments.loadError'))
      } finally {
        setLoading(false)
      }
    },
    [buildFilters, t],
  )

  useEffect(() => {
    void load(status, channel, recount)
  }, [load, status, channel, recount])

  // El pedido externo de refresco no puede depender de `status`/`channel`: ese
  // cambio ya dispara su propia lectura arriba, y tenerlos en las
  // dependencias hacia dos consultas por cada cambio de chip.
  const statusRef = useRef(status)
  statusRef.current = status
  const channelRef = useRef(channel)
  channelRef.current = channel
  const recountRef = useRef(recount)
  recountRef.current = recount
  useEffect(() => {
    if (refreshKey === 0) return
    void load(statusRef.current, channelRef.current, recountRef.current)
  }, [load, refreshKey])

  async function exportOrders() {
    setExporting(true)
    try {
      const { orders: all } = await listAthletePaymentOrders({
        ...buildFilters(status, channel, recount),
        all: true,
      })
      if (all.length === 0) {
        notifyError(t('admin.athletePayments.recount.exportEmpty'))
        return
      }
      const col = (key) => t(`admin.athletePayments.recount.${key}`)
      const body = all.map((order) => ({
        [col('colCreated')]: order.createdAt ? formatExportDateTime(order.createdAt, locale) : '',
        [col('colAthlete')]: order.athlete?.fullName ?? '',
        [col('colDocument')]: order.athlete?.documentId ?? '',
        [col('colEmail')]: order.athlete?.email ?? '',
        [col('colConcept')]: order.conceptLabel ?? order.concept,
        [col('colMethod')]: paymentMethodLabel(order, t),
        [col('colStatus')]: t(`status.${order.status}`),
        [col('colAmount')]: Number(order.amount) || 0,
        [col('colCurrency')]: order.currency ?? 'ARS',
        [col('colReference')]: order.reference ?? '',
      }))
      const stamp = [recount.from, recount.to].filter(Boolean).join('_') || 'todo'
      await createXlsx(`cobros-${stamp}.xlsx`, body, col('sheetName'))
    } catch {
      notifyError(t('admin.athletePayments.recount.exportError'))
    } finally {
      setExporting(false)
    }
  }

  useEffect(() => {
    if (statusFilter?.status == null) return
    setStatus(statusFilter.status)
    writeSearchParams(
      { pagoEstado: statusFilter.status === 'pending' ? '' : statusFilter.status },
      { replace: true },
    )
  }, [statusFilter])

  function handleStatusChange(next) {
    setStatus(next)
    writeSearchParams({ pagoEstado: next === 'pending' ? '' : next }, { replace: false })
  }

  function handleChannelChange(next) {
    setChannel(next)
    writeSearchParams({ pagoCanal: omitDefault(next) }, { replace: false })
  }

  useEffect(() => {
    function onPopState() {
      const search = window.location.search
      setStatus(readAllowedParam('pagoEstado', ATHLETE_STATUS_VALUES, 'pending', search))
      setChannel(readAllowedParam('pagoCanal', ATHLETE_CHANNEL_VALUES, 'all', search))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (!highlightOrderId || loading) return undefined
    const frame = window.requestAnimationFrame(() => {
      document.getElementById('admin-athlete-payments')?.scrollIntoView({ block: 'start' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [highlightOrderId, loading])

  const counts = useMemo(() => {
    if (serverCounts) return serverCounts
    // Fallback mientras la primera lectura no volvio: cuenta lo que hay a mano.
    const open = orders.filter((order) => OPEN_ORDER_STATUSES.includes(order.status))
    return {
      pending: open.length,
      validacion_manual: orders.filter((order) => order.status === 'validacion_manual').length,
      rechazado: orders.filter((order) => order.status === 'rechazado').length,
      cancelado: orders.filter((order) => order.status === 'cancelado').length,
      aprobado: orders.filter((order) => order.status === 'aprobado').length,
      all: orders.length,
      openAmount: open.reduce((sum, order) => sum + (order.amount ?? 0), 0),
      openAmountTruncated: false,
      financed: orders.filter((order) => order.financingAllowed && order.financedEntitlementsAt)
        .length,
    }
  }, [orders, serverCounts])

  useEffect(() => {
    onSummaryChange?.({
      pending: counts.pending,
      openAmount: counts.openAmount,
      loading,
    })
  }, [counts.openAmount, counts.pending, loading, onSummaryChange])

  // Filtro local sobre la página ya cargada: nombre, DNI o referencia.
  // No es el buscador global del shell (Ctrl+K); solo estrecha esta cola.
  const rows = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    const mapped = orders.map((order) => ({
      id: order.id,
      athlete: tidyPersonName(order.athlete?.fullName) || '—',
      document: order.athlete?.documentId ?? '—',
      concept: order.conceptLabel,
      validatable: canValidateConcept(order.concept, validationEnabled),
      amount: order.amount,
      currency: order.currency,
      method: order.method,
      manualPaymentChannel: order.manualPaymentChannel,
      status: order.status,
      reference: order.reference,
      rejectedBy: order.rejectedBy ?? null,
      rejectionReason: order.rejectionReason ?? null,
      rejectedAt: order.rejectedAt ?? null,
      cancelledBy: order.cancelledBy ?? null,
      cancellationReason: order.cancellationReason ?? null,
      cancelledAt: order.cancelledAt ?? null,
      cancellationCode: order.cancellationCode ?? null,
      // Mismo agregado que ya arma la ficha del atleta (AthleteDetailSection):
      // el motivo de un rechazo o una cancelacion sale de un solo lugar, para
      // que las dos pantallas no cuenten historias distintas del mismo pago.
      progress: derivePaymentProgress({ order, attempts: [] }),
      createdAt: order.createdAt,
      notes: order.notes,
      hasProof: Boolean(order.paymentProofPath),
      paymentProofPath: order.paymentProofPath ?? null,
      paymentProofUploadedAt: order.paymentProofUploadedAt,
      paymentProofPurgedAt: order.paymentProofPurgedAt ?? null,
      financingAllowed: order.financingAllowed === true,
      manualPaymentDeclaredAt: order.manualPaymentDeclaredAt ?? null,
      financedEntitlementsAt: order.financedEntitlementsAt ?? null,
      financedPaymentDueAt: order.financedPaymentDueAt ?? null,
      discountCode: order.discountCode ?? null,
    }))
    if (!normalized) return mapped
    return mapped.filter((row) => {
      const haystack = [row.athlete, row.document, row.reference, row.concept]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase()
      return haystack.includes(normalized)
    })
  }, [orders, query, validationEnabled])

  async function approve(orderId, { overrideReason, checklist } = {}) {
    setApprovingId(orderId)
    setError('')
    try {
      const result = await onApprovePayment?.(orderId, { overrideReason, checklist })
      if (result?.error) {
        setError(result.error)
        notifyError(result.error)
        // El 409 confirma que el toggle está apagado de verdad -- puede
        // haberse apagado después de que `validationEnabled` (prop) se
        // calculó. Avisamos al padre para que resincronice en vez de dejar
        // el botón habilitado hasta el próximo refresh manual.
        if (TOGGLE_KEY_BY_CODE[result.code]) onValidationStale?.(TOGGLE_KEY_BY_CODE[result.code])
        return false
      }
      // El backend ya devuelve la orden actualizada: parchear la fila en vez
      // de volver a traer las 200 evita un roundtrip completo por cada
      // aprobación (el operador suele aprobar varias seguidas).
      if (result?.order) {
        setOrders((current) =>
          current.map((order) => (order.id === orderId ? { ...order, ...result.order } : order)),
        )
      } else {
        await load(status, channel, recount)
      }
      return true
    } finally {
      setApprovingId(null)
    }
  }

  async function forceSettle(orderId, { reason, reference }) {
    setApprovingId(orderId)
    setError('')
    try {
      const result = await onForceSettlePayment?.(orderId, { reason, reference })
      if (result?.error) {
        setError(result.error)
        notifyError(result.error)
        if (TOGGLE_KEY_BY_CODE[result.code]) onValidationStale?.(TOGGLE_KEY_BY_CODE[result.code])
        return false
      }
      if (result?.order) {
        setOrders((current) =>
          current.map((order) => (order.id === orderId ? { ...order, ...result.order } : order)),
        )
      } else {
        await load(status, channel, recount)
      }
      return true
    } finally {
      setApprovingId(null)
    }
  }

  /**
   * Confronta la orden contra Mercado Pago y aplica lo que diga el proveedor.
   * No es una corrección a mano: si Mercado Pago no tiene un pago aprobado, el
   * estado no se mueve y el resultado lo dice.
   */
  async function revalidate(orderId) {
    setRevalidatingId(orderId)
    setError('')
    setRevalidation(null)
    try {
      const result = await revalidatePaymentOrder(orderId)
      setRevalidation({ orderId, ...result })
      if (result?.resultStatus && result.resultStatus !== result.localStatus) {
        setOrders((current) =>
          current.map((order) =>
            order.id === orderId ? { ...order, status: result.resultStatus } : order,
          ),
        )
      }
    } catch (revalidateError) {
      setError(revalidateError?.message ?? t('admin.athletePayments.revalidateError'))
    } finally {
      setRevalidatingId(null)
    }
  }

  async function reject(orderId, reason) {
    setApprovingId(orderId)
    setError('')
    try {
      const result = await onRejectPayment?.(orderId, reason)
      if (result?.error) {
        setError(result.error)
        notifyError(result.error)
        if (TOGGLE_KEY_BY_CODE[result.code]) onValidationStale?.(TOGGLE_KEY_BY_CODE[result.code])
        return false
      }
      if (result?.order) {
        setOrders((current) =>
          current.map((order) => (order.id === orderId ? { ...order, ...result.order } : order)),
        )
      } else {
        await load(status, channel, recount)
      }
      return true
    } finally {
      setApprovingId(null)
    }
  }

  /**
   * Cancelar, marcar el comprobante falso o anular una aprobación. Las tres
   * cierran la orden en la base (con sus guardas) y devuelven la fila cerrada;
   * el error de una guarda (409) se muestra en el diálogo, que sigue abierto.
   */
  async function runReviewAction(orderId, perform, _successKey) {
    setApprovingId(orderId)
    setError('')
    try {
      const result = await perform()
      if (result?.order) {
        setOrders((current) =>
          current.map((order) => (order.id === orderId ? { ...order, ...result.order } : order)),
        )
      } else {
        await load(status, channel)
      }
      // Afiliación o inscripción pudieron darse de baja: la cuenta del atleta
      // tiene que releer su estado.
      publishAthleteSnapshotInvalidation()
      setReviewRow(null)
    } catch (actionError) {
      const message = actionError?.message ?? t('admin.athletePayments.loadError')
      setError(message)
      notifyError(message)
    } finally {
      setApprovingId(null)
    }
  }

  // Quién cerró la orden así, para rechazos y cancelaciones por igual. El
  // motivo (qué pasó) ya lo cuenta `PaymentStateCell`; esto agrega quién
  // decidió -- sin esto una orden cerrada por un operador y una cerrada por
  // Mercado Pago se leían exactamente igual.
  function closureActorLine(row) {
    if (row.status === 'cancelado' && row.cancelledBy) {
      return t('admin.athletePayments.cancelledBy', {
        actor: formatRejectionActor(row.cancelledBy, t),
      })
    }
    if (row.status === 'rechazado' && row.rejectedBy) {
      return t('admin.athletePayments.rejectedBy', {
        actor: formatRejectionActor(row.rejectedBy, t),
      })
    }
    return null
  }

  async function openReview(row, mode = 'validate') {
    setError('')
    const proofUrl = await ensureProofUrl(row.id, row.paymentProofPath)
    // Mismo objeto de revisión que arma la puerta y la cola del dashboard:
    // el diálogo no puede pedir menos evidencia según desde dónde se abra.
    setReviewRow({
      ...buildPaymentValidationItem(row, {
        mode,
        athlete: { fullName: row.athlete, documentId: row.document },
        detail: `${row.concept} · ${row.reference}`,
        meta: money(row.amount, locale, row.currency),
      }),
      proofUrl,
      // Sólo una orden ya resuelta puede dar de baja su comprobante: mientras
      // espera decisión, el archivo es lo que Finanzas tiene que revisar.
      canTrashProof: canEdit && PROOF_TRASHABLE_STATUSES.includes(row.status),
      manualOrder: row.method === 'manual_link',
      hasProofFile: Boolean(row.paymentProofPath),
    })
  }

  // Baja de una fila que no se cobró. La base vuelve a validar (cobrada, con
  // comprobante, con historial en el libro) y su motivo se muestra en el diálogo.
  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setDeleteError('')
    try {
      await deleteAthletePaymentOrder(deleteTarget.id, t('admin.athletePayments.delete.reason'))
      setDeleteTarget(null)
      await load(status, channel, recount)
    } catch (deleteFail) {
      setDeleteError(deleteFail?.message ?? t('admin.athletePayments.loadError'))
    } finally {
      setDeleting(false)
    }
  }

  async function trashProof(row) {
    await trashOrderProof({ source: 'athlete', orderId: row.paymentId })
    setReviewRow(null)
    await load(status, channel, recount)
  }

  // Las mismas opciones alimentan los selectores y las etiquetas de criterios
  // aplicados: así no pueden decir cosas distintas.
  const channelOptions = CHANNEL_FILTERS.map(([value, key]) => [value, t(key)])
  const conceptOptions = CONCEPT_FILTERS.map(([value, key]) => [value, t(key)])
  const eventOptions = [
    ['all', t('admin.athletePayments.recount.eventAll')],
    ...events.map((event) => [event.id, event.title]),
  ]
  const appliedFilters = [
    {
      id: 'athlete-orders-channel',
      label: t('admin.athletePayments.channelLabel'),
      value: channel,
      onChange: handleChannelChange,
      defaultValue: 'all',
      options: channelOptions,
    },
    {
      id: 'athlete-orders-period',
      label: t('admin.athletePayments.recount.periodLabel'),
      variant: 'dateRange',
      value: period,
      onChange: setPeriod,
      defaultValue: EMPTY_DATE_RANGE,
    },
    {
      id: 'athlete-orders-concept',
      label: t('admin.athletePayments.recount.conceptLabel'),
      value: concept,
      onChange: setConcept,
      defaultValue: 'all',
      options: conceptOptions,
    },
    {
      id: 'athlete-orders-event',
      label: t('admin.athletePayments.recount.eventLabel'),
      value: eventId,
      onChange: setEventId,
      defaultValue: 'all',
      options: eventOptions,
    },
  ]
  const narrowed = appliedFilters.some(isFilterActive) || Boolean(query.trim())

  function clearNarrowing() {
    appliedFilters.filter(isFilterActive).forEach((filter) => filter.onChange(neutralValue(filter)))
    setQuery('')
  }

  return (
    <section
      id="admin-athlete-payments"
      className="admin-orders-block admin-orders-block--athlete"
    >
      <header className="admin-orders-block__header">
        <div>
          <h3 className="admin-orders-block__title">{t('admin.athletePayments.title')}</h3>
          <p className="admin-orders-block__lead">{t('admin.athletePayments.subtitle')}</p>
        </div>
        {/* La cabecera de Cobros ya muestra cuántas órdenes y cuánta plata
            esperan; este resumen queda como región `status` para lectores de
            pantalla y para la sección montada sola. */}
        <div className="admin-orders-block__summary" role="status">
          <strong className="admin-orders-block__amount-value">
            {money(counts.openAmount, locale)}
            {counts.openAmountTruncated ? '+' : ''}
          </strong>
          <span className="admin-orders-block__amount-caption">
            {(counts.pending ?? 0) === 1
              ? t('admin.athletePayments.openQueueCaptionOne')
              : t('admin.athletePayments.openQueueCaptionMany', { count: counts.pending ?? 0 })}
          </span>
        </div>
      </header>
      {/* Dos bandas, igual que la cola de entradas: 1) en qué estado mirar y qué
          hacer con la cola; 2) cómo recortarla. Lo aplicado se lee debajo. */}
      <div className="admin-orders-block__toolbar admin-orders-block__queue-toolbar">
        <div className="admin-orders-block__states">
          <AdminFilterChipGroup
            id="athlete-orders-status"
            label={t('admin.filters.status')}
            ariaLabel={t('admin.filters.status')}
            value={status}
            onChange={handleStatusChange}
            compact
            defaultValue="all"
            clearable
            hideEmpty
            options={STATUS_FILTERS.map(([value, key]) => [value, t(key), counts[value] ?? 0])}
          />
          <div className="admin-orders-block__queue-actions">
            <button
              type="button"
              className="admin-orders-block__export"
              onClick={() => void exportOrders()}
              disabled={exporting || loading}
            >
              <Download size={15} aria-hidden />
              {exporting
                ? t('admin.athletePayments.recount.exporting')
                : t('admin.athletePayments.recount.export')}
            </button>
          </div>
        </div>
        <div
          id="athlete-orders-refine"
          className={`admin-orders-block__refine${refineOpen ? '' : ' is-collapsed'}`}
        >
          <div className="admin-orders-block__search-row">
            <span id="athlete-orders-search-label" className="admin-filter-group__label">
              {t('admin.athletePayments.searchLabel')}
            </span>
            <AdminFilterSearch
              labelledBy="athlete-orders-search-label"
              placeholder={t('admin.athletePayments.searchPlaceholder')}
              query={query}
              onQueryChange={setQuery}
            />
          </div>
          <AdminRefineToggle
            open={refineOpen}
            onToggle={() => setRefineOpen((value) => !value)}
            controls="athlete-orders-refine"
            activeCount={
              [channel, concept, eventId].filter((value) => value && value !== 'all').length +
              (period?.from || period?.to ? 1 : 0)
            }
          />
          <AdminFilterSelect
            id="athlete-orders-channel"
            ariaLabel={t('admin.athletePayments.channelLabel')}
            value={channel}
            onChange={handleChannelChange}
            defaultValue="all"
            options={channelOptions}
          />
          <AdminFilterSelect
            id="athlete-orders-concept"
            ariaLabel={t('admin.athletePayments.recount.conceptLabel')}
            value={concept}
            onChange={setConcept}
            defaultValue="all"
            options={conceptOptions}
          />
          {events.length > 0 ? (
            <AdminFilterSelect
              id="athlete-orders-event"
              ariaLabel={t('admin.athletePayments.recount.eventLabel')}
              value={eventId}
              onChange={setEventId}
              defaultValue="all"
              options={eventOptions}
            />
          ) : null}
          <AdminFilterDateRange
            id="athlete-orders-period"
            label={t('admin.athletePayments.recount.periodLabel')}
            value={period}
            onChange={setPeriod}
          />
        </div>
      </div>

      <AdminAppliedFilters filters={appliedFilters} query={query} onQueryChange={setQuery} />

      <AdminOrderTotals totals={totals} />

      {error ? (
        <ErrorState
          title={t('admin.athletePayments.loadErrorTitle')}
          message={error}
          onRetry={() => void load(status, channel, recount)}
        />
      ) : null}

      {/* Resultado de la última revalidación: qué decía el panel, qué dice
          Mercado Pago y qué quedó. Es la constancia de que el estado que se ve
          ahora salió del proveedor y no de una corrección a mano. */}
      {revalidation ? (
        <div className="admin-payments-ops-callout" role="status">
          <ScanSearch size={16} aria-hidden />
          <div className="admin-payments-ops-callout__body">
            <strong>{t(`admin.athletePayments.revalidate.${revalidation.outcome}`)}</strong>
            <p>
              {t('admin.athletePayments.revalidateDetail', {
                reference: revalidation.order?.reference ?? '—',
                local: t(`status.${revalidation.localStatus}`),
                provider: revalidation.providerStatus
                  ? t(`status.${revalidation.providerStatus}`)
                  : t('admin.athletePayments.revalidateNoPayment'),
              })}
            </p>
          </div>
        </div>
      ) : null}

      {loading ? (
        <TableSkeleton rows={6} columns={8} label={t('admin.athletePayments.loading')} />
      ) : (
        <AdminDataTable
          className="admin-data-table--athlete-orders"
          density="compact"
          getRowClassName={(row) =>
            row.id === highlightOrderId ? 'data-table__row--selected' : ''
          }
          columns={[
            {
              key: 'athlete',
              label: t('admin.columns.athlete'),
              mobile: 'primary',
              sortable: true,
              render: (row) => {
                const isStaff = /^STAFF[-_]/i.test(String(row.document ?? ''))
                return (
                  <AdminIdentityCell
                    accent="gold"
                    name={row.athlete}
                    sub={isStaff ? undefined : row.document}
                    subMono={!isStaff}
                    badge={
                      isStaff ? <Pill tone="info">{t('admin.athletePayments.staffPill')}</Pill> : null
                    }
                  />
                )
              },
            },
            {
              // Concepto y código de descuento son el mismo dato —qué se está
              // cobrando—: el código tenía columna propia y venía vacío en
              // casi todas las filas.
              key: 'concept',
              label: t('admin.columns.concept'),
              mobile: 'default',
              width: 184,
              sortable: true,
              render: (row) => (
                <div className="admin-orders-block__stack">
                  <span className="admin-orders-block__concept">{row.concept}</span>
                  {row.discountCode ? (
                    <AdminMonoCell>{row.discountCode}</AdminMonoCell>
                  ) : null}
                </div>
              ),
            },
            {
              key: 'amount',
              label: t('admin.columns.amount'),
              mobile: 'badge',
              desktop: 'numeric',
              align: 'end',
              width: 110,
              sortable: true,
              render: (row) => (
                <span className="admin-orders-block__amount-badge">
                  {money(row.amount, locale, row.currency)}
                </span>
              ),
            },
            {
              // Cómo se cobra: método arriba, evidencia abajo. Eran dos
              // columnas ("Método" y "Comprobante") que contaban la misma
              // historia y obligaban a leer de a saltos; la de método, además,
              // repetía "Link de pago + validación manual" en cada fila.
              key: 'charge',
              label: t('admin.athletePayments.columnCharge'),
              mobile: 'default',
              width: 160,
              render: (row) => {
                const methodLabel =
                  row.manualPaymentChannel === 'cash_pitbull'
                    ? t('formOptions.payment.cashPitbull')
                    : row.manualPaymentChannel === 'wise_transfer'
                      ? t('formOptions.payment.wiseTransfer')
                      : row.method === 'manual_link'
                        ? t('admin.athletePayments.methodTransfer')
                        : (PAYMENT_METHODS[row.method]?.label ?? row.method)

                return (
                  <div className="admin-orders-block__stack">
                    <span className="admin-orders-block__method">{methodLabel}</span>
                    {row.method !== 'manual_link' || row.manualPaymentChannel === 'cash_pitbull'
                      ? null
                      : row.hasProof
                        ? (
                            // El comprobante se abre desde su fecha: era la
                            // única forma de verlo y no estaba a la vista.
                            // `mode: 'view'` abre el diálogo en lectura, sin
                            // ofrecer acreditar.
                            <button
                              type="button"
                              className="admin-orders-block__proof"
                              onClick={() => openReview(row, 'view')}
                            >
                              <Paperclip size={13} aria-hidden />
                              {formatShortDateTime(row.paymentProofUploadedAt, locale)}
                            </button>
                          )
                        : row.paymentProofPurgedAt
                          ? (
                              <span
                                className="admin-orders-block__proof-note"
                                title={t('admin.athletePayments.proofArchivedOn', {
                                  date: formatShortDateTime(row.paymentProofPurgedAt, locale),
                                })}
                              >
                                {t('admin.athletePayments.proofArchived')}
                              </span>
                            )
                          : (
                              <span
                                className={`admin-orders-block__proof-note${
                                  requiresProofOverride(row)
                                    ? ' admin-orders-block__proof-note--warning'
                                    : ''
                                }`}
                              >
                                {t('admin.athletePayments.proofMissing')}
                              </span>
                            )}
                  </div>
                )
              },
            },
            {
              // Referencia y fecha identifican la misma orden: juntas se leen
              // como un solo dato y liberan la columna que faltaba para que la
              // acción entre en pantalla sin scroll horizontal.
              key: 'order',
              label: t('admin.athletePayments.columnOrder'),
              mobile: 'default',
              width: 128,
              sortable: true,
              defaultSort: 'desc',
              sortAccessor: (row) => row.createdAt ?? '',
              render: (row) => (
                <div className="admin-orders-block__stack">
                  <span className="admin-orders-block__order-date">
                    {formatShortDateTime(row.createdAt, locale)}
                  </span>
                  <AdminMonoCell title={row.reference}>{row.reference}</AdminMonoCell>
                </div>
              ),
            },
            {
              key: 'status',
              label: t('admin.columns.status'),
              mobile: 'badge',
              width: 190,
              render: (row) => {
                const actorLine = closureActorLine(row)
                // Sólo mientras la orden sigue abierta: una vez rechazada o
                // cancelada el plazo ya no cuenta nada, sea por vencimiento o
                // por cualquier otro motivo.
                const dueInfo =
                  row.financingAllowed &&
                  row.financedEntitlementsAt &&
                  OPEN_ORDER_STATUSES.includes(row.status)
                    ? financingDueInfo(row.financedPaymentDueAt, t)
                    : null
                return (
                  <div className="admin-orders-block__status-cell">
                    {/* Rechazada o cancelada: el badge se acompaña del motivo real
                        (sellado por la base, mismo agregado que usa la ficha del
                        atleta) en vez de una etiqueta roja sin explicación. */}
                    {row.status === 'rechazado' || row.status === 'cancelado' ? (
                      <PaymentStateCell payment={row} />
                    ) : (
                      <SaleReadingBadge status={row.status} />
                    )}
                    {/* "Sin comprobante" ya no se repite acá: vive en Cobro,
                        que es donde se mira la evidencia. */}
                    {dueInfo ? (
                      <span
                        className={`admin-orders-block__due status-pill status-pill--${dueInfo.tone}`}
                      >
                        {dueInfo.label}
                      </span>
                    ) : null}
                    {row.cancellationCode === 'proof_flagged_fraudulent' ? (
                      <span className="admin-orders-block__tag admin-orders-block__tag--danger">
                        {t('admin.athletePayments.proofFlaggedTag')}
                      </span>
                    ) : row.cancellationCode === 'approval_revoked_by_staff' ? (
                      <span className="admin-orders-block__tag admin-orders-block__tag--danger">
                        {t('admin.athletePayments.approvalRevokedTag')}
                      </span>
                    ) : null}
                    {row.manualPaymentDeclaredAt && row.financingAllowed && row.financedEntitlementsAt ? (
                      <span className="admin-orders-block__tag">
                        {t('admin.athletePayments.financedActive')}
                      </span>
                    ) : null}
                    {actorLine ? <p className="admin-state-cell__note">{actorLine}</p> : null}
                  </div>
                )
              },
            },
            {
              key: 'action',
              label: t('admin.columns.action'),
              mobile: 'action',
              width: 96,
              className: 'data-table__column--actions',
              render: (row) => (
                <AdminTableActions className="admin-athlete-order-actions">
                  {/* Validar queda visible también sin comprobante: el diálogo
                      pide motivo de override. Traza y revalidar van al menú. */}
                  <AdminIconButton
                    disabled={
                      !canEdit ||
                      !row.validatable ||
                      !canValidateManualOrder(row) ||
                      approvingId === row.id
                    }
                    icon={BadgeCheck}
                    label={
                      row.method === 'mercado_pago'
                        ? t('admin.athletePayments.webhookOnly')
                        : row.validatable
                          ? t('admin.actions.validate')
                          : t('admin.athletePayments.validationPaused')
                    }
                    onClick={() => openReview(row)}
                    variant="celeste"
                  />
                  {canForceSettle && canForceSettleOrder(row) ? (
                    <AdminIconButton
                      disabled={!row.validatable || approvingId === row.id}
                      icon={HandCoins}
                      label={
                        row.validatable
                          ? t('admin.athletePayments.forceSettle')
                          : t('admin.athletePayments.validationPaused')
                      }
                      onClick={() => openReview(row, 'settle')}
                      variant="ghost"
                    />
                  ) : null}
                  <AdminActionOverflow label={t('admin.actions.more')}>
                    <AdminIconButton
                      icon={Route}
                      label={t('admin.paymentTrace.open')}
                      onClick={() => setTraceOrderId(row.id)}
                      variant="ghost"
                    />
                    {canEdit && row.method === 'mercado_pago' ? (
                      <AdminIconButton
                        disabled={revalidatingId === row.id || approvingId === row.id}
                        icon={ScanSearch}
                        label={t('admin.athletePayments.revalidate.action')}
                        onClick={() => void revalidate(row.id)}
                        variant="ghost"
                      />
                    ) : null}
                    {canForceSettle && canRevokeApproval(row) ? (
                      <AdminIconButton
                        disabled={approvingId === row.id}
                        icon={Undo2}
                        label={t('admin.paymentReview.actions.revoke.open')}
                        onClick={() => void openReview(row, 'view')}
                        variant="danger"
                      />
                    ) : null}
                    {canEdit && canDeleteAthleteOrder(row) ? (
                      <AdminIconButton
                        icon={Trash2}
                        label={t('admin.athletePayments.delete.action')}
                        onClick={() => {
                          setDeleteError('')
                          setDeleteTarget(row)
                        }}
                        variant="danger"
                      />
                    ) : null}
                  </AdminActionOverflow>
                </AdminTableActions>
              ),
            },
          ]}
          rows={rows}
          onRowClick={(row) => {
            if (canEdit && canValidateManualOrder(row) && row.validatable) {
              void openReview(row)
              return
            }
            if (row.hasProof || row.paymentProofPath) void openReview(row, 'view')
          }}
          emptyMessage={
            narrowed ? (
              <AdminEmptyState
                filtered
                title={t('admin.athletePayments.empty')}
                actionLabel={t('admin.filters.clearAll')}
                onAction={clearNarrowing}
              />
            ) : (
              t('admin.athletePayments.empty')
            )
          }
        />
      )}

      {deleteTarget ? (
        <AdminDeleteConfirmDialog
          busy={deleting}
          error={deleteError}
          title={t('admin.athletePayments.delete.title')}
          description={t('admin.athletePayments.delete.description', {
            reference: deleteTarget.reference,
            amount: money(deleteTarget.amount, locale, deleteTarget.currency),
          })}
          warning={t('admin.athletePayments.delete.warning')}
          cancelLabel={t('common.cancel')}
          confirmLabel={t('admin.athletePayments.delete.confirm')}
          busyLabel={t('admin.athletePayments.delete.busy')}
          onCancel={() => {
            if (!deleting) setDeleteTarget(null)
          }}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}

      {traceOrderId ? (
        <PaymentTraceDialog orderId={traceOrderId} onClose={() => setTraceOrderId(null)} />
      ) : null}

      {reviewRow ? (
        <PaymentValidationDialog
          item={reviewRow}
          mode={reviewRow.mode ?? 'validate'}
          busy={approvingId === reviewRow.paymentId}
          error={error}
          onCancel={() => setReviewRow(null)}
          onConfirm={(payload) => {
            const paymentId = reviewRow.paymentId
            const action =
              reviewRow.mode === 'settle'
                ? forceSettle(paymentId, payload)
                : approve(paymentId, payload ?? {})
            void action.then((done) => {
              if (done) setReviewRow(null)
            })
          }}
          onReject={(reason) => {
            const paymentId = reviewRow.paymentId
            void reject(paymentId, reason).then((rejected) => {
              if (rejected) setReviewRow(null)
            })
          }}
          onTrashProof={reviewRow.canTrashProof ? () => trashProof(reviewRow) : undefined}
          loadReviewContext={
            reviewRow.manualOrder && reviewRow.mode !== 'settle'
              ? () => getAthletePaymentReviewContext(reviewRow.paymentId)
              : undefined
          }
          onCancelOrder={
            canEdit && reviewRow.manualOrder && STAFF_CANCELLABLE_STATUSES.includes(reviewRow.status)
              ? (reason) =>
                  void runReviewAction(
                    reviewRow.paymentId,
                    () => cancelAthletePaymentOrderAsStaff(reviewRow.paymentId, reason),
                    'admin.toasts.orderCancelledByStaff',
                  )
              : undefined
          }
          onFlagProof={
            canEdit &&
            reviewRow.manualOrder &&
            reviewRow.hasProofFile &&
            PROOF_FLAGGABLE_STATUSES.includes(reviewRow.status)
              ? (reason) =>
                  void runReviewAction(
                    reviewRow.paymentId,
                    () => flagAthletePaymentProof(reviewRow.paymentId, reason),
                    'admin.toasts.proofFlagged',
                  )
              : undefined
          }
          onRevokeApproval={
            canForceSettle && reviewRow.manualOrder && reviewRow.status === 'aprobado'
              ? ({ reason, flagProof }) =>
                  void runReviewAction(
                    reviewRow.paymentId,
                    () => revokeAthletePaymentApproval(reviewRow.paymentId, { reason, flagProof }),
                    'admin.toasts.approvalRevoked',
                  )
              : undefined
          }
        />
      ) : null}
    </section>
  )
}
