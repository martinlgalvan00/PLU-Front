import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ChevronRight, HelpCircle, Plus, Tag, Trash2 } from 'lucide-react'
import Button from '../ui/Button.jsx'
import DateTimeLocalInput from '../ui/DateTimeLocalInput.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { money } from '../../lib/format.js'
import {
  defaultTicketCredential,
  isDefaultSpectatorCredentials,
} from '../../lib/ticketCredentials.js'
import {
  TICKET_TEMPLATE_AUDIENCE,
  TICKET_TEMPLATE_SCOPE,
  availableTicketTemplates,
  buildTicketTypeFromTemplate,
  emptyTicketType,
} from '../../lib/ticketTypeTemplates.js'
import { openEventChannelsFor } from '../../lib/eventPaymentChannels.js'
import { resolveTicketTypeChannels } from '../../lib/ticketTypePaymentChannels.js'
import { optionalTicketChannelPrice, paidAddonsMissingWise } from '../../lib/ticketTypePrices.js'
import {
  MAX_TICKET_ACCESS_DURATION_MINUTES,
  TICKET_ACCESS_POLICY_MODE,
  TICKET_ACCESS_POLICY_MODES,
  TICKET_ACCESS_USAGE_MODE,
  TICKET_ACCESS_USAGE_MODES,
  isTicketDurationValidityMode,
  summarizeTicketQrValidity,
  ticketTypeDaysUsagePatch,
  ticketValidityDurationParts,
} from '../../lib/ticketValidityPolicy.js'

const USUAL_TICKET_VALIDITY_MODES = Object.freeze([TICKET_ACCESS_POLICY_MODE.EVENT_DAYS])
const OTHER_TICKET_VALIDITY_MODES = Object.freeze(
  TICKET_ACCESS_POLICY_MODES.filter((mode) => mode !== TICKET_ACCESS_POLICY_MODE.EVENT_DAYS),
)
import AdminEventDaysEditor from './AdminEventDaysEditor.jsx'
import AdminTicketCredentialsEditor from './AdminTicketCredentialsEditor.jsx'
import AdminTicketTypeChannels from './AdminTicketTypeChannels.jsx'

const QR_DURATION_UNITS = [
  { value: 'minutes', multiplier: 1 },
  { value: 'hours', multiplier: 60 },
  { value: 'days', multiplier: 24 * 60 },
]

function preferredDurationUnit(minutes) {
  return ticketValidityDurationParts(minutes)?.unit ?? 'hours'
}

function formatValidityDuration(t, minutes) {
  const parts = ticketValidityDurationParts(minutes)
  if (!parts) return ''
  return t(`admin.eventEditor.supabase.ticketTypeValidityDurationValue.${parts.unit}`, {
    count: parts.value,
  })
}

function ticketTypeValidityRowCopy(t, summary) {
  switch (summary.kind) {
    case 'event_days':
      return t('admin.eventEditor.supabase.ticketTypeRowValidityDays', {
        days: summary.labels.join(' · '),
      })
    case 'fixed_window':
      return t('admin.eventEditor.supabase.ticketTypeRowValidityFixed')
    case 'from_payment':
      return t('admin.eventEditor.supabase.ticketTypeRowValidityFromPayment', {
        duration: formatValidityDuration(t, summary.durationMinutes),
      })
    case 'from_first_scan':
      return t('admin.eventEditor.supabase.ticketTypeRowValidityFromFirstScan', {
        duration: formatValidityDuration(t, summary.durationMinutes),
      })
    case 'first_entry_day':
      return t('admin.eventEditor.supabase.ticketTypeRowValidityFirstEntryDay', {
        days: summary.labels.join(' · '),
      })
    default:
      return t('admin.eventEditor.supabase.ticketTypeRowValidityMissing')
  }
}

function ticketTypeValidityPreviewCopy(t, summary) {
  if (summary.kind === 'event_days') {
    const days = summary.labels.join(' · ')
    if (summary.dayCount === 1) {
      return {
        title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewOneDayTitle', { days }),
        detail: t('admin.eventEditor.supabase.ticketTypeValidityPreviewOneDayDetail'),
      }
    }
    if (summary.coversAllDays) {
      return {
        title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewAllDaysTitle'),
        detail: t('admin.eventEditor.supabase.ticketTypeValidityPreviewAllDaysDetail', { days }),
      }
    }
    return {
      title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewManyDaysTitle', { days }),
      detail: t('admin.eventEditor.supabase.ticketTypeValidityPreviewManyDaysDetail'),
    }
  }
  if (summary.kind === 'fixed_window') {
    return {
      title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFixedTitle'),
      detail: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFixedDetail', {
        from: summary.validFrom,
        until: summary.validUntil,
      }),
    }
  }
  if (summary.kind === 'from_payment') {
    return {
      title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFromPaymentTitle', {
        duration: formatValidityDuration(t, summary.durationMinutes),
      }),
      detail: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFromPaymentDetail'),
    }
  }
  if (summary.kind === 'from_first_scan') {
    return {
      title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFromFirstScanTitle', {
        duration: formatValidityDuration(t, summary.durationMinutes),
      }),
      detail: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFromFirstScanDetail'),
    }
  }
  if (summary.kind === 'first_entry_day') {
    return {
      title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFirstEntryDayTitle', {
        days: summary.labels.join(' · '),
      }),
      detail: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFirstEntryDayDetail'),
    }
  }
  if (summary.mode === TICKET_ACCESS_POLICY_MODE.FIXED_WINDOW) {
    return {
      title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFixedTitle'),
      detail: t('admin.eventEditor.supabase.ticketTypeValidityPreviewFixedMissing'),
    }
  }
  if (isTicketDurationValidityMode(summary.mode)) {
    return {
      title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewMissingTitle'),
      detail: t(
        summary.mode === TICKET_ACCESS_POLICY_MODE.FROM_FIRST_SCAN
          ? 'admin.eventEditor.supabase.ticketTypeValidityDurationHintFromScan'
          : 'admin.eventEditor.supabase.ticketTypeValidityDurationHint',
      ),
    }
  }
  return {
    title: t('admin.eventEditor.supabase.ticketTypeValidityPreviewMissingTitle'),
    detail: t('admin.eventEditor.supabase.ticketTypeValidityPreviewMissingDetail'),
  }
}

