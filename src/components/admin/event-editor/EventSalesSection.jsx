import { useEffect, useRef } from 'react'
import { money } from '../../../lib/format.js'
import AdminTicketSalesStatus from '../AdminTicketSalesStatus.jsx'
import { Banknote, RotateCcw, Ticket, Users } from 'lucide-react'
import DateTimeLocalInput from '../../ui/DateTimeLocalInput.jsx'
import { DEFAULT_EVENT_PRICING } from '../../../lib/eventPricing.js'
import AdminEventPriceSchedule from '../AdminEventPriceSchedule.jsx'
import { effectiveEventChannelsFor } from '../../../lib/eventPaymentChannels.js'
import { platformCellsFor } from '../../../lib/platformPaymentChannels.js'
import EventPaymentChannelMatrix from './EventPaymentChannelMatrix.jsx'
import EventModulesBoard from './EventModulesBoard.jsx'
import { resolveEventModules } from '../../../../shared/eventModules.js'
import { buildPaymentReadiness } from '../../../lib/eventPaymentReadiness.js'
import { env } from '../../../config/env.js'
import MercadoPagoAccountStatus from '../payment-accounts/MercadoPagoAccountStatus.jsx'
import MercadoPagoConnectControl from '../payment-accounts/MercadoPagoConnectControl.jsx'
import {
  mercadoPagoAccountStatus,
  paymentAccountOptionLabel,
} from '../payment-accounts/paymentAccountText.js'
import AdminTicketAddonsEditor from '../AdminTicketAddonsEditor.jsx'
import AdminTicketTypesEditor from '../AdminTicketTypesEditor.jsx'
import { updatePricingField } from './draftPatches.js'
import { TICKET_REVEAL_LEAD_HOUR_PRESETS } from '../../../lib/ticketReveal.js'
import { CapacityPublicBreakdown, FormField } from './parts.jsx'
import CashPaymentPlace from '../../ui/CashPaymentPlace.jsx'

/** Public key y access token de MP: `APP_USR-…` en producción, `TEST-…` en sandbox. */
const MP_CREDENTIAL_PATTERN = /^(APP_USR|TEST)-[A-Za-z0-9-]{8,}$/

