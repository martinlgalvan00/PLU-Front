import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw, Search, X } from 'lucide-react'
import AdminIconButton from '../../components/admin/AdminIconButton.jsx'
import PaymentExpiryPanel from '../../components/admin/PaymentExpiryPanel.jsx'
import PaymentProofsPanel from '../../components/admin/PaymentProofsPanel.jsx'
import SegmentedSwitch from '../../components/ui/SegmentedSwitch.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useAdminTour } from '../../providers/AdminTourProvider.jsx'
import { getPaymentsTourSteps } from '../../lib/adminTourSteps.js'
import { money } from '../../lib/format.js'
import { fetchPlatformFeatureToggles } from '../../services/platformSettingsAdminService.js'
import { summarizePendingTicketOrders } from '../../services/ticketOrdersSummary.js'
import AthletePaymentOrdersSection from './AthletePaymentOrdersSection.jsx'
import TicketOrdersSection from './TicketOrdersSection.jsx'
import PaymentOrderSearch from '../../components/admin/PaymentOrderSearch.jsx'
import '../../styles/pages/admin-payments.css'

/**
 * Interruptores de validación por concepto. Todo habilitado es el estado por
 * defecto y también el fallback: un rol acotado puede no tener
 * `admin.registration_access.read` y recibir 403 al leerlos. En ese caso no se
 * deshabilita nada y el 409 del backend sigue siendo la última palabra — es
 * preferible a bloquear la caja de Finanzas por una lectura que falló.
 */
const VALIDATION_OPEN = Object.freeze({ membership: true, registration: true, ticket: true })

function scrollToId(id) {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  document.getElementById(id)?.scrollIntoView({
    block: 'start',
    behavior: reduceMotion ? 'auto' : 'smooth',
  })
}