function ticketTypeValidityUsageCopy(t, summary) {
  if (summary.kind !== 'event_days') return null
  if (summary.usage === TICKET_ACCESS_USAGE_MODE.ONCE_PER_EVENT_DAY) {
    return t('admin.eventEditor.supabase.ticketTypeValidityPreviewUsageOncePerDay')
  }
  if (summary.dayCount > 1) {
    return t('admin.eventEditor.supabase.ticketTypeValidityPreviewUsageOnceTotal')
  }
  return null
}

function ticketTypeValidityNoteKey(mode) {
  if (mode === TICKET_ACCESS_POLICY_MODE.EVENT_DAYS) {
    return 'admin.eventEditor.supabase.ticketTypeValidityNoteDays'
  }
  if (mode === TICKET_ACCESS_POLICY_MODE.FIXED_WINDOW) {
    return 'admin.eventEditor.supabase.ticketTypeValidityNoteFixed'
  }
  if (mode === TICKET_ACCESS_POLICY_MODE.FROM_FIRST_SCAN) {
    return 'admin.eventEditor.supabase.ticketTypeValidityNoteFromFirstScan'
  }
  if (mode === TICKET_ACCESS_POLICY_MODE.FIRST_ENTRY_DAY) {
    return 'admin.eventEditor.supabase.ticketTypeValidityNoteFirstEntryDay'
  }
  return 'admin.eventEditor.supabase.ticketTypeValidityNoteFromPayment'
}

function ticketTypeValidityDurationHintKey(mode) {
  return mode === TICKET_ACCESS_POLICY_MODE.FROM_FIRST_SCAN
    ? 'admin.eventEditor.supabase.ticketTypeValidityDurationHintFromScan'
    : 'admin.eventEditor.supabase.ticketTypeValidityDurationHint'
}

function nextTicketValidityPatch(validityMode, current) {
  if (validityMode === TICKET_ACCESS_POLICY_MODE.EVENT_DAYS) {
    return {
      validityMode,
      validityDurationMinutes: null,
      validFrom: '',
      validUntil: '',
    }
  }
  if (validityMode === TICKET_ACCESS_POLICY_MODE.FIRST_ENTRY_DAY) {
    return {
      validityMode,
      validityDurationMinutes: null,
      validFrom: '',
      validUntil: '',
      accessUsageMode: TICKET_ACCESS_USAGE_MODE.ONCE_TOTAL,
    }
  }
  if (validityMode === TICKET_ACCESS_POLICY_MODE.FIXED_WINDOW) {
    return {
      validityMode,
      validityDurationMinutes: null,
      accessUsageMode: TICKET_ACCESS_USAGE_MODE.ONCE_TOTAL,
    }
  }
  return {
    validityMode,
    validityDurationMinutes: current.validityDurationMinutes ?? 12 * 60,
    validFrom: '',
    validUntil: '',
    accessUsageMode: TICKET_ACCESS_USAGE_MODE.ONCE_TOTAL,
  }
}

function TicketValidityModeOption({
  validityMode,
  selected,
  canEdit,
  name,
  onSelect,
  t,
}) {
  return (
    <label
      className={`admin-ticket-types__policy-option${selected ? ' is-active' : ''}`}
    >
      <input
        checked={selected}
        disabled={!canEdit}
        name={name}
        type="radio"
        value={validityMode}
        onChange={() => onSelect(validityMode)}
      />
      <span>
        <strong>
          {t(`admin.eventEditor.supabase.ticketTypeValidityMode.${validityMode}`)}
        </strong>
        {selected ? (
          <small>
            {t(`admin.eventEditor.supabase.ticketTypeValidityModeHint.${validityMode}`)}
          </small>
        ) : null}
      </span>
    </label>
  )
}

function credentialFoldHint(t, credentials) {
  if (isDefaultSpectatorCredentials(credentials)) {
    return t('admin.eventEditor.supabase.ticketTypeCredentialHintSpectator')
  }
  const names = (Array.isArray(credentials) ? credentials : [])
    .map((credential) => String(credential?.label ?? '').trim())
    .filter(Boolean)
  if (names.length === 0) {
    return t('admin.eventEditor.supabase.ticketTypeCredentialHintMissing')
  }
  return t('admin.eventEditor.supabase.ticketTypeCredentialHintCustom', {
    names: names.join(' · '),
  })
}

/** Índice del primer tipo con un error de validación, o -1. */
function firstTicketTypeWithError(errors) {
  let found = -1
  for (const key of Object.keys(errors ?? {})) {
    const match = /^ticketTypes\.(\d+)\./.exec(key)
    if (!match) continue
    const index = Number(match[1])
    if (found === -1 || index < found) found = index
  }
  return found
}

function templateChipLabel(t, template) {
  if (template.scope === TICKET_TEMPLATE_SCOPE.CHOICE) {
    return t('admin.eventEditor.supabase.ticketTemplateChipChoice')
  }
  if (template.scope === TICKET_TEMPLATE_SCOPE.DAY) {
    return t('admin.eventEditor.supabase.ticketTemplateChipDay', { day: template.dayLabel })
  }
  return template.dayCount > 1
    ? t('admin.eventEditor.supabase.ticketTemplateChipAll', { count: template.dayCount })
    : t('admin.eventEditor.supabase.ticketTemplateChipAllOne')
}

/** Nombre y descripción que se precargan: la persona los ajusta, no los inventa. */
function templateCopy(t, template) {
  const audience = t(
    template.audience === TICKET_TEMPLATE_AUDIENCE.COACH
      ? 'admin.eventEditor.supabase.ticketTemplateAudienceCoach'
      : 'admin.eventEditor.supabase.ticketTemplateAudienceGeneral',
  )
  const key = 'admin.eventEditor.supabase.ticketTemplate'
  let name
  let description
  if (template.scope === TICKET_TEMPLATE_SCOPE.CHOICE) {
    name = t(`${key}NameChoice`, { audience })
    description = t(`${key}DescChoice`)
  } else if (template.scope === TICKET_TEMPLATE_SCOPE.DAY) {
    name = t(`${key}NameDay`, { audience, day: template.dayLabel })
    description = t(`${key}DescDay`, { day: template.dayLabel })
  } else if (template.dayCount > 1) {
    name = t(`${key}NameAll`, { audience, count: template.dayCount })
    description = t(`${key}DescAll`, { count: template.dayCount })
  } else {
    name = t(`${key}NameAllOne`, { audience })
    description = t(`${key}DescAllOne`)
  }
  if (template.audience === TICKET_TEMPLATE_AUDIENCE.COACH) {
    description = `${description} ${t(`${key}DescCoach`)}`
  }
  return { name, description }
}

