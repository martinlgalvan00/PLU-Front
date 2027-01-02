import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AtSign,
  BadgeCheck,
  Ban,
  Download,
  Eye,
  History,
  Mail,
  MailWarning,
  Paperclip,
  Plus,
  RotateCcw,
  Ticket,
} from 'lucide-react'
import AdminDataTable from '../../components/admin/AdminDataTable.jsx'
import { SaleReadingBadge } from '../../components/admin/AdminStateCell.jsx'
import AdminAppliedFilters from '../../components/admin/AdminAppliedFilters.jsx'
import AdminEmptyState from '../../components/admin/AdminEmptyState.jsx'
import AdminFilterChipGroup from '../../components/admin/AdminFilterChipGroup.jsx'
import AdminRefineToggle from '../../components/admin/AdminRefineToggle.jsx'
import AdminFilterDateRange from '../../components/admin/AdminFilterDateRange.jsx'
import AdminOrderTotals from '../../components/admin/AdminOrderTotals.jsx'
import AdminFilterSearch from '../../components/admin/AdminFilterSearch.jsx'
import AdminFilterSelect from '../../components/admin/AdminFilterSelect.jsx'
import ErrorState from '../../components/ui/ErrorState.jsx'
import Pill from '../../components/ui/Pill.jsx'
import TableSkeleton from '../../components/ui/TableSkeleton.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useBroadcastTopic } from '../../hooks/useBroadcastTopic.js'
import { formatRelativeTime, money } from '../../lib/format.js'
import { notifyError, notifySuccess } from '../../lib/adminToast.js'
import { EMPTY_DATE_RANGE } from '../../lib/adminDateRangeFilter.js'
import { omitDefault, readAllowedParam, writeSearchParams } from '../../lib/publicListQuery.js'
import { isFilterActive } from '../../lib/adminFilterValue.js'
import { createXlsx } from '../../services/exportService.js'
import { AdminTableActions } from '../../components/admin/AdminTableCells.jsx'
import AdminIconButton from '../../components/admin/AdminIconButton.jsx'
import PaymentValidationDialog from '../../components/admin/PaymentValidationDialog.jsx'
import TicketReopenDialog from '../../components/admin/TicketReopenDialog.jsx'
import ManualTicketSaleDialog from '../../components/admin/ManualTicketSaleDialog.jsx'
import TicketOrderLifecycleDialog from '../../components/admin/TicketOrderLifecycleDialog.jsx'
import TicketOrderTraceDialog from '../../components/admin/TicketOrderTraceDialog.jsx'
import TicketOrderResendDialog from '../../components/admin/TicketOrderResendDialog.jsx'
import TicketOrderBuyerEmailDialog from '../../components/admin/TicketOrderBuyerEmailDialog.jsx'
import {
  cancelTicketOrder,
  listTicketOrders,
  reinstateTicketOrder,
  resendTicketOrder,
  changeTicketOrderBuyerEmail,
} from '../../services/ticketApi.js'
import { trashOrderProof } from '../../services/paymentProofsAdminService.js'
import { PROOF_TRASHABLE_STATUSES } from '../../services/paymentValidationService.js'

const OPEN_TICKET_STATUSES = ['creado', 'pendiente']

// "Por validar" (`toValidate`) y "Pendientes" (`pending`) parten las órdenes
// abiertas según tengan o no comprobante: lo primero es trabajo de Finanzas, lo
// segundo es esperar que el comprador pague.
const STATUS_FILTERS = [
  ['toValidate', 'admin.ticketOrders.filterToValidate'],
  ['pending', 'admin.ticketOrders.filterPending'],
  ['aprobado', 'admin.ticketOrders.filterApproved'],
  ['rechazado', 'admin.ticketOrders.filterRejected'],
  ['cancelado', 'admin.ticketOrders.filterCancelled'],
  ['all', 'admin.ticketOrders.filterAll'],
]

const DB_STATUSES_BY_FILTER = Object.freeze({
  // `toValidate` no filtra por estado: pide las abiertas y las retenidas con
  // comprobante (ver `includeHeldProof`).
  pending: OPEN_TICKET_STATUSES,
  aprobado: ['aprobado'],
  rechazado: ['rechazado'],
  cancelado: ['cancelado'],
  all: null,
})

const CHANNEL_FILTERS = [
  ['all', 'admin.ticketOrders.channelAllOption'],
  ['bank_transfer', 'admin.ticketOrders.channelBankTransfer'],
  ['cash_pitbull', 'admin.ticketOrders.channelCash'],
  ['wise_transfer', 'admin.ticketOrders.channelWise'],
  ['mercado_pago', 'admin.ticketOrders.channelMercadoPago'],
  ['courtesy', 'admin.ticketOrders.channelCourtesy'],
]

const TICKET_STATUS_VALUES = STATUS_FILTERS.map(([value]) => value)
const TICKET_CHANNEL_VALUES = CHANNEL_FILTERS.map(([value]) => value)

// Mismo formato que la cola de Atletas ("6 dic, 19:04"): "6/12/26, 7:04 p. m."
// partía la celda en dos renglones y las dos colas de Cobros no coincidían.
function formatUploadedAt(value, locale) {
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

/** Entradas que se ven en la celda antes de "+N más" (el resto va en el title). */
const ENTRY_LINES_VISIBLE = 3

function attendeeVisibleName(line) {
  return String(line ?? '').replace(/\s+\([^)]*\)\s*$/, '').trim()
}

/**
 * Etiqueta de cantidad bajo el monto. `ticketCount` cuenta credenciales (QR), no
 * entradas ni cobros: una entrada de entrenador emite dos QR y antes se leía "×2"
 * como si fueran dos pagos. Las entradas son las personas distintas de la orden.
 */
function ticketCountLabel(row, t) {
  const qr = row.ticketCount
  const entries = row.entryCount > 0 ? Math.min(row.entryCount, qr) : qr
  if (qr <= 1) return null
  if (entries === qr) return { text: t('admin.ticketOrders.entriesCount', { count: qr }) }
  return {
    text:
      entries === 1
        ? t('admin.ticketOrders.entryWithQr', { qr })
        : t('admin.ticketOrders.entriesWithQr', { count: entries, qr }),
    title: t('admin.ticketOrders.qrTooltip', { qr }),
  }
}

/**
 * Qué día cubre un tipo de entrada de la orden. Las de 1 día se eligen: con día
 * elegido se dice cuál; sin elegir, "a elegir" con las opciones. Las demás
 * cubren todas las jornadas del tipo ("Día 1 + Día 2").
 */
function ticketTypeDaysText(type, t) {
  const days = type.days ?? []
  if (!days.length) return ''
  if (!type.pickOne) return days.join(' + ')
  const chosen = type.chosenDays ?? []
  const base = chosen.length
    ? t('admin.ticketOrders.dayChosen', { day: chosen.join(' + ') })
    : t('admin.ticketOrders.dayToChoose', { days: days.join(' / ') })
  return type.entered ? `${base} · ${t('admin.ticketOrders.dayEntered')}` : base
}

function ticketAttendeeLines(order, t) {
  const seen = new Set()
  const people = []
  for (const item of order.attendees ?? []) {
    const name = String(item.name ?? '').trim()
    if (!name) continue
    const dni = String(item.dni ?? '').trim()
    const key = dni || name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    people.push(dni ? `${name} (${dni})` : name)
  }
  if (people.length) return people
  const buyer = String(order.buyerName ?? '').trim()
  return [buyer || t('admin.ticketOrders.unknownBuyer')]
}