export default function PaymentsOperationsSection({
  canEdit,
  // Vista elegida desde el submenú de la barra lateral ('athletes' |
  // 'tickets' | 'settings'). Sin ella la sección se maneja sola, con sus
  // pestañas, como en las stories y los tests.
  activeTab: controlledTab = null,
  onTabChange = null,
  highlightOrderId = null,
  searchSelection = null,
  ticketOrderEventScope = '',
  pendingTicketOrders,
  isLoading: manualLoading,
  loadError: manualError,
  ticketEvents = [],
  onApprovePayment,
  onForceSettlePayment,
  onRejectPayment,
  onApproveTicketOrder,
  onReopenTicketOrder,
  onSettleTicketOrder,
  onRejectTicketOrder,
  onCreateManualTicketOrder,
  onRefresh: onRefreshManual,
}) {
  const { locale, t } = useI18n()
  const { startTour } = useAdminTour()
  const [refreshing, setRefreshing] = useState(false)
  const [localTab, setLocalTab] = useState('athletes')
  const navDriven = controlledTab != null
  const activeTab = navDriven ? controlledTab : localTab
  const setActiveTab = navDriven && onTabChange ? onTabChange : setLocalTab
  const onSettings = navDriven && activeTab === 'settings'
  // El buscador cruzado es una herramienta bajo demanda, no una barra fija: la
  // cola ya tiene su propio buscador, y dos campos seguidos eran el mismo gesto.
  const [crossSearchOpen, setCrossSearchOpen] = useState(false)
  const [validation, setValidation] = useState(VALIDATION_OPEN)
  const [athleteRefreshKey, setAthleteRefreshKey] = useState(0)
  const [athleteStatusRequest, _setAthleteStatusRequest] = useState(null)
  // Elegido desde el buscador cruzado (`PaymentOrderSearch`): saltea a la
  // pestaña del concepto correcto y marca la orden puntual, sin que el
  // buscador tenga que saber cómo se resalta una fila en cada cola.
  const [searchHighlightOrderId, setSearchHighlightOrderId] = useState(null)
  const [searchTicketQuery, setSearchTicketQuery] = useState('')
  const [athleteSummary, setAthleteSummary] = useState({
    pending: null,
    openAmount: null,
    loading: true,
  })

  const loadValidation = useCallback(async () => {
    try {
      const toggles = await fetchPlatformFeatureToggles()
      setValidation({
        membership: toggles.membershipValidationEnabled,
        registration: toggles.registrationValidationEnabled,
        ticket: toggles.ticketValidationEnabled,
      })
    } catch {
      setValidation(VALIDATION_OPEN)
    }
  }, [])

  const refreshAll = useCallback(async () => {
    setRefreshing(true)
    setAthleteRefreshKey((key) => key + 1)
    try {
      await Promise.all([loadValidation(), onRefreshManual?.() ?? Promise.resolve()])
    } finally {
      setRefreshing(false)
    }
  }, [loadValidation, onRefreshManual])

  useEffect(() => {
    void loadValidation()
  }, [loadValidation])

  useEffect(() => {
    startTour('admin-payments', getPaymentsTourSteps(t))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al montar
  }, [])

  useEffect(() => {
    if (!ticketOrderEventScope) return undefined
    setActiveTab('tickets')
    const frame = window.requestAnimationFrame(() => {
      scrollToId('admin-ticket-orders')
    })
    return () => window.cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando cambia el alcance
  }, [ticketOrderEventScope])

  const handleAthleteSummaryChange = useCallback((summary) => {
    setAthleteSummary(summary)
  }, [])

  /**
   * Entradas no tiene un `highlightOrderId` propio (esa cola filtra por
   * texto libre en vez de resaltar una fila): reusar `initialQuery` con la
   * referencia exacta consigue el mismo efecto -- aterrizar en la orden
   * puntual -- sin tocar `TicketOrdersSection`.
   */
  function handleSelectSearchResult(result) {
    if (!result) return
    setCrossSearchOpen(false)
    if (result.kind === 'athlete') {
      setActiveTab('athletes')
      setSearchHighlightOrderId(result.id)
      window.requestAnimationFrame(() => scrollToId('admin-athlete-payments'))
      return
    }
    setActiveTab('tickets')
    setSearchTicketQuery(result.reference ?? '')
    window.requestAnimationFrame(() => scrollToId('admin-ticket-orders'))
  }

  // Elegido en el buscador global del panel: mismo destino que el cruzado.
  useEffect(() => {
    if (searchSelection) handleSelectSearchResult(searchSelection)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando llega una elección nueva
  }, [searchSelection])

  const athletesPending =
    athleteSummary.loading && athleteSummary.pending == null ? null : (athleteSummary.pending ?? 0)

  // El encabezado cuenta lo de la cola que se está mirando: antes siempre era el
  // de atletas y en Entradas decía "0 por validar" con órdenes esperando abajo.
  const ticketsSummary = useMemo(
    () => summarizePendingTicketOrders(pendingTicketOrders),
    [pendingTicketOrders],
  )
  // "Por validar" son las que ya mandaron comprobante; las que todavía no pagaron
  // se ven en el chip "Pendientes" y no cuentan como trabajo de Finanzas.
  const ticketsPending = ticketsSummary.toValidate
  const onTickets = activeTab === 'tickets'
  const pulsePending = onTickets ? ticketsPending : athletesPending
  const pulseAmount = onTickets
    ? ticketsSummary.amount == null
      ? null
      : money(ticketsSummary.amount, locale, ticketsSummary.currency ?? undefined)
    : money(athleteSummary.openAmount ?? 0, locale)

  const tabOptions = [
    [
      'athletes',
      t('admin.paymentOperations.tabAthletes'),
      undefined,
      athletesPending == null
        ? null
        : {
            value: athletesPending,
            tone: athletesPending > 0 ? 'warning' : null,
          },
    ],
    [
      'tickets',
      t('admin.paymentOperations.tabTickets'),
      undefined,
      {
        value: ticketsPending,
        tone: ticketsPending > 0 ? 'warning' : null,
      },
    ],
  ]

  // Un solo botón, dos lugares: con pestañas propias va en su fila; con el
  // submenú ya navegando por vistas, no hay fila y va junto al refresco.
  const crossSearchToggle = (
    <button
      type="button"
      className={`admin-payments-ops-top__find${navDriven ? ' admin-payments-ops-top__find--action' : ''}${
        crossSearchOpen ? ' is-open' : ''
      }`}
      aria-expanded={crossSearchOpen}
      aria-controls="admin-payment-cross-search"
      onClick={() => setCrossSearchOpen((open) => !open)}
    >
      {crossSearchOpen ? <X size={15} aria-hidden /> : <Search size={15} aria-hidden />}
      {crossSearchOpen ? t('admin.paymentSearch.toggleClose') : t('admin.paymentSearch.toggle')}
    </button>
  )

  return (
    <div className="admin-payments-operations">
      <div className="admin-list-section__chrome admin-payments-ops-chrome">
        <div className="admin-payments-ops-masthead">
          <header className="admin-list-section__header admin-list-shell__header admin-payments-ops-top">
            <div className="admin-list-shell__intro">
              <h1 className="admin-list-shell__title">{t('admin.paymentOperations.title')}</h1>
              <p className="admin-list-shell__subtitle">{t('admin.paymentOperations.subtitle')}</p>
            </div>
            <div className="admin-payments-ops-pulse-group">
              {onSettings ? null : (
              <p
                className={`admin-payments-ops-pulse${
                  (pulsePending ?? 0) > 0 ? ' admin-payments-ops-pulse--warning' : ''
                }`}
                aria-label={t('admin.paymentOperations.opsStripAria')}
              >
                <span className="admin-payments-ops-pulse__stat">
                  <strong className="admin-payments-ops-pulse__value">
                    {pulsePending == null ? '—' : pulsePending}
                  </strong>
                  <span className="admin-payments-ops-pulse__label">
                    {t('admin.paymentOperations.pulseLabel')}
                  </span>
                </span>
                <span className="admin-payments-ops-pulse__stat">
                  <strong className="admin-payments-ops-pulse__value admin-payments-ops-pulse__value--amount">
                    {pulseAmount ?? '—'}
                  </strong>
                  <span className="admin-payments-ops-pulse__label">
                    {t('admin.paymentOperations.pulseAmountCaption')}
                  </span>
                </span>
              </p>
              )}
              <div className="admin-list-shell__actions admin-payments-ops-top__actions">
                {navDriven && !onSettings ? crossSearchToggle : null}
                <AdminIconButton
                  icon={RefreshCw}
                  label={t('admin.paymentOperations.refresh')}
                  spinning={refreshing}
                  disabled={refreshing}
                  onClick={() => void refreshAll()}
                />
              </div>
            </div>
          </header>

          {onSettings || navDriven ? null : (
          <div className="admin-payments-ops-top__tabs">
            <SegmentedSwitch
              className="segmented-switch--ops"
              active={activeTab}
              ariaLabel={t('admin.paymentOperations.title')}
              onChange={setActiveTab}
              options={tabOptions}
            />
            {crossSearchToggle}
          </div>
          )}
        </div>
      </div>

      <div className="admin-payments-operations__body">
      {crossSearchOpen && !onSettings ? (
        <div id="admin-payment-cross-search">
          <PaymentOrderSearch onSelectResult={handleSelectSearchResult} autoFocus />
        </div>
      ) : null}

      <div
        className="admin-payments-operations__panel"
        style={{ display: activeTab === 'athletes' ? 'block' : 'none' }}
      >
        <AthletePaymentOrdersSection
        canEdit={canEdit}
        canForceSettle={canEdit && Boolean(onForceSettlePayment)}
        validationEnabled={validation}
        highlightOrderId={searchHighlightOrderId ?? highlightOrderId}
        onApprovePayment={onApprovePayment}
        onForceSettlePayment={onForceSettlePayment}
        onRejectPayment={onRejectPayment}
        onSummaryChange={handleAthleteSummaryChange}
        onValidationStale={loadValidation}
        refreshKey={athleteRefreshKey}
        statusFilter={athleteStatusRequest}
      />
      </div>

      <div
        id="admin-ticket-orders"
        className="admin-ticket-orders-anchor admin-payments-operations__panel"
        style={{ display: activeTab === 'tickets' ? 'block' : 'none' }}
      >
        <TicketOrdersSection
          canEdit={canEdit && validation.ticket}
          initialQuery={searchTicketQuery}
          eventSlugFilter={ticketOrderEventScope}
          pendingTicketOrders={pendingTicketOrders}
          isLoading={manualLoading}
          loadError={manualError}
          events={ticketEvents}
          onApproveTicketOrder={onApproveTicketOrder}
          onReopenTicketOrder={onReopenTicketOrder}
          onSettleTicketOrder={onSettleTicketOrder}
          onRejectTicketOrder={onRejectTicketOrder}
          onCreateManualTicketOrder={onCreateManualTicketOrder}
          onRefresh={onRefreshManual}
        />
      </div>


      {/* Cierre automático: es configuración, no trabajo. Va debajo de las
          colas para que lo primero que se ve sean las órdenes por resolver.
          Queda fuera de los `__panel` (se apilan en la misma celda con
          display none/block): si el vencimiento entrara en esa pila, Órdenes
          se pintaría encima y el plazo quedaría ilegible. */}
      {/* Con el submenú, el vencimiento y los comprobantes viven en su propia
          vista, Configuración, y las colas quedan solas. */}
      <div
        className={`admin-payments-operations__expiry${
          onSettings ? ' admin-payments-operations__expiry--lead' : ''
        }`}
        hidden={navDriven ? !onSettings : activeTab === 'tickets'}
      >
        <PaymentExpiryPanel canEdit={canEdit} />
      </div>

      {/* Archivo de comprobantes (atletas y entradas): descargar y política de
          borrado. A diferencia del vencimiento, aplica a las dos pestañas. */}
      <div className="admin-payments-operations__expiry" hidden={navDriven && !onSettings}>
        <PaymentProofsPanel canEdit={canEdit} />
      </div>
      </div>
    </div>
  )
}
