import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, RefreshCw, Share2 } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import CompetitorCredentialTicket from './CompetitorCredentialTicket.jsx'
import SearchableTicketWallets from '../../components/ui/SearchableTicketWallets.jsx'
import { WARMUP_ZONE_SCOPE } from '../../lib/warmupAccess.js'
import { useAccountTickets } from '../../hooks/useAccountTickets.js'
import CancelledPurchasesNotice from '../../components/ui/CancelledPurchasesNotice.jsx'
import TicketClaimPanel from '../../components/ui/TicketClaimPanel.jsx'
import ShareStoryModal from '../../components/ui/ShareStoryModal.jsx'
import { ticketStoryDesigns } from '../../services/ticketStoryService.js'
import { meRequest } from '../../lib/api.js'
import { hasPermission } from '../../lib/permissions.js'

// La guía (reproductor + textos) baja recién cuando hay entradas para mostrarla.
const TicketHolderGuide = lazy(() => import('../../components/ui/TicketHolderGuide.jsx'))
import { eventsAcceptingGuests } from '../../services/guestListService.js'
import { issueTestTicket } from '../../services/ticketApi.js'

const TEST_PERMISSION = 'admin.events.write'

/**
 * ¿Puede esta sesión generar entradas de prueba? Un staff en su perfil navega
 * en modo atleta (`staffAvailable`) y esa sesión no trae permisos: se los
 * pide a la sesión de staff. Así sólo ve el botón quien el servidor deja.
 */
function useCanIssueTestTickets(session) {
  const direct = Boolean(session) && hasPermission(session, TEST_PERMISSION)
  const bridged = Boolean(session?.staffAvailable) && !direct
  const [staffAllows, setStaffAllows] = useState(false)

  useEffect(() => {
    if (!bridged) return undefined
    let cancelled = false
    meRequest()
      .then((result) => {
        if (!cancelled) setStaffAllows(hasPermission(result?.user ?? null, TEST_PERMISSION))
      })
      .catch(() => {
        if (!cancelled) setStaffAllows(false)
      })
    return () => {
      cancelled = true
    }
  }, [bridged])

  return direct || (bridged && staffAllows)
}

/**
 * Staff con permiso sobre eventos: genera su propia entrada de prueba para
 * recorrer QR → puerta. Queda en esta lista (la cuenta es la dueña).
 */
