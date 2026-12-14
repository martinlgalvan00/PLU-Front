import '../../styles/components/luxe-palette.css'
import '../../styles/components/buyer-tickets-wallet.css'
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Clock, FileText, Lock, QrCode, Share2 } from 'lucide-react'
import CredentialQr from './CredentialQr.jsx'
import TicketBundleSummary from './TicketBundleSummary.jsx'
import TicketDayChange from './TicketDayChange.jsx'
import TicketSealedCard from './TicketSealedCard.jsx'
import TicketDoorCode from './TicketDoorCode.jsx'
import MotionContentSwap from '../../motion/MotionContentSwap.tsx'
import { useActiveIndicator } from '../../motion/useActiveIndicator.ts'
import TicketPassPreview from './TicketPassPreview.jsx'
import TicketPdfSheet from './TicketPdfSheet.jsx'
import TicketValidityNote from './TicketValidityNote.jsx'
import TicketHandoutList from './TicketHandoutList.jsx'
import TicketDoorPass from './TicketDoorPass.jsx'
import TicketPerks from './TicketPerks.jsx'
import { zoneScopeList } from './TicketTypeOptions.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { speakDoorCode } from '../../lib/doorCodeSpeech.js'
import { formatPromoDeadline } from '../../lib/format.js'
import {
  collectBuyerTicketDayFilters,
  compactAccessDaysLabel,
  describeBuyerTicketDays,
  formatAccessDayDate,
} from '../../lib/buyerTicketDays.js'
import { ticketKindLabel, ticketSwitcherLabels } from '../../lib/buyerTicketLabels.js'
import { ticketTypeNameParts } from '../../lib/eventPricing.js'
import { describeBuyerBundle } from '../../lib/ticketBundle.js'
import { groupCredentialsByBundle } from '../../lib/ticketCredentials.js'
import { formatTicketRevealShort } from '../../lib/ticketReveal.js'
import { isPdfExportable, maskDocument, ticketPdfFilename, ticketQrText } from '../../lib/ticketPdf.js'
import { generateCredentialQr } from '../../lib/credentialQr.js'
import { useTicketPdfExport } from '../../hooks/useTicketPdfExport.js'
import { canSharePdf } from '../../services/ticketPdfService.js'
import { HOLDER_CREDENTIAL_STATE, holderCredentialState } from '../../lib/ticketHolderState.js'
import { describeTicketValidity, ticketValidityLines } from '../../lib/ticketValidityCopy.js'
import {
  buildCardFilename,
  downloadCard,
  generateEventCard,
  preloadEventCardCapture,
} from '../../services/eventCardService.js'
import { useDeviceSave } from '../../hooks/useDeviceSave.js'

async function waitForPassImagesReady(node, { timeoutMs = 4000 } = {}) {
  if (!node) return
  const images = [...node.querySelectorAll('img')]
  await Promise.race([
    Promise.all(
      images.map((img) => {
        if (img.complete) return Promise.resolve()
        return new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true })
          img.addEventListener('error', resolve, { once: true })
        })
      }),
    ),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ])
}

function displayEventDate(ticket, event, locale) {
  const sameEvent =
    event && (event.slug === ticket?.eventSlug || event.id === ticket?.eventSlug)
  const candidates = [sameEvent ? event?.date : '', ticket?.eventDate].filter(Boolean)
  const pretty = candidates.find((value) => !/^\d{4}-\d{2}-\d{2}T/.test(String(value)))
  if (pretty) return pretty
  const iso = candidates[0]
  return iso ? formatPromoDeadline(iso, locale) : ''
}

/**
 * Lista de una compra y un solo pase abierto. No monta un QR por entrada:
 * el código se genera recién cuando esa fila está elegida y el pago está acreditado.
 */
