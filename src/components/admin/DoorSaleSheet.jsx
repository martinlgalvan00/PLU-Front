import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Camera, FileText, LoaderCircle, Paperclip, Plus, RotateCcw, Ticket, X } from 'lucide-react'
import Button from '../ui/Button.jsx'
import ConfirmationSeal from '../ui/ConfirmationSeal.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { acquireDoorBusy } from '../../lib/doorActivity.js'
import { money } from '../../lib/format.js'
import { validateTicketAttendees, validateTicketBuyer } from '../../lib/validation.js'
import AdminSheet, { AdminSheetSection } from './AdminSheet.jsx'
import { manualUnitPrice } from '../../lib/ticketTypePrices.js'
import { SoldTicketQr } from './ManualTicketSaleDialog.jsx'
import { prepareDoorSaleProof } from '../../services/ticketProofService.js'
import { formatDni } from '../../../shared/stationDniCode.js'
import { suggestEmailFix } from '../../lib/emailTypo.js'
import { findDoorSalePerson } from '../../services/ticketApi.js'
import {
  DOOR_AUDIENCES,
  ticketAudience,
  typesForAudience,
} from '../../services/doorAthleteService.js'
import { UPLOAD_DOCUMENT_ACCEPT } from '../../lib/uploadFileUtils.js'
import DoorAthleteLookup from './DoorAthleteLookup.jsx'
import '../../styles/components/door-sale.css'

const TRANSFER = 'bank_transfer'
const CASH = 'cash_pitbull'
// Alta sin cargo (cortesía): entrenador o espectador con su propio QR.
const COURTESY = 'courtesy'
const PROOF_ACCEPT = UPLOAD_DOCUMENT_ACCEPT

const EMPTY_PERSON = { fullName: '', dni: '', email: '' }

/**
 * "PÚBLICO GENERAL 2 DÍAS (Incluye el ingreso los dos días del evento)": el
 * paréntesis es la aclaración, no el nombre. En la puerta se lee el nombre.
 */
function splitTypeName(name = '') {
  const match = /^(.+?)\s*\((.+)\)\s*$/.exec(String(name))
  return match ? { title: match[1], hint: match[2] } : { title: name, hint: null }
}

/**
 * El nombre del tipo para leer en la puerta: la base lo trae en mayúsculas
 * ("PÚBLICO GENERAL 2 DÍAS"); acá sale "Público general" y "2 días" aparte.
 * Un nombre que ya viene con minúsculas se respeta tal cual.
 */
function readableTypeName(title = '') {
  const text = String(title).trim()
  const match = /^(.*?)\s+(\d+\s+D[IÍ]AS?)$/iu.exec(text)
  const [base, days] = match ? [match[1], match[2]] : [text, null]
  const shouting = base === base.toLocaleUpperCase('es') && /\p{L}/u.test(base)
  const name = shouting
    ? base.toLocaleLowerCase('es').replace(/^\p{L}/u, (letter) => letter.toLocaleUpperCase('es'))
    : base
  return { name, days: days ? days.toLocaleLowerCase('es') : null }
}

/** "Público general · 2 días", para el pase final. */
function soldTypeName(rawName) {
  const { name, days } = readableTypeName(splitTypeName(rawName).title)
  return days ? `${name} · ${days}` : name
}

function personFromDraft(payload) {
  const attendee = payload?.attendees?.[0] ?? {}
  return {
    fullName: attendee.fullName ?? '',
    dni: attendee.dni ?? '',
    email: payload?.buyer?.email ?? '',
  }
}

// Los dominios más comunes en la puerta: un toque en vez de tipearlos en el
// teléfono, que es donde más se equivoca un mail.
const EMAIL_DOMAINS = ['gmail.com', 'hotmail.com', 'yahoo.com.ar', 'outlook.com']

/**
 * Atajos para completar el mail: con algo escrito y sin dominio terminado
 * (sin punto después de la @), los dominios que siguen a lo tipeado.
 */
function emailDomainSuggestions(value) {
  const trimmed = value.trim()
  if (!trimmed) return []
  const at = trimmed.indexOf('@')
  if (at === 0) return []
  if (at === -1) return EMAIL_DOMAINS
  const typed = trimmed.slice(at + 1).toLowerCase()
  if (typed.includes('.')) return []
  return EMAIL_DOMAINS.filter((domain) => domain.startsWith(typed))
}

// Lo que la puerta sabe de un DNI que ya figura en el evento (ver
// `GET /door-person`). Otro estado que llegue del servidor no se muestra.
const KNOWN_STATUSES = new Set([
  'has_ticket',
  'cash_pending',
  'transfer_no_proof',
  'unpaid',
  'expired_transfer',
  'closed',
  'athlete',
])
// Lo justo para no consultar con cada dígito mientras se tipea.
const DNI_LOOKUP_DELAY_MS = 300