function TestTicketGenerator({ events, onGenerated }) {
  const { t } = useI18n()
  const options = useMemo(() => eventsAcceptingGuests(events), [events])
  const [eventSlug, setEventSlug] = useState('')
  const [busy, setBusy] = useState(false)
  // Dos clics en el mismo cuadro llegan antes de que `busy` se pinte: el
  // candado va en una referencia, si no salían dos entradas de prueba.
  const inFlightRef = useRef(false)
  const [message, setMessage] = useState({ tone: '', text: '' })
  const selected = eventSlug || options[0]?.slug || ''

  if (options.length === 0) return null

  async function handleGenerate() {
    if (inFlightRef.current || !selected) return
    inFlightRef.current = true
    setBusy(true)
    setMessage({ tone: '', text: '' })
    try {
      const pass = await issueTestTicket(selected)
      setMessage({
        tone: 'ok',
        text: t('account.tickets.testIssued', { code: pass?.gateCode ?? '' }),
      })
      onGenerated?.()
    } catch (error) {
      setMessage({ tone: 'error', text: error?.message || t('account.tickets.testError') })
    } finally {
      inFlightRef.current = false
      setBusy(false)
    }
  }

  return (
    <div className="account-tickets__test">
      <p className="account-empty__lead">{t('account.tickets.testLead')}</p>
      <div className="account-tickets__test-row">
        {options.length > 1 ? (
          <label className="account-tickets__test-event">
            <span className="visually-hidden">{t('account.tickets.testEvent')}</span>
            <select value={selected} disabled={busy} onChange={(e) => setEventSlug(e.target.value)}>
              {options.map((event) => (
                <option key={event.slug} value={event.slug}>
                  {event.title}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button
          type="button"
          className="account-empty__action"
          disabled={busy}
          onClick={handleGenerate}
        >
          {busy
            ? t('account.tickets.testGenerating')
            : options.length === 1
              ? t('account.tickets.testActionFor', { event: options[0].title })
              : t('account.tickets.testAction')}
        </button>
      </div>
      {message.text ? (
        <p
          className={`account-tickets__test-note${message.tone === 'error' ? ' is-error' : ''}`}
          role={message.tone === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  )
}

/** Un torneo por billetera, sin repetir: para ir a su cronograma. */
function guideEvents(wallets) {
  const seen = new Map()
  for (const wallet of wallets) {
    const event = wallet.event
    if (event?.slug && !seen.has(event.slug))
      seen.set(event.slug, { slug: event.slug, title: event.title })
  }
  return [...seen.values()]
}

/** Alguna entrada abre la entrada en calor: la de entrenador trae ese QR. */
function hasCoachCredential(wallets) {
  return wallets.some((wallet) =>
    wallet.tickets.some((ticket) => ticket.credentialScopes?.includes(WARMUP_ZONE_SCOPE)),
  )
}

export default function AccountTicketsSection({
  events = [],
  holderName = '',
  onNavigate,
  session = null,
  athlete = null,
  membership = null,
  latestMembership = null,
  registrations = [],
  onNavigateSection,
}) {
  const { t, locale } = useI18n()
  const accountTickets = useAccountTickets(session)
  const canTest = useCanIssueTestTickets(session)
  const [shareOpen, setShareOpen] = useState(false)
  const storyDesigns = useMemo(
    () =>
      accountTickets.status === 'ready'
        ? ticketStoryDesigns(accountTickets.wallets, { events, holderName, locale, t })
        : [],
    [accountTickets.status, accountTickets.wallets, events, holderName, locale, t],
  )

  return (
    <section id="account-tickets" className="account-section account-section--neutral">
      <div className="account-section__heading account-section__heading--simple">
        <div>
          <span>{t('account.tickets.eyebrow')}</span>
          <h2>{t('account.tickets.title')}</h2>
        </div>
      </div>
      <p className="account-section__lead">{t('account.tickets.lead')}</p>
      {/* Quien compite encuentra acá también su credencial: mismo QR y PDF que Mi QR. */}
      {athlete ? (
        <CompetitorCredentialTicket
          athlete={athlete}
          membership={membership}
          latestMembership={latestMembership}
          registrations={registrations}
          events={events}
          onOpenCredential={onNavigateSection ? () => onNavigateSection('account-qr') : undefined}
        />
      ) : null}
      {storyDesigns.length > 0 ? (
        <button
          type="button"
          className="account-primary-action account-tickets__share"
          onClick={() => setShareOpen(true)}
        >
          <Share2 size={16} aria-hidden />
          {t('shareStory.ticketOpen')}
        </button>
      ) : null}
      <CancelledPurchasesNotice items={accountTickets.closed} concept="ticket" />
      {accountTickets.status === 'loading' ? (
        <p className="account-empty__lead" role="status">
          {t('account.tickets.loading')}
        </p>
      ) : null}
      {/* Mismo aviso que el de planes en Afiliación: el error trae su salida
          en vez de pedir que se vuelva "en un momento". */}
      {accountTickets.status === 'error' ? (
        <div className="account-plan-feedback account-plan-feedback--error" role="alert">
          <AlertCircle size={16} aria-hidden />
          <span>{t('account.tickets.error')}</span>
          <button type="button" onClick={accountTickets.reload}>
            <RefreshCw size={14} aria-hidden />
            {t('account.tickets.retry')}
          </button>
        </div>
      ) : null}
      {accountTickets.status === 'idle' ||
      (accountTickets.status === 'ready' && accountTickets.wallets.length === 0) ? (
        <div className="account-empty">
          <p className="account-empty__title">{t('account.tickets.emptyTitle')}</p>
          <p className="account-empty__lead">{t('account.tickets.emptyLead')}</p>
          {onNavigate ? (
            <button
              className="account-empty__action"
              type="button"
              onClick={() => onNavigate('events')}
            >
              {t('account.tickets.emptyAction')}
            </button>
          ) : null}
        </div>
      ) : null}
      <SearchableTicketWallets
        className="account-tickets__list"
        wallets={accountTickets.wallets}
        events={events}
        onChangeDay={accountTickets.changeDay}
      />
      {/* Con al menos una entrada: cómo usarla (QR, puerta, tandas, sin señal). */}
      {accountTickets.status === 'ready' && accountTickets.wallets.length > 0 ? (
        <Suspense fallback={null}>
          <TicketHolderGuide
            events={guideEvents(accountTickets.wallets)}
            onNavigate={onNavigate}
            coach={hasCoachCredential(accountTickets.wallets)}
          />
        </Suspense>
      ) : null}
      {/* Compras hechas con otro mail: se traen con un enlace a ese mail. */}
      <TicketClaimPanel onClaimed={accountTickets.reload} />
      {canTest ? <TestTicketGenerator events={events} onGenerated={accountTickets.reload} /> : null}
      {storyDesigns.length > 0 ? (
        <ShareStoryModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          designs={storyDesigns}
          title={t('shareStory.ticketTitle')}
          // Espectador y entrenador comparten solo la imagen: el video, más
          // protagonista, queda para quien compite.
          video={false}
        />
      ) : null}
    </section>
  )
}