export default function EventSalesSection({
  // Cuenta por evento (organizador): no abre medios cerrados por PLU, no carga cuentas de
  // cobro sueltas ni restablece los medios (perdería lo que PLU le abrió).
  eventScoped = false,
  activePanelRef,
  t,
  essentials,
  slotsTotal,
  draft,
  locale,
  ticketSalesEnabled,
  ticketTypeCount,
  ticketChannelCount,
  showTicketsChapter,
  salesChapter,
  salesChaptersWithErrors,
  handleSalesChapterChange,
  registeredCount,
  fillPercent,
  slotsRemaining,
  err,
  patchDraft,
  canEdit,
  publicCapacityPreview,
  onSetEventRegistrationPrice,
  sourceEvent,
  onClearEventPriceSchedule,
  platformChannels,
  mpSecretsKeyConfigured,
  applyMpProfile,
  mpProfilesLoading,
  mpProfiles,
  selectedMpProfile,
  setMpCreateOpen,
  mpCreateOpen,
  mpDraft,
  setMpDraft,
  mpCreateError,
  mpCreating,
  handleCreateMpProfile,
  applyBankProfile,
  bankProfilesLoading,
  bankProfiles,
  selectedBankProfile,
  fieldErrors,
  accordion,
  onRequestSection,
  mpOAuthAvailable = false,
  onMpProfileConnected,
  /**
   * Acordeón del workspace: la tira de capítulos la dibuja el workspace, así
   * que "Configurar" desde Módulos le pide a él el capítulo (o la sección)
   * en vez de cambiar solo el estado interno y desincronizar la tira.
   */
  onRequestChapter = null,
  onRequestWorkspaceSection = null,
  workspaceSections = [],
}) {
  // Los bloques de perfil (alias de transferencia, cuenta de MP) se necesitan
  // mientras el canal se use en algún concepto: abierto por la plataforma o por
  // este evento, y no cerrado acá.
  const channelOpenHere = (channel) =>
    ['registration', 'ticket'].some((concept) =>
      effectiveEventChannelsFor(
        draft.paymentChannelOverrides,
        concept,
        platformCellsFor(platformChannels?.platform, concept),
      ).includes(channel),
    )

  // Mismo criterio que el checkout (`resolveCashPaymentDetails`): el lugar
  // propio manda y, vacío, se cobra en la sede del evento.
  const eventVenueLabel = [draft.venue, draft.location]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' · ')
  // Con una cuenta elegida los datos son de la cuenta, no del evento: se muestran
  // de solo lectura. Editarlos a mano desvinculaba el perfil en silencio y, al
  // guardar, creaba otro; ahora eso es una decisión explícita ("Usar otros datos").
  const bankLinked = Boolean(draft.bankTransferProfileId)
  const bankSummary = {
    alias: selectedBankProfile?.config?.alias ?? draft.bankTransfer?.alias ?? '',
    cbu: selectedBankProfile?.config?.cbu ?? draft.bankTransfer?.cbu ?? '',
    holder: selectedBankProfile?.config?.holder ?? draft.bankTransfer?.holder ?? '',
    cuit: selectedBankProfile?.config?.cuit ?? draft.bankTransfer?.cuit ?? '',
    bankName: selectedBankProfile?.config?.bankName ?? draft.bankTransfer?.bankName ?? '',
  }
  // Escribir un dato a mano desvincula la cuenta elegida: al guardar se crea
  // (o reusa) una con estos datos.
  const setBankField = (key) => (changeEvent) =>
    patchDraft({
      ...draft,
      bankTransferProfileId: null,
      bankTransfer: { ...(draft.bankTransfer ?? {}), [key]: changeEvent.target.value },
    })
  const ownCashPlace = String(draft.cashPayment?.place ?? '').trim()
  const setCashField = (key) => (changeEvent) =>
    patchDraft({
      ...draft,
      cashPayment: { ...(draft.cashPayment ?? {}), [key]: changeEvent.target.value },
    })
  const cashPlacePreview = ownCashPlace || eventVenueLabel
  const moduleStates = resolveEventModules(draft)
  const paymentReadiness = buildPaymentReadiness({
    overrides: draft.paymentChannelOverrides,
    platform: platformChannels?.platform,
    platformStatus: platformChannels?.status,
    venueLabel: eventVenueLabel,
    ownCashPlace,
    bankAlias: bankSummary.alias,
    fallbackBankAlias: env.payments.transferAlias,
    mercadoPagoProfileId: draft.mercadoPagoProfileId,
    mercadoPagoProfile: selectedMpProfile,
    profilesLoading: mpProfilesLoading,
  })

  /** Destino de "Configurar" en Módulos: otro capítulo de Venta o una sección del workspace. */
  function goToModuleTarget({ chapter, section }) {
    if (section) {
      onRequestWorkspaceSection?.(section)
      return
    }
    if (accordion && onRequestChapter) onRequestChapter(chapter)
    else handleSalesChapterChange(chapter)
  }

  /** "Configurar" de la tabla: lleva al bloque del medio y deja el foco en su primer campo. */
  function focusChannelConfig(channel) {
    const block = document.getElementById(`event-payment-config-${channel}`)
    if (!block) return
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    block.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
    const field = block.querySelector('select, input:not([type="hidden"]), textarea, button')
    field?.focus({ preventScroll: true })
  }

  // Credenciales cargadas a mano: el formato se valida antes de mandarlas para
  // que un token pegado en el campo de la public key (o con espacios) no
  // termine en un perfil que después rechaza cada cobro.
  const mpPublicKey = mpDraft.publicKey.trim()
  const mpAccessToken = mpDraft.accessToken.trim()
  const mpPublicKeyError =
    mpPublicKey && !MP_CREDENTIAL_PATTERN.test(mpPublicKey)
      ? t('admin.eventEditor.mercadoPagoPublicKeyInvalid')
      : ''
  const mpAccessTokenError =
    mpAccessToken && !MP_CREDENTIAL_PATTERN.test(mpAccessToken)
      ? t('admin.eventEditor.mercadoPagoAccessTokenInvalid')
      : ''
  const mpModeMismatch =
    Boolean(mpPublicKey && mpAccessToken && !mpPublicKeyError && !mpAccessTokenError) &&
    mpPublicKey.startsWith('TEST-') !== mpAccessToken.startsWith('TEST-')
  const mpCredentialsReady =
    Boolean(mpPublicKey && mpAccessToken) &&
    !mpPublicKeyError &&
    !mpAccessTokenError &&
    !mpModeMismatch
  const salesNavRef = useRef(null)

  // En el celular la tira no entra entera: al cambiar de capítulo el activo
  // queda a la vista. `nearest` no mueve la página si la pestaña ya se ve.
  useEffect(() => {
    const nav = salesNavRef.current
    const active = nav?.querySelector('[aria-selected="true"]')
    if (!active?.scrollIntoView) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    active.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
      behavior: reduce ? 'auto' : 'smooth',
    })
  }, [salesChapter])

  return (
    <section
      ref={activePanelRef}
      id="event-section-sales"
      className="admin-event-form__section admin-event-form__section--sales"
      role="tabpanel"
      aria-label={t('admin.eventEditor.navSales')}
      tabIndex={-1}
    >
      <header
        className={`admin-event-form__section-head admin-event-form__section-head--sales${essentials ? ' admin-event-form__section-head--essentials' : ''}`}
      >
        {essentials ? null : <h4>{t('admin.eventEditor.sectionSales')}</h4>}
        {essentials ? null : (
          <div
            ref={salesNavRef}
            className="admin-event-form__sales-nav"
            role="tablist"
            aria-label={t('admin.eventEditor.salesChapterNavAria')}
          >
            {[
              {
                id: 'modules',
                label: t('admin.eventEditor.salesChapterModules'),
                meta: t('admin.eventEditor.salesChapterModulesValue', {
                  count: moduleStates.filter((module) => module.on).length,
                  total: moduleStates.length,
                }),
                panelId: 'event-section-sales-modules',
              },
              {
                id: 'cupo',
                label: t('admin.eventEditor.salesChapterCapacity'),
                meta: t('admin.eventEditor.salesChapterCapacityMeta', {
                  count: slotsTotal,
                }),
                panelId: 'event-section-sales-cupo',
              },
              {
                id: 'prices',
                label: t('admin.eventEditor.salesChapterPrices'),
                meta: money(draft.pricing?.registration ?? 0, locale),
                panelId: 'event-section-sales-prices',
              },
              {
                id: 'tickets',
                label: t('admin.eventEditor.salesChapterTickets'),
                meta: ticketSalesEnabled
                  ? t('admin.eventEditor.salesChapterTicketsMeta', {
                      count: ticketTypeCount,
                    })
                  : t('admin.eventEditor.salesChapterTicketsOff'),
                panelId: 'event-section-tickets',
              },
              {
                id: 'payment',
                label: t('admin.eventEditor.salesChapterPayment'),
                meta: t('admin.eventEditor.salesChapterPaymentMeta', {
                  count: ticketChannelCount,
                }),
                panelId: 'event-section-sales-payment',
              },
            ]
              .filter((chapter) => chapter.id !== 'tickets' || showTicketsChapter)
              .map((chapter) => {
                const selected = salesChapter === chapter.id
                return (
                  <button
                    key={chapter.id}
                    type="button"
                    role="tab"
                    id={`event-sales-chapter-${chapter.id}`}
                    className={`admin-event-form__sales-nav-item${selected ? ' is-active' : ''}${salesChaptersWithErrors.has(chapter.id) ? ' has-error' : ''}`}
                    aria-selected={selected}
                    aria-controls={chapter.panelId}
                    onClick={() => handleSalesChapterChange(chapter.id)}
                  >
                    <span className="admin-event-form__sales-nav-label">{chapter.label}</span>
                    <small className="admin-event-form__sales-nav-meta">{chapter.meta}</small>
                  </button>
                )
              })}
          </div>
        )}
        <p>
          {salesChapter === 'tickets'
            ? t('admin.eventEditor.laneSpectatorsLead')
            : salesChapter === 'modules'
              ? t('admin.eventEditor.eventModules.lead')
              : salesChapter === 'payment'
                ? t('admin.eventEditor.paymentProfileHint')
                : salesChapter === 'prices'
                  ? t('admin.eventEditor.lanePricesLead')
                  : t('admin.eventEditor.laneAthletesLead')}
        </p>
      </header>

      {/* El estado real de la venta es de la sección entera, no del
                      capítulo Entradas: el switch que la prende es uno de seis
                      controles y los otros cinco viven en Cobro, en Finanzas o
                      en el entorno. Acá arriba también dice dónde se arregla y
                      lleva al capítulo que corresponde. */}
      {essentials || !draft.id ? null : (
        <AdminTicketSalesStatus draft={draft} onGoToChapter={handleSalesChapterChange} />
      )}

      <div
        id="event-section-sales-modules"
        className="admin-event-form__lane admin-event-form__lane--modules"
        role="tabpanel"
        aria-labelledby="event-sales-chapter-modules"
        hidden={salesChapter !== 'modules'}
      >
        {/* Solo se monta abierto: no tiene campos que validar (los otros
            capítulos sí quedan montados para enfocar errores) y repetiría
            avisos de Cobro en el DOM. */}
        {salesChapter === 'modules' ? (
          <EventModulesBoard
            canEdit={canEdit}
            draft={draft}
            gotoSections={workspaceSections}
            locale={locale}
            onGoTo={goToModuleTarget}
            patchDraft={patchDraft}
            platformChannels={platformChannels}
            readiness={paymentReadiness}
            restrictOpen={eventScoped}
            t={t}
          />
        ) : null}
      </div>

      <div
        id="event-section-sales-cupo"
        className="admin-event-form__lane admin-event-form__lane--athletes admin-event-form__lane--cupo"
        role="tabpanel"
        aria-labelledby="event-sales-chapter-cupo"
        hidden={salesChapter !== 'cupo'}
      >
        {essentials ? null : (
          <header className="admin-event-form__lane-head">
            <h5 className="admin-event-form__lane-title">
              <Users size={13} aria-hidden />
              {t('admin.eventEditor.laneAthletes')}
            </h5>
            <p>{t('admin.eventEditor.laneAthletesLead')}</p>
          </header>
        )}

        <div className="admin-event-form__cupo-layout">
          <div className="admin-event-form__sales-card admin-event-form__cupo-card">
            <div
              className="admin-event-form__occupancy"
              role="status"
              aria-label={t('admin.eventEditor.occupancyAria', {
                registered: registeredCount,
                total: slotsTotal,
                percent: fillPercent,
              })}
            >
              <div className="admin-event-form__occupancy-copy">
                <span className="admin-event-form__occupancy-value">
                  {t('admin.eventEditor.occupancyPulse', {
                    registered: registeredCount,
                    total: slotsTotal,
                  })}
                </span>
                <span className="admin-event-form__occupancy-sep" aria-hidden="true">
                  ·
                </span>
                <span className="admin-event-form__occupancy-pct">
                  {t('admin.eventEditor.occupancyPercent', { percent: fillPercent })}
                </span>
                <span className="admin-event-form__occupancy-hint">
                  {t('admin.eventEditor.slotsRemaining', { count: slotsRemaining })}
                </span>
              </div>
              <div className="admin-event-form__occupancy-meter" aria-hidden="true">
                <span
                  className="admin-event-form__occupancy-fill"
                  style={{ width: `${Math.min(100, Math.max(0, Number(fillPercent) || 0))}%` }}
                />
              </div>
            </div>

            <div className="admin-event-form__cupo">
              <FormField
                htmlFor="event-slots"
                label={t('admin.eventEditor.totalSlots')}
                error={err('slots')}
              >
                <input
                  id="event-slots"
                  name="slots"
                  data-field="slots"
                  min={1}
                  required
                  type="number"
                  value={draft.slots}
                  aria-invalid={Boolean(err('slots'))}
                  onChange={(event) => patchDraft({ ...draft, slots: event.target.value })}
                  disabled={!canEdit}
                />
              </FormField>

              <CapacityPublicBreakdown
                canEdit={canEdit}
                preview={publicCapacityPreview}
                progressChecked={draft.capacityProgressPublic !== false}
                progressId="event-capacity-progress-public"
                t={t}
                totalChecked={draft.capacityTotalPublic !== false}
                totalId="event-capacity-total-public"
                onProgressChange={(value) =>
                  patchDraft({
                    ...draft,
                    capacityProgressPublic: value,
                  })
                }
                onTotalChange={(value) =>
                  patchDraft({
                    ...draft,
                    capacityTotalPublic: value,
                  })
                }
              />
            </div>
          </div>

          <div className="admin-event-form__sales-card admin-event-form__window-card">
            <div className="admin-event-form__grid">
              <FormField
                htmlFor="event-reg-opens"
                label={t('admin.eventEditor.supabase.registrationOpensAt')}
                error={err('registrationOpensAt')}
              >
                <DateTimeLocalInput
                  id="event-reg-opens"
                  name="registrationOpensAt"
                  data-field="registrationOpensAt"
                  required
                  value={draft.registrationOpensAt ?? ''}
                  aria-invalid={Boolean(err('registrationOpensAt'))}
                  onChange={(event) =>
                    patchDraft({ ...draft, registrationOpensAt: event.target.value })
                  }
                  disabled={!canEdit}
                />
              </FormField>

              <FormField
                htmlFor="event-reg-closes"
                label={t('admin.eventEditor.supabase.registrationClosesAt')}
                error={err('registrationClosesAt')}
              >
                <DateTimeLocalInput
                  id="event-reg-closes"
                  name="registrationClosesAt"
                  data-field="registrationClosesAt"
                  required
                  value={draft.registrationClosesAt ?? ''}
                  aria-invalid={Boolean(err('registrationClosesAt'))}
                  onChange={(event) =>
                    patchDraft({ ...draft, registrationClosesAt: event.target.value })
                  }
                  disabled={!canEdit}
                />
              </FormField>
            </div>
            {/* Dos maneras de mover la venta, dichas una vez: la ventana se guarda
                con el evento; el control de venta aplica al instante. */}
            <p className="admin-event-form__field-hint">
              {t('admin.eventEditor.registrationWindowHint')}
            </p>
          </div>
        </div>
      </div>

      <div
        id="event-section-sales-prices"
        className="admin-event-form__lane admin-event-form__lane--prices"
        role="tabpanel"
        aria-labelledby="event-sales-chapter-prices"
        hidden={salesChapter !== 'prices'}
      >
        {essentials ? null : (
          <header className="admin-event-form__lane-head">
            <h5 className="admin-event-form__lane-title">
              <Banknote size={13} aria-hidden />
              {t('admin.eventEditor.salesChapterPrices')}
            </h5>
            <p>{t('admin.eventEditor.lanePricesLead')}</p>
          </header>
        )}

        <div className="admin-event-form__prices-layout">
          <div className="admin-event-form__sales-card">
            <div className="admin-event-form__rate-cards">
              <label
                className={`admin-event-form__rate-card admin-event-form__rate-card--featured${err('pricing.registration') ? ' is-invalid' : ''}`}
              >
                <span className="admin-event-form__rate-card-label">
                  {t('admin.eventEditor.priceRegistration')}
                </span>
                <span className="admin-event-form__rate-card-input">
                  <span aria-hidden>{t('admin.eventEditor.priceCurrency')}</span>
                  <input
                    name="pricing.registration"
                    data-field="pricing.registration"
                    min={1}
                    required
                    type="number"
                    value={draft.pricing?.registration ?? DEFAULT_EVENT_PRICING.registration}
                    aria-invalid={Boolean(err('pricing.registration'))}
                    onChange={(event) =>
                      patchDraft(updatePricingField(draft, 'registration', event.target.value))
                    }
                    disabled={!canEdit}
                  />
                </span>
                {err('pricing.registration') ? (
                  <span className="admin-event-form__error" role="alert">
                    {err('pricing.registration')}
                  </span>
                ) : null}
              </label>
              <label
                className={`admin-event-form__rate-card${err('pricing.registrationManual') ? ' is-invalid' : ''}`}
              >
                <span className="admin-event-form__rate-card-label">
                  {t('admin.eventEditor.priceRegistrationManual')}
                </span>
                <span className="admin-event-form__rate-card-input">
                  <span aria-hidden>{t('admin.eventEditor.priceCurrency')}</span>
                  <input
                    name="pricing.registrationManual"
                    data-field="pricing.registrationManual"
                    min={1}
                    type="number"
                    placeholder={t('admin.eventEditor.priceRegistrationManualPlaceholder')}
                    value={draft.pricing?.registrationManual ?? ''}
                    aria-invalid={Boolean(err('pricing.registrationManual'))}
                    onChange={(event) =>
                      patchDraft(updatePricingField(draft, 'registrationManual', event.target.value))
                    }
                    disabled={!canEdit}
                  />
                </span>
                {err('pricing.registrationManual') ? (
                  <span className="admin-event-form__error" role="alert">
                    {err('pricing.registrationManual')}
                  </span>
                ) : null}
              </label>
              <p className="admin-event-form__price-summary" aria-live="polite">
                {(() => {
                  const online = Number(draft.pricing?.registration) || 0
                  const manual = Number(draft.pricing?.registrationManual) || 0
                  if (!manual || manual === online) {
                    return t('admin.eventEditor.priceSummarySame', {
                      price: money(online, locale),
                    })
                  }
                  const diff = Math.round(((manual - online) / online) * 100)
                  return t('admin.eventEditor.priceSummaryDiff', {
                    online: money(online, locale),
                    manual: money(manual, locale),
                    diff: `${diff > 0 ? '+' : ''}${diff}%`,
                  })
                })()}
              </p>
              <p className="admin-event-form__pricing-note">
                {t('admin.eventEditor.pricingCatalogHint')}
              </p>
            </div>
          </div>

          {draft.id &&
          draft.slug &&
          (onSetEventRegistrationPrice || sourceEvent?.priceEffectiveAt) ? (
            <div className="admin-event-form__sales-card admin-event-form__schedule-card">
              <AdminEventPriceSchedule
                canEdit={canEdit}
                currentManualPrice={draft.pricing?.registrationManual ?? null}
                currentPrice={draft.pricing?.registration ?? DEFAULT_EVENT_PRICING.registration}
                onClearSchedule={
                  onClearEventPriceSchedule ? () => onClearEventPriceSchedule(draft.slug) : null
                }
                onSetSchedule={
                  onSetEventRegistrationPrice
                    ? (payload) => onSetEventRegistrationPrice(draft.slug, payload)
                    : null
                }
                priceDirty={
                  Number(draft.pricing?.registration) !== Number(sourceEvent?.price) ||
                  Number(draft.pricing?.registrationManual ?? 0) !==
                    Number(sourceEvent?.manualPrice ?? 0)
                }
                priceEffectiveAt={sourceEvent?.priceEffectiveAt ?? null}
                scheduledManualPrice={sourceEvent?.scheduledManualPrice ?? null}
                scheduledPrice={sourceEvent?.scheduledPrice ?? null}
              />
            </div>
          ) : null}
        </div>
      </div>

      <div
        id="event-section-sales-payment"
        className="admin-event-form__lane admin-event-form__lane--payment"
        role="tabpanel"
        aria-labelledby="event-sales-chapter-payment"
        hidden={salesChapter !== 'payment'}
      >
        <div className="admin-event-form__payment-profile admin-event-form__payment-layout">
          <div className="admin-event-form__sales-card admin-event-form__payment-matrix-card">
          {essentials ? null : (
            <header className="admin-event-form__lane-head">
              <h5 className="admin-event-form__lane-title">
                <Banknote size={13} aria-hidden />
                {t('admin.eventEditor.paymentProfileTitle')}
              </h5>
              <p>{t('admin.eventEditor.paymentProfileHint')}</p>
            </header>
          )}

          {/* Soft-launch: el meet se anuncia sin exigir medios de inscripción.
              No es inscripción gratis (price = 0); es “todavía no cobramos”. */}
          <label className="admin-event-form__toggle admin-event-form__sales-intent">
            <input
              className="admin-event-form__toggle-input"
              type="checkbox"
              checked={draft.salesIntent === 'announce'}
              disabled={!canEdit}
              onChange={(changeEvent) =>
                patchDraft({
                  ...draft,
                  salesIntent: changeEvent.target.checked ? 'announce' : 'charge',
                })
              }
            />
            <span className="admin-event-form__toggle-ui" aria-hidden />
            <span className="admin-event-form__toggle-copy">
              <strong>{t('admin.eventEditor.salesIntentAnnounceTitle')}</strong>
              <small>{t('admin.eventEditor.salesIntentAnnounceHint')}</small>
            </span>
          </label>

          {/* La plataforma es el valor por defecto y cada celda del evento
              puede cerrar o abrir. Sin override se muestra lo que hereda, y
              tocar una celda que difiere de Finanzas crea el override solo. */}
          <EventPaymentChannelMatrix
            value={draft.paymentChannelOverrides}
            onChange={(next) => patchDraft({ ...draft, paymentChannelOverrides: next })}
            platform={platformChannels.platform}
            platformStatus={platformChannels.status}
            canEdit={canEdit}
            restrictOpen={eventScoped}
            ticketError={err('paymentChannelOverrides.ticket')}
            readiness={paymentReadiness}
            onConfigure={focusChannelConfig}
          />

          {/* Sin override el evento sigue lo que Finanzas abra o cierre
              mañana. Con override queda fijo en lo que difiere, así que
              conviene poder volver. */}
          {canEdit && !eventScoped && draft.paymentChannelOverrides != null ? (
            <button
              className="button button--ghost admin-event-form__channel-reset"
              type="button"
              onClick={() => patchDraft({ ...draft, paymentChannelOverrides: null })}
            >
              <RotateCcw size={14} aria-hidden />
              {t('admin.eventEditor.paymentChannelReset')}
            </button>
          ) : null}

          {channelOpenHere('bank_transfer') ? null : (
            <p className="admin-event-form__field-hint" data-channel="bank_transfer-closed">
              {t('admin.eventEditor.bankTransferClosedHint')}
            </p>
          )}
          {channelOpenHere('cash_pitbull') ? null : (
            <p className="admin-event-form__field-hint" data-channel="cash_pitbull-closed">
              {t('admin.eventEditor.cashPaymentClosedHint')}
            </p>
          )}
          </div>

          <div className="admin-event-form__payment-configs">

          {channelOpenHere('mercado_pago') ? (
            <div className="admin-event-form__bank-transfer" id="event-payment-config-mercado_pago">
              <header className="admin-event-form__lane-head">
                <h5 className="admin-event-form__lane-title">
                  {t('admin.eventEditor.mercadoPagoProfileTitle')}
                </h5>
                <p>{t('admin.eventEditor.mercadoPagoProfileHint')}</p>
              </header>

              {!mpSecretsKeyConfigured ? (
                <p className="admin-event-form__notice" role="status">
                  {t('admin.eventEditor.mercadoPagoSecretsKeyMissing')}
                </p>
              ) : null}

              <FormField
                htmlFor="event-mp-profile"
                label={t('admin.eventEditor.mercadoPagoProfile')}
                error={err('mercadoPagoProfileId')}
                wide
              >
                <select
                  id="event-mp-profile"
                  name="mercadoPagoProfileId"
                  value={draft.mercadoPagoProfileId ?? ''}
                  aria-invalid={Boolean(err('mercadoPagoProfileId'))}
                  onChange={(changeEvent) => applyMpProfile(changeEvent.target.value || null)}
                  disabled={!canEdit || mpProfilesLoading}
                >
                  <option value="">{t('admin.eventEditor.mercadoPagoProfileNone')}</option>
                  {/* Una cuenta archivada que el evento todavía tiene elegida
                      no viene en la lista: sin esta opción el select la
                      mostraría como "cuenta general" y guardar la pisaría. */}
                  {draft.mercadoPagoProfileId && !selectedMpProfile && !mpProfilesLoading ? (
                    <option value={draft.mercadoPagoProfileId}>
                      {t('admin.paymentAccounts.editorArchivedOption')}
                    </option>
                  ) : null}
                  {mpProfiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {paymentAccountOptionLabel(profile)}
                    </option>
                  ))}
                </select>
              </FormField>

              {/* En qué cuenta entra la plata y si puede seguir cobrando. Una
                  cuenta vinculada que vence o que MP dejó de autorizar se
                  reconecta desde acá, sin salir del editor. */}
              {selectedMpProfile ? (
                <MercadoPagoAccountStatus
                  t={t}
                  locale={locale}
                  profile={selectedMpProfile}
                  action={
                    canEdit &&
                    mpOAuthAvailable &&
                    ['expiring', 'needs_reconnect'].includes(
                      mercadoPagoAccountStatus(selectedMpProfile),
                    ) ? (
                      <MercadoPagoConnectControl
                        t={t}
                        profileId={selectedMpProfile.id}
                        label={t('admin.paymentAccounts.reconnect')}
                        buttonClassName="payment-account-connect__link"
                        onConnected={onMpProfileConnected}
                      />
                    ) : null
                  }
                />
              ) : (
                <p className="admin-event-form__provider-status">
                  {t('admin.paymentAccounts.editorGlobalAccount')}
                </p>
              )}

              {/* El alta de la cuenta vive acá también en la consola del evento:
                  antes solo existía en el editor modal y desde la página del
                  evento no había forma de vincular un Mercado Pago nuevo. */}
              {canEdit && (mpOAuthAvailable || (mpSecretsKeyConfigured && !eventScoped)) ? (
                <div className="admin-event-form__mp-actions">
                  {mpOAuthAvailable ? (
                    <MercadoPagoConnectControl
                      t={t}
                      label={t('admin.paymentAccounts.connect')}
                      onConnected={onMpProfileConnected}
                    />
                  ) : null}
                  {/* Cargar las credenciales a mano queda como alternativa
                      (o como único camino si la app de MP no está configurada
                      en el servidor). */}
                  {mpSecretsKeyConfigured && !eventScoped ? (
                    <button
                      className={
                        mpOAuthAvailable ? 'payment-account-connect__link' : 'btn--small btn--ghost'
                      }
                      type="button"
                      aria-expanded={mpCreateOpen}
                      onClick={() => setMpCreateOpen((open) => !open)}
                    >
                      {mpOAuthAvailable
                        ? t('admin.paymentAccounts.manualToggle')
                        : t('admin.eventEditor.mercadoPagoProfileCreate')}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {mpCreateOpen && !eventScoped ? (
                <fieldset
                  className="admin-event-form__mp-manual"
                  aria-describedby="event-mp-manual-hint"
                >
                  <legend>{t('admin.eventEditor.mercadoPagoManualTitle')}</legend>
                  <p className="admin-event-form__mp-manual-hint" id="event-mp-manual-hint">
                    {t('admin.eventEditor.mercadoPagoManualHint')}
                  </p>
                  <div className="admin-event-form__grid">
                    <FormField
                      htmlFor="event-mp-name"
                      label={t('admin.eventEditor.mercadoPagoProfileName')}
                      wide
                    >
                      <input
                        id="event-mp-name"
                        value={mpDraft.name}
                        maxLength={120}
                        placeholder={t('admin.eventEditor.mercadoPagoProfileNamePlaceholder', {
                          event: draft.title || draft.slug || 'evento',
                        })}
                        onChange={(changeEvent) =>
                          setMpDraft({ ...mpDraft, name: changeEvent.target.value })
                        }
                      />
                    </FormField>
                    <FormField
                      htmlFor="event-mp-public-key"
                      label={t('admin.eventEditor.mercadoPagoPublicKey')}
                      error={mpPublicKeyError}
                    >
                      <input
                        id="event-mp-public-key"
                        value={mpDraft.publicKey}
                        aria-invalid={Boolean(mpPublicKeyError)}
                        placeholder="APP_USR-…"
                        spellCheck={false}
                        onChange={(changeEvent) =>
                          setMpDraft({ ...mpDraft, publicKey: changeEvent.target.value })
                        }
                        autoComplete="off"
                      />
                    </FormField>
                    <FormField
                      htmlFor="event-mp-access-token"
                      label={t('admin.eventEditor.mercadoPagoAccessToken')}
                      error={mpAccessTokenError}
                    >
                      <input
                        id="event-mp-access-token"
                        type="password"
                        value={mpDraft.accessToken}
                        aria-invalid={Boolean(mpAccessTokenError)}
                        placeholder="APP_USR-…"
                        spellCheck={false}
                        onChange={(changeEvent) =>
                          setMpDraft({
                            ...mpDraft,
                            accessToken: changeEvent.target.value,
                          })
                        }
                        autoComplete="new-password"
                      />
                    </FormField>
                    <FormField
                      htmlFor="event-mp-webhook-secret"
                      label={t('admin.eventEditor.mercadoPagoWebhookSecret')}
                    >
                      <input
                        id="event-mp-webhook-secret"
                        type="password"
                        value={mpDraft.webhookSecret}
                        spellCheck={false}
                        onChange={(changeEvent) =>
                          setMpDraft({
                            ...mpDraft,
                            webhookSecret: changeEvent.target.value,
                          })
                        }
                        autoComplete="new-password"
                      />
                    </FormField>
                    <FormField
                      htmlFor="event-mp-collector-id"
                      label={t('admin.eventEditor.mercadoPagoCollectorId')}
                    >
                      <input
                        id="event-mp-collector-id"
                        inputMode="numeric"
                        value={mpDraft.collectorId}
                        spellCheck={false}
                        onChange={(changeEvent) =>
                          setMpDraft({
                            ...mpDraft,
                            collectorId: changeEvent.target.value.replace(/\D+/g, ''),
                          })
                        }
                        autoComplete="off"
                      />
                    </FormField>
                  </div>
                  {mpModeMismatch ? (
                    <p className="admin-event-form__notice" role="status">
                      {t('admin.eventEditor.mercadoPagoModeMismatch')}
                    </p>
                  ) : null}
                  {mpCreateError ? (
                    <p className="admin-event-form__alert" role="alert">
                      {mpCreateError}
                    </p>
                  ) : null}
                  <div className="admin-event-form__mp-manual-actions">
                    <button
                      className="btn btn--outline"
                      type="button"
                      onClick={() => setMpCreateOpen(false)}
                    >
                      {t('admin.paymentAccounts.connectCancel')}
                    </button>
                    <button
                      className="btn btn--gold"
                      type="button"
                      disabled={mpCreating || !mpCredentialsReady}
                      aria-busy={mpCreating || undefined}
                      onClick={() => void handleCreateMpProfile()}
                    >
                      {mpCreating
                        ? t('admin.eventEditor.mercadoPagoProfileCreating')
                        : t('admin.eventEditor.mercadoPagoProfileCreate')}
                    </button>
                  </div>
                </fieldset>
              ) : null}
            </div>
          ) : null}

          {channelOpenHere('bank_transfer') ? (
            <div
              className="admin-event-form__bank-transfer"
              id="event-payment-config-bank_transfer"
            >
              <header className="admin-event-form__lane-head">
                <h5 className="admin-event-form__lane-title">
                  {essentials
                    ? t('admin.eventEditor.paymentChannelBankTransfer')
                    : t('admin.eventEditor.bankTransferTitle')}
                </h5>
                {essentials ? null : <p>{t('admin.eventEditor.bankTransferHint')}</p>}
              </header>

              <FormField
                htmlFor="event-bank-profile"
                label={t('admin.eventEditor.bankTransferProfile')}
                error={err('bankTransferProfileId')}
                wide
              >
                <select
                  id="event-bank-profile"
                  name="bankTransferProfileId"
                  value={draft.bankTransferProfileId ?? ''}
                  aria-invalid={Boolean(err('bankTransferProfileId'))}
                  onChange={(changeEvent) => applyBankProfile(changeEvent.target.value || null)}
                  disabled={!canEdit || bankProfilesLoading}
                >
                  {!eventScoped || !draft.bankTransferProfileId ? (
                    <option value="">{t('admin.eventEditor.bankTransferProfileNone')}</option>
                  ) : null}
                  {bankProfiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                      {profile.config?.alias ? ` · ${profile.config.alias}` : ''}
                    </option>
                  ))}
                </select>
                <small className="admin-event-form__field-hint">
                  {t('admin.eventEditor.bankTransferProfileHint')}
                </small>
              </FormField>

              {bankLinked ? (
                <div className="admin-event-form__account-summary" data-field="bankTransfer.linked">
                  <dl>
                    <div>
                      <dt>{t('admin.eventEditor.bankTransferAlias')}</dt>
                      <dd>{bankSummary.alias || '—'}</dd>
                    </div>
                    <div>
                      <dt>{t('admin.eventEditor.bankTransferCbu')}</dt>
                      <dd>{bankSummary.cbu || '—'}</dd>
                    </div>
                    <div>
                      <dt>{t('admin.eventEditor.bankTransferHolder')}</dt>
                      <dd>{bankSummary.holder || '—'}</dd>
                    </div>
                    <div>
                      <dt>{t('admin.paymentAccounts.fieldCuit')}</dt>
                      <dd>{bankSummary.cuit || '—'}</dd>
                    </div>
                    <div>
                      <dt>{t('admin.paymentAccounts.fieldBankName')}</dt>
                      <dd>{bankSummary.bankName || '—'}</dd>
                    </div>
                  </dl>
                  <p className="admin-event-form__field-hint">
                    {t('admin.eventEditor.bankTransferLinkedHint', {
                      name: selectedBankProfile?.name ?? bankSummary.alias,
                    })}
                  </p>
                  {canEdit && !eventScoped ? (
                    <button
                      className="button button--ghost admin-event-form__channel-reset"
                      type="button"
                      onClick={() => applyBankProfile(null)}
                    >
                      {t('admin.eventEditor.bankTransferUseOther')}
                    </button>
                  ) : null}
                </div>
              ) : (
                <>
                  {!eventScoped &&
                  !draft.bankTransferProfileId &&
                  (draft.bankTransfer?.alias ||
                    draft.bankTransfer?.cbu ||
                    draft.bankTransfer?.holder) ? (
                    <p className="admin-event-form__pricing-note" role="status">
                      {t('admin.eventEditor.bankTransferSaveCreatesProfile')}
                    </p>
                  ) : null}

                  <div className="admin-event-form__grid">
                    <FormField
                      htmlFor="event-bank-alias"
                      label={t('admin.eventEditor.bankTransferAlias')}
                    >
                      <input
                        id="event-bank-alias"
                        name="bankTransfer.alias"
                        type="text"
                        maxLength={120}
                        value={draft.bankTransfer?.alias ?? ''}
                        onChange={(changeEvent) =>
                          patchDraft({
                            ...draft,
                            bankTransferProfileId: null,
                            bankTransfer: {
                              ...(draft.bankTransfer ?? {}),
                              alias: changeEvent.target.value,
                            },
                          })
                        }
                        disabled={!canEdit || eventScoped}
                        placeholder={t('admin.eventEditor.bankTransferAliasPlaceholder')}
                      />
                    </FormField>
                    <FormField
                      htmlFor="event-bank-cbu"
                      label={t('admin.eventEditor.bankTransferCbu')}
                    >
                      <input
                        id="event-bank-cbu"
                        name="bankTransfer.cbu"
                        type="text"
                        maxLength={30}
                        value={draft.bankTransfer?.cbu ?? ''}
                        onChange={(changeEvent) =>
                          patchDraft({
                            ...draft,
                            bankTransferProfileId: null,
                            bankTransfer: {
                              ...(draft.bankTransfer ?? {}),
                              cbu: changeEvent.target.value,
                            },
                          })
                        }
                        disabled={!canEdit || eventScoped}
                      />
                    </FormField>
                    <FormField
                      htmlFor="event-bank-holder"
                      label={t('admin.eventEditor.bankTransferHolder')}
                      wide
                    >
                      <input
                        id="event-bank-holder"
                        name="bankTransfer.holder"
                        type="text"
                        maxLength={160}
                        value={draft.bankTransfer?.holder ?? ''}
                        onChange={setBankField('holder')}
                        disabled={!canEdit || eventScoped}
                      />
                    </FormField>
                    <FormField
                      htmlFor="event-bank-cuit"
                      label={t('admin.paymentAccounts.fieldCuit')}
                    >
                      <input
                        id="event-bank-cuit"
                        name="bankTransfer.cuit"
                        type="text"
                        inputMode="numeric"
                        maxLength={20}
                        placeholder="20-12345678-9"
                        value={draft.bankTransfer?.cuit ?? ''}
                        onChange={setBankField('cuit')}
                        disabled={!canEdit || eventScoped}
                      />
                    </FormField>
                    <FormField
                      htmlFor="event-bank-name"
                      label={t('admin.paymentAccounts.fieldBankName')}
                    >
                      <input
                        id="event-bank-name"
                        name="bankTransfer.bankName"
                        type="text"
                        maxLength={80}
                        placeholder="Banco Galicia, Mercado Pago…"
                        value={draft.bankTransfer?.bankName ?? ''}
                        onChange={setBankField('bankName')}
                        disabled={!canEdit || eventScoped}
                      />
                    </FormField>
                  </div>
                </>
              )}

              <div
                className="admin-event-form__reference-note"
                role="note"
                data-field="bankTransfer.reference"
              >
                <strong>{t('admin.eventEditor.bankTransferReferenceLabel')}</strong>
                <p>{t('admin.eventEditor.bankTransferReferenceHint')}</p>
                <code className="admin-event-form__reference-example">
                  {t('admin.eventEditor.bankTransferReferenceExample')}
                </code>
              </div>
            </div>
          ) : null}

          {/* Efectivo en el lugar: nada que vincular, solo dónde se paga. Vacío
              cae en la sede del evento, que es lo que ve el comprador. */}
          {channelOpenHere('cash_pitbull') ? (
            <div
              className="admin-event-form__bank-transfer"
              data-channel="cash_pitbull"
              id="event-payment-config-cash_pitbull"
            >
              <header className="admin-event-form__lane-head">
                <h5 className="admin-event-form__lane-title">
                  {t('admin.eventEditor.cashPaymentTitle')}
                </h5>
                {essentials ? null : <p>{t('admin.eventEditor.cashPaymentHint')}</p>}
              </header>

              <div className="admin-event-form__grid">
                <FormField
                  htmlFor="event-cash-place"
                  label={t('admin.eventEditor.cashPaymentPlace')}
                  error={err('cashPayment.place')}
                  wide
                >
                  <input
                    id="event-cash-place"
                    name="cashPayment.place"
                    type="text"
                    maxLength={160}
                    value={draft.cashPayment?.place ?? ''}
                    aria-invalid={Boolean(err('cashPayment.place'))}
                    aria-describedby="event-cash-place-hint"
                    onChange={setCashField('place')}
                    disabled={!canEdit}
                    placeholder={eventVenueLabel || undefined}
                  />
                  <small className="admin-event-form__field-hint" id="event-cash-place-hint">
                    {eventVenueLabel
                      ? t('admin.eventEditor.cashPaymentPlaceHint', { venue: eventVenueLabel })
                      : t('admin.eventEditor.cashPaymentPlaceHintNoVenue')}
                  </small>
                </FormField>
                <FormField
                  htmlFor="event-cash-address"
                  label={t('admin.eventEditor.cashPaymentAddress')}
                  error={err('cashPayment.address')}
                  wide
                >
                  <input
                    id="event-cash-address"
                    name="cashPayment.address"
                    type="text"
                    maxLength={200}
                    autoComplete="off"
                    value={draft.cashPayment?.address ?? ''}
                    onChange={setCashField('address')}
                    disabled={!canEdit}
                    placeholder={
                      ownCashPlace
                        ? t('admin.eventEditor.cashPaymentAddressPlaceholder')
                        : draft.venueAddress || t('admin.eventEditor.cashPaymentAddressPlaceholder')
                    }
                  />
                </FormField>
                <FormField
                  htmlFor="event-cash-hours"
                  label={t('admin.eventEditor.cashPaymentHours')}
                  error={err('cashPayment.hours')}
                >
                  <input
                    id="event-cash-hours"
                    name="cashPayment.hours"
                    type="text"
                    maxLength={160}
                    value={draft.cashPayment?.hours ?? ''}
                    onChange={setCashField('hours')}
                    disabled={!canEdit}
                    placeholder={t('admin.eventEditor.cashPaymentHoursPlaceholder')}
                  />
                </FormField>
                <FormField
                  htmlFor="event-cash-contact"
                  label={t('admin.eventEditor.cashPaymentContact')}
                  error={err('cashPayment.contact')}
                >
                  <input
                    id="event-cash-contact"
                    name="cashPayment.contact"
                    type="text"
                    maxLength={120}
                    value={draft.cashPayment?.contact ?? ''}
                    onChange={setCashField('contact')}
                    disabled={!canEdit}
                    placeholder={t('admin.eventEditor.cashPaymentContactPlaceholder')}
                  />
                </FormField>
                <FormField
                  htmlFor="event-cash-notes"
                  label={t('admin.eventEditor.cashPaymentNotes')}
                  error={err('cashPayment.notes')}
                  wide
                >
                  <textarea
                    id="event-cash-notes"
                    name="cashPayment.notes"
                    rows={2}
                    maxLength={400}
                    value={draft.cashPayment?.notes ?? ''}
                    aria-invalid={Boolean(err('cashPayment.notes'))}
                    onChange={setCashField('notes')}
                    disabled={!canEdit}
                    placeholder={t('admin.eventEditor.cashPaymentNotesPlaceholder')}
                  />
                </FormField>
              </div>

              {cashPlacePreview ? (
                <div className="admin-event-form__reference-note" role="note">
                  <strong>{t('admin.eventEditor.cashPaymentPreviewLabel')}</strong>
                  <p>
                    {ownCashPlace
                      ? t('admin.eventEditor.cashPaymentPreviewOwn')
                      : t('admin.eventEditor.cashPaymentPreviewVenue')}
                  </p>
                  {/* Lo mismo que ve el atleta, con Google Maps y Waze para probar
                      que la dirección lleva al lugar correcto. */}
                  <CashPaymentPlace
                    cashPayment={{
                      ...draft.cashPayment,
                      place: cashPlacePreview,
                      address:
                        String(draft.cashPayment?.address ?? '').trim() ||
                        (ownCashPlace ? '' : String(draft.venueAddress ?? '').trim()),
                    }}
                    event={{ location: draft.location }}
                  />
                </div>
              ) : (
                <p className="admin-event-form__notice" role="status">
                  {t('admin.eventEditor.cashPaymentPreviewMissing')}
                </p>
              )}
            </div>
          ) : null}
          </div>
        </div>
      </div>

      {showTicketsChapter ? (
        <div
          id="event-section-tickets"
          className={`admin-event-form__lane admin-event-form__lane--tickets${essentials ? ' admin-event-form__lane--tickets-essentials' : ''}`}
          role="tabpanel"
          aria-labelledby="event-sales-chapter-tickets"
          hidden={salesChapter !== 'tickets'}
        >
          {essentials ? null : (
            <header className="admin-event-form__lane-head">
              <h5 className="admin-event-form__lane-title">
                <Ticket size={13} aria-hidden />
                {t('admin.eventEditor.laneSpectators')}
              </h5>
              <p>{t('admin.eventEditor.laneSpectatorsLead')}</p>
            </header>
          )}

          <label className="admin-event-form__toggle">
            <input
              checked={ticketSalesEnabled}
              className="admin-event-form__toggle-input"
              type="checkbox"
              onChange={(event) =>
                patchDraft(updatePricingField(draft, 'ticketsEnabled', event.target.checked))
              }
              disabled={!canEdit}
            />
            <span className="admin-event-form__toggle-ui" aria-hidden />
            <span className="admin-event-form__toggle-copy">
              <strong>
                <Ticket size={13} aria-hidden />
                {ticketSalesEnabled
                  ? t('admin.eventEditor.ticketsOnSale')
                  : t('admin.eventEditor.ticketsSell')}
              </strong>
              <small>
                {ticketSalesEnabled
                  ? t('admin.eventEditor.ticketsEnabledHint')
                  : t('admin.eventEditor.ticketsDisabledNote')}
              </small>
            </span>
          </label>

          {/* El switch de arriba es uno de seis controles. Esta tira
                        dice cuál está cortando de verdad y ofrece atajos directos
                        para destrabar jornadas, tipos o activación. */}
          <AdminTicketSalesStatus
            draft={draft}
            canEdit={canEdit}
            onGoToChapter={(chapter) => goToModuleTarget({ chapter })}
            onOpenStructure={
              accordion && onRequestSection
                ? () => onRequestSection('structure')
                : onRequestWorkspaceSection
                  ? () => onRequestWorkspaceSection('structure')
                  : null
            }
            onEnableTickets={
              canEdit
                ? () => patchDraft(updatePricingField(draft, 'ticketsEnabled', true))
                : null
            }
          />

          {/* Los dos bloqueos de "prendiste la venta pero falta algo"
                        llegan como claves de raíz, sin un input al que colgarse:
                        sin estos carteles el Guardar no hacía nada visible. */}
          {err('eventDays') ? (
            <p
              className="admin-event-form__alert"
              role="alert"
              data-field="eventDays"
              tabIndex={-1}
            >
              {err('eventDays')}
            </p>
          ) : null}
          {err('ticketTypes') ? (
            <p
              className="admin-event-form__alert"
              role="alert"
              data-field="ticketTypes"
              tabIndex={-1}
            >
              {err('ticketTypes')}
            </p>
          ) : null}

          {ticketSalesEnabled ? (
            <>
              {/* La ventana de venta queda al mismo nivel que la de
                        inscripción: son las dos palancas de cierre del evento y
                        antes esta vivía dos <details> más adentro. */}
              {/* La ventana (abre / cierra) primero y en una fila; el tope, debajo. */}
              <div className="admin-event-form__grid admin-event-form__grid--ticket-window">
                <FormField
                  htmlFor="event-ticket-opens"
                  label={t('admin.eventEditor.supabase.ticketSalesOpensAt')}
                  error={err('ticketSalesOpensAt')}
                >
                  <DateTimeLocalInput
                    id="event-ticket-opens"
                    name="ticketSalesOpensAt"
                    data-field="ticketSalesOpensAt"
                    value={draft.ticketSalesOpensAt ?? ''}
                    aria-invalid={Boolean(err('ticketSalesOpensAt'))}
                    onChange={(event) =>
                      patchDraft({ ...draft, ticketSalesOpensAt: event.target.value })
                    }
                    disabled={!canEdit}
                  />
                </FormField>
                <FormField
                  htmlFor="event-ticket-closes"
                  label={t('admin.eventEditor.supabase.ticketSalesClosesAt')}
                  error={err('ticketSalesClosesAt')}
                >
                  <DateTimeLocalInput
                    id="event-ticket-closes"
                    name="ticketSalesClosesAt"
                    data-field="ticketSalesClosesAt"
                    value={draft.ticketSalesClosesAt ?? ''}
                    aria-invalid={Boolean(err('ticketSalesClosesAt'))}
                    onChange={(event) =>
                      patchDraft({ ...draft, ticketSalesClosesAt: event.target.value })
                    }
                    disabled={!canEdit}
                  />
                </FormField>
                <FormField
                  htmlFor="event-ticket-capacity"
                  label={t('admin.eventEditor.ticketCapacity')}
                  error={err('ticketCapacity')}
                >
                  <input
                    id="event-ticket-capacity"
                    name="ticketCapacity"
                    data-field="ticketCapacity"
                    min={0}
                    max={5000}
                    type="number"
                    value={draft.ticketCapacity ?? ''}
                    aria-invalid={Boolean(err('ticketCapacity'))}
                    placeholder={t('admin.eventEditor.ticketCapacityPlaceholder')}
                    onChange={(event) =>
                      patchDraft({
                        ...draft,
                        ticketCapacity: event.target.value === '' ? '' : event.target.value,
                      })
                    }
                    disabled={!canEdit}
                  />
                  <small className="admin-event-form__field-hint">
                    {t('admin.eventEditor.ticketCapacityHint')}
                  </small>
                </FormField>
              </div>

              <FormField
                htmlFor="event-ticket-reveal-lead"
                label={t('admin.eventEditor.supabase.ticketRevealLeadHours')}
                error={err('ticketRevealLeadHours')}
              >
                <input
                  id="event-ticket-reveal-lead"
                  name="ticketRevealLeadHours"
                  data-field="ticketRevealLeadHours"
                  min={0}
                  max={366 * 24}
                  type="number"
                  value={draft.ticketRevealLeadHours ?? 24}
                  aria-invalid={Boolean(err('ticketRevealLeadHours'))}
                  onChange={(event) =>
                    patchDraft({
                      ...draft,
                      ticketRevealLeadHours:
                        event.target.value === '' ? '' : Number(event.target.value),
                    })
                  }
                  disabled={!canEdit}
                />
                <div
                  className="admin-event-form__reveal-presets"
                  role="group"
                  aria-label={t('admin.eventEditor.supabase.ticketRevealLeadPresets')}
                >
                  {TICKET_REVEAL_LEAD_HOUR_PRESETS.map((hours) => (
                    <button
                      key={hours}
                      type="button"
                      className="admin-event-form__reveal-preset"
                      aria-pressed={Number(draft.ticketRevealLeadHours) === hours}
                      disabled={!canEdit}
                      onClick={() => patchDraft({ ...draft, ticketRevealLeadHours: hours })}
                    >
                      {hours === 0
                        ? t('admin.eventEditor.supabase.ticketRevealLeadImmediate')
                        : t('admin.eventEditor.supabase.ticketRevealLeadPreset', { count: hours })}
                    </button>
                  ))}
                </div>
                <small className="admin-event-form__field-hint">
                  {t('admin.eventEditor.supabase.ticketRevealLeadHint')}
                </small>
              </FormField>

              <div className="admin-event-form__ticket-config">
                <div className="admin-event-form__ticket-config-body">
                  <AdminTicketAddonsEditor
                    addons={draft.pricing?.ticketAddons ?? []}
                    canEdit={canEdit}
                    errors={fieldErrors}
                    onChange={(ticketAddons) =>
                      patchDraft(updatePricingField(draft, 'ticketAddons', ticketAddons))
                    }
                  />

                  <AdminTicketTypesEditor
                    addonsCatalog={draft.pricing?.ticketAddons ?? []}
                    allowEditDays={!accordion}
                    canEdit={canEdit}
                    errors={fieldErrors}
                    eventDays={draft.eventDays ?? []}
                    eventPaymentChannelOverrides={draft.paymentChannelOverrides ?? null}
                    onChangeEventDays={(eventDays) => patchDraft({ ...draft, eventDays })}
                    onChangeTicketTypes={(ticketTypes) => patchDraft({ ...draft, ticketTypes })}
                    onOpenStructure={accordion ? () => onRequestSection?.('structure') : undefined}
                    ticketTypes={draft.ticketTypes ?? []}
                  />
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