/** Vista previa del comprobante: la foto, o el nombre si es un PDF. */
function ProofPreview({ file, alt }) {
  const isImage = file.type.startsWith('image/')
  const [url, setUrl] = useState(null)

  useEffect(() => {
    if (!isImage) return undefined
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file, isImage])

  if (isImage && url) return <img className="door-sale__proof-thumb" src={url} alt={alt} />
  return (
    <span className="door-sale__proof-file">
      <FileText size={18} aria-hidden />
      {file.name}
    </span>
  )
}

/**
 * Campo de la persona: etiqueta, control y, debajo, la ayuda o el error, los
 * dos vinculados al control (la etiqueta nombra solo el dato).
 */
function PersonField({ label, hint = null, error = null, wide = false, inputRef, ...inputProps }) {
  const id = useId()
  const noteId = `${id}-note`
  return (
    <div className={`admin-sheet__field${wide ? ' admin-sheet__field--wide' : ''}`}>
      <label className="admin-sheet__label" htmlFor={id}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        autoComplete="off"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error || hint ? noteId : undefined}
        {...inputProps}
      />
      {error ? (
        <span className="admin-sheet__error-text" id={noteId} role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="admin-sheet__help" id={noteId}>
          {hint}
        </span>
      ) : null}
    </div>
  )
}

/**
 * Venta en puerta: una persona, un toque. Seguridad o administración carga
 * quién entra, cómo pagó y (en transferencia) la foto del comprobante; la
 * entrada queda habilitada en el acto, con el QR en pantalla y por mail.
 *
 * Toda la orquestación (crear, subir, aprobar, reintento sin duplicar) vive en
 * `sellAtDoor` (doorSaleService). Esta hoja solo arma el payload, valida con
 * las mismas reglas del checkout y muestra lo que devuelve el servidor:
 * precio, cupo y medios habilitados los decide siempre él.
 *
 * Mientras está abierta, la puerta queda "ocupada": un deploy no recarga la
 * pestaña con una venta a medio cargar.
 *
 * - `onSell(payload, file|null, { onStage })` → `{ order, tickets, approved }`
 *   o `{ error, stage, canDiscard }`.
 * - `onDiscard()` cancela la orden del intento guardado.
 * - `getDraft()` → `{ payload, created, proofUploaded } | null`: una venta que
 *   quedó sin terminar (corte de red, recarga). Se retoma con sus datos.
 * - `onCourtesy({ eventSlug, ticketTypeId, guest })` → `{ order, tickets }` o
 *   `{ error }`: alta sin cargo de un entrenador o espectador. Sin él, la
 *   opción "Sin cargo" no aparece. El mail es opcional.
 * - `withAthletes`: suma «Atleta» a «¿Quién entra?» (buscar al competidor y
 *   reenviarle o habilitarle el QR de su inscripción). `findAthletes` y
 *   `enableAthlete` sólo se pasan en tests y stories.
 */