export default function BuyerTicketsWallet({
  // Para el buscador de Mis entradas: `downloadPdf(ids)` y `show(id)`.
  actionsRef = null,
  anchorId,
  catalogTypes = [],
  // Compra sin pagar que se resuelve en la puerta: el código para seguridad
  // (ticketDoorCode). Con la compra aprobada no se muestra.
  doorCode = null,
  event = null,
  heroImageUrl = null,
  // Con una búsqueda escrita, la lista de resultados reemplaza a "Repartir
  // entradas" (no se muestran dos listas de las mismas personas).
  highlight = '',
  onChangeDay = null,
  onExportStateChange = null,
  orderStatus,
  renderTicketActions = null,
  tickets = [],
}) {
  const { locale, t } = useI18n()
  const stageRef = useRef(null)
  const rootRef = useRef(null)
  const switcherRef = useRef(null)
  const lastIndexRef = useRef(0)
  const [dayKey, setDayKey] = useState('all')
  const [pickedId, setPickedId] = useState(null)
  // `downloading` es la impresión; la imagen la lleva `passSave` (se arma al
  // primer gesto y va a Fotos en iPhone, a Galería en Android).
  const [printing, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')
  const passSave = useDeviceSave()
  const downloading = printing || passSave.state === 'busy'
  const [doorOpen, setDoorOpen] = useState(false)
  const qrReady = orderStatus === 'aprobado'
  const dayOptions = { locale, catalogTypes }

  const described = tickets.map((ticket) => ({
    ticket,
    days: describeBuyerTicketDays(ticket, dayOptions),
  }))
  const filters = collectBuyerTicketDayFilters(tickets, dayOptions)
  // Con pocas entradas el selector de titulares alcanza: dos filas de chips
  // seguidas eran ruido. El filtro por jornada se ofrece desde cuatro entradas.
  const filtersHelp =
    tickets.length > 3 &&
    filters.length > 1 &&
    filters.some((filter) =>
      described.some((item) => !item.days.days.some((day) => day.key === filter.key)),
    )

  const visible = described.filter(
    (item) => dayKey === 'all' || item.days.days.some((day) => day.key === dayKey),
  )
  const bundles = groupCredentialsByBundle(visible.map((item) => item.ticket))
  const daysById = new Map(visible.map((item) => [item.ticket.id, item.days]))
  const visibleTickets = bundles.flatMap((bundle) => bundle.credentials)
  const selected = visibleTickets.find((ticket) => ticket.id === pickedId) ?? visibleTickets[0] ?? null
  const selectedDays = selected ? daysById.get(selected.id) : null
  const selectedMulti =
    (bundles.find((bundle) => bundle.credentials.some((item) => item.id === selected?.id))
      ?.credentials.length ?? 0) > 1
  const selectedAccess = selected
    ? ticketTypeNameParts(ticketKindLabel(selected, selectedMulti), locale)
    : { title: '', note: '' }
  // Los QRs de la misma compra son UNA entrada: qué día vale y qué pasó con
  // cada uno se dice una vez para el juego, no QR por QR.
  const selectedBundleCredentials =
    bundles.find((bundle) => bundle.credentials.some((item) => item.id === selected?.id))
      ?.credentials ?? []
  const selectedBundle = describeBuyerBundle(selectedBundleCredentials)

  // Qué puerta o zona abre esta credencial. Con una sola entrada común es
  // obvio (la puerta) y no se dice; con varias, o una zona propia, sí.
  const selectedScopes = selected?.credentialScopes ?? []
  const selectedZones =
    selectedScopes.length > 0 &&
    (selectedMulti || selectedScopes.some((scope) => scope !== 'gate_tickets'))
      ? zoneScopeList(selectedScopes, t)
      : ''
  // 12/12: en una entrada de varios QR, el que abre la puerta general es el que
  // se muestra ahí (el ENTRENADOR también entra con él, pero así no se frena la fila).
  const selectedMainGate = selectedMulti && selectedScopes.includes('gate_tickets')

  // El servidor dice cómo estaba al leer; la hora del teléfono, cómo está
  // ahora. Si la lectura quedó de ayer (sin señal a la medianoche), un pase de
  // 1 día "vivo" ya está vencido. De la hora local sólo se toma el vencimiento:
  // "usada" lo decide el servidor, que sabe qué credencial del juego entró.
  const localHolderState = selected ? holderCredentialState(selected) : null
  const holderState = selected
    ? localHolderState === HOLDER_CREDENTIAL_STATE.EXPIRED
      ? HOLDER_CREDENTIAL_STATE.EXPIRED
      : selected.credentialState || localHolderState
    : null
  const qrLive = holderState === HOLDER_CREDENTIAL_STATE.LIVE && Boolean(selected?.qrToken)
  const qrSpent =
    holderState === HOLDER_CREDENTIAL_STATE.USED || holderState === HOLDER_CREDENTIAL_STATE.EXPIRED
  // Una entrada usada o vencida tampoco trae QR, pero no está "sellada": antes
  // caía acá por tener fecha de revelado y la pantalla decía a la vez "se
  // habilita el domingo 29" (ya pasado) y "Ya ingresaste", con la ficha doble.
  const selectedSealed = Boolean(
    selected &&
      qrReady &&
      !qrSpent &&
      !selected.qrToken &&
      (selected.passSealed || selected.revealAt),
  )
  const selectedRevealWhen = selectedSealed
    ? formatTicketRevealShort(selected.revealAt, locale)
    : ''
  // «La entrada dice qué vale»: días, estado y, en un par, para qué es cada QR.
  const selectedValidity = selected
    ? describeTicketValidity(selected, { bundle: selectedBundleCredentials })
    : null
  // Un par de QRs que abren los dos puestos: "cada QR abre su puesto" ya no
  // es cierto, y la línea del par lo dice mejor.
  const showBundleSummary = Boolean(
    selectedBundle && !(selectedBundle.state === 'shared' && selectedValidity?.pair),
  )
  const validityLines = ticketValidityLines(selectedValidity, {
    t,
    locale,
    withBundleSummary: showBundleSummary,
  })

  const switcherLabels = ticketSwitcherLabels(visibleTickets, { locale })
  const selectedIndex = Math.max(
    0,
    visibleTickets.findIndex((ticket) => ticket.id === selected?.id),
  )

  // Hacia dónde viaja la transición entre entradas (derecha = la que sigue).
  const direction = selectedIndex >= lastIndexRef.current ? 1 : -1
  useEffect(() => {
    lastIndexRef.current = selectedIndex
  }, [selectedIndex])
  // El subrayado del titular activo se desliza hasta el nuevo en vez de saltar.
  useActiveIndicator(switcherRef, selected?.id ?? null, '[aria-pressed="true"]')
  // Con el teclado (flechas) la pestaña elegida puede quedar fuera de vista.
  useEffect(() => {
    switcherRef.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [selected?.id])

  // Tras mover el día la lista se vuelve a leer: se fija la entrada que se
  // estaba mirando para que el pase no salte a otra.
  const changeDay = onChangeDay
    ? async (ticket, eventDayId) => {
        setPickedId(ticket.id)
        await onChangeDay(ticket, eventDayId)
      }
    : null

  function showTicketAt(index) {
    const ticket = visibleTickets[index]
    if (ticket) setPickedId(ticket.id)
  }

  useEffect(() => {
    if (qrReady && selected?.qrToken) preloadEventCardCapture().catch(() => {})
  }, [qrReady, selected?.qrToken])

  async function capturePass(ticket) {
    // El pase que se está viendo: con la transición entre entradas hay un
    // instante con dos montados, y el último es el que entra.
    const passes = stageRef.current?.querySelectorAll('[data-pass-capture]')
    const node = passes?.[passes.length - 1]
    if (!node || !ticket) return null
    await waitForPassImagesReady(node)
    // Escala 3 y no la de pantalla táctil (1): la imagen es para escanear, no
    // para Instagram. A escala 1 el QR quedaba en ~186 px (2,5 px por módulo)
    // y no se leía achicado o desenfocado; a 3 lee en todas las variantes y
    // tarda lo mismo.
    const blob = await generateEventCard(node, { scale: 3 })
    const filename = buildCardFilename(
      ticket.attendeeName,
      ticket.eventSlug || event?.slug || 'evento',
      ticket.ticketCode || '',
    )
    return { blob, filename }
  }

  // Qué entrada y con qué datos: si cambia el QR o el titular, se arma de nuevo.
  // El texto del QR va entero: una reemisión o el cambio de día cambian el QR
  // sin tocar id, código ni titular, y con la clave vieja "Descargar imagen"
  // entregaba el archivo ya armado con el QR anterior (la puerta lo rechaza).
  function passKey(ticket) {
    return [
      ticket?.id,
      ticket?.ticketCode,
      ticket?.gateCode,
      ticket?.attendeeName,
      ticket?.status,
      ticket ? ticketQrText(ticket, event?.slug) : '',
    ].join('|')
  }

  async function buildPassImage(ticket) {
    const captured = await capturePass(ticket)
    if (!captured) throw new Error('Sin pase para capturar')
    return captured
  }

  function primeDownload(ticket) {
    if (ticket) passSave.prime(passKey(ticket), () => buildPassImage(ticket))
  }

  function handleDownload(ticket) {
    setDownloadError('')
    passSave
      .save(passKey(ticket), () => buildPassImage(ticket))
      .catch((err) => {
        console.error('BuyerTicketsWallet: descarga de entrada', err)
        setDownloadError(t('pages.tickets.downloadPassError'))
      })
  }

  async function handlePrint(ticket) {
    setDownloading(true)
    setDownloadError('')
    try {
      const captured = await capturePass(ticket)
      if (!captured) return
      const url = URL.createObjectURL(captured.blob)
      const frame = window.open('', '_blank')
      if (!frame) {
        downloadCard(captured.blob, captured.filename)
        URL.revokeObjectURL(url)
        return
      }
      frame.opener = null
      frame.document.open()
      frame.document.write(
        '<!doctype html><html><head><title>Entrada</title></head><body style="margin:0"><img alt="" src="' +
          url +
          '" style="max-width:100%;height:auto" onload="window.focus();window.print()"></body></html>',
      )
      frame.document.close()
      frame.addEventListener('afterprint', () => {
        URL.revokeObjectURL(url)
        frame.close()
      })
    } catch (err) {
      console.error('BuyerTicketsWallet: impresión de entrada', err)
      setDownloadError(t('pages.tickets.downloadPassError'))
    } finally {
      setDownloading(false)
    }
  }

  const eventTitle = selected?.eventTitle || event?.title || ''

  // ── PDF para compartir ─────────────────────────────────────────────
  // Una hoja por entrada, sin DNI: el archivo se reenvía a quien va a entrar.
  const pdf = useTicketPdfExport()
  const shareAvailable = useMemo(() => canSharePdf(), [])
  const allDaysById = new Map(described.map((item) => [item.ticket.id, item.days]))
  const exportableTickets = visibleTickets.filter((ticket) => isPdfExportable(ticket))

  function pdfSheetProps(ticket, position) {
    const bundleCredentials =
      bundles.find((bundle) => bundle.credentials.some((item) => item.id === ticket.id))
        ?.credentials ?? []
    const multi = bundleCredentials.length > 1
    const access = ticketTypeNameParts(ticketKindLabel(ticket, multi), locale)
    const scopes = ticket.credentialScopes ?? []
    const zones =
      scopes.length > 0 && (multi || scopes.some((scope) => scope !== 'gate_tickets'))
        ? zoneScopeList(scopes, t)
        : ''
    return {
      eventTitle: ticket.eventTitle || event?.title || '',
      date: displayEventDate(ticket, event, locale),
      venue: ticket.eventVenue || event?.venue || '',
      dayLabel: allDaysById.get(ticket.id)?.label ?? '',
      // El papel circula por chats: dice qué días vale y, en un par, que es el mismo día.
      validityLines: ticketValidityLines(
        describeTicketValidity(ticket, { bundle: bundleCredentials }),
        { t, locale },
      ).map((line) => line.text),
      accessTitle: access.title,
      zones,
      holder: ticket.attendeeName,
      holderDocument: maskDocument(ticket.attendeeDni),
      gateCode: ticket.gateCode || '',
      ticketCode: ticket.ticketCode || '',
      position,
    }
  }

  // Modo puerta: las entradas con QR vivo de la compra, en el orden de la
  // billetera. Mismo texto de QR que el pase y el PDF.
  const doorPasses = exportableTickets.map((ticket) => {
    const sheet = pdfSheetProps(ticket, null)
    return {
      id: ticket.id,
      qrText: ticketQrText(ticket, event?.slug),
      holder: ticket.attendeeName,
      access: sheet.accessTitle,
      dayLabel: sheet.dayLabel,
      zones: sheet.zones,
      gateCode: ticket.gateCode || '',
    }
  })

  // Los QR vivos de la compra se imprimen una vez, al montar: pasar de una
  // entrada a otra (acá o en modo puerta) los pinta en el primer cuadro en vez
  // de mostrar la trama de carga cada vez. Es la misma caché que usan el pase
  // y el PDF; nada de esto se muestra hasta que la entrada está a la vista.
  const doorQrKey = doorPasses.map((pass) => pass.qrText).join('|')
  useEffect(() => {
    doorPasses.forEach((pass) => {
      if (pass.qrText) generateCredentialQr(pass.qrText).catch(() => {})
    })
    // doorQrKey resume `doorPasses`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doorQrKey])

  function exportPdf(list, { share = false, separate = false } = {}) {
    const ready = list.filter((ticket) => isPdfExportable(ticket))
    if (ready.length === 0) return
    const items = ready.map((ticket, index) => ({
      ticket,
      qrText: ticketQrText(ticket, event?.slug),
      filename: ticketPdfFilename({
        eventSlug: ticket.eventSlug || event?.slug || '',
        holders: [ticket.attendeeName],
        code: ticket.ticketCode,
      }),
      props: pdfSheetProps(ticket, ready.length > 1 ? { index: index + 1, total: ready.length } : null),
    }))
    return pdf.run({
      items,
      heroUrl: heroImageUrl ?? event?.heroImageUrl ?? null,
      filename: ticketPdfFilename({
        eventSlug: ready[0].eventSlug || event?.slug || '',
        holders: ready.map((ticket) => ticket.attendeeName),
      }),
      title: t('pages.tickets.pdf.shareTitle', { event: ready[0].eventTitle || event?.title || '' }),
      share,
      separate,
    })
  }

  // El buscador de Mis entradas baja PDFs y abre entradas de esta billetera
  // sin duplicar el armado: usa este mismo exportPdf y este mismo pase.
  useImperativeHandle(actionsRef, () => ({
    downloadPdf(ids) {
      return exportPdf(
        tickets.filter((ticket) => ids.includes(ticket.id)),
        { share: shareAvailable },
      )
    },
    show(id) {
      setDayKey('all')
      setPickedId(id)
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      requestAnimationFrame(() =>
        rootRef.current?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' }),
      )
    },
  }))

  useEffect(() => {
    onExportStateChange?.({ busy: pdf.busy, failed: pdf.failed })
    // Sólo avisa cuando cambia el estado del PDF.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf.busy, pdf.failed])

  /**
   * Quién es y qué abre esta entrada. Es la misma ficha sellada, habilitada o
   * usada; el titular sólo se repite cuando el pase no lo muestra ya.
   */
  function renderIdentity({ showHolder }) {
    if (!selected) return null
    return (
      <div className="buyer-tickets-wallet__identity">
        {selectedAccess.title ? (
          <p className="buyer-tickets-wallet__access">{selectedAccess.title}</p>
        ) : null}
        {selectedAccess.note ? (
          <p className="buyer-tickets-wallet__note">{selectedAccess.note}</p>
        ) : null}
        {selectedMainGate ? (
          <p className="buyer-tickets-wallet__zones buyer-tickets-wallet__main-gate">
            <strong>{t('pages.tickets.showAtMainGate')}</strong>
          </p>
        ) : null}
        {selectedZones ? (
          <p className="buyer-tickets-wallet__zones">
            {t('pages.tickets.credentialOpens', { zones: selectedZones })}
          </p>
        ) : null}
        <dl className="buyer-tickets-wallet__facts">
          {showHolder ? (
            <div>
              <dt>{t('pages.tickets.wallet.holder')}</dt>
              <dd>{selected.attendeeName}</dd>
            </div>
          ) : null}
          <div>
            <dt>{t('pages.tickets.dni')}</dt>
            <dd>{selected.attendeeDni}</dd>
          </div>
          {selected.ticketCode ? (
            <div>
              <dt>{t('pages.tickets.wallet.code')}</dt>
              <dd>{selected.ticketCode}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    )
  }

  const dayControl = selected ? (
    <TicketDayChange
      key={selected.id}
      ticket={selected}
      onChangeDay={changeDay}
      credentialCount={selectedBundle?.size ?? 1}
    />
  ) : null

  return (
    <div className="buyer-tickets-wallet" id={anchorId || undefined} ref={rootRef}>
      {filtersHelp ? (
        <div className="buyer-tickets-wallet__filters" role="group" aria-label={t('pages.tickets.wallet.filterAria')}>
          <button
            type="button"
            className="buyer-tickets-wallet__filter"
            aria-pressed={dayKey === 'all'}
            onClick={() => setDayKey('all')}
          >
            {t('pages.tickets.wallet.filterAll')}
          </button>
          {filters.map((filter) => (
            <button
              key={filter.key}
              type="button"
              className="buyer-tickets-wallet__filter"
              aria-pressed={dayKey === filter.key}
              onClick={() => setDayKey(filter.key)}
            >
              {filter.label}
            </button>
          ))}
        </div>
      ) : null}

      {qrReady && visibleTickets.length > 1 ? (
        <div
          ref={switcherRef}
          className="buyer-tickets-wallet__switcher"
          role="group"
          aria-label={t('pages.tickets.wallet.ticketsGroupAria')}
          onKeyDown={(keyEvent) => {
            if (keyEvent.key !== 'ArrowLeft' && keyEvent.key !== 'ArrowRight') return
            keyEvent.preventDefault()
            showTicketAt(selectedIndex + (keyEvent.key === 'ArrowRight' ? 1 : -1))
          }}
        >
          {visibleTickets.map((ticket) => (
            <button
              key={ticket.id}
              type="button"
              className="buyer-tickets-wallet__chip"
              aria-pressed={ticket.id === selected?.id}
              onClick={() => setPickedId(ticket.id)}
            >
              <span>{switcherLabels.get(ticket.id)?.primary ?? ticket.attendeeName}</span>
              {switcherLabels.get(ticket.id)?.secondary ? (
                <small>{switcherLabels.get(ticket.id).secondary}</small>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      {bundles.length === 0 ? (
        <p className="buyer-tickets-wallet__empty">{t('pages.tickets.wallet.empty')}</p>
      ) : null}

      {!qrReady && bundles.length > 0 ? (
        <div className="buyer-tickets-wallet__groups">
          {eventTitle || event?.title ? (
            <header className="buyer-tickets-wallet__order-head">
              <h3>{eventTitle || event?.title}</h3>
              <p>
                {[displayEventDate(visibleTickets[0], event, locale), event?.venue]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </header>
          ) : null}
          {/* Es igual para toda la compra: una vez arriba, no en cada fila. */}
          <p className="buyer-tickets-wallet__order-status">
            <Clock size={14} aria-hidden />
            {t('pages.tickets.qrHeldTicket')}
          </p>
          <TicketDoorCode door={doorCode} />
          {bundles.map((bundle) => {
            const multi = bundle.credentials.length > 1
            const holder = bundle.credentials[0]?.attendeeName ?? ''
            return (
              <section key={bundle.bundleId} className="buyer-tickets-wallet__group">
                {multi ? (
                  <header className="buyer-tickets-wallet__group-head">
                    <h3>{t('pages.tickets.credentialsFor', { name: holder })}</h3>
                    <p>
                      {t('pages.tickets.bundleNote_other', { count: bundle.credentials.length })}
                    </p>
                  </header>
                ) : null}
                <ul className="buyer-tickets-wallet__list">
                  {bundle.credentials.map((ticket) => {
                    const days = daysById.get(ticket.id)
                    const typeName = ticketTypeNameParts(ticketKindLabel(ticket, multi), locale)
                    const dayLabel = compactAccessDaysLabel(days, locale)
                    const scopes = ticket.credentialScopes ?? []
                    const showZones =
                      scopes.length > 0 &&
                      (multi || scopes.some((scope) => scope !== 'gate_tickets'))
                    return (
                      <li key={ticket.id}>
                        {/* Sin acreditar no hay pase que abrir: la fila informa, no es
                            un botón que parezca hacer algo. */}
                        <div className="buyer-tickets-wallet__row">
                          <span className="buyer-tickets-wallet__row-main">
                            {typeName.title ? (
                              <span className="buyer-tickets-wallet__row-type">{typeName.title}</span>
                            ) : null}
                            <strong>{ticket.attendeeName}</strong>
                            {dayLabel ? (
                              <span className="buyer-tickets-wallet__row-meta">{dayLabel}</span>
                            ) : null}
                            {/* Lo que se pagó además de la entrada: con la compra
                                pendiente era invisible hasta que se habilitaba el QR. */}
                            {ticket.addons?.length ? (
                              <span className="buyer-tickets-wallet__row-meta">
                                {ticket.addons
                                  .map((addon) => addon?.label)
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            ) : null}
                            {showZones ? (
                              <span className="buyer-tickets-wallet__row-meta">
                                {t('pages.tickets.credentialOpens', {
                                  zones: zoneScopeList(scopes, t),
                                })}
                              </span>
                            ) : null}
                          </span>
                          {/* El talón: dónde va a estar el QR. El estado ya
                              se dice arriba, una vez para toda la compra. */}
                          <span className="buyer-tickets-wallet__row-qr" aria-hidden>
                            <span className="buyer-tickets-wallet__row-qr-mark">
                              <Lock size={16} />
                            </span>
                            <small>{t('pages.tickets.wallet.qrEyebrow')}</small>
                          </span>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      ) : null}

      {selected && qrReady ? (
        <div className="buyer-tickets-wallet__stage" ref={stageRef}>
          <MotionContentSwap
            className="buyer-tickets-wallet__stage-panel"
            swapKey={selected.id}
            direction={visibleTickets.length > 1 ? direction : undefined}
            mode="sync"
          >
      {selectedSealed ? (
        <div className="buyer-tickets-wallet__pass">
          <TicketSealedCard
            eventTitle={eventTitle}
            revealAt={selected.revealAt}
            dayAt={selected.validFrom}
            revealWhen={selectedRevealWhen}
          />
          <div className="buyer-tickets-wallet__sheet">
            <div className="buyer-tickets-wallet__sheet-main">
              {renderIdentity({ showHolder: true })}
              <TicketValidityNote lines={validityLines} />
              {showBundleSummary ? <TicketBundleSummary bundle={selectedBundle} /> : null}
              {dayControl}
            </div>
          </div>
        </div>
      ) : null}

      {selected && qrReady && selected.qrLocked && !qrSpent ? (
        <div className="buyer-tickets-wallet__pass">
          <div className="buyer-tickets-wallet__status-card">
            <p className="buyer-tickets-wallet__eyebrow">
              <Lock size={13} aria-hidden />
              {t('pages.tickets.wallet.qrEyebrow')}
            </p>
            {eventTitle ? <p className="buyer-tickets-wallet__card-event">{eventTitle}</p> : null}
            <p className="buyer-tickets-wallet__sealed">{t('pages.tickets.wallet.lockedTitle')}</p>
            <p className="buyer-tickets-wallet__note">{t('pages.tickets.wallet.lockedNote')}</p>
          </div>
          <div className="buyer-tickets-wallet__sheet">
            <div className="buyer-tickets-wallet__sheet-main">
              {renderIdentity({ showHolder: true })}
            </div>
          </div>
        </div>
      ) : null}

      {selected && qrReady && (qrLive || qrSpent) ? (
        <div className="buyer-tickets-wallet__pass">
          {qrLive ? (
            <div data-pass-capture>
              <TicketPassPreview
                live
                interactive={false}
                entrance={false}
                attendeeName={selected.attendeeName}
                credentialLabel={selectedMulti ? selectedAccess.title : ''}
                date={displayEventDate(selected, event, locale)}
                dayPassLabel={
                  // Habilitada por excepción: el pase muestra el día que abre hoy,
                  // no el día que fijó el primer ingreso.
                  selectedValidity?.override?.day
                    ? formatAccessDayDate(selectedValidity.override.day, locale)
                    : (selectedDays?.label ?? '')
                }
                eventSlug={selected.eventSlug || event?.slug || ''}
                eventTitle={selected.eventTitle || event?.title || ''}
                displayCode={selected.gateCode || selected.ticketCode || ''}
                qrCode={selected.signedCredential ?? selected.qrToken}
                venue={selected.eventVenue || event?.venue || ''}
              />
            </div>
          ) : (
            <div className="buyer-tickets-wallet__status-card buyer-tickets-wallet__spent">
              <CredentialQr spent size="lg" alt="" />
              <p className="buyer-tickets-wallet__alert" role="alert">
                {holderState === HOLDER_CREDENTIAL_STATE.EXPIRED
                  ? t('pages.tickets.wallet.credentialExpired')
                  : t('pages.tickets.wallet.credentialUsed')}
              </p>
            </div>
          )}
          <div className="buyer-tickets-wallet__sheet">
            <div className="buyer-tickets-wallet__sheet-main">
              {renderIdentity({ showHolder: !qrLive })}
              {/* Qué días vale y qué pasó con este QR (reemplaza "Un solo QR
                  para estas jornadas" y la regla del primer ingreso). */}
              <TicketValidityNote lines={validityLines} />
              {showBundleSummary ? <TicketBundleSummary bundle={selectedBundle} /> : null}
              {dayControl}
              <TicketPerks addons={selected.addons} spent={qrSpent} />
            </div>

            {(selected.gateCode && !qrSpent) || qrLive ? (
              <div className="buyer-tickets-wallet__sheet-side">
                {/* El código de puerta es para entrar: con la entrada ya usada o
                    vencida no abre nada y pedía "cantáselo a seguridad". */}
                {/* Con el pase vivo el código ya está debajo del QR: acá sólo
                    quedaría repetido. "Cantar código" pasa a las acciones. */}
                {selected.gateCode && !qrSpent && !qrLive ? (
                  <p className="buyer-tickets-wallet__gate">
                    <span className="buyer-tickets-wallet__gate-label">
                      {t('pages.tickets.gateCodeLabel')}
                    </span>
                    <span className="buyer-tickets-wallet__gate-value">{selected.gateCode}</span>
                    <span className="buyer-tickets-wallet__gate-hint">
                      {t('pages.tickets.gateCodeHint')}
                    </span>
                    <button
                      type="button"
                      className="buyer-tickets-wallet__text"
                      onClick={() => speakDoorCode(selected.gateCode)}
                    >
                      {t('pages.tickets.speakGateCode')}
                    </button>
                  </p>
                ) : null}
                {qrLive ? (
                  <>
                    <div className="buyer-tickets-wallet__actions">
                      <button type="button" className="btn" onClick={() => setDoorOpen(true)}>
                        <QrCode size={15} aria-hidden />
                        {t('pages.tickets.doorPass.open')}
                      </button>
                      <button
                        type="button"
                        className="btn btn--outline"
                        disabled={pdf.busy || downloading}
                        onClick={() => exportPdf([selected])}
                      >
                        <FileText size={15} aria-hidden />
                        {pdf.busy ? t('pages.tickets.pdf.generating') : t('pages.tickets.pdf.download')}
                      </button>
                      {shareAvailable ? (
                        <button
                          type="button"
                          className="btn btn--outline"
                          disabled={pdf.busy || downloading}
                          onClick={() => exportPdf([selected], { share: true })}
                        >
                          <Share2 size={15} aria-hidden />
                          {t('pages.tickets.pdf.share')}
                        </button>
                      ) : null}
                      {/* Acciones de otra pieza sobre esta entrada (por ejemplo,
                          agregarla a una billetera del teléfono). */}
                      {renderTicketActions ? renderTicketActions(selected) : null}
                    </div>
                    <p className="buyer-tickets-wallet__note">{t('pages.tickets.pdf.hint')}</p>
                    <div className="buyer-tickets-wallet__more">
                      <button
                        type="button"
                        className="buyer-tickets-wallet__text"
                        disabled={pdf.busy || downloading}
                        onClick={() => handleDownload(selected)}
                        onPointerDown={() => primeDownload(selected)}
                        onPointerEnter={() => primeDownload(selected)}
                        onFocus={() => primeDownload(selected)}
                      >
                        {passSave.state === 'busy'
                          ? t('pages.tickets.downloadingPass')
                          : passSave.state === 'ready'
                            ? t('pages.tickets.downloadPassReady')
                            : t('pages.tickets.downloadPass')}
                      </button>
                      <button
                        type="button"
                        className="buyer-tickets-wallet__text"
                        disabled={pdf.busy || downloading}
                        onClick={() => handlePrint(selected)}
                      >
                        {t('pages.tickets.printPass')}
                      </button>
                      {selected.gateCode ? (
                        <button
                          type="button"
                          className="buyer-tickets-wallet__text"
                          onClick={() => speakDoorCode(selected.gateCode)}
                        >
                          {t('pages.tickets.speakGateCode')}
                        </button>
                      ) : null}
                    </div>
                    {highlight ? null : (
                    <TicketHandoutList
                      tickets={visibleTickets}
                      describe={(ticket) => pdfSheetProps(ticket, null).accessTitle}
                      shareAvailable={shareAvailable}
                      busy={pdf.busy || downloading}
                      onDownload={(ticket) => exportPdf([ticket])}
                      onShare={(ticket) => exportPdf([ticket], { share: true })}
                      // Todas en un solo PDF, una hoja por entrada: un archivo
                      // para imprimir o reenviar entero.
                      onDownloadAll={() => exportPdf(exportableTickets, { share: shareAvailable })}
                    />
                    )}
                  </>
                ) : null}
                {downloadError || pdf.failed ? (
                  <p className="buyer-tickets-wallet__error" role="alert">
                    {downloadError || t('pages.tickets.pdf.error')}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
          </MotionContentSwap>
        </div>
      ) : null}

      {doorOpen && doorPasses.length > 0 ? (
        <TicketDoorPass
          open
          onClose={() => setDoorOpen(false)}
          eventTitle={eventTitle}
          passes={doorPasses}
          initialId={selected?.id ?? null}
        />
      ) : null}

      {pdf.job ? (
        <div className="ticket-pdf-stage" ref={pdf.stageRef} aria-hidden>
          {pdf.job.items.map((item) => (
            <TicketPdfSheet key={item.ticket.id} {...item.props} heroSrc={pdf.job.heroSrc} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