/**
 * Atajos para no armar cada tipo desde cero: público y entrenador, un día a
 * elección, todos los días o uno solo. Precargan días, acceso y credenciales;
 * queda el precio. "En blanco" conserva el camino de siempre.
 */
function TicketTemplatePicker({ onBlank, onPick, templates, t }) {
  const groups = [
    [TICKET_TEMPLATE_AUDIENCE.GENERAL, 'admin.eventEditor.supabase.ticketTemplateGroupGeneral'],
    [TICKET_TEMPLATE_AUDIENCE.COACH, 'admin.eventEditor.supabase.ticketTemplateGroupCoach'],
  ]
  return (
    <div
      className="admin-ticket-types__templates"
      role="group"
      aria-label={t('admin.eventEditor.supabase.ticketTemplatesTitle')}
    >
      <p className="admin-ticket-types__templates-head">
        <strong>{t('admin.eventEditor.supabase.ticketTemplatesTitle')}</strong>
        <small>{t('admin.eventEditor.supabase.ticketTemplatesHint')}</small>
      </p>
      {groups.map(([audience, labelKey]) => {
        const items = templates.filter((template) => template.audience === audience)
        if (items.length === 0) return null
        return (
          <div key={audience} className="admin-ticket-types__templates-group">
            <span className="admin-ticket-types__templates-label">{t(labelKey)}</span>
            <div className="admin-ticket-types__templates-chips">
              {items.map((template) => (
                <button
                  key={`${template.scope}-${template.dayIndex ?? 'x'}`}
                  type="button"
                  className="admin-ticket-types__template-chip"
                  onClick={() => onPick(template)}
                >
                  {templateChipLabel(t, template)}
                </button>
              ))}
            </div>
          </div>
        )
      })}
      <button
        type="button"
        className="admin-ticket-types__template-chip admin-ticket-types__template-chip--blank"
        onClick={onBlank}
      >
        {t('admin.eventEditor.supabase.ticketTemplateBlank')}
      </button>
    </div>
  )
}

function TicketTypeFold({ hint, open, title, children }) {
  return (
    <details className="admin-ticket-types__fold" open={open}>
      <summary>
        <ChevronRight
          aria-hidden
          className="admin-ticket-types__fold-chevron"
          size={14}
          strokeWidth={2}
        />
        <span className="admin-ticket-types__fold-copy">
          <span className="admin-ticket-types__fold-title">{title}</span>
          {hint ? <small>{hint}</small> : null}
        </span>
      </summary>
      <div className="admin-ticket-types__fold-body">{children}</div>
    </details>
  )
}

function TicketTypeRowPrices({ locale, t, type }) {
  const manual = optionalTicketChannelPrice(type.manualPrice)
  const wise = optionalTicketChannelPrice(type.wisePrice)
  return (
    <span className="admin-ticket-types__row-price">
      <strong>{money(type.price, locale)}</strong>
      <small>
        {t('admin.eventEditor.supabase.ticketTypeRowManual', {
          amount:
            manual != null
              ? money(manual, locale)
              : t('admin.eventEditor.supabase.ticketTypeRowManualSame'),
        })}
      </small>
      <small>
        {t('admin.eventEditor.supabase.ticketTypeRowWise', {
          amount:
            wise != null
              ? money(wise, locale, 'USD')
              : t('admin.eventEditor.supabase.ticketTypeRowWiseCalculated'),
        })}
      </small>
    </span>
  )
}

/**
 * Tipos de entrada del evento — PLU ARG
 *
 * Lista y detalle, no una pila de formularios. Cada tipo tiene nombre, precio
 * en pesos, precio en dólares, cupo, ventana propia, jornadas, beneficios,
 * credenciales y ahora medios de cobro: apilados todos abiertos, cuatro tipos
 * eran un scroll en el que no se podían comparar dos precios sin recordarlos.
 *
 * La lista responde de un vistazo "qué se vende y a cuánto"; el detalle edita
 * uno por vez. Como las pestañas del evento, la fila SELECCIONA: no se puede
 * cerrar el detalle dejando la pantalla sin nada editable, y un tipo con error
 * de validación se selecciona solo — si no, el Guardar fallaba señalando un
 * campo que no estaba en pantalla.
 *
 * Los días se cargan en Estructura; acá cada tipo elige a cuáles da acceso. En
 * el alta completa (sin consola) todavía se pueden editar los días in-place.
 */