function isOpenManualTicketOrder(row) {
  return row.provider === 'manual' && row.status === 'pendiente'
}

function canReopenCancelledTicketOrder(row) {
  return (
    row.provider === 'manual' &&
    row.status === 'cancelado' &&
    // El efectivo en la sede nunca tiene comprobante: la plata la ve el staff
    // en caja, y la base ya lo acepta así (20280118100000). Sin esto, a quien
    // reservó en efectivo y se le venció la orden no había cómo cobrarle.
    (Boolean(row.paymentProofPath) || Boolean(row.cashAtPitbull)) &&
    !row.rejectedAt &&
    // La canceló una persona (no el vencimiento): no es una retenida con
    // comprobante, se recupera con "volver a aceptar".
    !row.cancelledAt
  )
}

/**
 * Volver a aceptar lo que cerró una persona: un rechazo hecho por error o una
 * cancelación del staff. Lo que venció el cron con comprobante va por Acreditar.
 */
function canReinstateTicketOrder(row) {
  if (row.provider !== 'manual') return false
  if (row.status === 'rechazado') return true
  return row.status === 'cancelado' && Boolean(row.cancelledAt)
}

function ticketNeedsProofOverride(row) {
  return isOpenManualTicketOrder(row) && !row.cashAtPitbull && !row.paymentProofPath
}

/**
 * Filtros de la consulta para un chip, canal, evento y período. Los comparten
 * el listado, los totales y la exportación, para que cuenten lo mismo.
 */
function ticketListFilters(statusFilterKey, channelFilterKey, eventSlugKey, period) {
  return {
    statuses:
      statusFilterKey === 'toValidate'
        ? undefined
        : (DB_STATUSES_BY_FILTER[statusFilterKey] ?? undefined),
    proof:
      statusFilterKey === 'toValidate'
        ? 'with'
        : statusFilterKey === 'pending'
          ? 'without'
          : undefined,
    channel: channelFilterKey === 'all' ? undefined : channelFilterKey,
    eventSlug: eventSlugKey && eventSlugKey !== 'all' ? eventSlugKey : undefined,
    sort: statusFilterKey === 'toValidate' || statusFilterKey === 'pending' ? 'aging' : 'recent',
    includeHeldProof: statusFilterKey === 'toValidate',
    excludeHeldProof: statusFilterKey === 'cancelado',
    from: period?.from || undefined,
    to: period?.to || undefined,
  }
}

/** Fecha completa para la planilla, en hora argentina como el recuento. */
function formatExportDateTime(value, locale) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

function channelLabel(order, t) {
  if (order.manualPaymentChannel === 'courtesy') {
    return order.courtesyLabel
      ? `${t('admin.ticketOrders.channelCourtesy')} · ${order.courtesyLabel}`
      : t('admin.ticketOrders.channelCourtesy')
  }
  if (order.manualPaymentChannel === 'wise_transfer') return t('admin.ticketOrders.channelWise')
  if (order.manualPaymentChannel === 'cash_pitbull') return t('admin.ticketOrders.channelCash')
  if (order.manualPaymentChannel === 'bank_transfer') return t('admin.ticketOrders.channelBankTransfer')
  if (order.provider === 'mercado_pago') return t('admin.ticketOrders.channelMercadoPago')
  if (order.provider === 'manual') return t('admin.ticketOrders.channelBankTransfer')
  return null
}