export default function DoorSaleSheet({
  eventSlug,
  eventTitle = '',
  ticketTypes = [],
  currency = 'ARS',
  onSell,
  onDiscard,
  getDraft,
  onCourtesy = null,
  // Comprime la foto apenas se elige: al tocar "Habilitar" ya está lista.
  onPrepareProof = prepareDoorSaleProof,
  withAthletes = true,
  findAthletes,
  enableAthlete,
  // ¿Ya figura este DNI en el evento? Completa el nombre y avisa.
  findPerson = findDoorSalePerson,
  onClose,
}) {
  const { locale, t } = useI18n()
  const formId = useId()
  const proofHintId = useId()
  const proofErrorId = useId()
  const firstFieldRef = useRef(null)
  const nameRef = useRef(null)
  const emailRef = useRef(null)
  const formRef = useRef(null)
  const proofFileRef = useRef(null)
  const doneRef = useRef(null)
  const athleteSearchRef = useRef(null)

  const activeTypes = useMemo(() => ticketTypes.filter((type) => type?.active), [ticketTypes])
  // «¿Quién entra?»: sólo las opciones que tienen algo para dar.
  const audiences = useMemo(
    () =>
      DOOR_AUDIENCES.filter((value) => {
        if (value === 'athlete') return withAthletes
        // Sin nada a la venta, «Público» queda para decir que no hay entradas.
        if (value === 'public' && activeTypes.length === 0) return true
        return typesForAudience(activeTypes, value).length > 0
      }),
    [activeTypes, withAthletes],
  )

  // Se lee una sola vez, al abrir: es el intento que quedó guardado.
  const [draft, setDraft] = useState(() => {
    const saved = getDraft?.() ?? null
    return saved?.payload?.eventSlug === eventSlug ? saved : null
  })
  const [audience, setAudience] = useState(() => {
    const draftTypeId = draft?.payload?.attendees?.[0]?.ticketTypeId
    const draftType = activeTypes.find((type) => type.id === draftTypeId)
    return draftType ? ticketAudience(draftType) : 'public'
  })
  const [athleteBusy, setAthleteBusy] = useState(false)
  const currentAudience = audiences.includes(audience) ? audience : (audiences[0] ?? 'public')
  const athleteMode = currentAudience === 'athlete'
  // Una venta a medio terminar no cambia de público: se retoma como quedó.
  const showAudience = audiences.length > 1 && !draft
  const stepOffset = showAudience ? 1 : 0
  const visibleTypes =
    audiences.length > 1 && !athleteMode
      ? typesForAudience(activeTypes, currentAudience)
      : athleteMode
        ? []
        : activeTypes
  const onlyTypeId = visibleTypes.length === 1 ? visibleTypes[0].id : ''
  const sameTypeName =
    visibleTypes.length > 1 &&
    new Set(visibleTypes.map((type) => readableTypeName(splitTypeName(type.name).title).name))
      .size === 1
  const [ticketTypeId, setTicketTypeId] = useState(
    () => draft?.payload?.attendees?.[0]?.ticketTypeId ?? onlyTypeId,
  )
  const [channel, setChannel] = useState(() => draft?.payload?.manualPaymentChannel ?? TRANSFER)
  const [person, setPerson] = useState(() =>
    draft ? personFromDraft(draft.payload) : EMPTY_PERSON,
  )
  const [proofFile, setProofFile] = useState(null)
  const [fieldErrors, setFieldErrors] = useState({})
  const [failure, setFailure] = useState(null)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState(null)
  const [discarding, setDiscarding] = useState(false)
  const [sold, setSold] = useState(null)
  const [known, setKnown] = useState(null)

  // Un deploy no recarga la pestaña con la hoja abierta.
  useEffect(() => acquireDoorBusy(), [])

  // El resultado arranca arriba: el nombre y el sello primero, aunque el
  // formulario haya quedado scrolleado hasta el cobro.
  useEffect(() => {
    if (sold) doneRef.current?.closest('.admin-sheet__body')?.scrollTo?.(0, 0)
  }, [sold])

  // Con el DNI entero, si esa persona ya figura en el evento se completa el
  // nombre (sin pisar lo que ya se escribió) y se avisa qué pasa: ya tiene
  // entrada, compró y falta aprobarla, es competidor. Si la consulta falla,
  // la venta sigue igual: es una ayuda, no un paso.
  useEffect(() => {
    const dni = person.dni
    if (athleteMode || sold || !eventSlug || !/^\d{7,8}$/.test(dni)) return undefined
    const controller = new AbortController()
    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() => findPerson(eventSlug, dni, { signal: controller.signal }))
        .then((found) => {
          if (controller.signal.aborted || !found || !KNOWN_STATUSES.has(found.status)) return
          setKnown({ ...found, dni })
          if (!found.name) return
          setPerson((current) =>
            current.dni === dni && !current.fullName.trim()
              ? { ...current, fullName: found.name }
              : current,
          )
        })
        .catch(() => {})
    }, DNI_LOOKUP_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [person.dni, athleteMode, sold, eventSlug, findPerson])

  // El tipo puede llegar después (catálogo en vuelo): si queda uno solo, va solo.
  useEffect(() => {
    if (!ticketTypeId && onlyTypeId) setTicketTypeId(onlyTypeId)
  }, [onlyTypeId, ticketTypeId])

  const selectedType = activeTypes.find((type) => type.id === ticketTypeId) ?? null
  const unitPrice = manualUnitPrice(selectedType)
  const proofAlreadyUploaded = Boolean(draft?.proofUploaded) && channel === TRANSFER
  const courtesy = channel === COURTESY
  const channels = onCourtesy ? [TRANSFER, CASH, COURTESY] : [TRANSFER, CASH]
  const email = person.email.trim().toLowerCase()
  const knownPerson = known && known.dni === person.dni ? known : null
  const emailFix = suggestEmailFix(person.email)

  function chooseAudience(next) {
    setAudience(next)
    setFieldErrors({})
    setFailure(null)
    if (next === 'athlete') {
      window.requestAnimationFrame(() => athleteSearchRef.current?.focus())
      return
    }
    const nextTypes = typesForAudience(activeTypes, next)
    if (!nextTypes.some((type) => type.id === ticketTypeId)) {
      setTicketTypeId(nextTypes.length === 1 ? nextTypes[0].id : '')
    }
  }

  function patchPerson(field, value) {
    setPerson((current) => ({ ...current, [field]: value }))
    if (fieldErrors[field]) setFieldErrors(({ [field]: _omit, ...rest }) => rest)
  }

  function pickProof(event) {
    const file = event.target.files?.[0] ?? null
    // Mismo archivo dos veces seguidas: sin limpiar, el input no avisa.
    event.target.value = ''
    if (!file) return
    setProofFile(file)
    proofFileRef.current = file
    setFieldErrors(({ proof: _omit, ...rest }) => rest)
    // En segundo plano mientras se cargan los datos. Si el archivo no sirve,
    // se avisa ya (y no al tocar "Habilitar" con la persona esperando).
    Promise.resolve()
      .then(() => onPrepareProof?.(file))
      .catch((error) => {
        if (proofFileRef.current !== file) return
        setFieldErrors((current) => ({
          ...current,
          proof: error?.message || t('admin.ticketOrders.doorSale.proofRequired'),
        }))
      })
  }

  // Enter (o "Siguiente" en el teclado del teléfono) pasa al campo que sigue
  // en vez de mandar el formulario a medio cargar.
  function focusNextOnEnter(nextRef) {
    return (event) => {
      if (event.key !== 'Enter' || event.nativeEvent?.isComposing) return
      event.preventDefault()
      nextRef.current?.focus()
    }
  }

  function completeEmail(domain) {
    const local = person.email.trim().split('@')[0]
    patchPerson('email', `${local}@${domain}`)
    emailRef.current?.focus()
  }

  // Con errores, el foco va al primero (en el teléfono suele quedar fuera de
  // la pantalla, arriba o abajo del botón).
  function focusFirstInvalid() {
    window.requestAnimationFrame(() => {
      formRef.current
        ?.querySelector(
          '[aria-invalid="true"] input, input[aria-invalid="true"], .door-sale__proof.is-invalid input',
        )
        ?.focus()
    })
  }

  function validate() {
    const errors = {}
    const attendees = [{ fullName: person.fullName, dni: person.dni, ticketTypeId }]
    const attendeeResult = validateTicketAttendees(
      attendees,
      t,
      activeTypes.map((type) => type.id),
      { ticketTypes: activeTypes },
    )
    // En el alta sin cargo el mail es opcional: si está, tiene que servir.
    const buyerResult =
      courtesy && !email ? { errors: {} } : validateTicketBuyer({ name: person.fullName, email }, t)
    if (attendeeResult.errors['attendee-0-fullName']) {
      errors.fullName = attendeeResult.errors['attendee-0-fullName']
    }
    if (attendeeResult.errors['attendee-0-dni'])
      errors.dni = attendeeResult.errors['attendee-0-dni']
    if (buyerResult.errors['buyer-email']) errors.email = buyerResult.errors['buyer-email']
    if (!ticketTypeId) errors.ticketType = t('admin.ticketOrders.doorSale.typeRequired')
    return errors
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (busy) return
    const errors = validate()
    setFieldErrors(errors)
    setFailure(null)
    if (Object.keys(errors).length > 0) {
      focusFirstInvalid()
      return
    }

    if (courtesy) {
      await grantCourtesy()
      return
    }

    const payload = {
      eventSlug,
      attendees: [{ fullName: person.fullName.trim(), dni: person.dni.trim(), ticketTypeId }],
      buyer: { name: person.fullName.trim(), email },
      manualPaymentChannel: channel,
    }
    setBusy(true)
    setStage(null)
    try {
      const result = await onSell(payload, channel === TRANSFER ? proofFile : null, {
        onStage: setStage,
      })
      if (!result || result.error) {
        const message = result?.error ?? ''
        if (result?.stage === 'validate' && channel === TRANSFER) {
          setFieldErrors({ proof: message })
          focusFirstInvalid()
        } else {
          setFailure({ message, canDiscard: Boolean(result?.canDiscard) })
        }
        return
      }
      setDraft(null)
      setSold({ ...result, email, typeName: soldTypeName(selectedType?.name) })
    } finally {
      setBusy(false)
      setStage(null)
    }
  }

  async function grantCourtesy() {
    setBusy(true)
    try {
      const result = await onCourtesy({
        eventSlug,
        ticketTypeId,
        guest: { fullName: person.fullName.trim(), dni: person.dni.trim(), email },
      })
      if (!result || result.error) {
        setFailure({ message: result?.error ?? '', canDiscard: false })
        return
      }
      setSold({ ...result, email, typeName: soldTypeName(selectedType?.name) })
    } finally {
      setBusy(false)
    }
  }

  async function discard({ resetForm = false } = {}) {
    if (discarding) return
    setDiscarding(true)
    try {
      const result = await onDiscard?.()
      if (result?.error) {
        setFailure({ message: result.error, canDiscard: true })
        return
      }
      setFailure(null)
      setDraft(null)
      if (resetForm) {
        setPerson(EMPTY_PERSON)
        setProofFile(null)
        setFieldErrors({})
        firstFieldRef.current?.focus()
      }
    } finally {
      setDiscarding(false)
    }
  }

  function sellAnother() {
    // Tipo y medio quedan: la fila suele repetirlos. La persona y su foto, no.
    setPerson(EMPTY_PERSON)
    setProofFile(null)
    setFieldErrors({})
    setFailure(null)
    setSold(null)
  }

  const working = busy || discarding || athleteBusy
  // El entrenador recibe dos QR (Espectador + ENTRENADOR): se muestran todos,
  // el principal primero.
  const soldTickets = [...(sold?.tickets ?? [])].sort(
    (a, b) => Number(Boolean(b?.isPrimaryCredential)) - Number(Boolean(a?.isPrimaryCredential)),
  )
  const soldTicket = soldTickets[0] ?? null
  const soldAmount = Number(sold?.order?.amount)
  const soldCurrency = sold?.order?.currency || currency

  const submitLabel = busy
    ? t(`admin.ticketOrders.doorSale.stage.${stage ?? 'approve'}`)
    : t('admin.ticketOrders.doorSale.submit')

  const footer =
    athleteMode && !sold ? (
      <Button type="button" variant="secondary" disabled={working} onClick={onClose}>
        {t('admin.ticketOrders.doorSale.success.close')}
      </Button>
    ) : sold ? (
      <>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('admin.ticketOrders.doorSale.success.close')}
        </Button>
        <Button type="button" onClick={sellAnother} autoFocus>
          <Plus size={16} aria-hidden />
          {t('admin.ticketOrders.doorSale.success.another')}
        </Button>
      </>
    ) : (
      <>
        {/* A la vista antes de cobrar: un mail mal tipeado deja a la persona sin
          la entrada en el teléfono. Fuera de la región viva: no se anuncia
          tecla por tecla. */}
        {email || person.fullName.trim() ? (
          <div className="door-sale__confirm">
            {person.fullName.trim() ? (
              <p className="door-sale__confirm-who">
                <strong>{person.fullName.trim()}</strong>
                {person.dni.trim() ? (
                  <span>
                    {t('admin.ticketOrders.doorSale.confirmDni', { dni: formatDni(person.dni) })}
                  </span>
                ) : null}
              </p>
            ) : null}
            {email ? (
              <p className="door-sale__send-to">
                {t('admin.ticketOrders.doorSale.sendTo', { email })}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="admin-sheet__summary door-sale__summary" aria-live="polite">
          <span>{t('admin.ticketOrders.doorSale.total')}</span>
          {courtesy || unitPrice != null ? (
            <strong>
              {courtesy
                ? t('admin.ticketOrders.doorSale.courtesy')
                : money(unitPrice, locale, currency)}
            </strong>
          ) : (
            <strong className="door-sale__summary-empty">
              {t('admin.ticketOrders.doorSale.totalPending')}
            </strong>
          )}
        </div>
        {/* En el teléfono se cierra con la X de la cabecera: el pie queda en una
          sola fila, total y cobro. */}
        <Button
          type="button"
          variant="secondary"
          className="door-sale__cancel"
          disabled={working}
          onClick={onClose}
        >
          {t('admin.ticketOrders.doorSale.cancel')}
        </Button>
        <Button
          type="submit"
          form={formId}
          className="door-sale__submit"
          disabled={working || visibleTypes.length === 0}
          aria-busy={busy || undefined}
        >
          {busy ? (
            <LoaderCircle size={16} aria-hidden className="is-spinning" />
          ) : (
            <Ticket size={16} aria-hidden />
          )}
          {submitLabel}
        </Button>
      </>
    )

  return (
    <AdminSheet
      className="door-sale"
      eyebrow={eventTitle || null}
      icon={Ticket}
      title={t('admin.ticketOrders.doorSale.title')}
      description={sold ? null : t('admin.ticketOrders.doorSale.lead')}
      busy={working}
      onClose={onClose}
      initialFocusRef={sold || draft || athleteMode ? null : firstFieldRef}
      footer={footer}
    >
      {sold ? (
        <div className="door-sale__done" ref={doneRef}>
          <ConfirmationSeal
            variant="payment"
            eyebrow={t('admin.ticketOrders.doorSale.success.eyebrow')}
            title={soldTicket?.attendeeName || person.fullName}
            detail={
              sold.order?.manualPaymentChannel === COURTESY
                ? t('admin.ticketOrders.doorSale.success.courtesyDetail', {
                    type: sold.typeName,
                  })
                : Number.isFinite(soldAmount)
                  ? t('admin.ticketOrders.doorSale.success.detail', {
                      type: soldTicket?.credentialLabel || sold.typeName,
                      amount: money(soldAmount, locale, soldCurrency),
                    })
                  : soldTicket?.credentialLabel || sold.typeName
            }
          />
          {soldTickets.length > 0 ? (
            <div className={`door-sale__passes${soldTickets.length > 1 ? ' is-bundle' : ''}`}>
              {soldTickets.map((ticket) => (
                <div className="door-sale__pass" key={ticket.id ?? ticket.ticketCode}>
                  {soldTickets.length > 1 && ticket.credentialLabel ? (
                    <p className="door-sale__pass-label">
                      {t('admin.ticketOrders.doorSale.success.credential', {
                        label: ticket.credentialLabel,
                      })}
                    </p>
                  ) : null}
                  <SoldTicketQr
                    size="md"
                    ticket={ticket}
                    eventSlug={eventSlug}
                    alt={t('admin.ticketOrders.doorSale.success.qrAlt', {
                      name: ticket.attendeeName ?? '',
                    })}
                  />
                  {ticket.gateCode ? (
                    <p className="door-sale__gate-code">
                      <span>{t('admin.ticketOrders.doorSale.success.gateCode')}</span>
                      <strong className="data-table__mono">{ticket.gateCode}</strong>
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          <p className="door-sale__done-note">
            {sold.email
              ? t('admin.ticketOrders.doorSale.success.sentTo', { email: sold.email })
              : t('admin.ticketOrders.doorSale.success.noEmail')}{' '}
            {t('admin.ticketOrders.doorSale.success.entryHint')}
          </p>
        </div>
      ) : (
        <>
          {showAudience ? (
            <AdminSheetSection step={1} title={t('admin.ticketOrders.doorSale.audience.title')}>
              <fieldset className="admin-sheet__choices door-sale__channels door-sale__audience">
                <legend className="door-sale__sr-only">
                  {t('admin.ticketOrders.doorSale.audience.title')}
                </legend>
                {audiences.map((value) => {
                  const selected = currentAudience === value
                  return (
                    <label
                      key={value}
                      className={`admin-sheet__choice${selected ? ' is-selected' : ''}`}
                    >
                      <input
                        type="radio"
                        name={`${formId}-audience`}
                        value={value}
                        checked={selected}
                        disabled={working}
                        onChange={() => chooseAudience(value)}
                      />
                      <span className="admin-sheet__choice-title">
                        {t(`admin.ticketOrders.doorSale.audience.${value}`)}
                      </span>
                      <span className="admin-sheet__choice-hint">
                        {t(`admin.ticketOrders.doorSale.audience.${value}Hint`)}
                      </span>
                    </label>
                  )
                })}
              </fieldset>
            </AdminSheetSection>
          ) : null}
          {athleteMode ? (
            <AdminSheetSection
              step={1 + stepOffset}
              title={t('admin.ticketOrders.doorSale.athlete.title')}
              hint={t('admin.ticketOrders.doorSale.athlete.lead')}
            >
              <DoorAthleteLookup
                eventSlug={eventSlug}
                inputRef={athleteSearchRef}
                onBusyChange={setAthleteBusy}
                {...(findAthletes ? { search: findAthletes } : {})}
                {...(enableAthlete ? { enable: enableAthlete } : {})}
              />
            </AdminSheetSection>
          ) : (
            <form
              ref={formRef}
              id={formId}
              className="door-sale__form"
              noValidate
              onSubmit={handleSubmit}
            >
              {draft ? (
                <div className="door-sale__draft" role="status">
                  <RotateCcw size={16} aria-hidden />
                  <div>
                    <strong>{t('admin.ticketOrders.doorSale.draft.title')}</strong>
                    <p>
                      {t('admin.ticketOrders.doorSale.draft.lead', {
                        name: draft.payload?.attendees?.[0]?.fullName ?? '',
                      })}
                    </p>
                    <button
                      type="button"
                      className="door-sale__link"
                      disabled={working}
                      onClick={() => discard({ resetForm: true })}
                    >
                      {discarding
                        ? t('admin.ticketOrders.doorSale.discarding')
                        : t('admin.ticketOrders.doorSale.draft.discard')}
                    </button>
                  </div>
                </div>
              ) : null}

              <AdminSheetSection
                step={1 + stepOffset}
                title={t('admin.ticketOrders.doorSale.ticketType')}
              >
                {visibleTypes.length === 0 ? (
                  <p className="admin-sheet__error-text" role="alert">
                    {t('admin.ticketOrders.doorSale.noTypes')}
                  </p>
                ) : (
                  <fieldset
                    className="admin-sheet__choices door-sale__types"
                    aria-invalid={fieldErrors.ticketType ? 'true' : undefined}
                  >
                    <legend className="door-sale__sr-only">
                      {t('admin.ticketOrders.doorSale.ticketType')}
                    </legend>
                    {visibleTypes.map((type) => {
                      const { title, hint } = splitTypeName(type.name)
                      const { name: typeName, days } = readableTypeName(title)
                      // Todas con el mismo nombre ("Público general"): lo que
                      // las distingue son los días, que pasan a ser el título.
                      const daysAsTitle = sameTypeName && Boolean(days)
                      const price = manualUnitPrice(type)
                      const selected = type.id === ticketTypeId
                      return (
                        <label
                          key={type.id}
                          className={`admin-sheet__choice${selected ? ' is-selected' : ''}`}
                        >
                          <input
                            type="radio"
                            name={`${formId}-type`}
                            value={type.id}
                            checked={selected}
                            disabled={working}
                            aria-label={type.name}
                            onChange={() => {
                              setTicketTypeId(type.id)
                              setFieldErrors(({ ticketType: _omit, ...rest }) => rest)
                            }}
                          />
                          <span className="admin-sheet__choice-title">
                            {daysAsTitle ? days : typeName}
                          </span>
                          <span className="door-sale__type-detail">
                            {days && !daysAsTitle ? <span>{days}</span> : null}
                            {price != null && !courtesy ? (
                              <strong>{money(price, locale, currency)}</strong>
                            ) : null}
                          </span>
                          {/* La aclaración larga ("incluye el ingreso…") va para el
                              lector de pantalla: en la grilla repetía los días. */}
                          {hint ? <span className="door-sale__sr-only">{hint}</span> : null}
                        </label>
                      )
                    })}
                  </fieldset>
                )}
                {fieldErrors.ticketType ? (
                  <p className="admin-sheet__error-text" role="alert">
                    {fieldErrors.ticketType}
                  </p>
                ) : null}
              </AdminSheetSection>

              <AdminSheetSection
                step={2 + stepOffset}
                title={t('admin.ticketOrders.doorSale.person')}
              >
                <div className="admin-sheet__grid">
                  <PersonField
                    inputRef={firstFieldRef}
                    label={t('admin.ticketOrders.doorSale.dni')}
                    error={fieldErrors.dni}
                    enterKeyHint="next"
                    onKeyDown={focusNextOnEnter(nameRef)}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    disabled={working}
                    value={person.dni}
                    onChange={(event) =>
                      patchPerson('dni', event.target.value.replace(/\D/g, '').slice(0, 8))
                    }
                  />
                  <PersonField
                    inputRef={nameRef}
                    label={t('admin.ticketOrders.doorSale.fullName')}
                    error={fieldErrors.fullName}
                    enterKeyHint="next"
                    onKeyDown={focusNextOnEnter(emailRef)}
                    autoCapitalize="words"
                    disabled={working}
                    value={person.fullName}
                    onChange={(event) => patchPerson('fullName', event.target.value)}
                  />
                  {knownPerson ? (
                    <div className="door-sale__known" role="status">
                      <strong>
                        {t(`admin.ticketOrders.doorSale.known.${knownPerson.status}.title`, {
                          name: knownPerson.name || t('admin.ticketOrders.doorSale.known.someone'),
                        })}
                      </strong>
                      <span>
                        {t(`admin.ticketOrders.doorSale.known.${knownPerson.status}.hint`)}
                      </span>
                      {knownPerson.emailHint ? (
                        <span>
                          {t('admin.ticketOrders.doorSale.known.emailHint', {
                            email: knownPerson.emailHint,
                          })}
                        </span>
                      ) : null}
                      {knownPerson.status === 'athlete' && audiences.includes('athlete') ? (
                        <button
                          type="button"
                          className="door-sale__link"
                          disabled={working}
                          onClick={() => chooseAudience('athlete')}
                        >
                          {t('admin.ticketOrders.doorSale.known.athlete.action')}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  <PersonField
                    inputRef={emailRef}
                    label={t('admin.ticketOrders.doorSale.email')}
                    hint={
                      courtesy
                        ? t('admin.ticketOrders.doorSale.emailOptionalHint')
                        : t('admin.ticketOrders.doorSale.emailHint')
                    }
                    error={fieldErrors.email}
                    type="email"
                    inputMode="email"
                    enterKeyHint="done"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={working}
                    value={person.email}
                    onChange={(event) => patchPerson('email', event.target.value)}
                  />
                  {emailFix ? (
                    <button
                      type="button"
                      className="door-sale__email-fix"
                      disabled={working}
                      onClick={() => {
                        patchPerson('email', emailFix)
                        emailRef.current?.focus()
                      }}
                    >
                      {t('admin.ticketOrders.doorSale.emailFix', { email: emailFix })}
                    </button>
                  ) : null}
                  {emailDomainSuggestions(person.email).length > 0 ? (
                    <div
                      className="door-sale__domains"
                      role="group"
                      aria-label={t('admin.ticketOrders.doorSale.emailDomains')}
                    >
                      {emailDomainSuggestions(person.email).map((domain) => (
                        <button
                          key={domain}
                          type="button"
                          className="door-sale__domain"
                          disabled={working}
                          onClick={() => completeEmail(domain)}
                        >
                          @{domain}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </AdminSheetSection>

              <AdminSheetSection
                step={3 + stepOffset}
                title={t('admin.ticketOrders.doorSale.channel')}
              >
                <fieldset
                  className={`admin-sheet__choices door-sale__channels${channels.length > 2 ? ' door-sale__channels--three' : ''}`}
                >
                  <legend className="door-sale__sr-only">
                    {t('admin.ticketOrders.doorSale.channel')}
                  </legend>
                  {channels.map((value) => {
                    const key =
                      value === CASH ? 'cash' : value === COURTESY ? 'courtesy' : 'transfer'
                    const selected = channel === value
                    return (
                      <label
                        key={value}
                        className={`admin-sheet__choice${selected ? ' is-selected' : ''}`}
                      >
                        <input
                          type="radio"
                          name={`${formId}-channel`}
                          value={value}
                          checked={selected}
                          disabled={working}
                          onChange={() => {
                            setChannel(value)
                            setFieldErrors(({ proof: _omit, ...rest }) => rest)
                          }}
                        />
                        <span className="admin-sheet__choice-title">
                          {t(`admin.ticketOrders.doorSale.${key}`)}
                        </span>
                        <span className="admin-sheet__choice-hint">
                          {t(`admin.ticketOrders.doorSale.${key}Hint`)}
                        </span>
                      </label>
                    )
                  })}
                </fieldset>

                {channel === TRANSFER ? (
                  <div
                    className={`door-sale__proof${fieldErrors.proof ? ' is-invalid' : ''}`}
                    role="group"
                    aria-label={t('admin.ticketOrders.doorSale.proof')}
                    aria-describedby={fieldErrors.proof ? proofErrorId : proofHintId}
                  >
                    <p className="door-sale__proof-title" aria-hidden="true">
                      {t('admin.ticketOrders.doorSale.proofTitle')}
                      <span>{t('admin.ticketOrders.doorSale.proofOptional')}</span>
                    </p>
                    {proofFile ? (
                      <div className="door-sale__proof-chosen">
                        <ProofPreview
                          file={proofFile}
                          alt={t('admin.ticketOrders.doorSale.proofAlt')}
                        />
                        <button
                          type="button"
                          className="door-sale__link"
                          disabled={working}
                          onClick={() => setProofFile(null)}
                        >
                          <X size={14} aria-hidden />
                          {t('admin.ticketOrders.doorSale.removeProof')}
                        </button>
                      </div>
                    ) : proofAlreadyUploaded ? (
                      <p className="admin-sheet__help" id={proofHintId}>
                        {t('admin.ticketOrders.doorSale.proofKept')}
                      </p>
                    ) : (
                      <>
                        <p className="admin-sheet__help" id={proofHintId}>
                          {t('admin.ticketOrders.doorSale.proofHint')}
                        </p>
                        <div className="door-sale__proof-actions">
                          <label className="door-sale__proof-pick door-sale__proof-pick--camera">
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              disabled={working}
                              onChange={pickProof}
                            />
                            <Camera size={20} aria-hidden />
                            {t('admin.ticketOrders.doorSale.takePhoto')}
                          </label>
                          <label className="door-sale__proof-pick">
                            <input
                              type="file"
                              accept={PROOF_ACCEPT}
                              disabled={working}
                              onChange={pickProof}
                            />
                            <Paperclip size={18} aria-hidden />
                            {t('admin.ticketOrders.doorSale.chooseFile')}
                          </label>
                        </div>
                      </>
                    )}
                    {fieldErrors.proof ? (
                      <p className="admin-sheet__error-text" id={proofErrorId} role="alert">
                        {fieldErrors.proof}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </AdminSheetSection>

              {failure ? (
                <div className="admin-sheet__alert door-sale__error" role="alert">
                  <p>{failure.message}</p>
                  {failure.canDiscard ? (
                    <button
                      type="button"
                      className="door-sale__link door-sale__link--danger"
                      disabled={working}
                      onClick={() => discard()}
                    >
                      {discarding
                        ? t('admin.ticketOrders.doorSale.discarding')
                        : t('admin.ticketOrders.doorSale.discard')}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </form>
          )}
        </>
      )}
    </AdminSheet>
  )
}