export default function AdminTicketTypesEditor({
  addonsCatalog = [],
  allowEditDays = false,
  canEdit,
  errors = {},
  eventDays = [],
  eventPaymentChannelOverrides = null,
  lockedDayIndexes,
  onChangeEventDays,
  onChangeTicketTypes,
  onOpenStructure,
  ticketTypes = [],
}) {
  const { locale, t } = useI18n()
  const [selected, setSelected] = useState(0)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [durationUnit, setDurationUnit] = useState('hours')
  // Tras agregar, el foco va al precio (con plantilla) o al nombre (en blanco):
  // es lo único que falta completar.
  const pendingFocus = useRef(null)
  const templates = useMemo(() => availableTicketTemplates(eventDays), [eventDays])

  const errorIndex = firstTicketTypeWithError(errors)
  // Un tipo con error tiene que estar en pantalla: el foco al primer campo
  // inválido busca el input en el DOM, y si el detalle mostraba otro tipo el
  // Guardar fallaba sin decir dónde.
  useEffect(() => {
    if (errorIndex >= 0) setSelected(errorIndex)
  }, [errorIndex])

  const index = Math.min(selected, Math.max(ticketTypes.length - 1, 0))
  const current = ticketTypes[index] ?? null
  const currentAccessPolicyMode = current?.validityMode ?? TICKET_ACCESS_POLICY_MODE.EVENT_DAYS

  useEffect(() => {
    setDurationUnit(preferredDurationUnit(current?.validityDurationMinutes ?? 0))
  }, [current?.id, current?.validityDurationMinutes])

  const eventChannels = useMemo(
    () => openEventChannelsFor(eventPaymentChannelOverrides, 'ticket'),
    [eventPaymentChannelOverrides],
  )

  const typeHasError = useMemo(() => {
    const flags = new Set()
    for (const key of Object.keys(errors ?? {})) {
      const match = /^ticketTypes\.(\d+)\./.exec(key)
      if (match) flags.add(Number(match[1]))
    }
    return flags
  }, [errors])

  function addTicketType(template = null) {
    const position = ticketTypes.length
    const fromTemplate = template
      ? buildTicketTypeFromTemplate(template, {
          eventDays,
          index: position,
          copy: templateCopy(t, template),
        })
      : null
    onChangeTicketTypes([...ticketTypes, fromTemplate ?? emptyTicketType(position)])
    setSelected(position)
    setPickerOpen(false)
    pendingFocus.current = { position, field: fromTemplate ? 'price' : 'name' }
  }

  /** Con plantillas disponibles "Agregar" abre el selector; sin días, agrega en blanco. */
  function handleAddClick() {
    if (templates.length === 0) addTicketType()
    else setPickerOpen((open) => !open)
  }

  useEffect(() => {
    const pending = pendingFocus.current
    if (!pending || ticketTypes.length <= pending.position) return
    pendingFocus.current = null
    document
      .querySelector(`[data-field="ticketTypes.${pending.position}.${pending.field}"]`)
      ?.focus()
  }, [ticketTypes.length, selected])

  function removeTicketType(target) {
    onChangeTicketTypes(ticketTypes.filter((_, i) => i !== target))
    setSelected((value) => (target < value ? value - 1 : Math.min(value, ticketTypes.length - 2)))
  }

  function patchTicketType(target, patch) {
    onChangeTicketTypes(ticketTypes.map((type, i) => (i === target ? { ...type, ...patch } : type)))
  }

  function toggleTicketTypeDay(target, dayIndex) {
    const type = ticketTypes[target] ?? {}
    const currentDays = type.dayIndexes ?? []
    const next = currentDays.includes(dayIndex)
      ? currentDays.filter((value) => value !== dayIndex)
      : [...currentDays, dayIndex]
    patchTicketType(target, ticketTypeDaysUsagePatch(type, next))
  }

  function toggleTicketTypeAddon(target, addonId) {
    const currentAddons = ticketTypes[target]?.includedAddonIds ?? []
    const next = currentAddons.includes(addonId)
      ? currentAddons.filter((value) => value !== addonId)
      : [...currentAddons, addonId]
    patchTicketType(target, { includedAddonIds: next })
  }

  /** Resumen de medios para la fila: hereda, la lista corta, o ninguno. */
  function channelSummary(type) {
    if (!type?.paymentChannels) {
      return {
        label: t('admin.eventEditor.supabase.ticketTypeChannelsAll'),
        tone: 'inherit',
      }
    }
    const open = resolveTicketTypeChannels({
      eventOverrides: eventPaymentChannelOverrides,
      typeChannels: type.paymentChannels,
    })
    if (open.length === 0) {
      return { label: t('admin.eventEditor.supabase.ticketTypeChannelsNone'), tone: 'error' }
    }
    if (open.length === eventChannels.length) {
      return { label: t('admin.eventEditor.supabase.ticketTypeChannelsAll'), tone: 'inherit' }
    }
    return {
      label: open
        .map((channel) => t(`admin.eventEditor.paymentChannelShort.${channel}`))
        .join(' · '),
      tone: 'custom',
    }
  }

  const errorFor = (key) => errors[`ticketTypes.${index}.${key}`] ?? ''
  const windowHasError = Boolean(errorFor('salesOpensAt') || errorFor('salesClosesAt'))
  const validityHasError = Boolean(
    errorFor('validFrom') ||
    errorFor('validUntil') ||
    errorFor('validityMode') ||
    errorFor('validityDurationMinutes') ||
    errorFor('accessUsageMode'),
  )
  const daysHasError = Boolean(errorFor('dayIndexes'))
  const addonsHasError = Boolean(errorFor('includedAddonIds'))
  const credentialsHasError = Object.keys(errors ?? {}).some((key) =>
    key.startsWith(`ticketTypes.${index}.credentials`),
  )
  const currentValidity = summarizeTicketQrValidity(current ?? {}, eventDays)
  const currentValidityPreview = ticketTypeValidityPreviewCopy(t, currentValidity)
  const currentValidityUsage = ticketTypeValidityUsageCopy(t, currentValidity)
  const addonsWithoutWise = useMemo(() => paidAddonsMissingWise(addonsCatalog), [addonsCatalog])
  const otherManual = optionalTicketChannelPrice(current?.manualPrice)
  const otherWise = optionalTicketChannelPrice(current?.wisePrice)
  const otherPricesHint = [
    t('admin.eventEditor.supabase.ticketTypeRowManual', {
      amount:
        otherManual != null
          ? money(otherManual, locale)
          : t('admin.eventEditor.supabase.ticketTypeRowManualSame'),
    }),
    t('admin.eventEditor.supabase.ticketTypeRowWise', {
      amount:
        otherWise != null
          ? money(otherWise, locale, 'USD')
          : t('admin.eventEditor.supabase.ticketTypeRowWiseCalculated'),
    }),
  ].join(' · ')

  return (
    <>
      {allowEditDays ? (
        <AdminEventDaysEditor
          canEdit={canEdit}
          errors={errors}
          eventDays={eventDays}
          lockedDayIndexes={lockedDayIndexes}
          onChangeEventDays={onChangeEventDays}
          onChangeTicketTypes={onChangeTicketTypes}
          ticketTypes={ticketTypes}
        />
      ) : null}

      <section className="admin-event-form__block admin-ticket-types">
        <header className="admin-event-form__block-head">
          <h3 className="admin-event-form__block-title">
            <Tag size={13} aria-hidden />
            {t('admin.eventEditor.supabase.ticketTypesTitle')}
            <span className="admin-event-form__help">
              <button
                type="button"
                className="admin-event-form__help-trigger"
                aria-label={t('admin.eventEditor.supabase.ticketTypesHint')}
              >
                <HelpCircle size={13} aria-hidden />
              </button>
              <span className="admin-event-form__help-tooltip" role="tooltip">
                {t('admin.eventEditor.supabase.ticketTypesHint')}
              </span>
            </span>
          </h3>
          {canEdit && ticketTypes.length > 0 ? (
            <Button
              className="btn--small btn--ghost admin-ticket-types__add"
              type="button"
              aria-expanded={templates.length > 0 ? pickerOpen : undefined}
              onClick={handleAddClick}
            >
              <Plus size={14} aria-hidden />
              {t('admin.eventEditor.supabase.ticketTypeAdd')}
            </Button>
          ) : null}
        </header>

        {!allowEditDays && eventDays.length === 0 ? (
          <div className="admin-ticket-types__need-days">
            <p className="admin-ticket-types__empty">
              {t('admin.eventEditor.supabase.ticketTypesNeedDays')}
            </p>
            {onOpenStructure ? (
              <Button className="btn--small btn--ghost" type="button" onClick={onOpenStructure}>
                {t('admin.eventEditor.supabase.ticketTypesNeedDaysCta')}
              </Button>
            ) : null}
          </div>
        ) : null}

        {canEdit && templates.length > 0 && (pickerOpen || ticketTypes.length === 0) ? (
          <TicketTemplatePicker
            templates={templates}
            t={t}
            onPick={addTicketType}
            onBlank={() => addTicketType()}
          />
        ) : null}

        {ticketTypes.length === 0 ? (
          <div className="admin-ticket-types__need-days">
            <p className="admin-ticket-types__empty">
              {t('admin.eventEditor.supabase.ticketTypesEmpty')}
            </p>
            {canEdit && templates.length === 0 ? (
              <Button className="btn--small btn--ghost" type="button" onClick={() => addTicketType()}>
                <Plus size={14} aria-hidden />
                {t('admin.eventEditor.supabase.ticketTypeAdd')}
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <div
              className="admin-ticket-types__table"
              role="tablist"
              aria-label={t('admin.eventEditor.supabase.ticketTypesTitle')}
            >
              <div className="admin-ticket-types__head" aria-hidden="true">
                <span>{t('admin.eventEditor.supabase.ticketTypeColumnName')}</span>
                <span>{t('admin.eventEditor.supabase.ticketTypeColumnPrice')}</span>
                <span>{t('admin.eventEditor.supabase.ticketTypeColumnQuota')}</span>
                <span>{t('admin.eventEditor.supabase.ticketTypeColumnChannels')}</span>
                <span>{t('admin.eventEditor.supabase.ticketTypeColumnState')}</span>
              </div>

              {ticketTypes.map((type, position) => {
                const summary = channelSummary(type)
                const isActive = type.active !== false
                return (
                  <button
                    key={position}
                    type="button"
                    role="tab"
                    id={`ticket-type-row-${position}`}
                    aria-selected={position === index}
                    aria-controls="ticket-type-detail"
                    className={`admin-ticket-types__row${position === index ? ' is-selected' : ''}${
                      typeHasError.has(position) ? ' has-error' : ''
                    }${isActive ? '' : ' is-paused'}`}
                    onClick={() => setSelected(position)}
                  >
                    <span className="admin-ticket-types__row-name">
                      <span className="admin-ticket-types__row-title">
                        {typeHasError.has(position) ? (
                          <AlertCircle
                            className="admin-ticket-types__row-alert"
                            size={13}
                            aria-hidden
                          />
                        ) : null}
                        {type.name || t('admin.eventEditor.supabase.ticketTypeUntitled')}
                      </span>
                      <small className="admin-ticket-types__row-validity">
                        {ticketTypeValidityRowCopy(t, summarizeTicketQrValidity(type, eventDays))}
                      </small>
                    </span>
                    <TicketTypeRowPrices locale={locale} t={t} type={type} />
                    <span className="admin-ticket-types__row-quota">
                      {type.quota == null || type.quota === ''
                        ? t('admin.eventEditor.supabase.ticketTypeQuotaUnlimited')
                        : type.quota}
                    </span>
                    <span
                      className="admin-ticket-types__row-channels"
                      data-tone={summary.tone}
                      title={summary.label}
                    >
                      {summary.label}
                    </span>
                    <span className={`admin-ticket-types__row-state${isActive ? ' is-on' : ''}`}>
                      {isActive
                        ? t('admin.eventEditor.supabase.ticketTypeStateActive')
                        : t('admin.eventEditor.supabase.ticketTypeStatePaused')}
                    </span>
                  </button>
                )
              })}
            </div>

            {current ? (
              <div
                className="admin-ticket-types__detail"
                id="ticket-type-detail"
                role="tabpanel"
                aria-labelledby={`ticket-type-row-${index}`}
              >
                <div className="admin-ticket-types__item-head">
                  <label className="admin-event-form__toggle admin-ticket-types__toggle">
                    <input
                      checked={current.active !== false}
                      className="admin-event-form__toggle-input"
                      disabled={!canEdit}
                      type="checkbox"
                      onChange={(event) => patchTicketType(index, { active: event.target.checked })}
                    />
                    <span className="admin-event-form__toggle-ui" aria-hidden />
                    <span className="admin-event-form__toggle-copy">
                      <strong>
                        {current.name || t('admin.eventEditor.supabase.ticketTypeUntitled')}
                      </strong>
                      <small>
                        {current.active !== false
                          ? t('admin.eventEditor.supabase.ticketTypeActiveHint')
                          : t('admin.eventEditor.supabase.ticketTypePausedHint')}
                      </small>
                    </span>
                  </label>
                  {canEdit ? (
                    <button
                      type="button"
                      className="admin-ticket-types__remove"
                      onClick={() => removeTicketType(index)}
                      aria-label={t('admin.eventEditor.supabase.ticketTypeRemove')}
                    >
                      <Trash2 size={14} aria-hidden />
                    </button>
                  ) : null}
                </div>

                <div className="admin-ticket-types__grid">
                  <label className="admin-event-form__field">
                    <span>{t('admin.eventEditor.supabase.ticketTypeName')}</span>
                    <input
                      disabled={!canEdit}
                      required
                      type="text"
                      value={current.name}
                      name={`ticketTypes.${index}.name`}
                      data-field={`ticketTypes.${index}.name`}
                      aria-invalid={Boolean(errorFor('name'))}
                      onChange={(event) => patchTicketType(index, { name: event.target.value })}
                      placeholder={t('admin.eventEditor.supabase.ticketTypeNamePlaceholder')}
                    />
                    {errorFor('name') ? (
                      <small className="admin-event-form__error" role="alert">
                        {errorFor('name')}
                      </small>
                    ) : null}
                  </label>
                  <label className="admin-event-form__field">
                    <span>{t('admin.eventEditor.supabase.ticketTypeQuota')}</span>
                    <input
                      disabled={!canEdit}
                      min={0}
                      type="number"
                      value={current.quota ?? ''}
                      name={`ticketTypes.${index}.quota`}
                      data-field={`ticketTypes.${index}.quota`}
                      aria-invalid={Boolean(errorFor('quota'))}
                      onChange={(event) =>
                        patchTicketType(index, {
                          quota: event.target.value === '' ? null : Number(event.target.value),
                        })
                      }
                    />
                    {errorFor('quota') ? (
                      <small className="admin-event-form__error" role="alert">
                        {errorFor('quota')}
                      </small>
                    ) : (
                      <small className="admin-event-form__field-hint">
                        {t('admin.eventEditor.supabase.ticketTypeQuotaHint')}
                      </small>
                    )}
                  </label>
                </div>

                <div className="admin-ticket-types__prices">
                  <span className="admin-ticket-types__days-label">
                    {t('admin.eventEditor.supabase.ticketTypePricesLabel')}
                  </span>
                  <div className="admin-ticket-types__prices-grid">
                    <label className="admin-event-form__field">
                      <span>{t('admin.eventEditor.supabase.ticketTypePrice')}</span>
                      <span className="admin-event-form__rate-card-input">
                        <input
                          disabled={!canEdit}
                          min={0}
                          required
                          step={1}
                          type="number"
                          value={current.price}
                          name={`ticketTypes.${index}.price`}
                          data-field={`ticketTypes.${index}.price`}
                          aria-invalid={Boolean(errorFor('price'))}
                          onChange={(event) =>
                            patchTicketType(index, { price: Number(event.target.value) || 0 })
                          }
                        />
                        <span aria-hidden>{t('admin.eventEditor.priceCurrency')}</span>
                      </span>
                      {errorFor('price') ? (
                        <small className="admin-event-form__error" role="alert">
                          {errorFor('price')}
                        </small>
                      ) : null}
                    </label>
                  </div>
                  <TicketTypeFold
                    key={`other-prices-${index}`}
                    open={Boolean(errorFor('manualPrice') || errorFor('wisePrice')) || undefined}
                    title={t('admin.eventEditor.supabase.ticketTypeOtherPrices')}
                    hint={otherPricesHint}
                  >
                    <div className="admin-ticket-types__prices-grid">
                      <label className="admin-event-form__field">
                        <span>{t('admin.eventEditor.supabase.ticketTypeManualPrice')}</span>
                        <span className="admin-event-form__rate-card-input">
                          <input
                            disabled={!canEdit}
                            min={1}
                            max={10000000}
                            step={1}
                            type="number"
                            value={current.manualPrice ?? ''}
                            name={`ticketTypes.${index}.manualPrice`}
                            data-field={`ticketTypes.${index}.manualPrice`}
                            aria-invalid={Boolean(errorFor('manualPrice'))}
                            onChange={(event) =>
                              patchTicketType(index, {
                                manualPrice:
                                  event.target.value === '' ? '' : Number(event.target.value),
                              })
                            }
                            placeholder={t(
                              'admin.eventEditor.supabase.ticketTypeManualPricePlaceholder',
                            )}
                          />
                          <span aria-hidden>{t('admin.eventEditor.priceCurrency')}</span>
                        </span>
                        {errorFor('manualPrice') ? (
                          <small className="admin-event-form__error" role="alert">
                            {errorFor('manualPrice')}
                          </small>
                        ) : (
                          <small className="admin-event-form__field-hint">
                            {t('admin.eventEditor.supabase.ticketTypeManualPriceHint')}
                          </small>
                        )}
                      </label>
                      <label className="admin-event-form__field">
                        <span>{t('admin.eventEditor.supabase.ticketTypeWisePrice')}</span>
                        <span className="admin-event-form__rate-card-input">
                          <input
                            disabled={!canEdit}
                            min={1}
                            max={100000}
                            step={1}
                            type="number"
                            value={current.wisePrice ?? ''}
                            name={`ticketTypes.${index}.wisePrice`}
                            data-field={`ticketTypes.${index}.wisePrice`}
                            aria-invalid={Boolean(errorFor('wisePrice'))}
                            onChange={(event) =>
                              patchTicketType(index, {
                                wisePrice:
                                  event.target.value === '' ? '' : Number(event.target.value),
                              })
                            }
                            placeholder={t(
                              'admin.eventEditor.supabase.ticketTypeWisePricePlaceholder',
                            )}
                          />
                          <span aria-hidden>USD</span>
                        </span>
                        {errorFor('wisePrice') ? (
                          <small className="admin-event-form__error" role="alert">
                            {errorFor('wisePrice')}
                          </small>
                        ) : (
                          <small className="admin-event-form__field-hint">
                            {t('admin.eventEditor.supabase.ticketTypeWisePriceHint')}
                          </small>
                        )}
                      </label>
                    </div>
                  </TicketTypeFold>
                  {addonsWithoutWise.length > 0 ? (
                    <p className="admin-ticket-types__wise-note" role="status">
                      {t('admin.eventEditor.supabase.ticketTypeWiseAddonsMissing')}
                    </p>
                  ) : null}
                </div>

                <AdminTicketTypeChannels
                  canEdit={canEdit}
                  error={errorFor('paymentChannels')}
                  eventOverrides={eventPaymentChannelOverrides}
                  fieldName={`ticketTypes.${index}.paymentChannels`}
                  value={current.paymentChannels ?? null}
                  onChange={(paymentChannels) => patchTicketType(index, { paymentChannels })}
                />

                <label className="admin-event-form__field admin-ticket-types__description">
                  <span>{t('admin.eventEditor.supabase.ticketTypeDescription')}</span>
                  <textarea
                    disabled={!canEdit}
                    maxLength={240}
                    rows={3}
                    value={current.description ?? ''}
                    name={`ticketTypes.${index}.description`}
                    data-field={`ticketTypes.${index}.description`}
                    aria-invalid={Boolean(errorFor('description'))}
                    onChange={(event) =>
                      patchTicketType(index, { description: event.target.value })
                    }
                    placeholder={t('admin.eventEditor.supabase.ticketTypeDescriptionPlaceholder')}
                  />
                  {errorFor('description') ? (
                    <small className="admin-event-form__error" role="alert">
                      {errorFor('description')}
                    </small>
                  ) : (
                    <small className="admin-event-form__field-hint">
                      {t('admin.eventEditor.supabase.ticketTypeDescriptionHint')}
                    </small>
                  )}
                </label>

                <TicketTypeFold
                  key={`window-${index}`}
                  open={windowHasError || undefined}
                  title={t('admin.eventEditor.supabase.ticketTypeFoldWindow')}
                  hint={
                    current.salesOpensAt || current.salesClosesAt
                      ? `${current.salesOpensAt || '—'} → ${current.salesClosesAt || '—'}`
                      : t('admin.eventEditor.supabase.ticketTypeWindowInherit')
                  }
                >
                  <div className="admin-ticket-types__window">
                    <div className="admin-ticket-types__window-grid">
                      <label className="admin-event-form__field">
                        <span>{t('admin.eventEditor.supabase.ticketTypeSalesOpensAt')}</span>
                        <DateTimeLocalInput
                          disabled={!canEdit}
                          name={`ticketTypes.${index}.salesOpensAt`}
                          data-field={`ticketTypes.${index}.salesOpensAt`}
                          value={current.salesOpensAt ?? ''}
                          aria-invalid={Boolean(errorFor('salesOpensAt'))}
                          onChange={(event) =>
                            patchTicketType(index, { salesOpensAt: event.target.value })
                          }
                        />
                        {errorFor('salesOpensAt') ? (
                          <small className="admin-event-form__error" role="alert">
                            {errorFor('salesOpensAt')}
                          </small>
                        ) : null}
                      </label>
                      <label className="admin-event-form__field">
                        <span>{t('admin.eventEditor.supabase.ticketTypeSalesClosesAt')}</span>
                        <DateTimeLocalInput
                          disabled={!canEdit}
                          name={`ticketTypes.${index}.salesClosesAt`}
                          data-field={`ticketTypes.${index}.salesClosesAt`}
                          value={current.salesClosesAt ?? ''}
                          aria-invalid={Boolean(errorFor('salesClosesAt'))}
                          onChange={(event) =>
                            patchTicketType(index, { salesClosesAt: event.target.value })
                          }
                        />
                        {errorFor('salesClosesAt') ? (
                          <small className="admin-event-form__error" role="alert">
                            {errorFor('salesClosesAt')}
                          </small>
                        ) : null}
                      </label>
                    </div>
                    <small className="admin-ticket-types__grid-note">
                      {t('admin.eventEditor.supabase.ticketTypeWindowHint')}
                    </small>
                  </div>
                </TicketTypeFold>

                <TicketTypeFold
                  key={`access-${index}`}
                  open={
                    daysHasError || validityHasError || currentValidity.dayCount === 0 || undefined
                  }
                  title={t('admin.eventEditor.supabase.ticketTypeFoldAccess')}
                  hint={ticketTypeValidityRowCopy(t, currentValidity)}
                >
                  <p className="admin-ticket-types__validity-preview">
                    <strong>{currentValidityPreview.title}</strong>
                    <small>{currentValidityPreview.detail}</small>
                    {currentValidityUsage ? <small>{currentValidityUsage}</small> : null}
                  </p>

                  {eventDays.length > 0 ? (
                    <div
                      className="admin-ticket-types__days"
                      data-field={`ticketTypes.${index}.dayIndexes`}
                      tabIndex={errorFor('dayIndexes') ? -1 : undefined}
                    >
                      <span className="admin-ticket-types__days-label">
                        {t('admin.eventEditor.supabase.ticketTypeDaysLabel')}
                      </span>
                      <div className="admin-ticket-types__days-list">
                        {eventDays.map((day) => (
                          <label key={day.dayIndex} className="admin-ticket-types__day-chip">
                            <input
                              checked={(current.dayIndexes ?? []).includes(day.dayIndex)}
                              disabled={!canEdit}
                              type="checkbox"
                              onChange={() => toggleTicketTypeDay(index, day.dayIndex)}
                            />
                            <span>{day.label || `#${day.dayIndex + 1}`}</span>
                          </label>
                        ))}
                      </div>
                      {errorFor('dayIndexes') ? (
                        <small className="admin-event-form__error" role="alert">
                          {errorFor('dayIndexes')}
                        </small>
                      ) : (
                        <small className="admin-event-form__field-hint">
                          {t('admin.eventEditor.supabase.ticketTypeDaysHint')}
                        </small>
                      )}
                    </div>
                  ) : null}

                  <div className="admin-ticket-types__qr-validity">
                    <fieldset className="admin-ticket-types__policy">
                      <legend>{t('admin.eventEditor.supabase.ticketTypeValidityModeUsual')}</legend>
                      {USUAL_TICKET_VALIDITY_MODES.map((validityMode) => (
                        <TicketValidityModeOption
                          key={validityMode}
                          validityMode={validityMode}
                          selected={currentAccessPolicyMode === validityMode}
                          canEdit={canEdit}
                          name={`ticketTypes.${index}.validityMode`}
                          t={t}
                          onSelect={(mode) =>
                            patchTicketType(index, nextTicketValidityPatch(mode, current))
                          }
                        />
                      ))}
                    </fieldset>
                    <fieldset className="admin-ticket-types__policy admin-ticket-types__policy--other">
                      <legend>{t('admin.eventEditor.supabase.ticketTypeValidityModeOther')}</legend>
                      {OTHER_TICKET_VALIDITY_MODES.map((validityMode) => (
                        <TicketValidityModeOption
                          key={validityMode}
                          validityMode={validityMode}
                          selected={currentAccessPolicyMode === validityMode}
                          canEdit={canEdit}
                          name={`ticketTypes.${index}.validityMode`}
                          t={t}
                          onSelect={(mode) =>
                            patchTicketType(index, nextTicketValidityPatch(mode, current))
                          }
                        />
                      ))}
                    </fieldset>

                    {currentAccessPolicyMode === TICKET_ACCESS_POLICY_MODE.EVENT_DAYS ? (
                      <fieldset className="admin-ticket-types__policy">
                        <legend>
                          {t('admin.eventEditor.supabase.ticketTypeAccessUsageLabel')}
                        </legend>
                        {TICKET_ACCESS_USAGE_MODES.map((usageMode) => {
                          const selected =
                            (current.accessUsageMode ?? TICKET_ACCESS_USAGE_MODE.ONCE_TOTAL) ===
                            usageMode
                          return (
                          <label
                            key={usageMode}
                            className={`admin-ticket-types__policy-option${
                              selected ? ' is-active' : ''
                            }`}
                          >
                            <input
                              checked={selected}
                              disabled={!canEdit}
                              name={`ticketTypes.${index}.accessUsageMode`}
                              type="radio"
                              value={usageMode}
                              onChange={() =>
                                patchTicketType(index, { accessUsageMode: usageMode })
                              }
                            />
                            <span>
                              <strong>
                                {t(`admin.eventEditor.supabase.ticketTypeAccessUsage.${usageMode}`)}
                              </strong>
                              {selected ? (
                                <small>
                                  {t(
                                    `admin.eventEditor.supabase.ticketTypeAccessUsageHint.${usageMode}`,
                                  )}
                                </small>
                              ) : null}
                            </span>
                          </label>
                          )
                        })}
                      </fieldset>
                    ) : null}

                    {currentAccessPolicyMode === TICKET_ACCESS_POLICY_MODE.FIXED_WINDOW ? (
                      <div className="admin-ticket-types__window-grid">
                        <label className="admin-event-form__field">
                          <span>{t('admin.eventEditor.supabase.ticketTypeQrValidFrom')}</span>
                          <DateTimeLocalInput
                            disabled={!canEdit}
                            name={`ticketTypes.${index}.validFrom`}
                            data-field={`ticketTypes.${index}.validFrom`}
                            value={current.validFrom ?? ''}
                            aria-invalid={Boolean(errorFor('validFrom'))}
                            onChange={(event) =>
                              patchTicketType(index, { validFrom: event.target.value })
                            }
                          />
                          {errorFor('validFrom') ? (
                            <small className="admin-event-form__error" role="alert">
                              {errorFor('validFrom')}
                            </small>
                          ) : null}
                        </label>
                        <label className="admin-event-form__field">
                          <span>{t('admin.eventEditor.supabase.ticketTypeQrValidUntil')}</span>
                          <DateTimeLocalInput
                            disabled={!canEdit}
                            name={`ticketTypes.${index}.validUntil`}
                            data-field={`ticketTypes.${index}.validUntil`}
                            value={current.validUntil ?? ''}
                            aria-invalid={Boolean(errorFor('validUntil'))}
                            onChange={(event) =>
                              patchTicketType(index, { validUntil: event.target.value })
                            }
                          />
                          {errorFor('validUntil') ? (
                            <small className="admin-event-form__error" role="alert">
                              {errorFor('validUntil')}
                            </small>
                          ) : null}
                        </label>
                      </div>
                    ) : null}

                    {isTicketDurationValidityMode(currentAccessPolicyMode) ? (
                      <div className="admin-ticket-types__window-grid">
                        <label className="admin-event-form__field">
                          <span>
                            {t('admin.eventEditor.supabase.ticketTypeValidityDurationLabel')}
                          </span>
                          <span className="admin-ticket-types__duration-control">
                            <input
                              disabled={!canEdit}
                              min={1}
                              max={Math.floor(
                                MAX_TICKET_ACCESS_DURATION_MINUTES /
                                  QR_DURATION_UNITS.find((unit) => unit.value === durationUnit)
                                    .multiplier,
                              )}
                              step={1}
                              type="number"
                              value={Math.max(
                                1,
                                Math.ceil(
                                  Number(current.validityDurationMinutes ?? 0) /
                                    QR_DURATION_UNITS.find((unit) => unit.value === durationUnit)
                                      .multiplier,
                                ),
                              )}
                              name={`ticketTypes.${index}.validityDurationMinutes`}
                              data-field={`ticketTypes.${index}.validityDurationMinutes`}
                              aria-invalid={Boolean(errorFor('validityDurationMinutes'))}
                              onChange={(event) => {
                                const multiplier = QR_DURATION_UNITS.find(
                                  (unit) => unit.value === durationUnit,
                                ).multiplier
                                patchTicketType(index, {
                                  validityDurationMinutes: Math.max(
                                    1,
                                    Number(event.target.value || 0) * multiplier,
                                  ),
                                })
                              }}
                            />
                            <select
                              disabled={!canEdit}
                              aria-label={t(
                                'admin.eventEditor.supabase.ticketTypeValidityDurationUnit',
                              )}
                              value={durationUnit}
                              onChange={(event) => setDurationUnit(event.target.value)}
                            >
                              {QR_DURATION_UNITS.map((unit) => (
                                <option key={unit.value} value={unit.value}>
                                  {t(
                                    `admin.eventEditor.supabase.ticketTypeValidityUnit.${unit.value}`,
                                  )}
                                </option>
                              ))}
                            </select>
                          </span>
                          {errorFor('validityDurationMinutes') ? (
                            <small className="admin-event-form__error" role="alert">
                              {errorFor('validityDurationMinutes')}
                            </small>
                          ) : (
                            <small className="admin-event-form__field-hint">
                              {t(ticketTypeValidityDurationHintKey(currentAccessPolicyMode))}
                            </small>
                          )}
                        </label>
                      </div>
                    ) : null}

                    <small className="admin-ticket-types__grid-note">
                      {t('admin.eventEditor.supabase.ticketTypeValidityFrozen')}
                      {validityHasError
                        ? null
                        : ` ${t(ticketTypeValidityNoteKey(currentAccessPolicyMode))}`}
                    </small>
                  </div>
                </TicketTypeFold>

                {addonsCatalog.length > 0 ? (
                  <TicketTypeFold
                    key={`packs-${index}`}
                    open={addonsHasError || undefined}
                    title={t('admin.eventEditor.supabase.ticketTypeFoldPacks')}
                    hint={
                      (current.includedAddonIds ?? []).length
                        ? t('admin.eventEditor.supabase.ticketTypePacksHintIncluded', {
                            count: (current.includedAddonIds ?? []).length,
                          })
                        : t('admin.eventEditor.supabase.ticketTypePacksHintNone')
                    }
                  >
                    <div
                      className="admin-ticket-types__addons"
                      data-field={`ticketTypes.${index}.includedAddonIds`}
                      tabIndex={errorFor('includedAddonIds') ? -1 : undefined}
                    >
                      <span className="admin-ticket-types__days-label">
                        {t('admin.eventEditor.supabase.ticketTypeAddonsLabel')}
                      </span>
                      <div className="admin-ticket-types__days-list">
                        {addonsCatalog.map((addon) => (
                          <label key={addon.id} className="admin-ticket-types__day-chip">
                            <input
                              checked={(current.includedAddonIds ?? []).includes(addon.id)}
                              disabled={!canEdit}
                              type="checkbox"
                              onChange={() => toggleTicketTypeAddon(index, addon.id)}
                            />
                            <span>{addon.label}</span>
                          </label>
                        ))}
                      </div>
                      {errorFor('includedAddonIds') ? (
                        <small className="admin-event-form__error" role="alert">
                          {errorFor('includedAddonIds')}
                        </small>
                      ) : null}
                    </div>
                  </TicketTypeFold>
                ) : null}

                <TicketTypeFold
                  key={`credentials-${index}`}
                  open={credentialsHasError || undefined}
                  title={t('admin.eventEditor.supabase.ticketTypeFoldCredentials')}
                  hint={credentialFoldHint(t, current.credentials)}
                >
                  <AdminTicketCredentialsEditor
                    key={`credentials-editor-${index}`}
                    canEdit={canEdit}
                    credentials={current.credentials ?? [defaultTicketCredential()]}
                    fieldPrefix={`ticketTypes.${index}`}
                    quota={current.quota}
                    onChange={(credentials) => patchTicketType(index, { credentials })}
                  />
                </TicketTypeFold>
              </div>
            ) : null}
          </>
        )}
      </section>
    </>
  )
}