export default function TicketOrdersSection({
  canEdit,
  initialQuery = '',
  /** Filtro duro por slug de evento (desde workspace / deep link). */
  eventSlugFilter = '',
  pendingTicketOrders = [],
  loadError: pendingError = null,
  events = [],
  onApproveTicketOrder,
  onReopenTicketOrder,
  onSettleTicketOrder,
  onRejectTicketOrder,
  onCreateManualTicketOrder,
  onRefresh,
}) {
  const { locale, t } = useI18n()
  const [orders, setOrders] = useState(pendingTicketOrders)
  const ticketSearch = typeof window !== 'undefined' ? window.location.search : ''
  const [status, setStatus] = useState(() =>
    readAllowedParam('ticketEstado', TICKET_STATUS_VALUES, 'toValidate', ticketSearch),
  )
  const [channel, setChannel] = useState(() =>
    readAllowedParam('ticketCanal', TICKET_CHANNEL_VALUES, 'all', ticketSearch),
  )
  const [eventSlug, setEventSlug] = useState(
    () =>
      eventSlugFilter ||
      new URLSearchParams(ticketSearch).get('ticketEvento')?.trim() ||
      'all',
  )
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(pendingError)
  const [serverCounts, setServerCounts] = useState(null)
  // Recuento: período de creación; los totales suman el filtro entero.
  const [period, setPeriod] = useState(EMPTY_DATE_RANGE)
  const [refineOpen, setRefineOpen] = useState(false)
  const [totals, setTotals] = useState(null)
  const [exporting, setExporting] = useState(false)
  const periodRef = useRef(period)
  periodRef.current = period
  const [approvingId, setApprovingId] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [query, setQuery] = useState(initialQuery)
  const [reviewRow, setReviewRow] = useState(null)
  const [reopenRow, setReopenRow] = useState(null)
  const [manualSaleOpen, setManualSaleOpen] = useState(false)
  const [manualSaleBusy, setManualSaleBusy] = useState(false)
  const [manualSaleError, setManualSaleError] = useState('')
  // Cancelar / volver a aceptar: { mode: 'cancel' | 'reinstate', row }.
  const [lifecycle, setLifecycle] = useState(null)
  const [traceOrderId, setTraceOrderId] = useState(null)
  const [lifecycleBusy, setLifecycleBusy] = useState(false)
  const [lifecycleError, setLifecycleError] = useState('')
  // Reenviar las entradas por mail: la fila a confirmar, y el envío en curso.
  const [resendRow, setResendRow] = useState(null)
  const [emailRow, setEmailRow] = useState(null)
  const [emailBusy, setEmailBusy] = useState(false)
  const [emailError, setEmailError] = useState('')
  const [resendBusy, setResendBusy] = useState(false)
  const [resendError, setResendError] = useState('')
  const loadedRef = useRef(false)
  const statusTouchedRef = useRef(false)
  const loadGenerationRef = useRef(0)
  const countsReadyRef = useRef(false)
  const countsEventRef = useRef(null)

  useEffect(() => {
    setQuery(initialQuery)
  }, [initialQuery])

  useEffect(() => {
    setEventSlug(eventSlugFilter || 'all')
  }, [eventSlugFilter])

  useEffect(() => {
    function onPopState() {
      const search = window.location.search
      setStatus(readAllowedParam('ticketEstado', TICKET_STATUS_VALUES, 'toValidate', search))
      setChannel(readAllowedParam('ticketCanal', TICKET_CHANNEL_VALUES, 'all', search))
      if (!eventSlugFilter) {
        setEventSlug(new URLSearchParams(search).get('ticketEvento')?.trim() || 'all')
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [eventSlugFilter])

  const load = useCallback(
    async (statusFilterKey, channelFilterKey = 'all', eventSlugKey = 'all', { refreshCounts = false } = {}) => {
      const generation = ++loadGenerationRef.current
      if (!loadedRef.current) setLoading(true)
      setLoadError(null)
      const needsCounts =
        refreshCounts || !countsReadyRef.current || countsEventRef.current !== eventSlugKey
      try {
        const result = await listTicketOrders({
          ...ticketListFilters(statusFilterKey, channelFilterKey, eventSlugKey, periodRef.current),
          limit: 200,
          withCounts: needsCounts,
          withTotals: true,
        })
        if (generation !== loadGenerationRef.current) return
        loadedRef.current = true
        setOrders(result.orders)
        setTotals(result.totals ?? null)
        if (result.counts) {
          countsReadyRef.current = true
          countsEventRef.current = eventSlugKey
          setServerCounts(result.counts)
        }
      } catch (error) {
        if (generation !== loadGenerationRef.current) return
        setLoadError(error?.message ?? t('admin.ticketOrders.loadError'))
      } finally {
        if (generation === loadGenerationRef.current) setLoading(false)
      }
    },
    [t],
  )

  // `period` re-dispara la lectura; `load` lo toma de `periodRef`, así los
  // refrescos (aprobar, reintentar, broadcast) respetan el período elegido.
  useEffect(() => {
    void load(status, channel, eventSlug)
  }, [channel, eventSlug, load, status, period])

  async function exportOrders() {
    setExporting(true)
    try {
      const { orders: all } = await listTicketOrders({
        ...ticketListFilters(status, channel, eventSlug, period),
        all: true,
      })
      if (all.length === 0) {
        notifyError(t('admin.ticketOrders.recount.exportEmpty'))
        return
      }
      const col = (key) => t(`admin.ticketOrders.recount.${key}`)
      const body = all.map((order) => ({
        [col('colCreated')]: order.createdAt ? formatExportDateTime(order.createdAt, locale) : '',
        [col('colBuyer')]: order.buyerName ?? '',
        [col('colEmail')]: order.buyerEmail ?? '',
        [col('colEvent')]: order.eventTitle ?? '',
        [col('colTickets')]: order.ticketCount ?? 0,
        [col('colChannel')]: channelLabel(order, t) ?? '',
        [col('colStatus')]: t(`status.${order.status}`),
        [col('colAmount')]: Number(order.amount) || 0,
        [col('colCurrency')]: order.currency ?? 'ARS',
        [col('colReference')]: order.reference ?? '',
      }))
      const stamp = [period.from, period.to].filter(Boolean).join('_') || 'todo'
      await createXlsx(`entradas-${stamp}.xlsx`, body, col('sheetName'))
    } catch {
      notifyError(t('admin.ticketOrders.recount.exportError'))
    } finally {
      setExporting(false)
    }
  }

  useEffect(() => {
    if (statusTouchedRef.current || !serverCounts) return
    if (status !== 'toValidate') return
    const queueSize =
      (serverCounts.pendingWithProof ?? serverCounts.pending ?? 0) + (serverCounts.heldProof ?? 0)
    if (queueSize > 0) return
    if ((serverCounts.all ?? 0) === 0) return
    setLoading(true)
    // Sin nada que validar pero con compras esperando el pago, se muestran
    // ésas; si no hay ni eso, el historial completo.
    const next = (serverCounts.awaitingProof ?? 0) > 0 ? 'pending' : 'all'
    setStatus(next)
    writeSearchParams({ ticketEstado: next }, { replace: true })
  }, [serverCounts, status])

  const statusRef = useRef(status)
  statusRef.current = status
  const channelRef = useRef(channel)
  channelRef.current = channel
  const eventSlugRef = useRef(eventSlug)
  eventSlugRef.current = eventSlug

  function handleStatusChange(next) {
    statusTouchedRef.current = true
    setStatus(next)
    writeSearchParams({ ticketEstado: next === 'toValidate' ? '' : next }, { replace: false })
  }

  function handleChannelChange(next) {
    setChannel(next)
    writeSearchParams({ ticketCanal: omitDefault(next) }, { replace: false })
  }

  function handleEventSlugChange(next) {
    setEventSlug(next)
    if (!eventSlugFilter) {
      writeSearchParams({ ticketEvento: omitDefault(next) }, { replace: false })
    }
  }

  const refreshList = useCallback(async () => {
    await Promise.all([
      load(statusRef.current, channelRef.current, eventSlugRef.current, { refreshCounts: true }),
      onRefresh?.() ?? Promise.resolve(),
    ])
  }, [load, onRefresh])

  // Una venta nueva, un comprobante subido o una aprobación desde otra sesión:
  // la base avisa por `ticket-orders` (sin datos) y se relee con los filtros
  // activos. Agrupado: una tanda de invitados son decenas de órdenes y un aviso.
  useBroadcastTopic('ticket-orders', ['orders-changed'], refreshList, {
    debounceMs: 600,
    maxWaitMs: 3000,
  })

  const counts = useMemo(() => {
    const heldOnPage = orders.filter(
      (order) =>
        order.provider === 'manual' &&
        order.status === 'cancelado' &&
        order.paymentProofPath &&
        !order.rejectedAt,
    ).length
    const openOrders = orders.filter((order) => OPEN_TICKET_STATUSES.includes(order.status))
    const base = serverCounts ?? {
      pending: openOrders.length,
      pendingWithProof: openOrders.filter((order) => order.paymentProofPath).length,
      awaitingProof: openOrders.filter((order) => !order.paymentProofPath).length,
      heldProof: heldOnPage,
      aprobado: orders.filter((order) => order.status === 'aprobado').length,
      rechazado: orders.filter((order) => order.status === 'rechazado').length,
      cancelado: orders.filter(
        (order) =>
          order.status === 'cancelado' &&
          !(order.provider === 'manual' && order.paymentProofPath && !order.rejectedAt),
      ).length,
      all: orders.length,
    }
    const heldProof = base.heldProof ?? 0
    return {
      ...base,
      heldProof,
      // Por validar: abiertas con comprobante + retenidas con comprobante.
      // (Un servidor sin los contadores nuevos cuenta todas las abiertas acá.)
      queue: (base.pendingWithProof ?? base.pending ?? 0) + heldProof,
      awaiting: base.awaitingProof ?? 0,
    }
  }, [orders, serverCounts])

  const eventFilterOptions = useMemo(() => {
    const fromCatalog = (events ?? [])
      .filter((event) => event?.slug)
      .map((event) => [event.slug, event.title || event.slug])
    if (fromCatalog.length > 0) {
      return [['all', t('admin.filters.allEvents')], ...fromCatalog]
    }
    const seen = new Map()
    for (const order of orders) {
      const slug = String(order.eventSlug ?? '').trim()
      if (!slug || seen.has(slug)) continue
      seen.set(slug, order.eventTitle || slug)
    }
    return [
      ['all', t('admin.filters.allEvents')],
      ...[...seen.entries()].map(([slug, title]) => [slug, title]),
    ]
  }, [events, orders, t])

  const allRows = useMemo(
    () =>
      orders.map((order) => {
        const attendeeLines = ticketAttendeeLines(order, t)
        return {
          id: order.orderId,
          reference: order.reference,
          event: order.eventTitle,
          eventSlug: order.eventSlug ?? null,
          attendees: attendeeLines.join(' · '),
          attendeeLines,
          buyerEmail: order.buyerEmail,
          mailIssue: order.mailIssue ?? null,
          ticketCount: order.ticketCount,
          buyer: String(order.buyerName ?? '').trim(),
          // Una fila por persona: el tipo que lleva y el día que cubre.
          entryLines: (order.entries ?? [])
            .filter((entry) => entry.typeName || entry.name)
            .map((entry) => ({
              key: `${entry.dni || entry.name}|${entry.typeName}`,
              type: entry.typeName,
              holder: entry.name,
              days: ticketTypeDaysText(entry, t),
            })),
          ticketTypeLines: (order.ticketTypes ?? []).map((type) => ({
            name: type.count > 1 ? `${type.count}× ${type.name}` : type.name,
            days: ticketTypeDaysText(type, t),
          })),
          ticketType: (order.ticketTypes ?? []).map((type) => type.name).join(' · '),
          ticketTypeLabel: (order.ticketTypes ?? [])
            .map((type) => (type.count > 1 ? `${type.count}× ${type.name}` : type.name))
            .join(' · '),
          entryCount: new Set(
            (order.attendees ?? [])
              .map((item) => String(item.dni ?? '').trim() || String(item.name ?? '').trim().toLowerCase())
              .filter(Boolean),
          ).size,
          amount: money(order.amount, locale, order.currency),
          channel: channelLabel(order, t),
          cashAtPitbull: order.manualPaymentChannel === 'cash_pitbull',
          provider: order.provider,
          proofStatus: order.paymentProofPath
            ? t('admin.ticketOrders.proofReceived')
            : order.manualPaymentChannel === 'cash_pitbull'
              ? t('admin.ticketOrders.proofNotApplicable')
              : order.manualPaymentChannel === 'courtesy'
                ? t('admin.ticketOrders.proofCourtesy')
              : order.provider === 'mercado_pago'
                ? '—'
                : t('admin.ticketOrders.proofMissing'),
          proofUploadedAt: formatUploadedAt(order.paymentProofUploadedAt, locale),
          // Hace cuánto reservó: la cola de Pendientes se ordena por antigüedad y
          // sin este dato no se ve por qué una orden está arriba de otra.
          reservedAgo: formatRelativeTime(order.createdAt, locale),
          status: order.status,
          rejectedAt: order.rejectedAt ?? null,
          paymentProofPath: order.paymentProofPath,
          rejectionReason: order.rejectionReason ?? null,
          cancellationReason: order.cancellationReason ?? null,
          // Cancelada por una persona (no por el vencimiento): decide entre
          // "Acreditar" (cron) y "Volver a aceptar" (staff).
          cancelledAt: order.cancelledAt ?? null,
          cancelledFromStatus: order.cancelledFromStatus ?? null,
          needsRefund: Boolean(order.needsRefund),
        }
      }),
    [locale, orders, t],
  )

  const rows = useMemo(() => {
    const scoped =
      !eventSlug || eventSlug === 'all'
        ? allRows
        : allRows.filter(
            (row) =>
              row.eventSlug === eventSlug ||
              (!row.eventSlug && row.event && row.event === eventSlug),
          )
    const normalized = query.trim().toLowerCase()
    if (!normalized) return scoped
    return scoped.filter((row) =>
      [
        row.reference,
        row.event,
        row.ticketTypeLabel,
        ...row.ticketTypeLines.map((line) => line.days),
        row.attendees,
        row.buyer,
        ...row.entryLines.map((line) => line.type),
        row.buyerEmail,
      ].some((field) =>
        field?.toLowerCase().includes(normalized),
      ),
    )
  }, [allRows, eventSlug, query])

  const showEventColumn =
    new Set(allRows.map((row) => row.eventSlug || row.event || '')).size > 1

  // Una orden resuelta deja la cola en el acto y la lista se relee detrás:
  // validar en tanda no espera lista + contadores + totales en cada orden.
  function settleRowLocally(orderId) {
    setOrders((current) =>
      statusRef.current === 'toValidate' || statusRef.current === 'pending'
        ? current.filter((order) => order.orderId !== orderId)
        : current,
    )
    void refreshList()
  }

  // La siguiente orden para validar después de `orderId`, en el orden en que
  // se ve la lista (y si era la última, la primera que quede).
  function nextValidatableRow(orderId) {
    const candidates = rows.filter(
      (row) => row.id !== orderId && isOpenManualTicketOrder(row) && Boolean(row.paymentProofPath),
    )
    if (candidates.length === 0) return null
    const index = rows.findIndex((row) => row.id === orderId)
    return candidates.find((row) => rows.indexOf(row) > index) ?? candidates[0]
  }

  async function handleApprove(orderId, { overrideReason } = {}) {
    if (!canEdit) return
    setApprovingId(orderId)
    setActionError(null)
    try {
      await onApproveTicketOrder?.(orderId, { overrideReason })
      settleRowLocally(orderId)
      return true
    } catch (error) {
      console.error('approve ticket order:', error)
      const message = error.message ?? t('admin.ticketOrders.approveErrorFallback')
      setActionError(message)
      notifyError(message)
      return false
    } finally {
      setApprovingId(null)
    }
  }

  async function handleReopen(orderId, reason) {
    if (!canEdit || !onReopenTicketOrder) return false
    setApprovingId(orderId)
    setActionError(null)
    try {
      const result = await onReopenTicketOrder(orderId, reason)
      if (result?.error) {
        setActionError(result.error)
        notifyError(result.error)
        return false
      }
      await refreshList()
      return true
    } catch (error) {
      console.error('reopen ticket order:', error)
      const message = error.message ?? t('admin.ticketOrders.approveErrorFallback')
      setActionError(message)
      notifyError(message)
      return false
    } finally {
      setApprovingId(null)
    }
  }

  async function handleSettle(orderId, reason) {
    if (!canEdit || !onSettleTicketOrder) return false
    setApprovingId(orderId)
    setActionError(null)
    try {
      const result = await onSettleTicketOrder(orderId, reason)
      if (result?.error) {
        setActionError(result.error)
        notifyError(result.error)
        return false
      }
      await refreshList()
      const mailFailed = result?.mail === 'failed' || result?.mail === 'suppressed'
      notifySuccess(
        t(mailFailed ? 'admin.toasts.ticketSettledMailFailed' : 'admin.toasts.ticketSettled'),
      )
      return true
    } catch (error) {
      console.error('settle ticket order:', error)
      const message = error.message ?? t('admin.ticketOrders.approveErrorFallback')
      setActionError(message)
      notifyError(message)
      return false
    } finally {
      setApprovingId(null)
    }
  }

  async function handleReject(orderId, reason) {
    if (!canEdit) return false
    setApprovingId(orderId)
    setActionError(null)
    try {
      const result = await onRejectTicketOrder?.(orderId, reason)
      if (result?.error) {
        setActionError(result.error)
        notifyError(result.error)
        return false
      }
      settleRowLocally(orderId)
      return true
    } catch (error) {
      console.error('reject ticket order:', error)
      const message = error.message ?? t('admin.ticketOrders.approveErrorFallback')
      setActionError(message)
      notifyError(message)
      return false
    } finally {
      setApprovingId(null)
    }
  }

  function openLifecycle(mode, row) {
    if (!canEdit) return
    setLifecycleError('')
    setLifecycle({ mode, row })
  }

  async function handleLifecycleConfirm(reason) {
    if (!lifecycle || lifecycleBusy) return
    const { mode, row } = lifecycle
    setLifecycleBusy(true)
    setLifecycleError('')
    try {
      if (mode === 'cancel') await cancelTicketOrder(row.id, reason)
      else await reinstateTicketOrder(row.id)
      await refreshList()
      setLifecycle(null)
    } catch (error) {
      console.error(`${mode} ticket order:`, error)
      // El error de cupo (409) trae el detalle de la RPC: "No queda cupo para
      // General (120 de 120 ocupados)". Es el mensaje útil, se muestra tal cual.
      setLifecycleError(error?.message ?? t('admin.ticketOrders.lifecycle.errorFallback'))
    } finally {
      setLifecycleBusy(false)
    }
  }

  function openBuyerEmail(row) {
    if (!canEdit) return
    setEmailError('')
    setEmailRow(row)
  }

  async function handleBuyerEmailConfirm(email) {
    if (!emailRow || emailBusy) return
    setEmailBusy(true)
    setEmailError('')
    try {
      const result = await changeTicketOrderBuyerEmail(emailRow.id, email)
      const saved = result?.email ?? email
      const lines = [
        result?.linkedAccount
          ? t('admin.ticketOrders.buyerEmail.savedLinked', { email: saved })
          : result?.keptOwner
            ? t('admin.ticketOrders.buyerEmail.savedKept', { email: saved })
            : t('admin.ticketOrders.buyerEmail.saved', { email: saved }),
      ]
      if (result?.mail === 'sent' || result?.mail === 'already') {
        lines.push(t('admin.ticketOrders.buyerEmail.mailSent'))
      } else if (result?.mail === 'failed' || result?.mail === 'skipped') {
        lines.push(t('admin.ticketOrders.buyerEmail.mailFailed'))
      }
      await refreshList()
      notifySuccess(lines.join(' '))
      setEmailRow(null)
    } catch (error) {
      console.error('change buyer email:', error)
      setEmailError(error?.message || t('admin.ticketOrders.buyerEmail.failed'))
    } finally {
      setEmailBusy(false)
    }
  }

  function openResend(row) {
    if (!canEdit) return
    setResendError('')
    setResendRow(row)
  }

  async function handleResendConfirm() {
    if (!resendRow || resendBusy) return
    const row = resendRow
    setResendBusy(true)
    setResendError('')
    try {
      const result = await resendTicketOrder(row.id)
      if (result?.status === 'sent') {
        notifySuccess(t('admin.ticketOrders.resend.sent', { email: row.buyerEmail }))
        // Si la fila marcaba un rebote, la relectura muestra el envío nuevo.
        if (row.mailIssue) void refreshList()
      } else if (result?.status === 'already') {
        notifySuccess(t('admin.ticketOrders.resend.already', { email: row.buyerEmail }))
      } else {
        // `failed`/`skipped`: el servidor no pudo mandarlo. No se cierra el
        // diálogo para poder reintentar sin volver a buscar la fila.
        setResendError(t('admin.ticketOrders.resend.failed'))
        return
      }
      setResendRow(null)
    } catch (error) {
      console.error('resend ticket order:', error)
      setResendError(error?.message || t('admin.ticketOrders.resend.failed'))
    } finally {
      setResendBusy(false)
    }
  }

  // Devuelve la venta al diálogo, que no se cierra: muestra el código de
  // puerta y el QR para que la persona entre ya, y ofrece vender otra.
  async function handleCreateManualSale(payload) {
    if (!canEdit) return null
    setManualSaleBusy(true)
    setManualSaleError('')
    try {
      const result = await onCreateManualTicketOrder?.(payload)
      if (!result || result.error) {
        const message = result?.error ?? t('admin.ticketOrders.approveErrorFallback')
        setManualSaleError(message)
        notifyError(message)
        return null
      }
      // La lista se pone al día detrás: la fila de la puerta no la espera.
      void refreshList()
      notifySuccess(
        result.approved
          ? t('admin.toasts.manualTicketSaleApproved')
          : t('admin.toasts.manualTicketSalePending'),
      )
      return result
    } catch (error) {
      console.error('create manual ticket sale:', error)
      const message = error.message ?? t('admin.ticketOrders.approveErrorFallback')
      setManualSaleError(message)
      notifyError(message)
      return null
    } finally {
      setManualSaleBusy(false)
    }
  }

  const openManualSale = () => {
    setManualSaleError('')
    setManualSaleOpen(true)
  }

  const periodActive = isFilterActive({ variant: 'dateRange', value: period })
  const otherNarrowing =
    channel !== 'all' ||
    (eventSlug !== 'all' && Boolean(eventSlug)) ||
    periodActive ||
    Boolean(query.trim())
  const narrowingFilters =
    otherNarrowing || (status !== 'toValidate' && status !== 'pending' && status !== 'all')
  const openingCatalog =
    !statusTouchedRef.current &&
    status === 'toValidate' &&
    serverCounts != null &&
    (serverCounts.pendingWithProof ?? serverCounts.pending ?? 0) === 0 &&
    (serverCounts.heldProof ?? 0) === 0 &&
    (serverCounts.all ?? 0) > 0
  const showInitialSkeleton = (loading && rows.length === 0) || openingCatalog
  const queueEmpty = !showInitialSkeleton && !loadError && rows.length === 0

  function emptyState() {
    if (query.trim()) {
      return (
        <AdminEmptyState
          filtered
          icon={Ticket}
          title={t('admin.ticketOrders.emptySearch')}
          actionLabel={t('admin.ticketOrders.clearSearch')}
          onAction={() => setQuery('')}
        />
      )
    }
    if (narrowingFilters) {
      return (
        <AdminEmptyState
          filtered
          icon={Ticket}
          title={t('admin.ticketOrders.emptyFiltered')}
          actionLabel={t('admin.ticketOrders.clearFilters')}
          onAction={() => {
            statusTouchedRef.current = true
            setStatus('all')
            setChannel('all')
            setEventSlug('all')
            setPeriod(EMPTY_DATE_RANGE)
            writeSearchParams(
              { ticketEstado: 'all', ticketCanal: '', ticketEvento: '' },
              { replace: false },
            )
          }}
        />
      )
    }
    if (status === 'pending') {
      return (
        <AdminEmptyState
          icon={Ticket}
          title={t('admin.ticketOrders.emptyPending')}
          lead={t('admin.ticketOrders.emptyPendingHint')}
        />
      )
    }
    if (status === 'all') {
      return (
        <AdminEmptyState
          icon={Ticket}
          title={t('admin.ticketOrders.emptyNone')}
          lead={t('admin.ticketOrders.emptyNoneHint')}
        />
      )
    }
    if ((counts.aprobado ?? 0) > 0 || (counts.all ?? 0) > 0) {
      return (
        <AdminEmptyState
          icon={Ticket}
          title={t('admin.ticketOrders.empty')}
          lead={t('admin.ticketOrders.emptyApprovedHint')}
          actionLabel={t('admin.ticketOrders.viewApproved')}
          onAction={() => handleStatusChange('aprobado')}
        />
      )
    }
    return (
      <AdminEmptyState
        icon={Ticket}
        title={t('admin.ticketOrders.emptyNone')}
        lead={t('admin.ticketOrders.emptyNoneHint')}
      />
    )
  }

  function openProof(row, mode = 'validate') {
    setActionError(null)
    setReviewRow({
      mode,
      type: 'ticket',
      orderId: row.id,
      cashAtPitbull: row.cashAtPitbull,
      hasProof: Boolean(row.paymentProofPath),
      paymentProofPath: row.paymentProofPath ?? null,
      subject: row.attendees,
      subjects: row.attendeeLines,
      method: row.channel || null,
      detail: `${row.event} · ${row.reference}`,
      meta: row.amount,
      // Transferencia o Wise abierta sin archivo: el diálogo pide el motivo
      // y la RPC lo vuelve a exigir. Efectivo y Mercado Pago no usan este camino.
      requiresProofOverride: mode === 'validate' && ticketNeedsProofOverride(row),
      // Sólo una orden ya resuelta puede dar de baja su comprobante.
      canTrashProof: canEdit && PROOF_TRASHABLE_STATUSES.includes(row.status),
    })
  }

  async function trashProof(row) {
    await trashOrderProof({ source: 'ticket', orderId: row.orderId })
    setReviewRow(null)
    await refreshList()
  }

  function renderTicketRowActions(row) {
    const approving = approvingId === row.id
    // Un camino por caso: Validar la abierta, Acreditar la que venció el cron
    // con comprobante, Volver a aceptar lo que cerró una persona, Cancelar lo
    // abierto o acreditado. Mercado Pago no pasa por ninguna (webhook).
    const validate = canEdit && isOpenManualTicketOrder(row)
    const settle = canEdit && canReopenCancelledTicketOrder(row)
    const reinstate = canEdit && canReinstateTicketOrder(row)
    const cancel =
      canEdit &&
      row.provider === 'manual' &&
      (OPEN_TICKET_STATUSES.includes(row.status) || row.status === 'aprobado')
    const viewProof = Boolean(row.paymentProofPath) && !validate
    // Sólo una compra acreditada tiene QR para mandar, y hace falta la casilla.
    const resend = canEdit && row.status === 'aprobado' && Boolean(row.buyerEmail)
    // Corregir el mail: cualquier orden viva (no cancelada, rechazada ni reembolsada).
    const fixEmail = canEdit && ['pendiente', 'aprobado'].includes(row.status)

    return (
      <AdminTableActions>
        {validate ? (
          <AdminIconButton
            disabled={approving}
            icon={BadgeCheck}
            spinning={approving}
            label={t('admin.actions.validate')}
            onClick={() => openProof(row)}
            variant="celeste"
          />
        ) : null}
        {settle ? (
          <AdminIconButton
            disabled={approving}
            icon={BadgeCheck}
            spinning={approving}
            label={t('admin.ticketOrders.settle')}
            onClick={() => {
              setActionError(null)
              setReopenRow(row)
            }}
            variant="celeste"
          />
        ) : null}
        {reinstate ? (
          <AdminIconButton
            icon={RotateCcw}
            label={t('admin.ticketOrders.reinstateAction')}
            onClick={() => openLifecycle('reinstate', row)}
            variant="celeste"
          />
        ) : null}
        {viewProof ? (
          <AdminIconButton
            icon={Eye}
            label={t('admin.ticketOrders.viewProof')}
            onClick={() => openProof(row, 'view')}
            variant="ghost"
          />
        ) : null}
        {fixEmail ? (
          <AdminIconButton
            icon={AtSign}
            label={t('admin.ticketOrders.buyerEmail.title')}
            onClick={() => openBuyerEmail(row)}
            variant="ghost"
          />
        ) : null}
        {resend ? (
          <AdminIconButton
            icon={Mail}
            label={t('admin.ticketOrders.resendAction')}
            onClick={() => openResend(row)}
            variant="celeste"
          />
        ) : null}
        {cancel ? (
          <AdminIconButton
            disabled={approving}
            icon={Ban}
            label={t('admin.ticketOrders.cancelAction')}
            onClick={() => openLifecycle('cancel', row)}
            variant="danger"
          />
        ) : null}
        {/* La traza va siempre: es lectura y responde "¿qué pasó con esta compra?". */}
        <AdminIconButton
          icon={History}
          label={t('admin.ticketOrders.traceAction')}
          onClick={() => setTraceOrderId(row.id)}
          variant="ghost"
        />
      </AdminTableActions>
    )
  }

  // Las mismas opciones alimentan los selectores y las etiquetas de criterios
  // aplicados: así no pueden decir cosas distintas.
  const channelOptions = CHANNEL_FILTERS.map(([value, key]) => [value, t(key)])
  const appliedFilters = [
    {
      id: 'ticket-orders-channel',
      label: t('admin.ticketOrders.channelLabel'),
      value: channel,
      onChange: handleChannelChange,
      defaultValue: 'all',
      options: channelOptions,
    },
    ...(eventFilterOptions.length > 1
      ? [
          {
            id: 'ticket-orders-event',
            label: t('admin.filters.event'),
            value: eventSlug,
            onChange: handleEventSlugChange,
            defaultValue: 'all',
            options: eventFilterOptions,
          },
        ]
      : []),
    {
      id: 'ticket-orders-period',
      label: t('admin.ticketOrders.recount.periodLabel'),
      variant: 'dateRange',
      value: period,
      onChange: setPeriod,
      defaultValue: EMPTY_DATE_RANGE,
    },
  ]

  return (
    <section
      id="admin-ticket-orders"
      className="admin-orders-block admin-orders-block--athlete admin-orders-block--tickets"
    >
      <header className="admin-orders-block__header">
        <div>
          <h3 className="admin-orders-block__title">{t('admin.ticketOrders.title')}</h3>
          <p className="admin-orders-block__lead">{t('admin.ticketOrders.subtitle')}</p>
        </div>
        <div className="admin-orders-block__summary" role="status">
          <strong className="admin-orders-block__amount-value">{counts.queue ?? 0}</strong>
          <span className="admin-orders-block__amount-caption">
            {(counts.queue ?? 0) === 1
              ? t('admin.ticketOrders.openQueueCaptionOne')
              : t('admin.ticketOrders.openQueueCaptionMany', { count: counts.queue ?? 0 })}
          </span>
        </div>
      </header>

      {/* Dos bandas, igual que la cola de atletas: 1) en qué estado mirar y qué
          hacer con la cola; 2) cómo recortarla. Lo aplicado se lee debajo. */}
      <div className="admin-orders-block__toolbar admin-orders-block__queue-toolbar">
        <div className="admin-orders-block__states">
          <AdminFilterChipGroup
            id="ticket-orders-status"
            ariaLabel={t('admin.filters.status')}
            value={status}
            onChange={handleStatusChange}
            compact
            defaultValue="all"
            clearable
            hideEmpty
            options={STATUS_FILTERS.map(([value, key]) => [
              value,
              t(key),
              value === 'toValidate'
                ? (counts.queue ?? 0)
                : value === 'pending'
                  ? (counts.awaiting ?? 0)
                  : (counts[value] ?? 0),
            ])}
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
                ? t('admin.ticketOrders.recount.exporting')
                : t('admin.ticketOrders.recount.export')}
            </button>
            {canEdit ? (
              <button
                type="button"
                className="btn btn--ghost btn--small admin-orders-block__manual-sale"
                onClick={openManualSale}
              >
                <Plus size={14} aria-hidden />
                <span className="admin-orders-block__manual-sale-label">
                  {t('admin.ticketOrders.manualSaleButton')}
                </span>
              </button>
            ) : null}
          </div>
        </div>
        <div
          id="ticket-orders-refine"
          className={`admin-orders-block__refine${refineOpen ? '' : ' is-collapsed'}`}
        >
          <AdminFilterSearch
            placeholder={t('admin.ticketOrders.search')}
            query={query}
            onQueryChange={setQuery}
          />
          <AdminRefineToggle
            open={refineOpen}
            onToggle={() => setRefineOpen((value) => !value)}
            controls="ticket-orders-refine"
            activeCount={
              [channel, eventSlug].filter((value) => value && value !== 'all').length +
              (period?.from || period?.to ? 1 : 0)
            }
          />
          <AdminFilterSelect
            id="ticket-orders-channel"
            ariaLabel={t('admin.ticketOrders.channelLabel')}
            value={channel}
            onChange={handleChannelChange}
            defaultValue="all"
            options={channelOptions}
          />
          {eventFilterOptions.length > 1 ? (
            <AdminFilterSelect
              id="ticket-orders-event"
              ariaLabel={t('admin.filters.event')}
              value={eventSlug}
              onChange={handleEventSlugChange}
              defaultValue="all"
              options={eventFilterOptions}
            />
          ) : null}
          <AdminFilterDateRange
            id="ticket-orders-period"
            label={t('admin.ticketOrders.recount.periodLabel')}
            value={period}
            onChange={setPeriod}
          />
        </div>
      </div>
      <AdminAppliedFilters filters={appliedFilters} query={query} onQueryChange={setQuery} />

      <AdminOrderTotals totals={totals} />

      {status === 'toValidate' && rows.some((row) => row.status === 'cancelado') ? (
        <p className="admin-orders-block__lead">{t('admin.ticketOrders.heldProofNote')}</p>
      ) : null}
      {status === 'pending' && rows.length > 0 ? (
        <p className="admin-orders-block__lead">{t('admin.ticketOrders.pendingNote')}</p>
      ) : null}

      {actionError && <p className="form-submit-error">{actionError}</p>}
      {showInitialSkeleton ? (
        <TableSkeleton rows={6} columns={7} label={t('admin.ticketOrders.loading')} />
      ) : loadError ? (
        <ErrorState
          message={loadError}
          onRetry={() => void load(status, channel, eventSlug)}
          retryLabel={t('common.retry')}
        />
      ) : queueEmpty ? (
        emptyState()
      ) : (
        <AdminDataTable
          className="admin-data-table--ticket-orders"
          density="compact"
          columns={[
            {
              // Comprador y referencia son un solo dato: la referencia tenía
              // columna propia, siempre oculta en mobile y repetida en cada fila.
              key: 'attendees',
              label: t('admin.ticketOrders.buyerColumn'),
              mobile: 'primary',
              // Anchos pensados para ~920px (panel a 1280): la acción tiene que
              // entrar sin scroll horizontal, como en la cola de Atletas.
              width: 176,
              sortable: true,
              render: (row) => {
                // Quien pagó. Sin nombre de comprador (órdenes viejas) queda el
                // primer asistente, como antes.
                const extra = row.buyer ? 0 : Math.max(0, row.attendeeLines.length - 1)
                return (
                  <div className="admin-orders-block__stack">
                    <span
                      className="admin-orders-block__concept"
                      title={row.attendees}
                      aria-label={row.attendees}
                    >
                      <span className="admin-orders-block__concept-name">
                        {row.buyer || attendeeVisibleName(row.attendeeLines[0])}
                      </span>
                      {extra > 0 ? (
                        <span className="admin-orders-block__more">
                          {t('admin.ticketOrders.moreAttendees', { count: extra })}
                        </span>
                      ) : null}
                    </span>
                    <span className="data-table__mono admin-orders-block__ref">{row.reference}</span>
                    {row.mailIssue ? (
                      <span
                        className="admin-orders-block__mail-issue"
                        title={t('admin.ticketOrders.mailIssue.fix')}
                      >
                        <MailWarning aria-hidden="true" size={13} />
                        {t(`admin.ticketOrders.mailIssue.${row.mailIssue.status}`)}
                      </span>
                    ) : null}
                  </div>
                )
              },
            },
            // Con todas las órdenes del mismo evento la columna repite el mismo
            // nombre en cada fila y empuja Estado y Acción fuera de la pantalla.
            ...(showEventColumn
              ? [
                  {
                    // En la tabla el evento va arriba de las entradas (una
                    // columna menos); las cards lo conservan como fila propia.
                    key: 'event',
                    label: t('admin.columns.event'),
                    mobile: 'default',
                    cardOnly: true,
                    sortable: true,
                  },
                ]
              : []),
            {
              // Qué compró y para qué día: sin eso Finanzas no sabe contra qué
              // precio validar el comprobante ni qué jornada paga.
              key: 'ticketType',
              label: t('admin.ticketOrders.entryColumn'),
              mobile: 'default',
              width: 208,
              sortable: true,
              render: (row) => (
                <>
                {showEventColumn && row.event ? (
                  <span className="admin-orders-block__entry-event" title={row.event}>
                    {row.event}
                  </span>
                ) : null}
                {row.entryLines.length ? (
                  <ul className="admin-orders-block__entries">
                    {row.entryLines.slice(0, ENTRY_LINES_VISIBLE).map((line) => (
                      <li key={line.key} className="admin-orders-block__entry">
                        <span className="admin-orders-block__entry-type" title={line.type}>
                          {line.type || t('admin.ticketOrders.entryUnknown')}
                        </span>
                        <span
                          className="admin-orders-block__entry-who"
                          title={[line.holder, line.days].filter(Boolean).join(' · ')}
                        >
                          {[line.holder, line.days].filter(Boolean).join(' · ')}
                        </span>
                      </li>
                    ))}
                    {row.entryLines.length > ENTRY_LINES_VISIBLE ? (
                      <li
                        className="admin-orders-block__entry-more"
                        title={row.entryLines
                          .slice(ENTRY_LINES_VISIBLE)
                          .map((line) => [line.type, line.holder].filter(Boolean).join(' · '))
                          .join(' / ')}
                      >
                        {t('admin.ticketOrders.entryMore', {
                          count: row.entryLines.length - ENTRY_LINES_VISIBLE,
                        })}
                      </li>
                    ) : null}
                  </ul>
                ) : row.ticketTypeLines.length ? (
                  <div className="admin-orders-block__stack">
                    {row.ticketTypeLines.map((line) => (
                      <div key={line.name} className="admin-orders-block__stack">
                        <span className="admin-orders-block__concept-name" title={line.name}>
                          {line.name}
                        </span>
                        {line.days ? (
                          <span className="admin-orders-block__order-date" title={line.days}>
                            {line.days}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="admin-orders-block__order-date">
                    {t('admin.ticketOrders.entryUnknown')}
                  </span>
                )}
                </>
              ),
            },
            {
              // Monto con la cantidad de entradas debajo: eran dos columnas.
              key: 'amount',
              label: t('admin.columns.amount'),
              mobile: 'default',
              desktop: 'numeric',
              align: 'end',
              width: 108,
              sortable: true,
              render: (row) => {
                const count = ticketCountLabel(row, t)
                return (
                  <div className="admin-orders-block__stack admin-orders-block__stack--end">
                    <span className="admin-orders-block__amount-badge">{row.amount}</span>
                    {count ? (
                      <span className="admin-orders-block__order-date" title={count.title}>
                        {count.text}
                      </span>
                    ) : null}
                  </div>
                )
              },
            },
            {
              // Cómo se cobra: medio arriba, evidencia abajo — la misma columna
              // "Cobro" que la cola de Atletas. Eran "Método" y "Comprobante"
              // por separado y empujaban la acción fuera de la pantalla.
              key: 'proofStatus',
              label: t('admin.athletePayments.columnCharge'),
              mobile: 'default',
              width: 156,
              sortable: true,
              sortAccessor: (row) => `${row.channel ?? ''} ${row.proofStatus ?? ''}`,
              render: (row) => {
                const hasProof = Boolean(row.paymentProofPath)
                const showReserved =
                  !hasProof && OPEN_TICKET_STATUSES.includes(row.status) && Boolean(row.reservedAgo)
                return (
                  <div className="admin-orders-block__stack">
                    <span className="admin-orders-block__method">{row.channel || '—'}</span>
                    {hasProof ? (
                      <button
                        type="button"
                        className="admin-orders-block__proof"
                        aria-label={`${t('admin.ticketOrders.viewProof')} · ${row.proofStatus}`}
                        // Abierta: el clip es la forma natural de llegar, así
                        // que abre para validar, no sólo para mirar.
                        onClick={() =>
                          openProof(row, canEdit && isOpenManualTicketOrder(row) ? 'validate' : 'view')
                        }
                      >
                        <Paperclip size={13} aria-hidden />
                        {row.proofUploadedAt && row.proofUploadedAt !== '—'
                          ? row.proofUploadedAt
                          : row.proofStatus}
                      </button>
                    ) : showReserved && row.proofStatus === '—' ? null : (
                      <span className="admin-orders-block__proof-note">{row.proofStatus}</span>
                    )}
                    {showReserved ? (
                      <span className="admin-orders-block__order-date">
                        {t('admin.ticketOrders.reservedAgo', { when: row.reservedAgo })}
                      </span>
                    ) : null}

                  </div>
                )
              },
            },
            {
              key: 'status',
              label: t('admin.columns.status'),
              mobile: 'badge',
              width: 140,
              sortable: true,
              // El motivo debajo del estado: para decidir si volver a aceptar
              // hace falta saber por qué se cerró, sin abrir la orden.
              render: (row) => {
                const reason =
                  row.status === 'rechazado'
                    ? row.rejectionReason
                    : row.status === 'cancelado'
                      ? row.cancellationReason
                      : null
                // Abierta con comprobante: la acción es de Finanzas ("Por validar").
                // Abierta sin él: falta que pague ("Pendiente").
                const awaitingReview =
                  OPEN_TICKET_STATUSES.includes(row.status) && Boolean(row.paymentProofPath)
                return (
                  <div className="admin-orders-block__stack">
                    <SaleReadingBadge
                      status={awaitingReview ? 'validacion_manual' : row.status}
                    />
                    {reason ? (
                      <span className="admin-orders-block__status-reason" title={reason}>
                        {reason}
                      </span>
                    ) : null}
                    {row.needsRefund ? (
                      <Pill tone="danger">{t('admin.ticketOrders.needsRefund')}</Pill>
                    ) : null}
                  </div>
                )
              },
            },
            {
              key: 'actions',
              label: t('admin.columns.action'),
              mobile: 'action',
              width: 120,
              className: 'data-table__column--actions',
              render: (row) => renderTicketRowActions(row),
              mobileRender: (row) => renderTicketRowActions(row),
            },
          ]}
          rows={rows}
          emptyMessage={t('admin.ticketOrders.emptySearch')}
          onRowClick={(row) => {
            if (canEdit && isOpenManualTicketOrder(row)) {
              openProof(row)
              return
            }
            if (row.paymentProofPath) openProof(row, 'view')
          }}
        />
      )}

      {reopenRow ? (
        <TicketReopenDialog
          order={reopenRow}
          busy={approvingId === reopenRow.id}
          error={actionError ?? ''}
          onCancel={() => {
            if (approvingId === reopenRow.id) return
            setReopenRow(null)
            setActionError(null)
          }}
          onSettle={(reason) => {
            void handleSettle(reopenRow.id, reason).then((done) => {
              if (done) setReopenRow(null)
            })
          }}
          onReopen={(reason) => {
            void handleReopen(reopenRow.id, reason).then((done) => {
              if (done) setReopenRow(null)
            })
          }}
        />
      ) : null}

      {reviewRow ? (
        <PaymentValidationDialog
          // Otra orden = diálogo nuevo: el comprobante, el motivo y el foco
          // no se arrastran de la anterior.
          key={reviewRow.orderId}
          item={reviewRow}
          mode={reviewRow.mode ?? 'validate'}
          busy={approvingId === reviewRow.orderId}
          error={actionError ?? ''}
          onCancel={() => setReviewRow(null)}
          onConfirm={(payload) => {
            const next = reviewRow.mode === 'validate' ? nextValidatableRow(reviewRow.orderId) : null
            void handleApprove(reviewRow.orderId, payload ?? {}).then((done) => {
              if (!done) return
              // En tanda: resuelta una, se abre la siguiente con comprobante.
              if (next) openProof(next)
              else setReviewRow(null)
            })
          }}
          onReject={(reason) => {
            const next = reviewRow.mode === 'validate' ? nextValidatableRow(reviewRow.orderId) : null
            void handleReject(reviewRow.orderId, reason).then((done) => {
              if (!done) return
              if (next) openProof(next)
              else setReviewRow(null)
            })
          }}
          onTrashProof={reviewRow.canTrashProof ? () => trashProof(reviewRow) : undefined}
        />
      ) : null}

      {lifecycle ? (
        <TicketOrderLifecycleDialog
          mode={lifecycle.mode}
          order={lifecycle.row}
          busy={lifecycleBusy}
          error={lifecycleError}
          onCancel={() => {
            if (lifecycleBusy) return
            setLifecycle(null)
          }}
          onConfirm={handleLifecycleConfirm}
        />
      ) : null}

      {emailRow ? (
        <TicketOrderBuyerEmailDialog
          order={emailRow}
          busy={emailBusy}
          error={emailError}
          onCancel={() => {
            if (emailBusy) return
            setEmailRow(null)
          }}
          onConfirm={handleBuyerEmailConfirm}
        />
      ) : null}

      {resendRow ? (
        <TicketOrderResendDialog
          order={resendRow}
          busy={resendBusy}
          error={resendError}
          onCancel={() => {
            if (resendBusy) return
            setResendRow(null)
          }}
          onConfirm={handleResendConfirm}
        />
      ) : null}

      {traceOrderId ? (
        <TicketOrderTraceDialog orderId={traceOrderId} onClose={() => setTraceOrderId(null)} />
      ) : null}

      {manualSaleOpen ? (
        <ManualTicketSaleDialog
          events={events}
          busy={manualSaleBusy}
          error={manualSaleError}
          onCancel={() => {
            if (manualSaleBusy) return
            setManualSaleOpen(false)
          }}
          onConfirm={handleCreateManualSale}
        />
      ) : null}
    </section>
  )
}
