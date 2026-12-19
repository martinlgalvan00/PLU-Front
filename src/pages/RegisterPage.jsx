import '../styles/pages/design-phase2.css'
import '../styles/pages/auth.css'
import '../styles/pages/register.css'
import '../styles/pages/register-competition.css'
import '../styles/components/exclusive-offer.css'
import '../styles/components/code-band.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  User,
  Mail,
  Phone,
  Calendar,
  Lock,
  Hash,
  Globe,
  MapPin,
  Dumbbell,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  Tag,
  CalendarClock,
  CalendarDays,
} from 'lucide-react'
import FormSection from '../components/ui/FormSection.jsx'
import SelectableCardGroup from '../components/ui/SelectableCardGroup.jsx'
import LiftSetGlyph from '../components/ui/LiftSetGlyph.jsx'
import { MODALITY_LIFTS } from '../lib/modalityLifts.js'
import RegisterStageRail from '../components/checkout/RegisterStageRail.jsx'
import {
  AutocompleteField,
  DateField,
  Field,
  Select,
  ChoiceField,
} from '../components/ui/FormFields.jsx'
import StatusPill from '../components/ui/StatusPill.jsx'
import CashPaymentPlace from '../components/ui/CashPaymentPlace.jsx'
import Pill from '../components/ui/Pill.jsx'
import CardPreviewModal from '../components/ui/CardPreviewModal.jsx'
import GymNameConfirmationDialog from '../components/ui/GymNameConfirmationDialog.jsx'
import PromotionRevealModal from '../components/ui/PromotionRevealModal.jsx'
import CodeScanButton from '../components/ui/CodeScanButton.jsx'
import RegisterCompetitionConfirmation from '../components/ui/RegisterCompetitionConfirmation.jsx'
import RegisterMembershipConfirmation from '../components/ui/RegisterMembershipConfirmation.jsx'
import RegisterProfileWelcome from '../components/ui/RegisterProfileWelcome.jsx'
import MercadoPagoEmbeddedCheckout from '../components/ui/MercadoPagoEmbeddedCheckout.jsx'
import MotionContentSwap from '../motion/MotionContentSwap.tsx'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { suggestWeightClass, weightClassLabelsForSex } from '../../shared/pluWeightClasses.js'
import { getFormOptions } from '../lib/formOptions.js'
import { isNewGymName } from '../lib/gymNormalize.js'
import { formatShortDate, formatShortStamp, money, tidyPersonName } from '../lib/format.js'
import { describeDiscountPreviewError } from '../lib/discountPreviewError.js'
import { resolveEventPricing } from '../lib/eventPricing.js'
import { getStatusMeta, isRegistrationAdmitted, normalizeStatus } from '../lib/status.js'
import { hasCurrentMembership, isMembershipCurrent } from '../services/membershipService.js'
import { getEventComboAvailability } from '../services/comboOfferService.js'
import { documentPackGate, documentsBlockCheckout, isDocumentPackComplete } from '../lib/athleteDocuments.js'
import { ACCOUNT_MEMBERSHIP_TAB, revealAccountStep } from '../lib/navigation.js'
import DocumentPackSection from './profile/DocumentPackSection.jsx'
import { eventHasSubmissionLanding } from '../lib/eventLanding.js'
import { env } from '../config/env.js'
import { isPaidCheckoutOpen } from '../lib/registrationSchedule.js'
import { channelOpen } from '../lib/paymentChannels.js'
import {
  promotionRedemptionChannelPolicy,
  resolvePromotionChannelSwitch,
  resolvePromotionPaymentChannels,
} from '../../shared/promotionPaymentChannels.js'
import {
  resendAthleteVerification,
  cancelAthletePaymentOrder,
  checkAthleteAvailability,
  previewDiscountCode,
  verifyAthleteEmailCode,
  fetchGyms,
  searchCoachCandidates,
} from '../services/athleteApi.js'
import CoachField from '../components/ui/CoachField.jsx'
import {
  coachAnswerFromAthlete,
  coachAnswerPayload,
  isCoachAnswerComplete,
} from '../lib/athleteCoach.js'
import { shouldTrySecretOfferFallback } from '../services/secretOfferRedemptionService.js'
import {
  buildCompetitionCreatedOrder,
  findOpenPaymentForRegistration,
  findPendingEventRegistration,
} from '../services/competitionCheckoutService.js'
import {
  clearPendingPromotionCode,
  promotionBenefitPresentation,
  promotionDestination,
  promotionPaymentPresentation,
  promotionScarcityPresentation,
  readPendingPromotionCode,
  redeemPromotionCode,
  savePendingPromotionCode,
} from '../services/promotionCodeService.js'
import LaunchRegistrationTeaser from '../components/ui/LaunchRegistrationTeaser.jsx'
import FeatureComingSoon from '../components/ui/FeatureComingSoon.jsx'
import RegisterSettle, { RegisterCheckoutBar } from '../components/checkout/RegisterSettle.jsx'
import TransferPayModal from '../components/checkout/TransferPayModal.jsx'
import ManualPaymentConfirmation from '../components/checkout/ManualPaymentConfirmation.jsx'
import PaymentRecoveryPanel from '../components/checkout/PaymentRecoveryPanel.jsx'
import RegistrationAccessGateModal from '../components/checkout/RegistrationAccessGateModal.jsx'
import {
  paymentMethodToPromotionChannel,
  previewCheckoutPrice,
  toApiPaymentMethod,
  wisePriceLabel,
} from '../services/checkoutPricing.js'
import { paymentUpdateStatus } from '../services/paymentService.js'
import { getMissingCompetitionProfileFields } from '../services/competitionProfile.js'
import { fetchRegistrationAccessRequirements } from '../services/registrationAccessService.js'
import { buildRegisterPaymentMethods } from '../lib/registerPaymentMethods.js'
import {
  validateAthleteFields,
  validateAthleteForm,
  validateCompetitionFields,
  validateCompetitionForm,
  validateMembershipForm,
} from '../lib/validation.js'
import { ageOnDate } from '../../shared/ageDivision.js'
import { carryDeclaredTotalOnModeChange } from '../../shared/declaredMeetTotal.js'
import { normalizeEventOffering } from '../../shared/eventOffering.js'
import {
  REGISTRATION_MODALITIES,
  choicesFromDivisions,
  divisionsFromChoices,
  extraModalityCount,
  extraModalitySurcharge,
  normalizeModalities,
  priceRegistrationSelection,
  secondDivisionSurcharge,
  toggleModality,
} from '../../shared/registrationSelection.js'
import { useAgeDivisionOptions } from '../hooks/useAgeDivisionOptions.js'
import { maxInstallmentsFor } from '../../shared/eventModules.js'
import EmailFixHint from '../components/ui/EmailFixHint.jsx'

const PASSWORD_STRENGTH_LABEL_KEYS = [
  'pages.register.passwordStrengthWeak',
  'pages.register.passwordStrengthFair',
  'pages.register.passwordStrengthStrong',
  'pages.register.passwordStrengthExcellent',
]

function PasswordStrengthMeter({ password, t }) {
  const str = String(password ?? '')
  if (!str) return null

  let score = 0
  if (str.length >= 8) score += 1
  if (str.length >= 12) score += 1
  if (/[A-Z]/.test(str) || /[0-9]/.test(str)) score += 1
  if (/[^A-Za-z0-9]/.test(str)) score += 1

  const labelKey = PASSWORD_STRENGTH_LABEL_KEYS[Math.max(0, score - 1)]
  const label = labelKey ? t(labelKey) : ''
  const meetsRequirement = str.length >= 12

  return (
    <div className={`password-strength password-strength--score-${score}`} aria-live="polite">
      <div className="password-strength__bar">
        {[1, 2, 3, 4].map((step) => (
          <span
            key={step}
            className={`password-strength__segment${step <= score ? ' is-active' : ''}`}
          />
        ))}
      </div>
      <div className="password-strength__meta">
        <small className="password-strength__label">{label}</small>
        {meetsRequirement ? (
          <small className="password-strength__hint password-strength__hint--valid">
            <Check size={12} strokeWidth={2.5} aria-hidden />
            {t('pages.register.passwordStrengthMet')}
          </small>
        ) : (
          <small className="password-strength__hint">
            {t('pages.register.passwordStrengthRequirement')}
          </small>
        )}
      </div>
    </div>
  )
}

/**
 * El paquete que muestra `RegisterSettle` en la tarjeta de combo, armado desde
 * el preview de un código de combo (20260918100000): la modalidad retirada
 * ('offer'/'access') traía un `comboOffer` propio con precio por canal; la
 * actual es un precio fijo que el código nombra directo, sin ese objeto.
 *
 * El preview ya resuelve `fixedPrice` para el canal que se le pidió
 * (`paymentMethod`), así que se lo copia en las dos columnas: en el canal que
 * se acaba de cotizar, mostrar el mismo número en cualquiera de las dos no
 * cambia nada, y cambiar de canal vuelve a pedir el preview (ver el
 * `useEffect` de `[form.paymentMethod]`), que llama de nuevo a esta función
 * con el número ya actualizado.
 */
function comboOfferFromPreview(preview) {
  // `finalAmount` y no `fixedPrice`: es lo que de verdad se cobra
  // (`baseAmount - descuento`) y el único de los dos que la RPC garantiza en
  // cualquier modalidad — `fixedPrice` sólo viaja para 'fixed_price'/'offer'.
  const price = Number(preview?.finalAmount ?? preview?.fixedPrice) || 0
  return {
    price,
    manualPrice: price,
    currency: 'ARS',
    audience: 'code',
    accessCode: null,
    financed: preview?.financed === true,
    active: true,
  }
}

function RegisterLiveCredential({ form, t }) {
  const name =
    form.fullName && form.fullName.trim()
      ? form.fullName.trim()
      : t('pages.register.fullNamePlaceholder') || 'Tu nombre y apellido'
  // La credencial en vivo refleja el mismo criterio del formulario: DNI para
  // Argentina, ID o pasaporte para el resto.
  const docLabel = form.country && form.country !== 'Argentina' ? 'ID' : 'DNI'
  const doc =
    form.documentId && form.documentId.trim()
      ? `${docLabel} ${form.documentId.trim()}`
      : `${docLabel} —`
  const locationParts = [form.city, form.province, form.country]
    .map((value) => String(value ?? '').trim())
    .filter(Boolean)
  const locationFilled = locationParts.length > 0
  const location = locationFilled
    ? locationParts.join(', ')
    : t('pages.register.credentialLocationEmpty')
  const gymFilled = Boolean(form.gym && form.gym.trim())
  const gym = gymFilled ? form.gym.trim() : t('pages.register.credentialGymEmpty')

  return (
    <div className="register-live-credential" aria-hidden="true">
      <div className="register-live-credential__header">
        <span className="register-live-credential__brand">PLU ARGENTINA</span>
        <span className="register-live-credential__badge">NUEVA FICHA</span>
      </div>
      <div className="register-live-credential__body">
        <div className="register-live-credential__avatar">
          <User size={22} />
        </div>
        <div className="register-live-credential__info">
          <strong className="register-live-credential__name">{name}</strong>
          <span className="register-live-credential__doc">{doc}</span>
        </div>
      </div>
      <div className="register-live-credential__meta">
        <span
          className={`register-live-credential__gym${gymFilled ? '' : ' is-placeholder'}`}
          title={gymFilled ? gym : undefined}
        >
          {gym}
        </span>
        <span
          className={`register-live-credential__location${locationFilled ? '' : ' is-placeholder'}`}
          title={locationFilled ? location : undefined}
        >
          {location}
        </span>
      </div>
    </div>
  )
}

function getProfileSteps(t) {
  return [
    {
      id: 'personal',
      step: '01',
      label: t('pages.register.stepPersonal'),
      fields: ['fullName', 'country', 'documentId', 'birthDate', 'email', 'phone', 'password'],
    },
    {
      id: 'location',
      step: '02',
      label: t('pages.register.stepLocation'),
      fields: ['province', 'city', 'gym', 'sex'],
    },
  ]
}

function isFieldFilled(form, field) {
  const value = form[field]
  const str = String(value ?? '').trim()

  switch (field) {
    case 'phone':
      return str.replace(/\D/g, '').length >= 8
    case 'email':
      return str.includes('@') && str.length >= 5
    case 'fullName':
      return str.length >= 3
    case 'documentId': {
      // Mismo umbral que la validación real, que depende de la nacionalidad:
      // DNI de 7 u 8 dígitos para Argentina, ID/pasaporte de 5 a 20 caracteres
      // para el resto. Con el umbral fijo de DNI, un extranjero con pasaporte
      // nunca completaba el paso aunque su documento fuera válido.
      const isArgentina = form.country === 'Argentina' || !form.country
      const clean = str.replace(/[.\-\s]/g, '')
      return isArgentina ? /^\d{7,8}$/.test(clean) : clean.length >= 5 && clean.length <= 20
    }
    case 'birthDate':
      return /^\d{4}-\d{2}-\d{2}$/.test(str)
    case 'password':
      return str.length >= 12
    default:
      return str.length > 0
  }
}

function canSelectProfileStep(index, activeStepIndex, steps) {
  if (index <= activeStepIndex) return true
  if (index === 0) return true
  return steps.slice(0, index).every((step) => step.state === 'complete')
}

function getSegmentVisualState(stepProgress, index, activeStepIndex) {
  if (stepProgress.state === 'complete') return 'complete'
  if (index === activeStepIndex || stepProgress.state === 'active') return 'active'
  return 'pending'
}

function getProfileProgress(form, profileSteps) {
  const steps = profileSteps.map((step) => {
    const filled = step.fields.filter((field) => isFieldFilled(form, field)).length
    const total = step.fields.length
    const complete = filled === total
    const active = filled > 0 && !complete

    return {
      ...step,
      filled,
      total,
      state: complete ? 'complete' : active ? 'active' : 'pending',
    }
  })

  const completedFields = steps.reduce((sum, step) => sum + step.filled, 0)
  const totalFields = steps.reduce((sum, step) => sum + step.total, 0)
  const percent = totalFields > 0 ? Math.round((completedFields / totalFields) * 100) : 0
  const currentStep =
    steps.find((step) => step.state === 'active') ?? steps.find((step) => step.state === 'pending')

  return { steps, percent, currentStep, complete: percent === 100 }
}

function RegisterProgress({
  activeStepIndex = 0,
  form,
  flow,
  layout = 'stack',
  onStepSelect,
  profileSteps,
  t,
}) {
  const progress = useMemo(
    () => (flow === 'profile' ? getProfileProgress(form, profileSteps) : null),
    [flow, form, profileSteps],
  )

  if (!progress) return null

  return (
    <div
      className={`register-progress register-progress--compact register-progress--${layout}`.trim()}
      aria-label={t('pages.register.progressAria')}
    >
      <div className="register-progress__track">
        <div
          className="register-progress__bar"
          role="progressbar"
          aria-valuenow={progress.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={t('pages.register.progressLabel', { percent: progress.percent })}
        >
          <span style={{ width: `${progress.percent}%` }} />
        </div>
        <strong className="register-progress__percent">{progress.percent}%</strong>
      </div>

      <ol className="register-progress__segments">
        {progress.steps.map((step, index) => {
          const state = getSegmentVisualState(step, index, activeStepIndex)
          const canSelect = canSelectProfileStep(index, activeStepIndex, progress.steps)

          return (
            <li key={step.id}>
              <button
                type="button"
                className={`register-progress__segment register-progress__segment--${state}`.trim()}
                aria-current={index === activeStepIndex ? 'step' : undefined}
                aria-label={t('pages.register.stepFields', {
                  label: step.label,
                  filled: step.filled,
                  total: step.total,
                })}
                disabled={!canSelect}
                onClick={() => onStepSelect?.(index)}
              >
                <span className="register-progress__segment-mark" aria-hidden>
                  {state === 'complete' ? <Check size={11} strokeWidth={2.5} /> : step.step}
                </span>
                <span className="register-progress__segment-copy">
                  <span className="register-progress__segment-label">{step.label}</span>
                  <span className="register-progress__segment-meta">
                    {step.filled}/{step.total}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function RegisterMembershipAside({ athlete, locale, t, total }) {
  return (
    <aside className="register-membership-aside" aria-label={t('pages.register.membershipTitle')}>
      <div className="register-membership-ticket">
        <p className="register-membership-ticket__plan">
          {t('pages.register.membershipPlanLabel')}
        </p>
        <p className="register-membership-ticket__validity">
          {t('pages.register.membershipValidityNote')}
        </p>
        {athlete?.fullName ? (
          <p className="register-membership-ticket__athlete">{tidyPersonName(athlete.fullName)}</p>
        ) : null}
        <div className="register-membership-ticket__total">
          <span>{t('pages.register.total')}</span>
          <strong>{money(total, locale)}</strong>
        </div>
      </div>
    </aside>
  )
}

/** Etiqueta de cada dato que `getMissingCompetitionProfileFields` puede pedir. */
const COMPETITION_PROFILE_FIELD_LABELS = {
  fullName: 'account.personalData.fullName',
  birthDate: 'account.personalData.birthDate',
  sex: 'pages.register.competitionProfileSex',
  gym: 'account.personalData.gym',
  phone: 'account.personalData.phone',
  country: 'pages.register.country',
  province: 'account.personalData.province',
  category: 'account.personalData.category',
  estimatedWeight: 'account.personalData.estimatedWeight',
}

/**
 * Una elección con una sola opción no es elección: el torneo la fija. Se
 * muestra como dato, sin radio ni casilla que no cambian nada.
 */
function RegisterFixedChoice({ hint, label, value }) {
  return (
    <div className="register-competition-fixed">
      <span className="register-competition-fixed__label">{label}</span>
      <strong className="register-competition-fixed__value">{value}</strong>
      {hint ? <span className="register-competition-fixed__hint">{hint}</span> : null}
    </div>
  )
}

/**
 * Lo mismo que `competitionPicksLabel`, en filas etiquetadas para el resumen
 * lateral: cada dato con su nombre se lee de un vistazo y no en una sola línea.
 */
function competitionPickRows(form, t) {
  // Sin lista se compite Full Power: lo mismo que cobra el precio.
  const modalities = (form.modalities ?? ['full_power'])
    .map((value) => t(`pages.register.modalityOptions.${value}`))
    .join(' + ')
  return [
    ['division', [form.division, form.secondaryDivision].filter(Boolean).join(' + ')],
    [
      'category',
      (form.categories?.includes(form.category) ? form.categories : [form.category])
        .filter(Boolean)
        .join(' + '),
    ],
    ['modality', modalities],
    ['weightClass', form.declaredWeightClass ? `${form.declaredWeightClass} kg` : ''],
    ['bodyweight', form.estimatedWeight ? `${form.estimatedWeight} kg` : ''],
  ].map(([key, value]) => ({ key, label: t(`pages.register.summaryRows.${key}`), value }))
}

/**
 * Lo que eligió para este torneo, en una línea: divisiones, categoría,
 * modalidades y clase. Lo comparten el aside, el resumen mobile y la
 * confirmación, para que las tres digan lo mismo.
 */
function competitionPicksLabel(form, t, { withBodyweight = true } = {}) {
  const modalities = (form.modalities ?? [])
    .map((value) => t(`pages.register.modalityOptions.${value}`))
    .join(' + ')
  return [
    [form.division, form.secondaryDivision].filter(Boolean).join(' + '),
    (form.categories?.includes(form.category) ? form.categories : [form.category])
      .filter(Boolean)
      .join(' + '),
    modalities,
    form.declaredWeightClass ? `${form.declaredWeightClass} kg` : '',
    withBodyweight && form.estimatedWeight
      ? t('pages.register.competitionPicksBodyweight', { weight: form.estimatedWeight })
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function RegisterCompetitionAside({
  athlete,
  coachLabel = '',
  form,
  locale,
  packageLabel,
  paymentMethods = [],
  paymentMethod,
  t,
  total,
  totalLabel = null,
  breakdown = null,
}) {
  const pending = t('pages.register.competitionSummaryPending')
  const rows = competitionPickRows(form, t)
  // El medio se elige en el formulario ("Cómo pagás"), con su importe en cada
  // tarjeta. Acá queda solo el elegido, como un dato más de la inscripción.
  const selectedMethod = paymentMethods.find((method) => method.value === paymentMethod)

  return (
    <aside className="register-competition-aside" aria-label={t('pages.register.competitionTitle')}>
      <div className="register-competition-ticket">
        <p className="register-competition-ticket__eyebrow">{t('pages.register.summaryTitle')}</p>
        <p className="register-competition-ticket__athlete">
          {athlete?.fullName?.trim() || pending}
        </p>
        {coachLabel ? (
          <p className="register-competition-ticket__coach">
            <span>{t('pages.register.summaryRows.coach')}</span> {coachLabel}
          </p>
        ) : null}
        {packageLabel ? (
          <p className="register-competition-ticket__package">{packageLabel}</p>
        ) : null}
        <dl className="register-competition-ticket__rows">
          {rows.map((row) => (
            <div key={row.key} className={row.value ? undefined : 'is-pending'}>
              <dt>{row.label}</dt>
              <dd>{row.value || pending}</dd>
            </div>
          ))}
          {selectedMethod ? (
            <div>
              <dt>{t('pages.register.paymentMethod')}</dt>
              <dd>{selectedMethod.label}</dd>
            </div>
          ) : null}
        </dl>
        {breakdown?.length ? (
          <dl className="register-competition-ticket__breakdown">
            {breakdown.map((line) => (
              <div key={line.key}>
                <dt>{line.label}</dt>
                <dd>{money(line.amount, locale)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <div className="register-competition-ticket__total" aria-live="polite">
          <span>{t('pages.register.total')}</span>
          {/* Wise cobra en USD: el total es su etiqueta, nunca el número en
              pesos. El `key` reinicia la entrada breve cuando cambia el importe. */}
          {(() => {
            const label = typeof totalLabel === 'string' ? totalLabel : money(total, locale)
            return <strong key={label}>{label}</strong>
          })()}
        </div>
      </div>
    </aside>
  )
}

/** Foto del perfil o, si no hay o no carga, las iniciales. Decorativa: el nombre va al lado. */
function RegisterAthleteAvatar({ name = '', photoUrl = '' }) {
  const [failed, setFailed] = useState(false)
  const initials = String(name)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toUpperCase()
  return (
    <span className="register-profile-ready__avatar" aria-hidden>
      {photoUrl && !failed ? (
        <img src={photoUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        initials
      )}
    </span>
  )
}

/** Datos del perfil que el formulario de inscripción ya pide. */
const CHECKOUT_COLLECTED_PROFILE_FIELDS = new Set(['category', 'estimatedWeight'])

export default function RegisterPage({
  athlete,
  createdOrder,
  event,
  flow,
  form,
  memberships = [],
  onClearCreatedOrder,
  onNavigate,
  onUploadDocument,
  onSubmit,
  onUpdateForm,
  payments = [],
  registrations = [],
  total,
  checkoutAvailability = {},
  checkoutIntent = null,
  onCheckoutIntentConsumed,
  // Alta que arrancó en "Inscribirme": al terminar se retoma ese torneo.
  resumeEventTitle = null,
}) {
  const { locale, t } = useI18n()
  const formOptions = useMemo(() => getFormOptions(t), [t])
  const profileSteps = useMemo(() => getProfileSteps(t), [t])
  const competitionEventDate = event?.startsAt ?? event?.starts_at ?? event?.date ?? null
  // Día para mostrar: los eventos del catálogo traen `dateISO`, no `date`
  // (que solo tenían los datos editoriales viejos), y el checkout no lo mostraba.
  const competitionEventDay = event?.dateISO || event?.date || ''
  const competitionAgeContext = useMemo(
    () => ({
      birthDate: athlete?.birthDate ?? null,
      eventDate: competitionEventDate,
      sex: athlete?.sex ?? null,
    }),
    [athlete?.birthDate, athlete?.sex, competitionEventDate],
  )
  const weightClassOptions = useMemo(
    () => [
      ['', t('pages.register.weightClassPlaceholder')],
      ...weightClassLabelsForSex(athlete?.sex).map((label) => [label, `${label} kg`]),
    ],
    [athlete?.sex, t],
  )
  const ageDivision = useAgeDivisionOptions({
    birthDate: flow === 'competition' ? athlete?.birthDate ?? null : null,
    eventDate: competitionEventDate,
    allDivisions: formOptions.division,
    currentDivision: form.division,
  })
  // Lo que este evento ofrece (categorías, divisiones, modalidades). Sin
  // configurar ofrece todo; la API vuelve a validar.
  const eventOffering = useMemo(() => normalizeEventOffering(event?.offering), [event?.offering])
  const optionValue = (option) => (Array.isArray(option) ? option[0] : option)
  const optionLabel = (option) => (Array.isArray(option) ? option[1] : option)
  const divisionOptions = (
    flow === 'competition' && ageDivision.hasAgeRule ? ageDivision.options : formOptions.division
  ).filter((option) => eventOffering.divisions.includes(optionValue(option)))
  const categoryOptions = formOptions.category.filter((option) =>
    eventOffering.categories.includes(optionValue(option)),
  )
  const submissionCategoriesEnabled = flow === 'competition' && eventHasSubmissionLanding(event)
  const selectedRegistrationCategories = useMemo(
    () =>
      (
        submissionCategoriesEnabled && form.categories?.includes(form.category)
          ? form.categories
          : [form.category]
      ).filter((category) => eventOffering.categories.includes(category)),
    [eventOffering.categories, form.categories, form.category, submissionCategoriesEnabled],
  )
  const registrationCategoryCount = submissionCategoriesEnabled
    ? Math.max(1, selectedRegistrationCategories.length)
    : 1
  const modalityValues = REGISTRATION_MODALITIES.filter((value) =>
    eventOffering.modalities.includes(value),
  )
  // Su división por edad no está entre las que ofrece el evento: queda Open.
  const ageDivisionOffered = eventOffering.divisions.includes(ageDivision.suggested)
  // Casillas de división: su franja de edad y/o Open. La de edad paga el 100% y
  // Open, sumada a ella, el 50%; Open sola paga el 100%.
  const divisionChoices = choicesFromDivisions(
    { division: form.division, secondaryDivision: form.secondaryDivision },
    ageDivision.suggested,
  )
  const canAddSecondDivision =
    flow === 'competition' &&
    ageDivision.hasAgeRule &&
    ageDivision.suggested !== 'Open' &&
    ageDivisionOffered &&
    divisionChoices.age

  // La segunda división deja de existir si cambia la primera a Open o la edad no
  // la admite: se limpia para no cobrar ni mandar algo que el atleta ya no ve.
  useEffect(() => {
    if (flow !== 'competition' || canAddSecondDivision || !form.secondaryDivision) return
    onUpdateForm({ target: { name: 'secondaryDivision', value: '' } })
  }, [canAddSecondDivision, flow, form.secondaryDivision, onUpdateForm])

  const [errors, setErrors] = useState({})
  const [touched, setTouched] = useState({})
  const [profileErrorStepIndex, setProfileErrorStepIndex] = useState(null)
  const [submitError, setSubmitError] = useState('')
  // Detalle de un error de validación con varios campos: solo se muestra
  // mientras `submitError` siga siendo el mensaje al que pertenece.
  const [submitErrorDetails, setSubmitErrorDetails] = useState(null)
  // Acuse de una acción que salió bien y no navega a ningún lado (cancelar la
  // orden abierta). Va en el mismo lugar que `submitError` para que el
  // resultado de un clic siempre aparezca donde se hizo el clic.
  const [submitNotice, setSubmitNotice] = useState('')
  const [cancellingOrder, setCancellingOrder] = useState(false)
  // Cancelar cierra el cobro y da de baja la inscripción que lo esperaba: la
  // acción pregunta antes de hacerlo. El paso vive en la misma barra —un modal
  // sobre el checkout tapa el importe que la persona está mirando— y el foco
  // salta al botón que confirma, porque el que lo abrió deja de existir.
  const [cancelConfirming, setCancelConfirming] = useState(false)
  const cancelConfirmRef = useRef(null)
  const [paymentRecovery, setPaymentRecovery] = useState(null)
  const [gyms, setGyms] = useState([])
  const [gymsReady, setGymsReady] = useState(false)
  const [pendingGymConfirmation, setPendingGymConfirmation] = useState('')
  const pendingGymResumeRef = useRef(null)
  const confirmedGymNameRef = useRef('')

  useEffect(() => {
    let mounted = true
    fetchGyms()
      .then((values) => {
        if (mounted) setGyms(values)
      })
      .catch(console.error)
      .finally(() => {
        if (mounted) setGymsReady(true)
      })
    return () => {
      mounted = false
    }
  }, [])
  // El checkout se corta si el correo no está confirmado. La acción de reenvío
  // vivía solo en el banner del perfil, así que acá el atleta leía "confirmá tu
  // correo" y no tenía nada que tocar.
  const [emailBlocked, setEmailBlocked] = useState(false)
  const [documentsBlocked, setDocumentsBlocked] = useState(false)
  const [resendState, setResendState] = useState('idle')
  const [verificationCode, setVerificationCode] = useState('')
  const [verificationCodeState, setVerificationCodeState] = useState('idle')
  const [verificationCodeError, setVerificationCodeError] = useState('')
  const [cardOpen, setCardOpen] = useState(false)
  // En mobile el destino natural es una historia de Instagram; en desktop,
  // el post cuadrado. Mismo criterio que QrCredentialSection (perfil). El
  // usuario puede cambiarlo dentro del modal.
  const [cardInitialFormat, setCardInitialFormat] = useState('square')
  function openCardModal() {
    const prefersStory =
      typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches
    setCardInitialFormat(prefersStory ? 'story' : 'square')
    setCardOpen(true)
  }
  const [profileStepIndex, setProfileStepIndex] = useState(0)
  const [wizardDirection, setWizardDirection] = useState(1)
  const [profileSubmitAttempted, setProfileSubmitAttempted] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [membershipPaymentInProgress, setMembershipPaymentInProgress] = useState(false)
  const [advancing, setAdvancing] = useState(false)
  const [purchaseType, setPurchaseType] = useState('combo')
  const [discountCodeInput, setDiscountCodeInput] = useState('')
  const [discountPreview, setDiscountPreview] = useState(null)
  // Qué anunciar cuando el código resultó ser una promo con identidad propia.
  // Es el payload del resolvedor, no el preview económico: el preview dice
  // cuánto se paga, el resolvedor dice QUÉ se canjeó. El dato y "está abierto"
  // son dos cosas distintas: cerrar el anuncio no puede borrar lo anunciado, o
  // no queda nada para reabrir.
  const [revealPromotion, setRevealPromotion] = useState(null)
  const [revealOpen, setRevealOpen] = useState(false)
  const pendingPromotionAppliedRef = useRef(null)
  // El torneo del render vigente. Un preview de código viaja con el evento del
  // render en que se disparó: si el checkout cambió de torneo mientras la
  // respuesta volvía, ese resultado no puede pisar el estado — sería anunciar
  // acá el importe cotizado contra el otro evento.
  const checkoutEventSlugRef = useRef(event?.slug ?? null)
  useEffect(() => {
    checkoutEventSlugRef.current = event?.slug ?? null
  }, [event?.slug])
  // Promoción que corre para todos y se aplica sola dentro de la transacción de
  // compra. Va aparte del cupón tipeado: el cupón se puede quitar y manda sobre
  // la promo — la orden lleva un solo descuento.
  const [publicPromo, setPublicPromo] = useState(null)
  // Código validado de un combo restringido. Guardarlo (y no un booleano) es lo
  // que permite reenviarlo al crear la orden: el servidor lo vuelve a exigir.
  const [comboCode, setComboCode] = useState('')
  const [discountChecking, setDiscountChecking] = useState(false)
  const [discountOpen, setDiscountOpen] = useState(false)
  const [discountError, setDiscountError] = useState('')
  // Código secreto recién canjeado. No es lo mismo que `discountPreview`: el
  // preview dice cuánto se cobra, esto dice QUÉ se desbloqueó, y es lo único que
  // el atleta vino a confirmar cuando tipeó un código que no era un descuento.
  const [unlockedOffer, setUnlockedOffer] = useState(null)
  const [accessRequirements, setAccessRequirements] = useState({
    membership: false,
    registration: false,
  })
  const [accessRequirementsLoading, setAccessRequirementsLoading] = useState(() =>
    ['membership', 'competition'].includes(flow),
  )
  const [accessRequirementsError, setAccessRequirementsError] = useState('')
  // "¿Quién es tu entrenador/a?": obligatorio en toda inscripción a torneo.
  // Arranca con lo que el atleta ya declaró en su perfil; se guarda con la
  // inscripción.
  const [coachAnswer, setCoachAnswer] = useState(() => coachAnswerFromAthlete(athlete))
  const coachTouchedRef = useRef(false)
  // Si los requisitos no llegaron (o el servidor responde COACH_REQUIRED), la
  // pregunta aparece igual.
  const [coachForced, setCoachForced] = useState(false)
  const asksCoach =
    flow === 'competition' && (accessRequirements.asksCoach === true || coachForced)
  const athleteCoachKey = [
    athlete?.id,
    athlete?.coachAthleteId,
    athlete?.coachName,
    athlete?.coachSelfCoached,
  ].join('|')
  // La ficha del atleta puede llegar después del primer render: hasta que lo
  // toque, el campo sigue lo que dice el perfil.
  useEffect(() => {
    if (coachTouchedRef.current) return
    setCoachAnswer(coachAnswerFromAthlete(athlete))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [athleteCoachKey])
  const [membershipAccessCode, setMembershipAccessCode] = useState('')
  const [registrationAccessCode, setRegistrationAccessCode] = useState('')
  const [accessUnlocked, setAccessUnlocked] = useState(false)
  const [accessGateOpen, setAccessGateOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferOrderId, setTransferOrderId] = useState(null)
  const [changingMethod, setChangingMethod] = useState(false)
  // Orden sobre la que ya se abrió el selector por "Elegir otro medio": la
  // intención se aplica una vez por orden, así cerrar el selector no lo reabre
  // cuando se refrescan los pagos.
  const changeMethodIntentOrderRef = useRef(null)
  // Si el backend rechaza la declaración (orden ya terminal), el settle se
  // cierra acá aunque el snapshot local todavía no haya reconciliado el status.
  const [settleDeclarationClosed, setSettleDeclarationClosed] = useState(false)
  const availabilityRequestRef = useRef(0)
  const submissionInFlightRef = useRef(false)
  const emailVerifyRef = useRef(null)
  const settleRef = useRef(null)
  const wasSettlingRef = useRef(false)
  const competitionPrefillRef = useRef(null)
  const competitionHandoffRef = useRef(null)
  const committedCompetitionPrefillRef = useRef(null)
  // Categoría y peso los pide el propio formulario de inscripción: contarlos
  // como "datos pendientes" del perfil mandaba a una cuenta nueva a completar
  // afuera lo que tenía que completar acá abajo.
  const competitionProfileMissing = useMemo(
    () =>
      flow === 'competition' && athlete
        ? getMissingCompetitionProfileFields(athlete).filter(
            (field) => !CHECKOUT_COLLECTED_PROFILE_FIELDS.has(field),
          )
        : [],
    [athlete, flow],
  )
  useEffect(() => {
    if (!cancelConfirming) return
    cancelConfirmRef.current?.focus()
  }, [cancelConfirming])

  const committedCompetitionRegistration = useMemo(() => {
    if (flow !== 'competition' || !athlete || !event?.slug) return null
    return (
      registrations.find(
        (registration) =>
          registration.athleteId === athlete.id &&
          registration.eventSlug === event.slug &&
          ['pagada', 'confirmada', 'observada'].includes(
            String(registration.status ?? '').toLowerCase(),
          ),
      ) ?? null
    )
  }, [athlete, event?.slug, flow, registrations])
  // Lo que ofrece el evento se valida igual que en el servidor. Con la
  // inscripción ya asentada no: se muestra lo que eligió aunque el torneo
  // después haya acotado la oferta.
  const competitionValidationContext = useMemo(
    () =>
      committedCompetitionRegistration
        ? competitionAgeContext
        : { ...competitionAgeContext, offering: event?.offering ?? null },
    [committedCompetitionRegistration, competitionAgeContext, event?.offering],
  )

  // La clase de peso sigue al peso corporal mientras el atleta no la elija a
  // mano: así no tiene que recorrer 14 opciones para dar con la obvia. Si ya
  // venía una clase distinta de la sugerida (orden retomada, elección previa),
  // se respeta como manual. Elegir otra en el selector también la fija.
  const suggestedWeightClass =
    flow === 'competition' ? suggestWeightClass(athlete?.sex, form.estimatedWeight) : ''
  const weightClassManualRef = useRef(null)
  useEffect(() => {
    if (flow !== 'competition' || committedCompetitionRegistration || !suggestedWeightClass) return
    if (weightClassManualRef.current === null) {
      weightClassManualRef.current = Boolean(
        form.declaredWeightClass && form.declaredWeightClass !== suggestedWeightClass,
      )
    }
    if (weightClassManualRef.current || form.declaredWeightClass === suggestedWeightClass) return
    onUpdateForm({ target: { name: 'declaredWeightClass', value: suggestedWeightClass } })
  }, [
    committedCompetitionRegistration,
    flow,
    form.declaredWeightClass,
    onUpdateForm,
    suggestedWeightClass,
  ])

  function changeDeclaredWeightClass(event) {
    weightClassManualRef.current = true
    changeField(event)
  }

  function changeFirstMeet(event) {
    const next = carryDeclaredTotalOnModeChange({
      competition: form.competitionBestTotalKg ?? '',
      training: form.trainingBestTotalKg ?? '',
      firstMeet: event.target.checked,
    })
    onUpdateForm({ target: { name: 'firstMeet', value: next.firstMeet } })
    if (String(form.competitionBestTotalKg ?? '') !== String(next.competition ?? '')) {
      onUpdateForm({
        target: { name: 'competitionBestTotalKg', value: String(next.competition ?? '') },
      })
    }
    if (String(form.trainingBestTotalKg ?? '') !== String(next.training ?? '')) {
      onUpdateForm({
        target: { name: 'trainingBestTotalKg', value: String(next.training ?? '') },
      })
    }
    setErrors((current) => ({
      ...current,
      competitionBestTotalKg: '',
      trainingBestTotalKg: '',
    }))
    setSubmitError('')
  }

  // Lo elegido deja de ser válido si el evento no lo ofrece (otro evento, o la
  // oferta cambió): pasa a lo primero que sí ofrece, en vez de mandar algo que la
  // API rechaza.
  useEffect(() => {
    if (flow !== 'competition' || committedCompetitionRegistration) return
    const offered = (value, list) => list.includes(value)
    if (form.category && !offered(form.category, eventOffering.categories)) {
      onUpdateForm({ target: { name: 'category', value: eventOffering.categories[0] } })
    }
    const current = form.modalities ?? ['full_power']
    if (current.length > 0 && current.some((value) => !offered(value, eventOffering.modalities))) {
      const kept = current.filter((value) => offered(value, eventOffering.modalities))
      onUpdateForm({
        target: {
          name: 'modalities',
          value: kept.length > 0 ? kept : [eventOffering.modalities[0]],
        },
      })
    }
    if (
      ageDivision.hasAgeRule &&
      ageDivision.suggested &&
      ageDivision.suggested !== 'Open' &&
      !ageDivisionOffered &&
      (form.division !== 'Open' || form.secondaryDivision)
    ) {
      onUpdateForm({ target: { name: 'division', value: 'Open' } })
      if (form.secondaryDivision) {
        onUpdateForm({ target: { name: 'secondaryDivision', value: '' } })
      }
    }
  }, [
    ageDivision.hasAgeRule,
    ageDivision.suggested,
    ageDivisionOffered,
    committedCompetitionRegistration,
    eventOffering,
    flow,
    form.category,
    form.division,
    form.modalities,
    form.secondaryDivision,
    onUpdateForm,
  ])
  const competitionProfileDetails = useMemo(() => {
    if (flow !== 'competition' || !athlete) return []
    const age = ageOnDate(athlete.birthDate, competitionEventDate)
    const carriedTotals = carryDeclaredTotalOnModeChange({
      competition: athlete.bestTotalKg ?? '',
      training: athlete.trainingBestTotalKg ?? '',
      firstMeet: athlete.isFirstMeet === true,
    })
    const declaredKg = carriedTotals.firstMeet ? carriedTotals.training : carriedTotals.competition
    return [
      [t('account.personalData.fullName'), tidyPersonName(athlete.fullName)],
      [
        t('account.personalData.birthDate'),
        athlete.birthDate
          ? `${formatShortDate(athlete.birthDate, locale)}${age === null ? '' : ` · ${age} ${t('pages.register.competitionProfileYears')}`}`
          : null,
      ],
      [t('account.personalData.phone'), athlete.phone],
      [t('account.personalData.email'), athlete.email],
      [t('pages.register.competitionProfileSex'), athlete.sex],
      [t('account.personalData.gym'), athlete.gym],
      [t('pages.register.country'), athlete.country],
      [t('account.personalData.province'), athlete.province],
      [t('account.personalData.city'), athlete.city],
      [t('account.personalData.division'), athlete.division],
      [t('account.personalData.category'), athlete.category],
      [
        t('account.personalData.estimatedWeight'),
        athlete.estimatedWeight ? `${athlete.estimatedWeight} kg` : null,
      ],
      [
        carriedTotals.firstMeet
          ? t('account.personalData.trainingBestTotal')
          : t('account.personalData.bestTotal'),
        declaredKg === '' || declaredKg == null ? null : `${declaredKg} kg`,
      ],
    ].filter(([, value]) => value)
  }, [athlete, competitionEventDate, flow, locale, t])
  const competitionProfileSummary = useMemo(() => {
    if (flow !== 'competition' || !athlete) return ''
    const age = ageOnDate(athlete.birthDate, competitionEventDate)
    return [
      tidyPersonName(athlete.fullName),
      age === null ? '' : `${age} ${t('pages.register.competitionProfileYears')}`,
      athlete.sex,
      athlete.gym,
    ]
      .filter(Boolean)
      .join(' · ')
  }, [athlete, competitionEventDate, flow, t])
  // Lo mismo sin el nombre, que en la ficha del atleta ya va como titular.
  const competitionProfileMeta = useMemo(() => {
    if (flow !== 'competition' || !athlete) return ''
    const age = ageOnDate(athlete.birthDate, competitionEventDate)
    return [
      age === null ? '' : `${age} ${t('pages.register.competitionProfileYears')}`,
      athlete.sex,
      athlete.gym,
    ]
      .filter(Boolean)
      .join(' · ')
  }, [athlete, competitionEventDate, flow, t])
  const profileProgress = useMemo(
    () => (flow === 'profile' ? getProfileProgress(form, profileSteps) : null),
    [flow, form, profileSteps],
  )
  const isLastProfileStep = profileStepIndex >= profileSteps.length - 1
  const activeProfileStep = profileSteps[profileStepIndex]

  useEffect(() => {
    setProfileStepIndex(0)
    setErrors({})
    setTouched({})
    setProfileErrorStepIndex(null)
    setProfileSubmitAttempted(false)
    setShowPassword(false)
    setSubmitting(false)
    setAdvancing(false)
    submissionInFlightRef.current = false
    setSubmitError('')
    setSubmitNotice('')
    setMembershipPaymentInProgress(false)
    setTransferOpen(false)
    setTransferOrderId(null)
    setChangingMethod(false)
    changeMethodIntentOrderRef.current = null
    setCancelConfirming(false)
    setDiscountCodeInput('')
    setDiscountPreview(null)
    setDiscountError('')
  }, [flow])

  // El perfil es la fuente de verdad. Al ingresar a un torneo se cargan las
  // preferencias competitivas guardadas. La división se auto-completa / clampa
  // con la franja de edad del evento (Open siempre permitido desde los 10).
  useEffect(() => {
    if (flow !== 'competition' || !athlete || competitionPrefillRef.current === athlete.id) return
    competitionPrefillRef.current = athlete.id
    // La franja de edad primero: `ageDivision.value` arranca en el 'Open' del
    // formulario vacío y un Junior quedaba anotado solo en Open (mismo precio,
    // pero fuera de su franja). Open se sigue pudiendo sumar o elegir.
    const division = ageDivision.suggested || athlete.division || ageDivision.value
    const carriedTotals = carryDeclaredTotalOnModeChange({
      competition: athlete.bestTotalKg ?? '',
      training: athlete.trainingBestTotalKg ?? '',
      firstMeet: athlete.isFirstMeet === true,
    })
    ;[
      ['division', division],
      ['category', athlete.category],
      ['estimatedWeight', athlete.estimatedWeight],
      ['competitionBestTotalKg', carriedTotals.competition],
      ['trainingBestTotalKg', carriedTotals.training],
    ].forEach(([name, value]) => {
      if (value !== null && value !== undefined && value !== '') {
        onUpdateForm({ target: { name, value: String(value) } })
      }
    })
    onUpdateForm({ target: { name: 'firstMeet', value: carriedTotals.firstMeet } })
  }, [ageDivision.suggested, ageDivision.value, athlete, flow, onUpdateForm])

  // Vacío, inválida o cambio de evento/DOB → sugerida (autocomplete).
  useEffect(() => {
    if (flow !== 'competition' || committedCompetitionRegistration) return
    if (!ageDivision.changed || !ageDivision.value) return
    if (form.division === ageDivision.value) return
    onUpdateForm({ target: { name: 'division', value: ageDivision.value } })
  }, [
    ageDivision.changed,
    ageDivision.value,
    committedCompetitionRegistration,
    flow,
    form.division,
    onUpdateForm,
  ])

  // La ficha del paquete no cobra Mercado Pago: el atleta carga ahí la
  // inscripción y sigue en este checkout. Esos datos tienen que llegar ya
  // puestos; si no, los vuelve a tipear encima del perfil.
  useEffect(() => {
    if (flow !== 'competition' || !event?.slug || !athlete || committedCompetitionRegistration) return
    const pending = readPendingPromotionCode()
    const destination = pending?.context?.destination
    const competition = pending?.context?.competition
    if (!competition || destination?.view !== 'competition') return
    if (destination.eventSlug && destination.eventSlug !== event.slug) return
    const key = `${event.slug}:${pending.code}`
    if (competitionHandoffRef.current === key) return
    competitionHandoffRef.current = key
    ;[
      ['division', competition.division],
      ['category', competition.category],
      ['declaredWeightClass', competition.declaredWeightClass],
      ['estimatedWeight', competition.estimatedWeight],
      ['competitionBestTotalKg', competition.competitionBestTotalKg],
      ['trainingBestTotalKg', competition.trainingBestTotalKg],
    ].forEach(([name, value]) => {
      if (value !== null && value !== undefined && value !== '') {
        onUpdateForm({ target: { name, value: String(value) } })
      }
    })
    onUpdateForm({ target: { name: 'firstMeet', value: competition.firstMeet === true } })
  }, [athlete, committedCompetitionRegistration, event?.slug, flow, onUpdateForm])

  // La categoría, división y peso declarados pertenecen a la inscripción, no
  // a las preferencias del perfil. Si ya existe una inscripción activa para
  // este evento, se muestran exactamente esos datos y quedan sólo de lectura.
  useEffect(() => {
    if (!committedCompetitionRegistration) {
      committedCompetitionPrefillRef.current = null
      return
    }
    const prefillKey = [
      committedCompetitionRegistration.id,
      committedCompetitionRegistration.division,
      committedCompetitionRegistration.category,
      committedCompetitionRegistration.bodyweight ?? committedCompetitionRegistration.bodyweightKg,
      committedCompetitionRegistration.declaredWeightClass,
      committedCompetitionRegistration.isFirstMeet,
      committedCompetitionRegistration.competitionBestTotalKg,
      committedCompetitionRegistration.trainingBestTotalKg,
      committedCompetitionRegistration.secondaryDivision,
      (committedCompetitionRegistration.categories ?? []).join(','),
      (committedCompetitionRegistration.modalities ?? []).join(','),
    ].join(':')
    if (committedCompetitionPrefillRef.current === prefillKey) return
    committedCompetitionPrefillRef.current = prefillKey
    ;[
      ['division', committedCompetitionRegistration.division],
      ['category', committedCompetitionRegistration.category],
      [
        'estimatedWeight',
        committedCompetitionRegistration.bodyweight ??
          committedCompetitionRegistration.bodyweightKg,
      ],
      ['declaredWeightClass', committedCompetitionRegistration.declaredWeightClass],
      ['competitionBestTotalKg', committedCompetitionRegistration.competitionBestTotalKg],
      ['trainingBestTotalKg', committedCompetitionRegistration.trainingBestTotalKg],
    ].forEach(([name, value]) => {
      if (value !== null && value !== undefined && value !== '') {
        onUpdateForm({ target: { name, value: String(value) } })
      }
    })
    onUpdateForm({
      target: { name: 'firstMeet', value: committedCompetitionRegistration.isFirstMeet === true },
    })
    // Segunda división y levantamientos viajan siempre, también vacíos: si no, un
    // valor viejo del formulario se mostraría como si fuera de la inscripción.
    ;[
      ['secondaryDivision', committedCompetitionRegistration.secondaryDivision ?? ''],
      ['categories', committedCompetitionRegistration.categories ?? [committedCompetitionRegistration.category]],
      [
        'modalities',
        committedCompetitionRegistration.modalities?.length
          ? committedCompetitionRegistration.modalities
          : ['full_power'],
      ],
    ].forEach(([name, value]) => onUpdateForm({ target: { name, value } }))
  }, [committedCompetitionRegistration, onUpdateForm])

  /**
   * Un código con alcance de combo queda aplicado y además elige el paquete:
   * `comboAvailability.enabled` depende de `unlocked = Boolean(comboCode)`, no
   * sólo del `purchaseType` elegido.
   *
   * Acá no se registra nada del lado del servidor: los kinds que desbloqueaban
   * una ficha aparte ('offer'/'access') están retirados, así que la única
   * redención real ocurre dentro de la transacción que crea la orden.
   */
  function commitUnlockedCode(code, preview, { offer = null } = {}) {
    setDiscountOpen(true)
    setDiscountPreview(preview)
    setComboCode(code)
    setPurchaseType('combo')
    clearPendingPromotionCode()
    setUnlockedOffer(offer ?? { code })
  }

  /**
   * Deja un código de combo aplicado en ESTE checkout: cotiza el combo y fija
   * el importe promocional. El preview no cobra nada — la redención con su
   * cupo ocurre dentro de la transacción que crea la orden.
   *
   * `isCancelled` corta si el checkout ya cambió de torneo mientras el preview
   * viajaba: aplicar la oferta del torneo anterior sería peor que no aplicarla.
   */
  async function applyUnlockedOffer(code, { offer = null, isCancelled } = {}) {
    if (!code || !event?.slug) return null
    const preview = await previewDiscountCode({
      code,
      appliesTo: 'combo',
      eventSlug: event.slug,
      paymentMethod: toApiPaymentMethod(form.paymentMethod),
      categories: selectedRegistrationCategories,
      modalities: pricedModalities,
    })
    if (isCancelled?.()) return null
    if (!preview?.valid) return preview ?? { valid: false }
    // Algunas versiones de la RPC no adjuntan `kind` en el preview; el resumen
    // del checkout lo usa para explicar el importe.
    commitUnlockedCode(
      code,
      { ...preview, kind: preview.kind ?? offer?.kind ?? null },
      // `comboOffer` se recalcula en cada repreciado: es el número que acaba
      // de cotizar el canal actual, no el que traía el `offer` del canje
      // original. Sin esto, cambiar de Mercado Pago a transferencia dejaba la
      // tarjeta del combo mostrando el precio del canal anterior.
      { offer: { ...offer, comboOffer: comboOfferFromPreview(preview) } },
    )
    return preview
  }

  function describeDiscountError(preview) {
    return describeDiscountPreviewError(t, preview, 'pages.register.discountError')
  }

  /**
   * `codeOverride` existe para el auto-canje: la oferta que el atleta ya
   * desbloqueó se aplica sola al abrir el checkout de ese torneo, y ahí todavía
   * no pasó por el estado del input.
   *
   * Se valida que sea un string: esta función también está cableada directo como
   * `onClick`, así que el primer argumento puede ser el evento del click.
   */
  async function applyDiscountCode(codeOverride, { stayInCheckout = false } = {}) {
    const override = typeof codeOverride === 'string' ? codeOverride : null
    const code = (override ?? discountCodeInput).trim().toUpperCase()
    if (!code || !event?.slug) return
    // El canje pertenece al torneo desde el que se disparó: si el checkout
    // cambió de evento mientras el servidor contestaba, el resultado se
    // descarta en vez de pisar el estado del torneo nuevo con un importe
    // cotizado contra el anterior.
    const requestEventSlug = event.slug
    const staleEvent = () => checkoutEventSlugRef.current !== requestEventSlug
    // Un canje que llegó por override (el auto-canje de un pendiente) y rebota
    // tiene que quedar A LA VISTA: el campo nace plegado detrás de "Tengo un
    // código" y los efectos del montaje ya limpiaron el input, así que sin esto
    // el motivo del rechazo no lo veía nadie — y el código fallido tampoco
    // quedaba tipeado para reintentar.
    const reportRejection = (message) => {
      if (override) {
        setDiscountOpen(true)
        setDiscountCodeInput(code)
      }
      setDiscountError(message)
    }
    setDiscountChecking(true)
    setDiscountError('')
    setDiscountPreview(null)
    try {
      // La oferta ya está aplicada en este checkout y hay que recotizarla
      // (cambió el medio de pago, que cambia el importe). No pasa por el
      // resolvedor: sería otro evento de embudo por cada cambio de medio.
      if (comboCode && comboCode === code) {
        const repriced = await applyUnlockedOffer(code, {
          offer: unlockedOffer,
          isCancelled: staleEvent,
        })
        if (staleEvent()) return
        if (!repriced?.valid) {
          // Sin importe promocional no hay oferta: dejar el paquete destrabado
          // cobraría el combo a precio de lista anunciando una oferta.
          clearDiscountCode()
          setDiscountError(describeDiscountError(repriced ?? { reason: 'not_applicable' }))
        }
        return
      }
      // Mismo caso para un cupón común ya aplicado: recotizar es sólo volver a
      // pedir el importe del canal nuevo. La guarda de arriba cubría sólo el
      // código de la oferta, así que un porcentaje o un precio promocional
      // seguía re-resolviéndose —otro evento de embudo y otro pedido— en cada
      // cambio de medio de pago.
      const repricing = discountPreview?.valid === true && discountPreview.code === code
      let resolution = null
      if (!repricing) {
        try {
          resolution = await redeemPromotionCode(code, {
            surface: 'registration',
            eventSlug: event.slug,
          })
        } catch {
          // El preview específico conserva compatibilidad si el resolvedor se
          // despliega unos minutos después que el frontend.
        }
      }
      if (staleEvent()) return
      const resolvedDestination = promotionDestination(resolution)
      // El código-paquete de ESTE torneo puede quedarse: la ficha manda para
      // acá a cobrar con la pasarela (`stayInCheckout`, vía el pendiente que
      // guarda SecretBundleSection), y rebotar de vuelta a la ficha era un
      // ping-pong sin salida — la pasarela vive en este checkout y en ningún
      // otro lado. Quien lo tipea acá a mano sigue yendo a su ficha.
      const opensBundleForThisEvent =
        resolution?.accepted &&
        resolution.action === 'open_bundle' &&
        resolution.destination?.eventSlug === event.slug
      const opensAnotherCheckout =
        resolution?.accepted &&
        !(stayInCheckout && opensBundleForThisEvent) &&
        (resolvedDestination?.view === 'profile' ||
          (resolvedDestination?.view === 'competition' &&
            resolvedDestination.options?.eventSlug !== event.slug))
      if (opensAnotherCheckout) {
        savePendingPromotionCode(resolution.code, {
          surface: 'registration',
          destination: resolution.destination,
          resolved: true,
        })
        onNavigate?.(resolvedDestination.view, resolvedDestination.options)
        return
      }

      // El medio elegido puede no sobrevivir al código que se acaba de
      // canjear: un precio pactado sólo para Mercado Pago tipeado con
      // transferencia elegida cotizaba contra el canal muerto y rebotaba,
      // cuando la matriz del canje ya decía con qué se paga. La selección
      // salta sola al primer canal que el código admite y la cotización sale
      // con ese. El efecto que colapsa la selección (firstOpenMethod) no
      // alcanza: recién corre con el preview aplicado — tarde para ESTE
      // preview, que es el que decide si el código se aplica.
      let previewPaymentMethod = form.paymentMethod
      const switchedChannel = resolvePromotionChannelSwitch(
        promotionRedemptionChannelPolicy(resolution),
        {
          current: paymentMethodToPromotionChannel(form.paymentMethod),
          mercadoPagoOpen,
        },
      )
      if (switchedChannel) {
        previewPaymentMethod = switchedChannel === 'bank_transfer' ? 'manual_link' : switchedChannel
        onUpdateForm({ target: { name: 'paymentMethod', value: previewPaymentMethod } })
      }

      const scope = effectivePurchaseType === 'combo' ? 'combo' : 'registration'
      const preview = await previewDiscountCode({
        code,
        appliesTo: scope,
        eventSlug: event.slug,
        paymentMethod: toApiPaymentMethod(previewPaymentMethod),
        secondaryDivision: secondDivisionSelected ? form.secondaryDivision : undefined,
        categories: selectedRegistrationCategories,
        modalities: pricedModalities,
      })
      if (staleEvent()) return
      if (!preview.valid) {
        // Un código de desbloqueo es de alcance 'combo'. Con el combo
        // restringido y todavía sin destrabar, `effectivePurchaseType` es
        // 'registration', así que el preview lo rechaza por alcance — justo el
        // código que venía a destrabarlo. Se reintenta contra el combo antes de
        // dar el error por bueno.
        if (shouldTrySecretOfferFallback(preview) && scope !== 'combo' && event?.slug) {
          const comboPreview = await previewDiscountCode({
            code,
            appliesTo: 'combo',
            eventSlug: event.slug,
            paymentMethod: toApiPaymentMethod(previewPaymentMethod),
            categories: selectedRegistrationCategories,
            modalities: pricedModalities,
          })
          if (staleEvent()) return
          if (comboPreview.valid) {
            // Sin este `comboOffer` sintético, `comboAvailability.offer` queda
            // en null y la tarjeta del combo nunca se ofrece: el atleta llega
            // al evento, el código se acepta, pero no aparece nada para pagar.
            commitUnlockedCode(code, comboPreview, {
              offer: { comboOffer: comboOfferFromPreview(comboPreview) },
            })
            // El código que destraba el paquete es el que más tiene que
            // anunciar: sin esto el atleta ve aparecer una tarjeta de combo y
            // ningún relato de por qué.
            if (resolution?.accepted) {
              setRevealPromotion(resolution)
              setRevealOpen(true)
            }
            // El paquete quedó aplicado en este checkout: el pendiente que lo
            // trajo ya cumplió y no tiene que volver a disparar en la próxima
            // pantalla que lea códigos pendientes.
            clearPendingPromotionCode()
            return
          }
          reportRejection(describeDiscountError(comboPreview))
          return
        }
        reportRejection(describeDiscountError(preview))
        return
      }
      setDiscountPreview(preview)
      // Después del preview a propósito: si el preview rebota, no se
      // anuncia nada. Sólo cuando el resolvedor reconoció una promo — un
      // cupón suelto no tiene identidad que contar.
      if (resolution?.accepted) {
        setRevealPromotion(resolution)
        setRevealOpen(true)
      }
      clearPendingPromotionCode()
    } catch (error) {
      if (staleEvent()) return
      reportRejection(error?.message ?? t('pages.register.discountError.not_found'))
    } finally {
      setDiscountChecking(false)
    }
  }

  useEffect(() => {
    if (flow !== 'competition' || !event?.slug) return
    const pending = readPendingPromotionCode()
    if (!pending || pendingPromotionAppliedRef.current === pending.code) return
    const destination = pending.context?.destination
    if (destination?.view !== 'competition') return
    if (destination.eventSlug && destination.eventSlug !== event.slug) return
    pendingPromotionAppliedRef.current = pending.code
    // El pendiente se consume acá, no recién cuando el canje sale bien: tiene
    // UNA oportunidad por entrega. Si el canje falla (un 429, un canal caído),
    // el error se muestra y listo — antes el pendiente sobrevivía en
    // sessionStorage y se re-canjeaba solo en CADA visita al checkout, así que
    // el atleta quedaba preso de la promoción sin forma de salir. Volver a la
    // ficha y tocar "pagar" lo entrega de nuevo.
    clearPendingPromotionCode()
    setDiscountCodeInput(pending.code)
    // `stayInCheckout`: un pendiente con destino 'competition' viene A cobrarse
    // acá (el desvío a la pasarela de la ficha del paquete incluido), así que
    // el resolvedor no puede devolverlo a la ficha de la que salió.
    void applyDiscountCode(pending.code, { stayInCheckout: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event?.slug, flow])

  // El ahorro depende del canal (transferencia paga menos que Mercado Pago), así
  // que cambiar de medio después de aplicar el cupón dejaba en pantalla un
  // descuento calculado sobre el precio anterior.
  useEffect(() => {
    if (!discountPreview) return
    void applyDiscountCode()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.paymentMethod, form.secondaryDivision])

  function clearDiscountCode() {
    // Si el código quitado era el que destrabó el combo, hay que re-trabar el
    // paquete: si no, el submit manda comboAccessCode (desde `comboCode`, que
    // sigue seteado) pero no discountCode (el preview ya es null), y el código
    // nunca se redime aunque el acceso siga "andando" a ojos del atleta.
    // `comboCode` sólo lo setea commitUnlockedCode, así que resetear siempre es
    // correcto: el efecto que sincroniza `purchaseType` con `comboEnabled`
    // reacciona solo.
    setComboCode('')
    setDiscountCodeInput('')
    setDiscountPreview(null)
    setRevealPromotion(null)
    setRevealOpen(false)
    setDiscountError('')
    setUnlockedOffer(null)
  }

  // Un cupón aplicado sobre 'registration' no necesariamente vale sobre
  // 'combo' (sólo applies_to = 'both' cubre el combo) y viceversa: cambiar de
  // paquete invalida el preview en pantalla en vez de dejarlo aplicado a un
  // alcance que ya no corresponde.
  //
  // Excepción: un código con alcance de combo es el que CAUSÓ el cambio a
  // 'combo' (commitUnlockedCode setea preview, comboCode y purchaseType en el
  // mismo lote), así que limpiarlo acá desharía la aplicación que se acaba de
  // hacer. `comboCode` y `discountPreview` se leen del render en curso —ya
  // traen el valor nuevo— y no entran en las deps para no limpiar en cada
  // cambio de preview.
  useEffect(() => {
    if (purchaseType === 'combo' && comboCode && discountPreview?.valid) return
    clearDiscountCode()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purchaseType])

  // Cambiar de torneo con el checkout montado no arrastra el código del
  // anterior: su preview cotizó contra el otro evento, así que el importe y
  // los canales anunciados no valen acá — y el submit mandaría un código que
  // el backend rechaza por ser de otra inscripción. Volver atrás y entrar a
  // otro pago arranca limpio; el auto-canje de un pendiente destinado a ESTE
  // torneo corre antes (efecto de arriba) y no se ve afectado: su preview
  // llega después de esta limpieza. En el primer render es un no-op.
  useEffect(() => {
    clearDiscountCode()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event?.slug])

  const content = {
    profile: [
      t('pages.register.profileTitle'),
      resumeEventTitle
        ? t('pages.register.profileDescResume', { event: resumeEventTitle })
        : t('pages.register.profileDesc'),
      t('pages.register.profileSubmit'),
    ],
    competition: [
      t('pages.register.competitionTitle'),
      t('pages.register.competitionDesc', {
        name: athlete?.fullName ?? '',
        event: event?.title ?? '',
      }),
      t('pages.register.competitionSubmit'),
    ],
    membership: [
      t('pages.register.membershipTitle'),
      t('pages.register.membershipDesc', { name: athlete?.fullName ?? '' }),
      t('pages.register.membershipSubmit'),
    ],
  }[flow]

  /**
   * La orden abierta de este evento, rehidratada del snapshot de pagos.
   *
   * `createdOrder` vive en memoria: sobrevive a moverse dentro de la app y muere
   * con la recarga. Sin este respaldo, quien vuelve a una inscripción impaga
   * —recargando, desde otra pestaña, o desde el listado de torneos— aterrizaba
   * en el formulario de inscripción completo en vez de en su orden, y el
   * `checkoutIntent` de "Elegir otro medio" se descartaba por no tener ninguna
   * orden a la que aplicarse (ver el efecto de abajo).
   *
   * Es el mismo objeto que arma la rama PLU08 de `submitCompetition`, con los
   * mismos helpers: la diferencia es que acá se resuelve ANTES de mandar nada,
   * en vez de después de que el servidor rechace un alta duplicada.
   */
  const resumableOrder = useMemo(() => {
    if (flow !== 'competition' || !athlete || !event) return null
    const pending = findPendingEventRegistration(registrations, { athleteId: athlete.id, event })
    const payment = findOpenPaymentForRegistration(payments, pending)
    if (!payment) return null
    return buildCompetitionCreatedOrder({
      athlete,
      payment,
      purchaseType: payment.concept === 'combo' ? 'combo' : 'registration',
      session: null,
      preferenceId: payment.preferenceId ?? null,
    })
  }, [athlete, event, flow, payments, registrations])

  // `createdOrder` gana: es la orden que esta sesión acaba de tocar, con la
  // preferencia y el estado más frescos que el snapshot.
  const visibleOrder = (createdOrder?.type === flow ? createdOrder : null) ?? resumableOrder

  // Desde Pagos / Torneos: abrir el selector de medio sobre la orden viva,
  // reusando el mismo arrepentimiento del settle (sin cancel RPC).
  useEffect(() => {
    if (checkoutIntent !== 'change_method') return
    if (flow !== 'competition' && flow !== 'membership') return
    if (!visibleOrder) return
    const orderKey = visibleOrder.paymentId ?? visibleOrder.id ?? 'order'
    if (changeMethodIntentOrderRef.current === orderKey) return
    changeMethodIntentOrderRef.current = orderKey
    setChangingMethod(true)
    onCheckoutIntentConsumed?.()
  }, [checkoutIntent, flow, visibleOrder, onCheckoutIntentConsumed])

  // La vigente primero; si todavía no hay ninguna (la afiliación recién
  // creada está pendiente de pago) cae a la más reciente, que es la de esta
  // misma orden. Antes tomaba la primera del array sin mirar el estado, así
  // que tras una renovación la card salía con el código del período anterior.
  const orderMemberships = memberships.filter((item) => item.athleteId === visibleOrder?.athleteId)
  const currentMembership = orderMemberships.find((item) => isMembershipCurrent(item))
  const activeMembership = currentMembership ?? orderMemberships[0]
  const memberCode = activeMembership?.memberCode
  // El QR de la card apunta a la persona, no al período: la credencial no se
  // vence ni cambia al renovar.
  const credentialCode = athlete?.credentialToken ?? activeMembership?.qrToken
  // Vigencia y no solo `status === 'activa'`: misma condición que usa la
  // puerta cuando el evento exige afiliación.
  const hasActiveMembership = hasCurrentMembership(memberships, athlete?.id)
  // Si el meet exige afiliación y todavía no está vigente, se puede inscribir
  // igual: el aviso empuja a afiliarse, pero no bloquea el submit. La puerta
  // es la que sigue exigiendo membresía activa.
  const membershipGatePending =
    flow === 'competition' && Boolean(event?.requiresMembership) && !hasActiveMembership
  // El catalogo publico no incluye el easter egg. Recien despues de validar el
  // codigo usamos el combo que devuelve el payload privado del canje.
  const revealedComboOffer = comboCode
    ? (unlockedOffer?.comboOffer ?? event?.comboOffer)
    : event?.comboOffer
  const comboAvailability = useMemo(
    () =>
      getEventComboAvailability(
        revealedComboOffer === event?.comboOffer
          ? event
          : { ...event, comboOffer: revealedComboOffer },
        { hasActiveMembership, unlocked: Boolean(comboCode) },
      ),
    [comboCode, event, hasActiveMembership, revealedComboOffer],
  )
  const comboEnabled = flow === 'competition' && comboAvailability.enabled
  const comboComingSoon = flow === 'competition' && comboAvailability.comingSoon
  const checkoutKind =
    flow === 'membership' ? 'membership' : purchaseType === 'combo' ? 'combo' : 'registration'
  const conceptCheckoutEnabled =
    checkoutKind === 'membership'
      ? checkoutAvailability.membershipEnabled !== false
      : checkoutKind === 'combo'
        ? checkoutAvailability.membershipEnabled !== false &&
          checkoutAvailability.registrationEnabled !== false
        : checkoutAvailability.registrationEnabled !== false
  const paidCheckoutOpen =
    conceptCheckoutEnabled && isPaidCheckoutOpen(event, env, new Date(), { checkoutKind })
  const checkoutFlowsLocked = (flow === 'competition' || flow === 'membership') && !paidCheckoutOpen
  const effectivePurchaseType = comboEnabled && purchaseType === 'combo' ? 'combo' : 'registration'
  const eventPricing = useMemo(() => resolveEventPricing(event), [event])
  const membershipListPrice = Number(eventPricing.membership) || 0
  const registrationListPrice = Number(total) || Number(eventPricing.registration) || 0
  const comboListPrice = comboAvailability.offer ? Number(comboAvailability.offer.price) : 0
  // Segunda división (Open al 50%) y cada modalidad extra (50%): se suman sobre
  // el precio de la inscripción suelta del canal elegido, tanto en la
  // inscripción como dentro del combo. La API repite la cuenta con
  // `priceRegistrationSelection`; esto solo previsualiza.
  const secondDivisionSelected =
    flow === 'competition' && canAddSecondDivision && Boolean(form.secondaryDivision)
  // Sin lista en el formulario se compite Full Power (igual que las casillas).
  const pricedModalities = flow === 'competition' ? (form.modalities ?? ['full_power']) : []
  const extraModalities = extraModalityCount(pricedModalities)
  // Clave estable para dependencias: la lista cambia de identidad en cada render.
  const pricedModalitiesKey = pricedModalities.join(',')
  const registrationChannelPrice = previewCheckoutPrice({
    paymentMethod: form.paymentMethod,
    manualPrice: eventPricing.registrationManual,
    fallback: registrationListPrice,
  }) * registrationCategoryCount
  const secondDivisionFee = secondDivisionSelected
    ? secondDivisionSurcharge(registrationChannelPrice)
    : 0
  const secondDivisionListFee = secondDivisionSelected
    ? secondDivisionSurcharge(registrationListPrice * registrationCategoryCount)
    : 0
  const modalityFee = extraModalitySurcharge(registrationChannelPrice, pricedModalities)
  const modalityListFee = extraModalitySurcharge(
    registrationListPrice * registrationCategoryCount,
    pricedModalities,
  )
  // Lo que se ve al lado de una modalidad sin marcar: el 50% de una inscripción.
  const modalityUnitFee = extraModalitySurcharge(registrationChannelPrice, ['full_power', 'bench'])
  const checkoutListTotal =
    previewCheckoutPrice({
      paymentMethod: form.paymentMethod,
      manualPrice:
        effectivePurchaseType === 'combo'
          ? comboAvailability.offer.manualPrice
          : eventPricing.registrationManual,
      fallback: effectivePurchaseType === 'combo' ? comboAvailability.offer.price : total,
    }) *
      registrationCategoryCount +
    secondDivisionFee +
    modalityFee
  // Con un código aplicado, lo que se cobra es el importe del preview — sea un
  // descuento porcentual o una promo de precio fijo. Mostrar el de lista dejaba
  // el resumen y la barra de checkout diciendo un número que no era el de la
  // orden. El importe definitivo sigue saliendo de la respuesta del POST.
  const activeDiscount = discountPreview ?? publicPromo
  const discountedTotal = Number(activeDiscount?.finalAmount)
  const checkoutTotal =
    activeDiscount?.valid && Number.isFinite(discountedTotal) && discountedTotal > 0
      ? discountedTotal
      : checkoutListTotal
  const wiseBaseUsd = Number(eventPricing.wisePrice) > 0 ? Number(eventPricing.wisePrice) : null
  // La primera modalidad va en la inscripción. Cada una más es su propia línea
  // al 50%, con el nombre: el total no las junta en "N × 50%". Wise cobra en
  // USD con su propio precio, así que ahí no se desglosa en pesos.
  const orderedModalities = normalizeModalities(
    pricedModalities.length ? pricedModalities : ['full_power'],
  )
  const includedModality = orderedModalities[0] ?? 'full_power'
  const extraModalityLines = orderedModalities.slice(1).map((value) => ({
    key: `modality-${value}`,
    label: t('pages.register.breakdownModality', {
      modality: t(`pages.register.modalityOptions.${value}`),
    }),
    amount: modalityUnitFee,
  }))
  // Varias categorías (Submission) multiplican la base: sin desglose, el total
  // duplicado no decía de dónde salía. La línea base nombra cuántas son.
  const checkoutBreakdown =
    (secondDivisionSelected || extraModalityLines.length > 0 || registrationCategoryCount > 1) &&
    form.paymentMethod !== 'wise_transfer'
      ? [
          {
            key: 'base',
            label: t(
              registrationCategoryCount > 1
                ? 'pages.register.breakdownRegistrationCategories'
                : 'pages.register.breakdownRegistrationModality',
              {
                division: form.division,
                modality: t(`pages.register.modalityOptions.${includedModality}`),
                count: registrationCategoryCount,
              },
            ),
            amount: checkoutListTotal - secondDivisionFee - modalityFee,
          },
          ...(secondDivisionSelected
            ? [
                {
                  key: 'second',
                  label: t('pages.register.breakdownSecondDivision', {
                    division: form.secondaryDivision,
                  }),
                  amount: secondDivisionFee,
                },
              ]
            : []),
          ...extraModalityLines,
          ...(checkoutTotal !== checkoutListTotal
            ? [
                {
                  key: 'discount',
                  label: t('pages.register.breakdownDiscount'),
                  amount: checkoutTotal - checkoutListTotal,
                },
              ]
            : []),
        ]
      : null
  const checkoutTotalLabel =
    form.paymentMethod === 'wise_transfer'
      ? wisePriceLabel(
          checkoutTotal,
          locale,
          wiseBaseUsd
            ? priceRegistrationSelection({
                basePrice: wiseBaseUsd,
                secondary: secondDivisionSelected ? form.secondaryDivision : '',
                categoryCount: registrationCategoryCount,
                modalities: pricedModalities,
              }).defaultPrice
            : eventPricing.wisePrice,
        )
      : checkoutTotal
  const catalogCheckoutTotal =
    (effectivePurchaseType === 'combo' ? comboListPrice : registrationListPrice) *
      registrationCategoryCount +
    secondDivisionListFee +
    modalityListFee
  const showChannelCompareTotal =
    (form.paymentMethod === 'manual_link' || form.paymentMethod === 'cash_pitbull') &&
    Number.isFinite(Number(catalogCheckoutTotal)) &&
    Number(catalogCheckoutTotal) > 0 &&
    Number(checkoutTotal) < Number(catalogCheckoutTotal)
  const checkoutCompareTotal = showChannelCompareTotal ? catalogCheckoutTotal : null
  // La promo pública se aplica sola al crear la orden. Sin este preview el
  // checkout anunciaría el precio de lista y cobraría otro. Depende del alcance
  // (combo o inscripción suelta) y del canal, igual que el cupón.
  //
  // Con un cupón en juego no se consulta: gana el cupón (`activeDiscount`), así
  // que era un pedido por cada cambio de paquete o de canal cuyo resultado nadie
  // lee. `discountChecking` entra en la condición porque aplicar o recotizar
  // limpia el preview por un instante, y sin eso la consulta volvía en ese
  // hueco. No se apaga `publicPromo`: sólo se deja de pedir.
  const hasAppliedDiscountCode = discountChecking || discountPreview?.valid === true
  useEffect(() => {
    if (!event?.slug || flow !== 'competition') {
      setPublicPromo(null)
      return undefined
    }
    if (hasAppliedDiscountCode) return undefined
    let cancelled = false
    void (async () => {
      try {
        const preview = await previewDiscountCode({
          appliesTo: effectivePurchaseType === 'combo' ? 'combo' : 'registration',
          eventSlug: event.slug,
          paymentMethod: toApiPaymentMethod(form.paymentMethod),
          secondaryDivision: secondDivisionSelected ? form.secondaryDivision : undefined,
          categories: selectedRegistrationCategories,
          modalities: pricedModalitiesKey ? pricedModalitiesKey.split(',') : [],
        })
        if (!cancelled) setPublicPromo(preview.valid ? preview : null)
      } catch {
        // Una promo que no se pudo consultar no bloquea la compra: se cobra el
        // precio de lista y, si existía, la orden la aplica igual.
        if (!cancelled) setPublicPromo(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [
    effectivePurchaseType,
    event?.slug,
    flow,
    form.paymentMethod,
    selectedRegistrationCategories,
    pricedModalitiesKey,
    form.secondaryDivision,
    hasAppliedDiscountCode,
    secondDivisionSelected,
  ])

  const comboSavings =
    comboAvailability.offer && membershipListPrice + registrationListPrice > comboListPrice
      ? membershipListPrice + registrationListPrice - comboListPrice
      : 0
  const showComboChoice = comboEnabled || comboComingSoon
  const packageLabel = showComboChoice
    ? effectivePurchaseType === 'combo'
      ? t('account.membership.comboTitle')
      : t('account.membership.comboSeparate')
    : ''
  const showEligibilityNote = membershipGatePending && effectivePurchaseType !== 'combo'
  const isPaidCheckout = flow === 'competition' || flow === 'membership'
  // Una inscripción por categoría: lo que suma elegir otra (Submission).
  const registrationUnitPrice = registrationChannelPrice / registrationCategoryCount
  const coachSummaryLabel =
    flow === 'competition' && isCoachAnswerComplete(coachAnswer)
      ? coachAnswer.selfCoached
        ? t('account.personalData.coachSelf')
        : String(coachAnswer.name ?? '').trim()
      : ''
  const emailVerifiedLocally = resendState === 'verified' || verificationCodeState === 'verified'
  const showEmailVerify =
    isPaidCheckout && !emailVerifiedLocally && (emailBlocked || athlete?.emailVerifiedAt === null)
  const documentsPurpose =
    flow === 'membership'
      ? 'membership'
      : effectivePurchaseType === 'combo'
        ? 'combo'
        : 'registration'
  const documentsGate = athlete
    ? documentPackGate(athlete, athlete.documents, {
        purpose: documentsPurpose,
        requiresMembership: event?.requiresMembership === true,
      })
    : { blocked: false, missing: [], complete: true }
  const showDocumentsGate =
    isPaidCheckout &&
    documentsBlockCheckout({
      gate: documentsGate,
      documents: athlete?.documents,
      rejectionPending: documentsBlocked,
    })
  const documentsPackComplete = athlete
    ? isDocumentPackComplete(athlete, athlete.documents).complete
    : true
  const showDocumentsGrandfatheredNotice =
    flow === 'competition' &&
    Boolean(athlete?.documentsGrandfathered) &&
    !documentsPackComplete &&
    !documentsGate.blocked

  useEffect(() => {
    if (!emailBlocked) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    emailVerifyRef.current?.scrollIntoView({
      block: 'start',
      behavior: reduced ? 'auto' : 'smooth',
    })
  }, [emailBlocked])

  useEffect(() => {
    function onVerified() {
      setEmailBlocked(false)
      setResendState('verified')
      setVerificationCodeState('verified')
      setSubmitError('')
    }
    window.addEventListener('plu:email-verified', onVerified)
    return () => window.removeEventListener('plu:email-verified', onVerified)
  }, [])

  useEffect(() => {
    if (flow !== 'competition') {
      setPurchaseType('registration')
      return
    }
    setPurchaseType(comboEnabled ? 'combo' : 'registration')
  }, [comboEnabled, event?.slug, flow])

  useEffect(() => {
    if (!['membership', 'competition'].includes(flow)) {
      setAccessRequirements({ membership: false, registration: false })
      setAccessRequirementsLoading(false)
      setAccessRequirementsError('')
      return undefined
    }
    let active = true
    setAccessRequirementsLoading(true)
    setAccessRequirementsError('')
    fetchRegistrationAccessRequirements({
      eventSlug: flow === 'competition' ? event?.slug : undefined,
    })
      .then((requirements) => {
        if (!active) return
        setAccessRequirements(requirements)
        setAccessRequirementsError('')
      })
      .catch(() => {
        if (!active) return
        setAccessRequirements({ membership: false, registration: false })
        setAccessRequirementsError(t('pages.register.accessGate.requirementsUnavailable'))
      })
      .finally(() => {
        if (active) setAccessRequirementsLoading(false)
      })
    return () => {
      active = false
    }
  }, [
    checkoutAvailability.membershipEnabled,
    checkoutAvailability.membershipManualEnabled,
    checkoutAvailability.registrationEnabled,
    checkoutAvailability.registrationManualEnabled,
    event?.slug,
    flow,
    t,
  ])

  useEffect(() => {
    if (!accessRequirementsLoading && !accessRequirementsError) {
      setSubmitError((current) =>
        current === t('pages.register.accessGate.requirementsChecking') ? '' : current,
      )
    }
  }, [accessRequirementsError, accessRequirementsLoading, t])

  const needsMembershipAccessCode =
    accessRequirements.membership && (flow === 'membership' || effectivePurchaseType === 'combo')
  const needsRegistrationAccessCode = accessRequirements.registration && flow === 'competition'

  /**
   * Tandas privadas que hay que desbloquear antes de dejar pagar. El combo pide
   * las dos contraseñas porque acredita afiliación e inscripción en la misma
   * orden, y el admin puede tener una tanda abierta y la otra cerrada.
   */
  const requiredAccessScopes = useMemo(() => {
    const scopes = []
    if (needsMembershipAccessCode) scopes.push('membership')
    if (needsRegistrationAccessCode) scopes.push('registration')
    return scopes
  }, [needsMembershipAccessCode, needsRegistrationAccessCode])
  // Clave estable para el efecto: comparar el array por identidad lo reabriría
  // en cada render.
  const accessScopeKey = requiredAccessScopes.join('+')
  const accessLocked = requiredAccessScopes.length > 0 && !accessUnlocked

  /**
   * La puerta salta sola apenas se sabe que el checkout está restringido, y
   * vuelve a saltar si cambia lo que hay que desbloquear —pasar de combo a solo
   * inscripción estrena requisitos, así que el desbloqueo anterior no vale.
   */
  useEffect(() => {
    setAccessUnlocked(false)
    setMembershipAccessCode('')
    setRegistrationAccessCode('')
    setAccessGateOpen(accessScopeKey.length > 0)
  }, [accessScopeKey])

  function handleAccessUnlock({ membershipCode, registrationCode }) {
    setMembershipAccessCode(membershipCode)
    setRegistrationAccessCode(registrationCode)
    setAccessUnlocked(true)
    setAccessGateOpen(false)
  }

  // Mercado Pago es el canal inicial. Transferencia y efectivo requieren una
  // habilitación explícita de ambos alcances para el combo — salvo que el
  // código aplicado destrabe ese canal puntualmente. Cada canal se decide por
  // separado: un código puede abrir sólo transferencia, sólo efectivo o los dos.
  //
  // Con eventSlug, `accessRequirements.paymentChannels` ya viene intersectado
  // con el perfil del evento (registration/ticket). Membership sigue leyendo
  // la matriz de plataforma vía checkoutAvailability / accessRequirements.
  const registrationAvailability = accessRequirements.paymentChannels
    ? { paymentChannels: accessRequirements.paymentChannels }
    : checkoutAvailability
  // Qué conceptos cobra esta orden. La afiliación solo entra en el combo (o en
  // el flujo de afiliación): una inscripción sola la valida el servidor
  // únicamente contra el concepto "inscripción" (`POST /me/registrations`), con
  // las aperturas del evento ya aplicadas. Exigir también el casillero de
  // afiliación escondía transferencia y efectivo —cerrados por defecto para
  // afiliación— a quien ya está afiliado, aunque el evento los abriera.
  const chargesMembership = flow === 'membership' || effectivePurchaseType === 'combo'
  const chargesRegistration = flow === 'competition'
  const legacyManualChannelsOpenGlobally =
    (!chargesMembership || checkoutAvailability.membershipManualEnabled !== false) &&
    (flow !== 'competition' || checkoutAvailability.registrationManualEnabled !== false) &&
    // accessRequirements todavía no resolvió (arranca undefined): con !==
    // false acá el selector mostraría transferencia/efectivo un instante y
    // los sacaría al terminar de cargar, el mismo flash-y-409 que
    // `manualChannelEnabled` evita en MembershipPurchaseSection.
    (!chargesMembership || accessRequirements.membershipManualEnabled === true) &&
    (flow !== 'competition' || accessRequirements.registrationManualEnabled === true)
  const paymentChannels = checkoutAvailability.paymentChannels
  const hasPaymentChannelMatrix = Boolean(paymentChannels)
  const channelEnabledForFlow = (channel) => {
    if (hasPaymentChannelMatrix) {
      const membershipOpen = paymentChannels.membership?.[channel] === true
      // Registration usa la matriz ya cruzada con el perfil del evento cuando viene
      // en accessRequirements; si no, cae a la de plataforma.
      const registrationOpen =
        registrationAvailability.paymentChannels?.registration?.[channel] === true
      return (!chargesMembership || membershipOpen) && (!chargesRegistration || registrationOpen)
    }
    return legacyManualChannelsOpenGlobally
  }
  const mercadoPagoOpen =
    (!chargesMembership || channelOpen(checkoutAvailability, 'membership', 'mercado_pago')) &&
    (!chargesRegistration ||
      channelOpen(registrationAvailability, 'registration', 'mercado_pago'))
  // Wise nunca cobra afiliación ni combo (el servidor lo rechaza y el combo lo
  // excluye más abajo): solo cuenta el casillero de inscripción.
  const wiseOpen =
    flow === 'competition' && channelOpen(registrationAvailability, 'registration', 'wise_transfer')
  // El aviso de «tu código no se paga con Mercado Pago» solo tiene sentido si
  // la pasarela estaba abierta para este flujo.
  const codeClosesMercadoPago =
    discountPreview?.valid && discountPreview.mercadoPagoEnabled === false && mercadoPagoOpen
  const resolvedChannels = resolvePromotionPaymentChannels({
    policy: discountPreview,
    mercadoPagoOpen,
    bankTransferOpen: channelEnabledForFlow('bank_transfer'),
    cashPitbullOpen: channelEnabledForFlow('cash_pitbull'),
    wiseTransferOpen: wiseOpen,
  })
  const transferEnabled = resolvedChannels.bankTransfer
  const cashEnabled = resolvedChannels.cashPitbull
  const manualPaymentEnabled = transferEnabled || cashEnabled
  const codeChannels = discountPreview?.manualChannels ?? []
  /**
   * Mercado Pago dejó de ser incondicional: se cierra por concepto desde
   * Administración igual que los canales manuales. El combo necesita la
   * pasarela abierta en los dos conceptos.
   *
   * Un cupón no la reabre —para eso sólo sirven los canales manuales—, pero sí
   * la puede cerrar: un código pactado a un precio que sólo cierra por
   * transferencia o en efectivo viaja con `mercadoPagoEnabled: false`
   * (20260908100000) y la RPC rechaza la orden con PLU28. Ofrecer la pasarela
   * ahí sería mandar al atleta contra un 409.
   *
   * Default abierto (`!== false`) a propósito: mientras la disponibilidad no
   * resolvió, cerrar la pasarela dejaría la pantalla sin ningún medio, y el 409
   * del backend sigue siendo la última palabra.
   */
  const mercadoPagoEnabled = resolvedChannels.mercadoPago
  // Wise tiene interruptor propio sin codigo; un codigo aplicado lo cierra
  // porque hoy no existe una opcion Wise dentro de su lista de medios.
  const wiseEnabled = resolvedChannels.wiseTransfer
  const wiseAvailableForPurchase = wiseEnabled && effectivePurchaseType !== 'combo'
  // Las etiquetas de precio de cada medio incluyen las categorías y los
  // recargos (segunda división, modalidades extra): el número que se cobra.
  const withSelectionPrice = (amount) =>
    amount === null || amount === undefined
      ? amount
      : priceRegistrationSelection({
          basePrice: amount,
          secondary: secondDivisionSelected ? form.secondaryDivision : '',
          categoryCount: registrationCategoryCount,
          modalities: pricedModalities,
        }).defaultPrice
  const selectionExtras = (registrationAmount) => {
    const priced = priceRegistrationSelection({
      basePrice: registrationAmount,
      secondary: secondDivisionSelected ? form.secondaryDivision : '',
      categoryCount: registrationCategoryCount,
      modalities: pricedModalities,
    })
    return priced.surcharge + priced.modalitySurcharge
  }
  const comboHasExtras =
    secondDivisionSelected || extraModalities > 0 || registrationCategoryCount > 1
  const competitionPaymentMethods =
    flow === 'competition'
      ? buildRegisterPaymentMethods({
          cashEnabled,
          comboOffer:
            comboAvailability.offer && comboHasExtras
              ? {
                  ...comboAvailability.offer,
                  price:
                    Number(comboAvailability.offer.price) * registrationCategoryCount +
                    selectionExtras(registrationListPrice),
                  manualPrice:
                    comboAvailability.offer.manualPrice == null
                      ? comboAvailability.offer.manualPrice
                      : Number(comboAvailability.offer.manualPrice) * registrationCategoryCount +
                        selectionExtras(eventPricing.registrationManual ?? registrationListPrice),
                }
              : comboAvailability.offer,
          locale,
          mercadoPagoEnabled,
          registrationManualPrice: withSelectionPrice(eventPricing.registrationManual),
          registrationPrice: withSelectionPrice(registrationListPrice),
          registrationWisePrice:
            Number(eventPricing.wisePrice) > 0
              ? withSelectionPrice(eventPricing.wisePrice)
              : eventPricing.wisePrice,
          purchaseType: effectivePurchaseType,
          t,
          transferEnabled,
          wiseEnabled,
        })
      : []
  const selectedMethodEnabled =
    form.paymentMethod === 'manual_link'
      ? transferEnabled
      : form.paymentMethod === 'cash_pitbull'
        ? cashEnabled
        : form.paymentMethod === 'wise_transfer'
          ? wiseAvailableForPurchase
          : mercadoPagoEnabled

  // El medio elegido dejó de estar disponible mientras la pantalla estaba
  // abierta —canal cerrado desde el panel, o un código que no habilita ese
  // canal—: la selección cae al primero que quede abierto, para que el
  // formulario no envíe un medio que el backend va a rechazar. Ya no se asume
  // Mercado Pago: la pasarela también se puede cerrar.
  const firstOpenMethod = mercadoPagoEnabled
    ? 'mercado_pago'
    : transferEnabled
      ? 'manual_link'
      : cashEnabled
        ? 'cash_pitbull'
        : wiseAvailableForPurchase
          ? 'wise_transfer'
          : null
  useEffect(() => {
    // `applyDiscountCode` limpia `discountPreview` antes de pedir el precio
    // del canal nuevo (`discountChecking`): sin esta guarda, elegir un medio
    // que el código destraba (p. ej. transferencia) se revertía solo a
    // Mercado Pago en ese hueco, antes de que la recotización volviera a
    // abrirlo.
    if (selectedMethodEnabled || !firstOpenMethod || discountChecking) return
    onUpdateForm({ target: { name: 'paymentMethod', value: firstOpenMethod } })
  }, [firstOpenMethod, selectedMethodEnabled, onUpdateForm, discountChecking])
  const stepErrorsVisible =
    flow === 'profile' &&
    profileErrorStepIndex === profileStepIndex &&
    (profileStepIndex === 0 || profileSubmitAttempted)

  const visibleErrors = useMemo(() => {
    if (flow !== 'profile') return errors
    return Object.fromEntries(
      Object.entries(errors).filter(
        ([field, message]) => Boolean(message) && (touched[field] || stepErrorsVisible),
      ),
    )
  }, [errors, flow, stepErrorsVisible, touched])

  // La inscripción que pagó esta orden. Mismo criterio que la afiliación: la
  // credencial del torneo se emite cuando el ingreso ya está habilitado, no
  // cuando existe la orden.
  const orderRegistration = registrations.find(
    (item) => visibleOrder?.paymentId && item.paymentOrderId === visibleOrder.paymentId,
  )
  const registrationAdmitted = isRegistrationAdmitted(orderRegistration?.status)

  const cardData =
    visibleOrder && flow === 'competition' && registrationAdmitted
      ? {
          athleteName: visibleOrder.athleteName,
          athleteCode: memberCode,
          athletePhotoUrl: athlete?.photoUrl,
          qrCode: credentialCode,
          eventTitle: event?.title,
          eventDate: competitionEventDay,
          eventVenue: event?.venue,
          eventLocation: event?.location,
          category: form.category,
          division: form.division,
          eventSlug: event?.slug,
          variant: 'event',
        }
      : // La credencial se emite recién cuando la afiliación cubre HOY, no
        // cuando existe la orden. `credentialToken` nace con la cuenta, así que
        // sin este gate la pantalla de confirmación ofrecía "Ver credencial"
        // con un QR funcional mientras la orden seguía en `pendiente`: por
        // transferencia eso son días entre el alta y la acreditación.
        visibleOrder && flow === 'membership' && currentMembership
        ? {
            athleteName: visibleOrder.athleteName,
            athleteCode: memberCode,
            athletePhotoUrl: athlete?.photoUrl,
            qrCode: credentialCode,
            membershipExpiration: formatShortDate(currentMembership.expirationDate, locale),
            variant: 'membership',
            eventSlug: 'afiliacion',
          }
        : null

  function changeField(event) {
    const field = event.target.name
    onUpdateForm(event)
    if (field === 'gym' && confirmedGymNameRef.current !== String(event.target.value ?? '').trim()) {
      confirmedGymNameRef.current = ''
    }
    if (field === 'country') {
      // La nacionalidad define qué documento se pide. Al cambiarla, el valor
      // ya tipeado puede quedar inválido (letras en un DNI), así que se sanea
      // hacia el formato del país elegido y el error de formato se replantea.
      if (form.documentId) {
        const clean =
          event.target.value === 'Argentina'
            ? form.documentId.replace(/[^\d]/g, '')
            : form.documentId
        onUpdateForm({ target: { name: 'documentId', value: clean } })
      }
      if (errors.documentId) setErrors((current) => ({ ...current, documentId: '' }))
    }
    if (errors[field]) setErrors((current) => ({ ...current, [field]: '' }))
    setSubmitError('')
    setEmailBlocked(false)
  }

  // Divisiones: las casillas (edad / Open) se traducen a `division` (la que paga el
  // 100%) y `secondaryDivision` (Open al 50%), que es lo que viaja a la API.
  function changeDivisionChoice(value, checked) {
    const current = choicesFromDivisions(
      { division: form.division, secondaryDivision: form.secondaryDivision },
      ageDivision.suggested,
    )
    const next = {
      natural: ageDivision.suggested,
      age: value === 'age' ? checked : current.age,
      open: value === 'open' ? checked : current.open,
    }
    const { division, secondaryDivision } = divisionsFromChoices(next)
    changeField({ target: { name: 'division', value: division } })
    changeField({ target: { name: 'secondaryDivision', value: secondaryDivision } })
  }

  function changeModalities(value) {
    changeField({
      target: { name: 'modalities', value: toggleModality(form.modalities ?? ['full_power'], value) },
    })
  }

  function changeRegistrationCategory(value, checked) {
    const next = checked
      ? [...new Set([...selectedRegistrationCategories, value])]
      : selectedRegistrationCategories.filter((category) => category !== value)
    changeField({ target: { name: 'categories', value: next } })
    changeField({ target: { name: 'category', value: next[0] ?? '' } })
  }

  function ensureGymNameConfirmed(resume) {
    const gymName = String(form.gym ?? '').trim()
    if (
      !gymsReady ||
      !isNewGymName(gyms, gymName) ||
      confirmedGymNameRef.current === gymName
    ) {
      return true
    }

    pendingGymResumeRef.current = resume
    setPendingGymConfirmation(gymName)
    return false
  }

  function cancelGymNameConfirmation() {
    pendingGymResumeRef.current = null
    setPendingGymConfirmation('')
    window.requestAnimationFrame(() => document.querySelector('[name="gym"]')?.focus())
  }

  function confirmGymName() {
    const gymName = pendingGymConfirmation
    const resume = pendingGymResumeRef.current
    confirmedGymNameRef.current = gymName
    pendingGymResumeRef.current = null
    setPendingGymConfirmation('')
    void resume?.()
  }

  function takenMessage(field) {
    if (field === 'email') return t('pages.register.emailTaken')
    if (field === 'documentId') return t('pages.register.documentTaken')
    return t('pages.register.accountExists')
  }

  async function checkAvailabilityForField(field, value) {
    if (field !== 'email' && field !== 'documentId') return
    const requestId = ++availabilityRequestRef.current
    try {
      const availability = await checkAthleteAvailability(
        field === 'email' ? { email: value } : { documentId: value },
      )
      if (requestId !== availabilityRequestRef.current) return

      const taken = field === 'email' ? availability.emailTaken : availability.documentTaken
      setErrors((current) => ({
        ...current,
        [field]: taken ? takenMessage(field) : '',
      }))
    } catch {
      // Fail-open: si el check cae, el submit del alta sigue siendo la red de seguridad.
    }
  }

  async function blurField(event) {
    const field = event.target.name
    if (!field) return

    // Radios: el value del option enfocado no implica selección; usamos el estado del form.
    const rawValue = event.target.type === 'radio' ? (form[field] ?? '') : event.target.value
    const value = String(rawValue ?? '').trim()
    setTouched((current) => ({ ...current, [field]: true }))

    // Vacío: no avisar formato hasta Continuar/enviar; limpia error previo.
    if (!value) {
      setErrors((current) => (current[field] ? { ...current, [field]: '' } : current))
      return
    }

    const snapshot = { ...form, [field]: rawValue }
    const validation =
      flow === 'competition'
        ? validateCompetitionFields(snapshot, [field], t, competitionValidationContext)
        : flow === 'profile'
          ? validateAthleteFields(snapshot, [field], t)
          : null

    if (!validation) return

    const fieldError = validation.errors[field] ?? ''
    setErrors((current) => ({
      ...current,
      [field]: fieldError,
    }))

    // Formato OK: preguntamos al backend si email/documento ya están tomados.
    if (!fieldError && flow === 'profile') {
      await checkAvailabilityForField(field, value)
    }
  }

  async function ensureStepAvailability(fields) {
    const payload = {}
    if (fields.includes('email') && form.email) payload.email = form.email
    if (fields.includes('documentId') && form.documentId) payload.documentId = form.documentId
    if (!payload.email && !payload.documentId) return {}

    try {
      const availability = await checkAthleteAvailability(payload)
      const takenErrors = {}
      if (availability.emailTaken) takenErrors.email = takenMessage('email')
      if (availability.documentTaken) takenErrors.documentId = takenMessage('documentId')
      return takenErrors
    } catch {
      return {}
    }
  }

  function focusFirstError(stepErrors) {
    const firstField = Object.keys(stepErrors)[0]
    if (!firstField) return
    const node = document.querySelector(`[name="${firstField}"]`)
    if (!node) return
    // `focus()` a secas no alcanzaba: en el checkout de competencia los campos
    // de división, categoría y peso viven muy por encima de la barra de pago, y
    // el nodo que lleva el `name` de un ChoiceField es un radio que puede no ser
    // enfocable. Cuando el foco no prende, el navegador no scrollea y el error
    // queda pintado fuera del viewport — el atleta ve un botón que no responde.
    node.focus?.({ preventScroll: true })
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    node.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' })
  }

  function selectProfileStep(index) {
    if (!profileProgress) return
    if (!canSelectProfileStep(index, profileStepIndex, profileProgress.steps)) return
    setWizardDirection(index >= profileStepIndex ? 1 : -1)
    setProfileStepIndex(index)
    setErrors({})
    setTouched({})
    setProfileErrorStepIndex(null)
    setProfileSubmitAttempted(false)
    setSubmitError('')
  }

  async function advanceProfileStep() {
    if (advancing) return
    const step = profileSteps[profileStepIndex]
    const validation = validateAthleteFields(form, step.fields, t)
    if (!validation.success) {
      setErrors(validation.errors)
      setTouched((current) => ({
        ...current,
        ...Object.fromEntries(step.fields.map((field) => [field, true])),
      }))
      setProfileErrorStepIndex(profileStepIndex)
      focusFirstError(validation.errors)
      return
    }

    if (
      step.fields.includes('gym') &&
      !ensureGymNameConfirmed(() => advanceProfileStep())
    ) {
      return
    }

    // `ensureStepAvailability` es una llamada a la API: sin estado ocupado el
    // botón quedaba mudo y se podía disparar el chequeo varias veces.
    setAdvancing(true)
    let takenErrors
    try {
      takenErrors = await ensureStepAvailability(step.fields)
    } finally {
      setAdvancing(false)
    }
    if (Object.keys(takenErrors).length) {
      setErrors((current) => ({ ...current, ...takenErrors }))
      setTouched((current) => ({
        ...current,
        ...Object.fromEntries(Object.keys(takenErrors).map((field) => [field, true])),
      }))
      setProfileErrorStepIndex(profileStepIndex)
      focusFirstError(takenErrors)
      return
    }

    setErrors({})
    setTouched({})
    setProfileErrorStepIndex(null)
    setProfileSubmitAttempted(false)
    setSubmitError('')
    setWizardDirection(1)
    setProfileStepIndex((current) => Math.min(current + 1, profileSteps.length - 1))
  }

  function goBackProfileStep() {
    setWizardDirection(-1)
    setProfileStepIndex((current) => Math.max(current - 1, 0))
    setErrors({})
    setTouched({})
    setProfileErrorStepIndex(null)
    setProfileSubmitAttempted(false)
    setSubmitError('')
  }

  function applyRegisterSubmitResult(result, { requestedPaymentMethod } = {}) {
    if (result?.error) {
      // El rescate ("¿problemas para pagar?") es para fallas de la pasarela o
      // de red. Un 4xx es una regla de negocio (cupo lleno, solo anuncio,
      // falta la modalidad): ofrecer transferencia ahí era engañoso.
      const businessRejection = result.status >= 400 && result.status < 500
      const canRecoverPayment =
        requestedPaymentMethod === 'mercado_pago' &&
        isPaidCheckout &&
        !result.fields &&
        !businessRejection &&
        result.code !== 'EMAIL_NOT_VERIFIED' &&
        result.code !== 'ATHLETE_DOCUMENTS_INCOMPLETE' &&
        result.code !== 'PLU08'
      if (canRecoverPayment) {
        showPaymentRecovery({ stage: 'order' })
      }
      const fieldErrors = {}
      if (result.fields?.email === 'taken') fieldErrors.email = takenMessage('email')
      if (result.fields?.documentId === 'taken') fieldErrors.documentId = takenMessage('documentId')

      if (Object.keys(fieldErrors).length) {
        setErrors((current) => ({ ...current, ...fieldErrors }))
        setTouched((current) => ({
          ...current,
          ...Object.fromEntries(Object.keys(fieldErrors).map((field) => [field, true])),
        }))
        if (flow === 'profile') {
          setProfileStepIndex(0)
          setProfileErrorStepIndex(0)
        }
        focusFirstError(fieldErrors)
      }
      setSubmitError(
        result.code === 'PLU08' ? t('pages.register.alreadyRegisteredPaid') : result.error,
      )
      setMembershipPaymentInProgress(Boolean(result.resumeMembershipPayment))
      setEmailBlocked(result.code === 'EMAIL_NOT_VERIFIED')
      setDocumentsBlocked(result.code === 'ATHLETE_DOCUMENTS_INCOMPLETE')
      if (result.code === 'COACH_REQUIRED') {
        setCoachForced(true)
        setErrors((current) => ({ ...current, coach: t('pages.register.coachRequired') }))
      }
      setResendState('idle')
      return
    }
    setPaymentRecovery(null)
    if (flow === 'competition') {
      const method = result?.createdOrder?.paymentMethod ?? result?.payment?.method
      if (
        method === 'manual_link' &&
        result?.createdOrder?.manualPaymentChannel !== 'cash_pitbull'
      ) {
        setChangingMethod(false)
        setTransferOrderId(result?.createdOrder?.paymentId ?? result?.payment?.id ?? null)
        setTransferOpen(true)
      } else if (requestedPaymentMethod === 'manual_link') {
        setChangingMethod(true)
        setSubmitError(t('pages.register.paymentMethodLocked'))
      } else {
        setChangingMethod(false)
      }
    }
    // flow === 'profile': sin navegación automática. `visibleOrder` pasa a
    // reflejar la cuenta recién creada y la pantalla de bienvenida
    // (RegisterProfileWelcome) es la que dispara el paso a 'profile'.
  }

  /** Sin entrenador (o "me entreno solo/a") no se crea la orden del torneo. */
  function withCoachValidation(validation) {
    if (!asksCoach || committedCompetitionRegistration || isCoachAnswerComplete(coachAnswer)) {
      return validation
    }
    const message = t('pages.register.coachRequired')
    const errors = { ...(validation.errors ?? {}), coach: message }
    return {
      ...validation,
      success: false,
      errors,
      error: validation.success ? message : validation.error,
    }
  }

  /** Lo que viaja con la orden: sólo si el torneo lo pide. */
  function coachForOrder() {
    return asksCoach && isCoachAnswerComplete(coachAnswer)
      ? coachAnswerPayload(coachAnswer)
      : undefined
  }

  async function submit(eventObject) {
    eventObject.preventDefault()
    // Un clic ignorado tiene que decir por qué. Este guard existe para que un
    // doble clic no cree dos órdenes, pero como `return` pelado convertía al
    // CTA en un botón muerto: si el ref quedaba en `true`, la pantalla no
    // volvía a responder nunca y no había nada que lo explicara.
    if (submitting || submissionInFlightRef.current) {
      setSubmitError(t('pages.register.submitInFlight'))
      return
    }
    if (checkoutFlowsLocked) {
      setSubmitError(t('pages.register.checkoutSoon'))
      return
    }
    if (accessRequirementsLoading) {
      setSubmitError(t('pages.register.accessGate.requirementsChecking'))
      return
    }
    if (accessRequirementsError) {
      setSubmitError(accessRequirementsError)
      return
    }
    // Puerta de tanda privada: sin contraseña validada no se dispara el pago.
    // El backend igual la vuelve a pedir al crear la orden; esto evita que el
    // atleta llegue hasta Mercado Pago para recibir un 403.
    if (accessLocked) {
      setAccessGateOpen(true)
      return
    }
    submissionInFlightRef.current = true
    if (flow === 'profile') setProfileSubmitAttempted(true)

    const validation = withCoachValidation(
      flow === 'profile'
        ? validateAthleteForm(form, t)
        : flow === 'competition'
          ? validateCompetitionForm(form, t, competitionValidationContext)
          : validateMembershipForm(form, t),
    )

    if (!validation.success) {
      setErrors(validation.errors)
      focusFirstError(validation.errors)

      if (flow === 'profile') {
        const errorStepIndex = profileSteps.findIndex((step) =>
          step.fields.some((field) => validation.errors[field]),
        )
        if (errorStepIndex >= 0) {
          setProfileStepIndex(errorStepIndex)
          setProfileErrorStepIndex(errorStepIndex)
          setTouched((current) => ({
            ...current,
            ...Object.fromEntries(
              profileSteps[errorStepIndex].fields.map((field) => [field, true]),
            ),
          }))
        }
      } else {
        setTouched((current) => ({
          ...current,
          ...Object.fromEntries(Object.keys(validation.errors).map((field) => [field, true])),
        }))
        // El checkout no es un wizard: los campos de la inscripción quedan
        // arriba y la barra de pago abajo, así que un error de validación se
        // pintaba a varias pantallas de distancia del botón que lo disparó. Sin
        // este cartel —que sale justo encima del CTA— el submit corta en
        // silencio y "Continuar al pago" parece un botón roto. Pasó con una
        // cuenta sin división, categoría ni peso cargados en su ficha: el
        // formulario nacía vacío y el pago nunca arrancaba.
        // Con varios campos mal, el cartel decía solo el primero: corregirlo y
        // volver a tocar el botón revelaba el siguiente. Ahora los lista.
        const messages = [...new Set(Object.values(validation.errors).filter(Boolean))]
        if (messages.length > 1) {
          const summary = t('pages.register.fixErrorsSummary', { count: messages.length })
          setSubmitErrorDetails({ message: summary, items: messages })
          setSubmitError(summary)
        } else {
          setSubmitError(validation.error)
        }
      }

      submissionInFlightRef.current = false
      return
    }

    if (flow === 'profile') {
      const takenErrors = await ensureStepAvailability(['email', 'documentId'])
      if (Object.keys(takenErrors).length) {
        setErrors((current) => ({ ...current, ...takenErrors }))
        setTouched((current) => ({
          ...current,
          ...Object.fromEntries(Object.keys(takenErrors).map((field) => [field, true])),
        }))
        setProfileStepIndex(0)
        setProfileErrorStepIndex(0)
        focusFirstError(takenErrors)
        submissionInFlightRef.current = false
        return
      }
    }

    if (flow === 'profile' && !ensureGymNameConfirmed(() => submit(eventObject))) {
      submissionInFlightRef.current = false
      return
    }

    // Un reintento reemplaza el estado anterior: el usuario ve el progreso
    // actual y, si vuelve a fallar, el nuevo motivo. Nunca queda un error viejo
    // -- ni el acuse de la cancelacion anterior -- conviviendo con una
    // operacion que ya esta en curso.
    setSubmitError('')
    setSubmitNotice('')
    setMembershipPaymentInProgress(false)
    setEmailBlocked(false)
    setDocumentsBlocked(false)
    if (documentsGate.blocked) {
      setDocumentsBlocked(true)
      setSubmitError(t('pages.register.documentsIncompleteLead'))
      submissionInFlightRef.current = false
      return
    }
    setSubmitting(true)
    let result
    try {
      result = await onSubmit(eventObject, event, {
        purchaseType: effectivePurchaseType,
        paymentMethod: form.paymentMethod,
        discountCode: ['registration', 'combo'].includes(effectivePurchaseType)
          ? discountPreview?.code
          : undefined,
        membershipAccessCode,
        registrationAccessCode,
        // El servidor vuelve a exigirlo: destrabar el paquete en pantalla no
        // alcanza para comprarlo.
        comboAccessCode: effectivePurchaseType === 'combo' ? comboCode || undefined : undefined,
        // Las categorías que se ven marcadas, no `form.categories`: en un evento
        // común queda en su default y mandaba otra categoría que la elegida.
        categories: selectedRegistrationCategories,
        coach: coachForOrder(),
      })
    } catch (error) {
      result = { error: error?.message ?? t('common.errorMessage') }
    } finally {
      setSubmitting(false)
      submissionInFlightRef.current = false
    }
    applyRegisterSubmitResult(result, { requestedPaymentMethod: form.paymentMethod })
  }

  async function switchToTransfer() {
    // Mismas dos puertas que `submit`, y por el mismo motivo: acá también
    // salían con un `return` pelado —`checkoutFlowsLocked` incluido, que del
    // otro lado sí tenía cartel—, así que "Pagar por transferencia" podía no
    // hacer nada sin decir por qué.
    if (submitting || submissionInFlightRef.current) {
      setSubmitError(t('pages.register.submitInFlight'))
      return
    }
    if (checkoutFlowsLocked) {
      setSubmitError(t('pages.register.checkoutSoon'))
      return
    }
    if (accessRequirementsLoading) {
      setSubmitError(t('pages.register.accessGate.requirementsChecking'))
      return
    }
    if (accessRequirementsError) {
      setSubmitError(accessRequirementsError)
      return
    }
    // Cambiar a transferencia también crea la orden: la misma puerta aplica.
    if (accessLocked) {
      setAccessGateOpen(true)
      return
    }
    const coachCheck = withCoachValidation({ success: true, errors: {} })
    if (!coachCheck.success) {
      setErrors((current) => ({ ...current, ...coachCheck.errors }))
      setSubmitError(coachCheck.error)
      focusFirstError(coachCheck.errors)
      return
    }
    submissionInFlightRef.current = true
    onUpdateForm({ target: { name: 'paymentMethod', value: 'manual_link' } })
    setSubmitError('')
    setSubmitNotice('')
    setMembershipPaymentInProgress(false)
    setEmailBlocked(false)
    setSubmitting(true)
    let result
    try {
      result = await onSubmit({ preventDefault() {} }, event, {
        purchaseType: effectivePurchaseType,
        paymentMethod: 'manual_link',
        discountCode: ['registration', 'combo'].includes(effectivePurchaseType)
          ? discountPreview?.code
          : undefined,
        membershipAccessCode,
        registrationAccessCode,
        // El servidor vuelve a exigirlo: destrabar el paquete en pantalla no
        // alcanza para comprarlo.
        comboAccessCode: effectivePurchaseType === 'combo' ? comboCode || undefined : undefined,
        // Las categorías que se ven marcadas, no `form.categories`: en un evento
        // común queda en su default y mandaba otra categoría que la elegida.
        categories: selectedRegistrationCategories,
        coach: coachForOrder(),
      })
    } catch (error) {
      result = { error: error?.message ?? t('common.errorMessage') }
    } finally {
      setSubmitting(false)
      submissionInFlightRef.current = false
    }
    applyRegisterSubmitResult(result, { requestedPaymentMethod: 'manual_link' })
  }

  /**
   * Cierra la orden abierta a pedido del atleta y le devuelve el cupón.
   *
   * Es la salida que faltaba: una orden por transferencia que quedó pendiente
   * la reusa el checkout hasta que vence, y si arrastra un cupón consumido el
   * mismo código rebota en el intento siguiente. El backend valida y, cuando
   * dice que no (comprobante adjunto, pago declarado, intento en vuelo), su
   * motivo se muestra tal cual — un "no se puede" sin explicación es el bug
   * que estamos sacando de esta pantalla.
   */
  async function cancelOpenOrder() {
    if (cancellingOrder) {
      setSubmitError(t('pages.register.submitInFlight'))
      return
    }
    const orderId = visibleOrder?.paymentId ?? visibleOrder?.id ?? null
    if (!orderId) {
      setSubmitError(t('pages.register.cancelOrderMissing'))
      return
    }
    setCancellingOrder(true)
    setSubmitError('')
    setSubmitNotice('')
    try {
      await cancelAthletePaymentOrder(orderId)
      // El cupón volvió a estar disponible, pero el preview en pantalla cotizó
      // contra la orden que acaba de morir: se limpia para que el próximo
      // intento lo vuelva a pedir en vez de mandar un importe viejo.
      clearDiscountCode()
      // Mismo cierre que `restartRejectedRegistration`: sin soltar
      // `createdOrder` la pantalla de liquidación sigue mostrando una orden
      // que ya no existe.
      setSettleDeclarationClosed(false)
      setChangingMethod(false)
      setCancelConfirming(false)
      setTransferOpen(false)
      setTransferOrderId(null)
      onClearCreatedOrder?.()
      setSubmitNotice(t('pages.register.cancelOrderDone'))
      // El resto de la app (Mi cuenta, la fila del torneo) escucha este evento
      // para releer los pagos: sin él, `resumableOrder` seguiría resucitando la
      // orden cancelada desde los props.
      window.dispatchEvent(
        new CustomEvent('plu:payment-updated', {
          detail: { orderId, status: 'cancelado' },
        }),
      )
    } catch (error) {
      // El motivo lo escribe la RPC (PLU31..PLU34) y llega como mensaje del
      // ApiError: se muestra tal cual, que es toda la diferencia entre "no se
      // puede" y "no se puede porque ya subiste el comprobante".
      //
      // El 404 es la excepción: no lo escribe la RPC sino el handler de rutas
      // de la API, y "Ruta no encontrada" no es un motivo para el atleta -- es
      // una API sin esta ruta (proceso viejo en local, deploy atrasado). Se
      // traduce a algo que sí puede hacer.
      setSubmitError(
        error?.status === 404
          ? t('pages.register.cancelOrderUnavailable')
          : (error?.message ?? t('common.errorMessage')),
      )
    } finally {
      setCancellingOrder(false)
    }
  }

  function startPaymentMethodChange(nextMethod = 'mercado_pago') {
    setTransferOpen(false)
    setChangingMethod(true)
    setSubmitError('')
    onUpdateForm({ target: { name: 'paymentMethod', value: nextMethod } })
  }

  function cancelPaymentMethodChange() {
    setChangingMethod(false)
    setSubmitError('')
    if (visibleOrder?.paymentMethod) {
      onUpdateForm({ target: { name: 'paymentMethod', value: visibleOrder.paymentMethod } })
    }
  }

  async function resendVerification() {
    setResendState('sending')
    try {
      const result = await resendAthleteVerification()
      if (result?.alreadyVerified) {
        window.dispatchEvent(new CustomEvent('plu:email-verified'))
        return
      }
      setResendState('sent')
    } catch {
      setResendState('error')
    }
  }

  async function verifyEmailCode(event) {
    event?.preventDefault()
    const code = verificationCode.replace(/\D/g, '').slice(0, 8)
    if (code.length !== 8) {
      setVerificationCodeError(t('account.emailVerification.otpInvalid'))
      return
    }

    setVerificationCodeState('verifying')
    setVerificationCodeError('')
    try {
      await verifyAthleteEmailCode(code)
      setVerificationCodeState('verified')
      setResendState('verified')
      window.dispatchEvent(new CustomEvent('plu:email-verified'))
    } catch (error) {
      setVerificationCodeState('idle')
      const apiCode = error?.body?.code ?? error?.code
      setVerificationCodeError(
        apiCode === 'EMAIL_OTP_LOCKED'
          ? t('account.emailVerification.otpLocked')
          : apiCode === 'EMAIL_OTP_EXPIRED'
            ? t('account.emailVerification.otpExpired')
            : t('account.emailVerification.otpInvalid'),
      )
    }
  }

  const membershipOrderConfirmed = flow === 'membership' && visibleOrder
  const membershipConfirmedActive =
    membershipOrderConfirmed && getStatusMeta(visibleOrder.status, t).tone === 'success'
  const profileOrderConfirmed = flow === 'profile' && Boolean(visibleOrder)
  /**
   * La inscripción cierra igual que la afiliación: con el lugar ya admitido la
   * pantalla deja de ser un checkout y pasa a ser una entrega, así que el
   * bloque de confirmación se muda a la columna principal y el estado de orden
   * del aside se apaga. Antes el acuse vivía al pie de esa lista de datos: el
   * dato administrativo se leía primero, la card no se veía nunca y el papel
   * salía desde una columna angosta contra el borde de la pantalla.
   */
  const competitionOrderConfirmed =
    flow === 'competition' && Boolean(visibleOrder) && registrationAdmitted
  const competitionSettling = flow === 'competition' && Boolean(visibleOrder) && !changingMethod

  // Al pasar del formulario al pago, el formulario se achica y el scroll
  // quedaba donde estaba: en mobile la persona terminaba mirando el footer
  // justo cuando tenía que pagar. Se lleva la vista y el foco al panel.
  useEffect(() => {
    const entered = competitionSettling && !wasSettlingRef.current
    wasSettlingRef.current = competitionSettling
    if (!entered || !settleRef.current) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // En mobile el estado de la orden (con las instrucciones de transferencia
    // o efectivo) queda apilado arriba del panel: se arranca desde ahí.
    // Se renderiza en el aside (desktop) y en el contexto mobile: va el visible.
    const status = [...document.querySelectorAll('.register-status--settle')].find(
      (element) => element.getClientRects().length > 0,
    )
    const statusAbove =
      status && status.getBoundingClientRect().top < settleRef.current.getBoundingClientRect().top
    ;(statusAbove ? status : settleRef.current).scrollIntoView?.({
      block: 'start',
      behavior: reduced ? 'auto' : 'smooth',
    })
    settleRef.current.focus({ preventScroll: true })
  }, [competitionSettling])
  /**
   * "Settling" es el rato en que la orden todavía se está cobrando. Con la
   * inscripción ya admitida eso terminó: el brick embebido mostraba
   * "Confirmar pago" sobre una orden paga, debajo del acuse que decía que el
   * lugar estaba confirmado, y arrastraba consigo la barra de total sin borde
   * (`--settling-mp` la deja transparente porque el brick aporta su propio
   * marco). Al cerrarse acá, la barra vuelve a su estado normal de orden
   * liquidada y el contexto mobile deja de ocultarse solo.
   *
   * El corte va por `registrationAdmitted` y no por `cardData`: la card
   * necesita además el token de credencial, y sin él la pantalla seguiría
   * pidiendo pagar algo que ya está pago.
   */
  const mpSettling =
    competitionSettling && visibleOrder.paymentMethod === 'mercado_pago' && !registrationAdmitted

  const showPaymentRecovery = useCallback(
    ({ order = visibleOrder, stage = 'result' } = {}) => {
      setPaymentRecovery({
        amount: order?.amount ?? checkoutTotal,
        concept: order?.concept ?? packageLabel ?? event?.title ?? '',
        currency: order?.currency ?? (form.paymentMethod === 'wise_transfer' ? 'USD' : 'ARS'),
        reference: order?.reference ?? '',
        stage,
      })
    },
    [checkoutTotal, event?.title, form.paymentMethod, packageLabel, visibleOrder],
  )

  const handleMercadoPagoResult = useCallback(
    (response) => {
      const status = paymentUpdateStatus(response?.payment?.status ?? response?.order?.status)
      if (status === 'rechazado' || status === 'cancelado') {
        showPaymentRecovery({ order: response?.order ?? visibleOrder })
      } else if (status === 'aprobado') {
        setPaymentRecovery(null)
      }
    },
    [showPaymentRecovery, visibleOrder],
  )

  const handleMercadoPagoError = useCallback(
    ({ stage } = {}) => {
      showPaymentRecovery({ stage })
    },
    [showPaymentRecovery],
  )

  const registerIntro = profileOrderConfirmed ? (
    <header className="register-intro register-intro--profile register-intro--confirmed">
      <p className="register-intro__eyebrow">{t('pages.register.profileWelcomeEyebrow')}</p>
      <h1 className="register-intro__title">{t('pages.register.profileWelcomeTitle')}</h1>
      <p className="register-intro__desc">{t('pages.register.profileWelcomeDesc')}</p>
    </header>
  ) : membershipOrderConfirmed ? (
    <header className="register-intro register-intro--membership register-intro--confirmed">
      <h1 className="register-intro__title">
        {membershipConfirmedActive
          ? t('pages.register.membershipConfirmedActiveTitle')
          : t('pages.register.membershipConfirmedPendingTitle')}
      </h1>
      <p className="register-intro__desc">
        {membershipConfirmedActive
          ? t('pages.register.membershipConfirmedActiveDesc')
          : t('pages.register.membershipConfirmedPendingDesc')}
      </p>
    </header>
  ) : flow === 'membership' ? (
    <header className="register-intro register-intro--membership">
      <p className="register-intro__eyebrow">{t('pages.register.profileEyebrow')}</p>
      <h1 className="register-intro__title">{t('pages.register.membershipTitle')}</h1>
      <p className="register-intro__desc">{t('pages.register.membershipDesc')}</p>
      {athlete?.fullName ? (
        <div className="register-intro__meta register-intro__meta--membership">
          <strong className="register-intro__athlete">{tidyPersonName(athlete.fullName)}</strong>
        </div>
      ) : null}
    </header>
  ) : flow === 'competition' ? (
    /* Con la inscripción admitida el intro no puede seguir diciendo "definí
       cómo competís y generá tu orden": ese paso ya está cumplido y la
       pantalla se contradecía a sí misma junto al acuse. El título del evento
       se mantiene —es el dato que ubica— y la bajada pasa a nombrar el hecho.
       Los metadatos (atleta, fecha, sede) siguen igual en los dos estados. */
    <header
      className={`register-intro register-intro--competition${
        competitionOrderConfirmed ? ' register-intro--confirmed' : ''
      }`}
    >
      <p className="register-intro__eyebrow">
        {competitionOrderConfirmed
          ? t('pages.register.competitionConfirmedTitle')
          : t('pages.register.competitionEyebrow')}
      </p>
      <h1 className="register-intro__title">{event?.title || content[0]}</h1>
      <p className="register-intro__desc">
        {competitionOrderConfirmed
          ? t('pages.register.competitionConfirmedDesc')
          : competitionSettling
            ? t('pages.register.competitionSettleDesc')
            : t('pages.register.competitionDescShort', { name: athlete?.fullName ?? '' })}
      </p>
      {/* En settle el meta (nombre/fecha/sede) solo suma ruido: el estado de
          la orden y el panel de pago ya ubican al atleta. */}
      {competitionSettling && !registrationAdmitted ? null : (
        <div className="register-intro__meta register-intro__meta--competition">
          {athlete?.fullName ? (
            <strong className="register-intro__athlete">{tidyPersonName(athlete.fullName)}</strong>
          ) : null}
          {competitionEventDay ? (
            <span className="register-intro__fact">
              <CalendarDays size={14} strokeWidth={1.75} aria-hidden />
              {formatShortDate(competitionEventDay, locale)}
            </span>
          ) : null}
          {event?.venue || event?.location ? (
            <span className="register-intro__fact">
              <MapPin size={14} strokeWidth={1.75} aria-hidden />
              {event?.venue || event?.location}
            </span>
          ) : null}
        </div>
      )}
      {/* Solo con el formulario a la vista: la inscripción está abierta para
          este atleta. Con orden o con la venta cerrada, el estado lo dice otro bloque. */}
      {!visibleOrder && !checkoutFlowsLocked && !competitionOrderConfirmed ? (
        <p className="register-intro__status">
          <span className="register-intro__status-dot" aria-hidden />
          {t('pages.register.competitionOpenBadge')}
        </p>
      ) : null}
    </header>
  ) : (
    <header
      className={`register-intro${flow === 'profile' ? ' register-intro--profile' : ''}`.trim()}
    >
      {flow === 'profile' ? (
        <p className="register-intro__eyebrow">{t('pages.register.profileEyebrow')}</p>
      ) : null}
      <h1 className="register-intro__title">{content[0]}</h1>
      <p className="register-intro__desc">{content[1]}</p>
    </header>
  )

  // Un código que cerró la pasarela cambia el escritorio de cobro sin que el
  // atleta haya tocado nada: hay que decir por qué desapareció Mercado Pago.
  const codeChannelHint = codeClosesMercadoPago
    ? t('pages.register.paymentCodeWithoutGatewayHint')
    : ''

  const membershipPaymentHint =
    flow === 'membership' && !visibleOrder
      ? form.paymentMethod === 'manual_link'
        ? t('pages.register.membershipPaymentHintManual')
        : form.paymentMethod === 'wise_transfer'
          ? t('pages.register.paymentWisePriceHint')
          : t('pages.register.membershipPaymentHintMp')
      : ''

  // En competencia sin orden el total vive en el aside + footer: el hint vacío
  // solo sumaba ruido al viewport.
  //
  // Con la inscripción ya admitida este bloque se apaga por completo: la
  // confirmación pasa a la columna principal con su propio ledger, igual que
  // en afiliación. Dejarlo prendido duplicaba referencia e importe y ponía el
  // dato administrativo por encima del hecho.
  const settleOrderStatus = normalizeStatus(visibleOrder?.status)
  const settleOrderTone = settleOrderStatus ? getStatusMeta(settleOrderStatus, t).tone : 'neutral'
  const settleOrderRejected =
    settleDeclarationClosed ||
    settleOrderTone === 'danger' ||
    settleOrderStatus === 'rechazado' ||
    settleOrderStatus === 'cancelado' ||
    orderRegistration?.status === 'cancelada'

  // Orden nueva o distinta: el cierre forzado de una declaración anterior no aplica.
  useEffect(() => {
    setSettleDeclarationClosed(false)
  }, [visibleOrder?.paymentId, visibleOrder?.id])

  function restartRejectedRegistration() {
    setSettleDeclarationClosed(false)
    setChangingMethod(false)
    setTransferOpen(false)
    setTransferOrderId(null)
    onClearCreatedOrder?.()
  }

  const settleCashChannel = visibleOrder?.manualPaymentChannel === 'cash_pitbull'
  const settleDeclared = Boolean(visibleOrder?.manualPaymentDeclaredAt)
  const registerStatus = flow !== 'profile' &&
    visibleOrder &&
    flow !== 'membership' &&
    !competitionOrderConfirmed &&
    !(mpSettling || changingMethod) && (
      <div
        className={`register-status register-status--settle${
          settleOrderRejected ? ' register-status--settle-rejected' : ''
        }`}
      >
        <div className="register-status__body register-status__body--success">
          {flow === 'competition' ? null : (
            <>
              <span className="register-status__name">{visibleOrder.athleteName}</span>
              <strong>{money(visibleOrder.amount, locale)}</strong>
            </>
          )}
          <p>{visibleOrder.concept}</p>
          <StatusPill value={settleOrderStatus ?? visibleOrder.status} />
          {visibleOrder.amount != null && flow === 'competition' ? (
            <strong className="register-status__amount">
              {money(visibleOrder.amount, locale)}
            </strong>
          ) : null}
          <code>{visibleOrder.reference}</code>
          {visibleOrder.paymentMethod === 'mercado_pago' ? null : settleOrderRejected ? (
            <div className="register-status__manual-actions">
              <p className="manual-note">{t('pages.register.settleRejectedNote')}</p>
            </div>
          ) : settleCashChannel ? (
            <div className="register-status__manual-actions">
              <p className="manual-note">
                {settleDeclared
                  ? t('pages.register.cashPitbullDeclaredNote')
                  : t('pages.register.cashPitbullSettleNote', {
                      venue:
                        accessRequirements.cashPayment?.place ||
                        event?.venue ||
                        t('pages.register.cashVenueFallback'),
                    })}
              </p>
              {/* Lugar, dirección, horario y Cómo llegar: antes, una oración. */}
              {settleDeclared ? null : (
                <CashPaymentPlace
                  cashPayment={accessRequirements.cashPayment}
                  event={event}
                  fallback={t('pages.register.cashVenueFallback')}
                />
              )}
            </div>
          ) : flow === 'competition' ? (
            <div className="register-status__manual-actions">
              <p className="manual-note">{t('pages.register.manualNote')}</p>
              <button
                type="button"
                className="card-trigger-btn"
                onClick={() => {
                  setTransferOrderId(visibleOrder.paymentId ?? visibleOrder.id ?? null)
                  setTransferOpen(true)
                }}
              >
                {t('pages.register.transferOpen')}
              </button>
            </div>
          ) : (
            <div className="register-status__manual-actions">
              <p className="manual-note">{t('pages.register.manualNote')}</p>
            </div>
          )}
        </div>
      </div>
    )

  const registerProgress =
    flow === 'profile' && !visibleOrder ? (
      <RegisterProgress
        activeStepIndex={profileStepIndex}
        form={form}
        flow={flow}
        layout="stack"
        profileSteps={profileSteps}
        t={t}
        onStepSelect={selectProfileStep}
      />
    ) : null

  // Se comparte entre el formulario normal y la pantalla de "cambiar método
  // de pago": cancelar un pago no puede dejar al atleta sin forma de tocar
  // el código aplicado ni de cargar uno distinto.
  const discountCodeSection =
    isPaidCheckout && ['registration', 'combo'].includes(effectivePurchaseType) ? (
      <div className="register-discount">
        {!discountPreview && publicPromo ? (
          <p className="register-discount__applied register-discount__applied--public">
            <Tag size={14} aria-hidden />
            {publicPromo.description ||
              t('pages.register.publicPromoApplied', {
                amount: money(publicPromo.discountAmount, locale),
              })}
          </p>
        ) : null}
        {discountPreview ? (
          /* Aplicado: la banda pasa a ser el registro de lo que
             se va a cobrar. El importe y su palabra ("pagás" /
             "ahorrás") se separan porque significan cosas
             distintas según el tipo de código, y un 'access' no
             tiene importe: destraba, no descuenta. */
          <div className="register-discount__applied code-band-record-group">
            <div className="code-band" data-state="applied">
              <span className="code-band__grain" aria-hidden />
              <div className="code-band__frame">
                <div className="code-band__head">
                  <span className="code-band__mark">
                    {t(
                      discountPreview.kind === 'access'
                        ? 'codeBand.markCode'
                        : 'codeBand.markPrice',
                    )}
                  </span>
                  <span className="code-band__status code-band__status--done">
                    {t('codeBand.statusApplied')}
                  </span>
                </div>
                <div className="code-band__row">
                  <span className="code-band__code">{discountPreview.code}</span>
                  {discountPreview.kind === 'access' ? null : (
                    <span className="code-band__amount">
                      <span>
                        {t(
                          ['fixed_price', 'offer'].includes(discountPreview.kind)
                            ? 'codeBand.pay'
                            : 'codeBand.save',
                        )}
                      </span>
                      {money(
                        ['fixed_price', 'offer'].includes(discountPreview.kind)
                          ? discountPreview.finalAmount
                          : discountPreview.discountAmount,
                        locale,
                      )}
                    </span>
                  )}
                </div>
              </div>
            </div>
            {/* El código deja delegar el pago: se dice con el
                código ya aplicado y antes de elegir el medio,
                porque es lo que cambia la decisión de quien
                todavía no juntó la plata. Sólo si además hay un
                canal manual que el atleta pueda declarar. */}
            {discountPreview.financed &&
            (codeChannels.includes('bank_transfer') || codeChannels.includes('cash_pitbull')) ? (
              <p className="code-band-hint">
                {t('pages.register.discountFinanced', {
                  days: discountPreview.financingTermDays,
                })}
              </p>
            ) : null}
            {/* El anuncio del canje se puede volver a abrir:
                sale una sola vez al aplicar el código y ahí están
                los canales, el cupo y la ventana, que no entran
                en la banda. */}
            {revealPromotion ? (
              <button
                type="button"
                className="code-band-detail"
                onClick={() => setRevealOpen(true)}
              >
                <Sparkles size={12} aria-hidden />
                {t('promotionReveal.reopen')}
              </button>
            ) : null}
            <button
              type="button"
              className="code-band-drop"
              onClick={clearDiscountCode}
              disabled={submitting}
            >
              {t('pages.register.discountRemove')}
            </button>
          </div>
        ) : (
          <div className="account-discount">
            <MotionContentSwap swapKey={discountOpen ? 'field' : 'button'} mode="sync">
              {discountOpen ? (
                <div className="account-discount__field">
                  {/* Mientras valida no hay campo —el código pasa a ser
                      registro, ver abajo—, así que tampoco hay label: `htmlFor`
                      apuntaría a un id que no existe. */}
                  {discountChecking ? null : (
                    <label className="visually-hidden" htmlFor="registration-discount-code">
                      {t('pages.register.discountLabel')}
                    </label>
                  )}
                  {/* `data-state` es el contrato de motion de `code-band.css`:
                      el barrido de luz mientras el servidor contesta y el sello
                      de oro cuando la llave se acepta. Sin el atributo el campo
                      del checkout quedaba sin ninguna de las dos, y era la
                      superficie donde el canje decide un precio. */}
                  <div
                    className={`code-band${discountError ? ' code-band--error' : ''}`}
                    data-state={discountChecking ? 'checking' : discountError ? 'error' : 'idle'}
                  >
                    <span className="code-band__grain" aria-hidden />
                    <div className="code-band__frame">
                      <div className="code-band__head">
                        <span className="code-band__mark">{t('codeBand.markCode')}</span>
                        {/* El estado se anuncia: con el chip reducido al
                            spinner, esta ficha es el único lugar donde
                            "Validando" existe como texto. `aria-live` y no
                            `role="status"` para no sumar un segundo nodo con
                            ese rol en una pantalla que ya tiene varios. */}
                        <span
                          aria-live="polite"
                          className={`code-band__status${discountError ? ' code-band__status--error' : ''}`}
                        >
                          {t(
                            discountChecking
                              ? 'codeBand.statusChecking'
                              : discountError
                                ? 'codeBand.statusError'
                                : 'codeBand.statusIdle',
                          )}
                        </span>
                      </div>
                      <div className="code-band__row">
                        {/* Mandado el código, el campo deja de ser campo: un
                            `<input>` no envuelve, así que un código largo
                            quedaba cortado a media palabra justo cuando el
                            atleta quiere leer la llave que mandó. El span usa
                            el `.code-band__code` con `overflow-wrap: anywhere`
                            que la hoja ya tiene para el estado aplicado. */}
                        {discountChecking ? (
                          <span className="code-band__code">{discountCodeInput}</span>
                        ) : (
                          <input
                            id="registration-discount-code"
                            className="code-band__input"
                            type="text"
                            autoComplete="off"
                            spellCheck={false}
                            placeholder={t('pages.register.discountPlaceholder')}
                            value={discountCodeInput}
                            disabled={submitting}
                            onChange={(event) =>
                              setDiscountCodeInput(event.target.value.toUpperCase())
                            }
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                void applyDiscountCode()
                                return
                              }
                              if (event.key === 'Escape') {
                                event.preventDefault()
                                clearDiscountCode()
                              }
                            }}
                          />
                        )}
                        <CodeScanButton
                          disabled={submitting || discountChecking}
                          onScan={(scanned) => {
                            setDiscountCodeInput(scanned)
                            void applyDiscountCode(scanned)
                          }}
                        />
                        {/* Validando, el chip es sólo el spinner: con la
                            palabra puesta el chip se comía el ancho del campo y
                            un código largo quedaba cortado a media palabra. El
                            estado ya lo dice la ficha de arriba. */}
                        <button
                          type="button"
                          className="code-band__chip"
                          disabled={submitting || discountChecking || !discountCodeInput.trim()}
                          onClick={() => applyDiscountCode()}
                          aria-label={
                            discountChecking ? t('pages.register.discountChecking') : undefined
                          }
                        >
                          {discountChecking ? (
                            <LoaderCircle className="code-band__spin" size={16} aria-hidden />
                          ) : (
                            t('pages.register.discountApply')
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="code-band-hint">{t('pages.register.discountHint')}</p>
                  {discountError ? (
                    <p className="code-band-error" role="alert">
                      {discountError}
                    </p>
                  ) : null}
                </div>
              ) : (
                <button
                  type="button"
                  className="code-band-toggle account-discount__toggle"
                  disabled={submitting}
                  onClick={() => {
                    setDiscountOpen(true)
                    setDiscountError('')
                  }}
                >
                  <span className="code-band-toggle__seal" aria-hidden>
                    <KeyRound size={13} />
                  </span>
                  {t('account.membership.discountToggle')}
                </button>
              )}
            </MotionContentSwap>
          </div>
        )}
      </div>
    ) : null

  /**
   * Los datos de la inscripción, en dos bloques del mismo envío: lo que arma
   * el precio y lo que arma las tandas. No hay wizard: el botón sigue siendo
   * uno y los dos bloques quedan visibles.
   *
   * Vive como constante y no dentro del formulario porque "Elegir otro medio"
   * los necesita igual. El POST que reanuda una orden impaga reescribe la
   * selección sobre la inscripción pendiente: mostrando sólo el selector de
   * medio, quien se había equivocado de categoría no tenía más salida que
   * cancelar la orden y volver a empezar.
   */
  const competitionFieldsSection = (
    <>
      {committedCompetitionRegistration ? (
        <p className="register-competition-commitment" role="status">
          {t('pages.register.competitionCommitmentLocked')}
        </p>
      ) : null}
      <div className="register-competition-fields">
        <FormSection
          className="register-stage"
          id="register-stage-entry"
          step={changingMethod ? undefined : '02'}
          title={t('pages.register.competitionEntryTitle')}
          description={t(
            changingMethod
              ? 'pages.register.changePaymentDataDesc'
              : 'pages.register.competitionEntryDesc',
          )}
        >
          <div className="register-competition-fields__group">
        {flow === 'competition' && ageDivision.hasAgeRule ? (
          <div className="register-competition-secondary">
            {ageDivision.suggested === 'Open' ? (
              <p className="register-competition-division-hint">
                {t('pages.register.divisionsOpenOnlyHint')}
              </p>
            ) : !ageDivisionOffered ? (
              <p className="register-competition-division-hint">
                {t('pages.register.divisionsEventOpenOnly')}
              </p>
            ) : (
              <SelectableCardGroup
                className="register-competition-choice register-competition-choice--division"
                columns="wide"
                disabled={Boolean(committedCompetitionRegistration)}
                error={errors.division}
                hint={t('pages.register.divisionsHint')}
                label={t('pages.register.divisions')}
                name="divisions"
                type="checkbox"
                values={[
                  ...(divisionChoices.age ? ['age'] : []),
                  ...(divisionChoices.open ? ['open'] : []),
                ]}
                onChange={changeDivisionChoice}
                options={[
                  {
                    value: 'age',
                    title: ageDivision.suggested,
                    ariaLabel: t('pages.register.divisionAgeOption', {
                      division: ageDivision.suggested,
                    }),
                    description: t('pages.register.divisionAgeCardDesc'),
                  },
                  {
                    value: 'open',
                    title: t('pages.register.divisionOpenOption'),
                    // Con la de edad marcada, Open es la segunda y paga el 50%.
                    ariaLabel: divisionChoices.age
                      ? t('pages.register.divisionOpenFee', {
                          amount: money(secondDivisionSurcharge(registrationChannelPrice), locale),
                        })
                      : t('pages.register.divisionOpenOption'),
                    description: t('pages.register.divisionOpenCardDesc'),
                    meta: divisionChoices.age
                      ? t('pages.register.optionAdds', {
                          amount: money(secondDivisionSurcharge(registrationChannelPrice), locale),
                        })
                      : '',
                    metaTone: 'add',
                  },
                ]}
              />
            )}
          </div>
        ) : (
          <SelectableCardGroup
            className="register-competition-choice register-competition-choice--division"
            disabled={Boolean(committedCompetitionRegistration)}
            error={errors.division}
            label={t('pages.register.division')}
            name="division"
            value={form.division}
            onBlur={blurField}
            onChange={changeField}
            options={divisionOptions
              .filter((option) => optionValue(option) !== '')
              .map((option) => ({ value: optionValue(option), title: optionLabel(option) }))}
          />
        )}
        {/* Con la inscripción ya asentada se muestra lo que eligió (controles
            deshabilitados), aunque el torneo después haya acotado la oferta. */}
        {submissionCategoriesEnabled ? (
          <SelectableCardGroup
            className="register-competition-choice register-competition-choice--category"
            columns="compact"
            disabled={Boolean(committedCompetitionRegistration)}
            error={errors.category}
            hint={t('pages.register.categoryMultipleHint')}
            label={t('pages.register.category')}
            name="categories"
            type="checkbox"
            values={selectedRegistrationCategories}
            onChange={changeRegistrationCategory}
            options={categoryOptions.map((option) => {
              const value = optionValue(option)
              // Cada categoría más es otra inscripción completa.
              const adds =
                registrationUnitPrice > 0 &&
                selectedRegistrationCategories.length > 0 &&
                !selectedRegistrationCategories.includes(value)
              return {
                value,
                title: optionLabel(option),
                ariaLabel: optionLabel(option),
                meta: adds
                  ? t('pages.register.optionAdds', { amount: money(registrationUnitPrice, locale) })
                  : '',
                metaTone: 'add',
              }
            })}
          />
        ) : categoryOptions.length === 1 && !committedCompetitionRegistration ? (
          <RegisterFixedChoice
            hint={t('pages.register.fixedChoiceHint')}
            label={t('pages.register.category')}
            value={optionLabel(categoryOptions[0])}
          />
        ) : (
          <SelectableCardGroup
            className="register-competition-choice register-competition-choice--category"
            columns="compact"
            disabled={Boolean(committedCompetitionRegistration)}
            error={errors.category}
            label={t('pages.register.category')}
            name="category"
            value={form.category}
            onBlur={blurField}
            onChange={changeField}
            options={categoryOptions
              .filter((option) => optionValue(option) !== '')
              .map((option) => ({ value: optionValue(option), title: optionLabel(option) }))}
          />
        )}
        {modalityValues.length === 1 && !committedCompetitionRegistration ? (
          <RegisterFixedChoice
            hint={t('pages.register.fixedChoiceHint')}
            label={t('pages.register.modality')}
            value={t(`pages.register.modalityOptions.${modalityValues[0]}`)}
          />
        ) : (
          <SelectableCardGroup
            className="register-competition-choice register-competition-choice--modality"
            columns="wide"
            disabled={Boolean(committedCompetitionRegistration)}
            error={errors.modalities}
            hint={
              modalityUnitFee > 0
                ? t('pages.register.modalityFeeHint', { amount: money(modalityUnitFee, locale) })
                : t('pages.register.modalityHint')
            }
            label={t('pages.register.modality')}
            name="modalities"
            type="checkbox"
            values={form.modalities ?? ['full_power']}
            onChange={changeModalities}
            options={modalityValues.map((value) => {
              const label = t(`pages.register.modalityOptions.${value}`)
              const chosen = form.modalities ?? ['full_power']
              // Con una ya marcada, cada tarjeta libre dice cuánto suma; la
              // primera de las elegidas va incluida y las demás suman el 50%.
              const adds = modalityUnitFee > 0 && chosen.length > 0 && !chosen.includes(value)
              const selectedExtra =
                modalityUnitFee > 0 && chosen.includes(value) && value !== includedModality
              return {
                value,
                title: label,
                ariaLabel: adds
                  ? t('pages.register.modalityOptionFee', {
                      modality: label,
                      amount: money(modalityUnitFee, locale),
                    })
                  : label,
                icon: <LiftSetGlyph modality={value} />,
                description: (MODALITY_LIFTS[value] ?? [])
                  .map((lift) => t(`pages.register.liftNames.${lift}`))
                  .join(' · '),
                meta:
                  adds || selectedExtra
                    ? t('pages.register.optionAdds', { amount: money(modalityUnitFee, locale) })
                    : chosen.includes(value)
                      ? t('pages.register.optionIncluded')
                      : '',
                metaTone: adds || selectedExtra ? 'add' : 'included',
              }
            })}
          />
        )}
          </div>
        </FormSection>
        <FormSection
          className="register-stage"
          id="register-stage-platform"
          step={changingMethod ? undefined : '03'}
          title={t('pages.register.competitionPlatformTitle')}
          description={t('pages.register.competitionPlatformDesc')}
        >
          <div className="register-competition-fields__group">
        {/* Primero el peso: de él sale la clase sugerida, que se completa sola
            hasta que el atleta elige otra. */}
        <div className="register-competition-weight-row">
          <Field
            className="register-competition-weight"
            disabled={Boolean(committedCompetitionRegistration)}
            error={errors.estimatedWeight}
            inputMode="decimal"
            label={t('pages.register.bodyWeight')}
            name="estimatedWeight"
            placeholder={t('pages.register.bodyWeightPlaceholder')}
            trailing={<span className="field__unit" aria-hidden>kg</span>}
            value={form.estimatedWeight}
            onBlur={blurField}
            onChange={changeField}
          />
          <Select
            className="register-competition-weight-class"
            disabled={Boolean(committedCompetitionRegistration)}
            error={errors.declaredWeightClass}
            label={t('pages.register.weightClass')}
            name="declaredWeightClass"
            options={weightClassOptions}
            value={form.declaredWeightClass ?? ''}
            onBlur={blurField}
            onChange={changeDeclaredWeightClass}
          />
        </div>
        {suggestedWeightClass && !committedCompetitionRegistration ? (
          <p
            className={`register-weight-advice${
              suggestedWeightClass === form.declaredWeightClass ? ' is-match' : ' is-override'
            }`}
            role="status"
          >
            <span className="register-weight-advice__class" aria-hidden>
              {suggestedWeightClass} kg
            </span>
            <span>
              {suggestedWeightClass === form.declaredWeightClass
                ? t('pages.register.weightClassAuto')
                : t('pages.register.weightClassSuggestion', { className: suggestedWeightClass })}
            </span>
          </p>
        ) : null}
        <div className="register-competition-total">
          {/* Dos respuestas a la misma pregunta: radios, no una casilla suelta.
              El cambio pasa por `changeFirstMeet`, que mueve el número entre
              los dos totales sin perderlo. */}
          <SelectableCardGroup
            className="register-first-meet"
            columns="two"
            disabled={Boolean(committedCompetitionRegistration)}
            label={t('pages.register.experienceLegend')}
            name="firstMeet"
            value={form.firstMeet === true ? 'first' : 'experienced'}
            onChange={(event) =>
              changeFirstMeet({ target: { checked: event.target.value === 'first' } })
            }
            options={[
              {
                value: 'experienced',
                title: t('pages.register.firstMeetNo'),
                description: t('pages.register.firstMeetNoDesc'),
              },
              {
                value: 'first',
                title: t('pages.register.firstMeet'),
                description: t('pages.register.firstMeetDesc'),
              },
            ]}
          />
          <Field
            key={form.firstMeet === true ? 'training-total' : 'competition-total'}
            aria-required="true"
            className="register-competition-total-field"
            disabled={Boolean(committedCompetitionRegistration)}
            error={form.firstMeet === true ? errors.trainingBestTotalKg : errors.competitionBestTotalKg}
            inputMode="decimal"
            label={
              form.firstMeet === true
                ? t('pages.register.trainingBestTotal')
                : t('pages.register.competitionBestTotal')
            }
            name={form.firstMeet === true ? 'trainingBestTotalKg' : 'competitionBestTotalKg'}
            placeholder={
              form.firstMeet === true
                ? t('pages.register.trainingBestTotalPlaceholder')
                : t('pages.register.competitionBestTotalPlaceholder')
            }
            trailing={<span className="field__unit" aria-hidden>kg</span>}
            value={
              form.firstMeet === true
                ? (form.trainingBestTotalKg ?? '')
                : (form.competitionBestTotalKg ?? '')
            }
            onBlur={blurField}
            onChange={changeField}
          />
          <p className="register-competition-division-hint">
            {form.firstMeet === true
              ? t('pages.register.trainingBestTotalHint')
              : t('pages.register.competitionBestTotalHint')}
          </p>
        </div>
          </div>
        </FormSection>
      </div>
    </>
  )

  /**
   * "¿Quién te entrena?": parte de la identidad deportiva, así que vive en la
   * etapa del atleta, junto al perfil. Solo aparece si el torneo lo pide; la
   * respuesta se guarda en el perfil (BUSINESS_RULES, "Entrenadores").
   */
  const coachSection =
    asksCoach && !committedCompetitionRegistration ? (
      <div className="register-coach" id="register-coach">
        <div className="register-coach__header">
          <h3 className="register-coach__title">{t('pages.register.coachTitle')}</h3>
          <p className="register-coach__desc">{t('pages.register.coachDesc')}</p>
        </div>
        <div className="register-competition-coach">
          <CoachField
            label={t('account.personalData.coach')}
            name="coach"
            placeholder={t('account.personalData.coachPlaceholder')}
            linkedNote={t('account.personalData.coachLinked')}
            verifyNote={t('account.personalData.coachVerify')}
            selfCoachedLabel={t('account.personalData.coachSelf')}
            coachedLabel={(count) =>
              count === 1
                ? t('account.personalData.coachCoachedOne')
                : t('account.personalData.coachCoachedMany', { count })
            }
            error={errors.coach}
            value={coachAnswer}
            onSearch={searchCoachCandidates}
            onChange={(next) => {
              coachTouchedRef.current = true
              setCoachAnswer(next)
              if (errors.coach) {
                setErrors(({ coach: _coach, ...rest }) => rest)
              }
            }}
          />
        </div>
      </div>
    ) : null

  // Estado de cada etapa con lo que ya está cargado: completa, para revisar
  // (hay un error o falta un dato del perfil), en curso (la primera sin
  // completar) o pendiente. Ningún porcentaje: solo lo que se puede verificar.
  const stageErrors = (keys) => keys.some((key) => Boolean(errors[key]))
  const competitionStages = (() => {
    const declaredTotal =
      form.firstMeet === true ? form.trainingBestTotalKg : form.competitionBestTotalKg
    const raw = [
      {
        id: 'register-stage-athlete',
        key: 'athlete',
        done:
          competitionProfileMissing.length === 0 &&
          (!asksCoach || isCoachAnswerComplete(coachAnswer)),
        review: competitionProfileMissing.length > 0 || stageErrors(['coach']),
      },
      {
        id: 'register-stage-entry',
        key: 'entry',
        done:
          Boolean(form.division) &&
          (selectedRegistrationCategories.length > 0 || Boolean(form.category)) &&
          (form.modalities ?? ['full_power']).length > 0,
        review: stageErrors(['division', 'category', 'modalities']),
      },
      {
        id: 'register-stage-platform',
        key: 'platform',
        done:
          String(form.estimatedWeight ?? '').trim() !== '' &&
          Boolean(form.declaredWeightClass) &&
          String(declaredTotal ?? '').trim() !== '',
        review: stageErrors([
          'estimatedWeight',
          'declaredWeightClass',
          'competitionBestTotalKg',
          'trainingBestTotalKg',
        ]),
      },
      {
        id: 'register-stage-payment',
        key: 'payment',
        done: Boolean(form.paymentMethod),
        review: stageErrors(['paymentMethod']),
      },
    ]
    const currentIndex = raw.findIndex((stage) => !stage.done || stage.review)
    return raw.map((stage, index) => ({
      id: stage.id,
      label: t(`pages.register.stages.${stage.key}`),
      status: stage.review
        ? 'review'
        : stage.done
          ? 'complete'
          : index === currentIndex
            ? 'current'
            : 'pending',
    }))
  })()

  /**
   * "Cancelar esta orden" y su confirmación, compartidas por las dos barras del
   * settle (efectivo en el lugar y el resto de los medios manuales).
   *
   * La confirmación reemplaza al disparador en la misma fila en vez de abrir un
   * diálogo: la barra vive debajo del importe y de la referencia de la orden, y
   * taparlos justo cuando se pregunta si cerrarla es esconder lo único que
   * permite decidir.
   */
  const cancelOrderControl = cancelConfirming ? (
    <span aria-live="polite" className="register-settle__confirm">
      <span className="register-settle__confirm-copy">
        {t('pages.register.cancelOrderConfirm')}
      </span>
      <button
        ref={cancelConfirmRef}
        type="button"
        className="register-topbar__link register-settle__cancel"
        disabled={cancellingOrder}
        aria-busy={cancellingOrder || undefined}
        onClick={() => void cancelOpenOrder()}
      >
        {cancellingOrder
          ? t('pages.register.cancelOrderBusy')
          : t('pages.register.cancelOrderConfirmAction')}
      </button>
      <button
        type="button"
        className="register-topbar__link"
        disabled={cancellingOrder}
        onClick={() => setCancelConfirming(false)}
      >
        {t('common.back')}
      </button>
    </span>
  ) : (
    <button
      type="button"
      className="register-topbar__link register-settle__cancel"
      onClick={() => {
        // El acuse de un intento anterior no puede quedar arriba de la
        // pregunta: se limpia al abrirla, no al confirmarla.
        setSubmitError('')
        setSubmitNotice('')
        setCancelConfirming(true)
      }}
    >
      {t('pages.register.cancelOrderAction')}
    </button>
  )

  return (
    <main
      className={`page auth-immersive-page register-page register-page--design register-page--premium${
        flow === 'profile' ? ' register-page--profile' : ''
      }${flow === 'competition' ? ' register-page--competition' : ''}${
        flow === 'membership' ? ' register-page--membership' : ''
      }${competitionSettling ? ' register-page--settling' : ''}${
        mpSettling ? ' register-page--settling-mp' : ''
      }${changingMethod ? ' register-page--change-method' : ''}`.trim()}
    >
      <div className="auth-immersive-glass auth-immersive-glass--wide register-shell">
        {(flow === 'profile' || flow === 'membership' || flow === 'competition') && onNavigate && (
          <nav className="register-topbar" aria-label={t('pages.register.navAria')}>
            <button
              type="button"
              className="register-topbar__back"
              onClick={() => onNavigate(flow === 'competition' ? 'events' : 'members')}
            >
              <ArrowLeft size={15} aria-hidden />
              {flow === 'membership'
                ? t('pages.register.backToPlans')
                : flow === 'competition'
                  ? t('nav.events')
                  : t('pages.register.backMembership')}
            </button>
            {flow === 'profile' && !profileOrderConfirmed && (
              <button
                type="button"
                className="register-topbar__link register-topbar__link--account"
                onClick={() => onNavigate('login')}
              >
                {t('pages.register.haveAccount')}
                <ArrowRight size={14} aria-hidden />
              </button>
            )}
          </nav>
        )}

        <aside className="register-aside register-aside--desktop">
          {registerIntro}
          {flow === 'profile' && !visibleOrder && <RegisterLiveCredential form={form} t={t} />}
          {flow === 'membership' && !visibleOrder && (
            <RegisterMembershipAside athlete={athlete} locale={locale} t={t} total={total} />
          )}
          {flow === 'competition' && (!visibleOrder || changingMethod) && (
            <RegisterCompetitionAside
              athlete={athlete}
              coachLabel={coachSummaryLabel}
              form={form}
              locale={locale}
              packageLabel={packageLabel}
              paymentMethods={competitionPaymentMethods}
              paymentMethod={form.paymentMethod}
              t={t}
              total={checkoutTotal}
              totalLabel={checkoutTotalLabel}
              breakdown={checkoutBreakdown}
            />
          )}
          {registerProgress}
          {registerStatus}
        </aside>

        <div className="register-main">
          <div className="register-mobile-context">
            {registerIntro}
            {flow === 'profile' && !visibleOrder && <RegisterLiveCredential form={form} t={t} />}
            {flow === 'profile' && !visibleOrder && (
              <RegisterProgress
                activeStepIndex={profileStepIndex}
                form={form}
                flow={flow}
                layout="rail"
                profileSteps={profileSteps}
                t={t}
                onStepSelect={selectProfileStep}
              />
            )}
            {(flow !== 'profile' || visibleOrder) &&
              !(flow === 'membership' && visibleOrder) &&
              registerStatus}
          </div>

          {profileOrderConfirmed ? (
            <div className="register-card register-card--confirmation">
              <RegisterProfileWelcome
                athleteName={visibleOrder.athleteName}
                onNavigate={onNavigate}
                resumeEventTitle={resumeEventTitle}
              />
            </div>
          ) : membershipOrderConfirmed ? (
            <div className="register-card register-card--confirmation">
              <RegisterMembershipConfirmation
                cardData={cardData}
                memberCode={memberCode}
                membershipExpiration={
                  cardData?.membershipExpiration ??
                  formatShortDate(activeMembership?.expirationDate, locale)
                }
                order={visibleOrder}
                onNavigate={onNavigate}
                onOpenCard={openCardModal}
                onOpenTransfer={() => {
                  setTransferOrderId(visibleOrder?.paymentId ?? visibleOrder?.id ?? null)
                  setTransferOpen(true)
                }}
                showCardAction={Boolean(cardData)}
              />
              {cardData && (
                <CardPreviewModal
                  open={cardOpen}
                  onClose={() => setCardOpen(false)}
                  cardData={cardData}
                  initialFormat={cardInitialFormat}
                />
              )}
            </div>
          ) : competitionOrderConfirmed ? (
            /* Va antes que los gates de checkout a propósito: si Administración
               cierra las inscripciones después de que este atleta pagó, la
               pantalla tiene que seguir mostrándole su lugar confirmado y no un
               cartel de "inscripciones cerradas" sobre una orden liquidada. */
            <div className="register-card register-card--confirmation">
              <RegisterCompetitionConfirmation
                cardData={cardData}
                order={visibleOrder}
                slotLabel={competitionPicksLabel(form, t, { withBodyweight: false })}
                onNavigate={onNavigate}
                onOpenCard={openCardModal}
              />
              {cardData ? (
                <CardPreviewModal
                  open={cardOpen}
                  onClose={() => setCardOpen(false)}
                  cardData={cardData}
                  initialFormat={cardInitialFormat}
                />
              ) : null}
            </div>
          ) : checkoutFlowsLocked && flow === 'competition' ? (
            <div className="register-card register-card--launch-gate">
              <FeatureComingSoon
                actionLabel={t('pages.register.registrationCheckoutSoonAction')}
                className="register-feature-locked"
                eyebrow={t('pages.register.registrationCheckoutSoonEyebrow')}
                icon={CalendarClock}
                lead={t('pages.register.registrationCheckoutSoonLead', {
                  event: event?.title ?? t('nav.events'),
                })}
                role="status"
                title={t('pages.register.registrationCheckoutSoonTitle')}
                variant="inline"
                onAction={() => onNavigate?.('events')}
              />
            </div>
          ) : checkoutFlowsLocked ? (
            <div className="register-card register-card--launch-gate">
              <LaunchRegistrationTeaser
                event={event}
                onNavigate={onNavigate}
                registrationCheckoutEnabled={checkoutAvailability.registrationEnabled !== false}
                variant="compact"
                source={flow === 'membership' ? 'register_membership' : 'register_competition'}
              />
            </div>
          ) : competitionSettling ? (
            <div ref={settleRef} className="register-settle" tabIndex={-1}>
              {/* El acuse y el error de esta pantalla. `submitError` sólo se
                  pintaba dentro del formulario, así que una acción hecha desde
                  la liquidación —cancelar la orden— no tenía dónde contar cómo
                  salió: ni el éxito ni el motivo del rechazo. */}
              {submitNotice && !submitError ? (
                <div className="form-submit-notice" role="status">
                  <p>{submitNotice}</p>
                </div>
              ) : null}
              {submitError ? (
                <div className="form-submit-error" role="alert">
                  <p>{submitError}</p>
                </div>
              ) : null}
              {/* Las acciones de medio de pago existen mientras la orden se está
                  cobrando. Con la inscripción ya admitida, "elegir otro medio" y
                  "ver datos de transferencia" invitaban a re-pagar algo que ya
                  estaba pago, justo al lado del acuse que decía que el lugar
                  estaba confirmado. Liquidada la orden queda solo el total. */}
              {registrationAdmitted ? null : settleOrderRejected ? (
                <div className="register-settle__rejected" role="status">
                  <p>
                    <strong>{t('pages.register.settleRejectedTitle')}</strong>
                    {t('pages.register.settleRejectedLead')}
                  </p>
                  <div className="register-settle__rejected-actions">
                    {onClearCreatedOrder ? (
                      <button type="button" className="btn" onClick={restartRejectedRegistration}>
                        {t('pages.register.settleRejectedRetry')}
                        <ArrowRight size={16} aria-hidden />
                      </button>
                    ) : null}
                    {onNavigate ? (
                      <button
                        type="button"
                        className="register-topbar__link"
                        onClick={() => onNavigate('profile', { tab: 'account-events' })}
                      >
                        {t('pages.register.settleRejectedAction')}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : mpSettling ? (
                <div className="register-settle__toolbar">
                  <div className="register-settle__nav">
                    {manualPaymentEnabled ? (
                      <>
                        <button
                          type="button"
                          className="register-topbar__back register-settle__back"
                          onClick={() => startPaymentMethodChange('manual_link')}
                        >
                          <ArrowLeft size={15} aria-hidden />
                          {t('pages.register.changePaymentMethod')}
                        </button>
                        <button
                          type="button"
                          className="register-topbar__link register-settle__alt"
                          disabled={submitting}
                          onClick={() => void switchToTransfer()}
                        >
                          {t('pages.register.payByTransfer')}
                        </button>
                      </>
                    ) : null}
                  </div>
                  <RegisterCheckoutBar
                    checkoutTotal={visibleOrder.amount ?? checkoutTotal}
                    flow={flow}
                    hideCta
                    packageLabel={visibleOrder.concept || packageLabel}
                    settle
                  />
                </div>
              ) : visibleOrder.manualPaymentChannel === 'cash_pitbull' ? (
                <div className="register-settle__manual">
                  <div className="register-settle__nav">
                    <button
                      type="button"
                      className="register-topbar__back register-settle__back"
                      onClick={() => startPaymentMethodChange('mercado_pago')}
                    >
                      <ArrowLeft size={15} aria-hidden />
                      {t('pages.register.changePaymentMethod')}
                    </button>
                    {cancelOrderControl}
                  </div>
                  <ManualPaymentConfirmation
                    channel="cash_pitbull"
                    financedEntitlementsAt={visibleOrder.financedEntitlementsAt}
                    financedPaymentDueAt={visibleOrder.financedPaymentDueAt}
                    financingAllowed={visibleOrder.financingAllowed}
                    manualPaymentDeclaredAt={visibleOrder.manualPaymentDeclaredAt}
                    orderId={visibleOrder.paymentId ?? visibleOrder.id ?? null}
                    onNavigate={onNavigate}
                    onOrderClosed={() => {
                      setSettleDeclarationClosed(true)
                      window.dispatchEvent(
                        new CustomEvent('plu:payment-updated', {
                          detail: {
                            orderId: visibleOrder.paymentId ?? visibleOrder.id,
                            status: 'rechazado',
                          },
                        }),
                      )
                    }}
                    profileTab="account-events"
                  />
                </div>
              ) : (
                <div className="register-settle__toolbar">
                  <div className="register-settle__nav">
                    <button
                      type="button"
                      className="register-topbar__back register-settle__back"
                      onClick={() => startPaymentMethodChange('mercado_pago')}
                    >
                      <ArrowLeft size={15} aria-hidden />
                      {t('pages.register.changePaymentMethod')}
                    </button>
                    {/* En la inscripción, "Ver datos de transferencia" es la acción
                        principal de la tarjeta del resumen: repetirla acá dejaba
                        tres acciones del mismo peso. La afiliación no tiene esa
                        tarjeta y la conserva. */}
                    {flow === 'competition' ? null : (
                      <button
                        type="button"
                        className="register-topbar__link register-settle__alt"
                        onClick={() => {
                          setTransferOrderId(visibleOrder?.paymentId ?? visibleOrder?.id ?? null)
                          setTransferOpen(true)
                        }}
                      >
                        {t('pages.register.transferOpen')}
                      </button>
                    )}
                    {cancelOrderControl}
                  </div>
                </div>
              )}
              {registrationAdmitted || settleOrderRejected ? null : mpSettling ? (
                <>
                  <MercadoPagoEmbeddedCheckout
                    maxInstallments={
                      checkoutKind === 'membership'
                        ? null
                        : maxInstallmentsFor(event, 'registration')
                    }
                    onCheckoutError={handleMercadoPagoError}
                    onResult={handleMercadoPagoResult}
                    order={visibleOrder}
                    presentation="settle"
                  />
                  {paymentRecovery ? (
                    <PaymentRecoveryPanel
                      amount={paymentRecovery.amount}
                      concept={paymentRecovery.concept}
                      currency={paymentRecovery.currency}
                      onTransfer={() => void switchToTransfer()}
                      reference={paymentRecovery.reference}
                      transferAvailable={manualPaymentEnabled}
                      transferBusy={submitting}
                    />
                  ) : null}
                </>
              ) : (
                <RegisterCheckoutBar
                  checkoutTotal={visibleOrder.amount ?? checkoutTotal}
                  flow={flow}
                  hideCta
                  packageLabel={visibleOrder.concept || packageLabel}
                  settle
                />
              )}
            </div>
          ) : (
            <form className="register-card athlete-form" onSubmit={submit} noValidate>
              {showEmailVerify ? (
                <div ref={emailVerifyRef} className="register-verify" role="alert">
                  <Pill tone="warning">{t('pages.register.emailVerificationPill')}</Pill>
                  <p className="register-verify__title">
                    {t('pages.register.emailVerificationTitle')}
                  </p>
                  <p className="register-verify__lead">
                    {resendState === 'sent'
                      ? t('pages.register.emailVerificationSent')
                      : resendState === 'error'
                        ? t('pages.register.emailVerificationError')
                        : t('pages.register.emailVerificationLead')}
                  </p>
                  {athlete?.email ? (
                    <p className="register-verify__email">{athlete.email}</p>
                  ) : null}
                  <div className="register-verify__otp">
                    <label htmlFor="register-verify-code">
                      {t('account.emailVerification.otpLabel')}
                    </label>
                    <div className="register-verify__otp-row">
                      <input
                        id="register-verify-code"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="\d{8}"
                        maxLength={8}
                        placeholder="00000000"
                        value={verificationCode}
                        disabled={verificationCodeState === 'verifying'}
                        onChange={(event) => {
                          setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 8))
                          setVerificationCodeError('')
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            verifyEmailCode()
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={
                          verificationCodeState === 'verifying' || verificationCode.length !== 8
                        }
                        onClick={() => verifyEmailCode()}
                      >
                        {verificationCodeState === 'verifying'
                          ? t('account.emailVerification.otpVerifying')
                          : t('account.emailVerification.otpSubmit')}
                      </button>
                    </div>
                    {verificationCodeError ? (
                      <p className="register-verify__otp-error" role="alert">
                        {verificationCodeError}
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="register-verify__resend"
                    disabled={resendState === 'sending'}
                    onClick={resendVerification}
                  >
                    {resendState === 'sending'
                      ? t('pages.register.emailVerificationSending')
                      : resendState === 'sent'
                        ? t('pages.register.emailVerificationResendAgain')
                        : t('pages.register.emailVerificationResend')}
                  </button>
                </div>
              ) : emailVerifiedLocally && isPaidCheckout ? (
                <div className="register-verify register-verify--done" role="status">
                  <Pill tone="success">{t('pages.register.emailVerificationConfirmedPill')}</Pill>
                  <p className="register-verify__lead">
                    {t('pages.register.emailVerificationAlready')}
                  </p>
                </div>
              ) : null}

              {showDocumentsGate ? (
                <DocumentPackSection
                  athlete={athlete}
                  onUploadDocument={onUploadDocument}
                  variant="checkout"
                />
              ) : showDocumentsGrandfatheredNotice ? (
                <div className="register-eligibility-note" role="status">
                  <p>{t('pages.register.documentsGrandfatheredNotice')}</p>
                  {onNavigate ? (
                    <button
                      type="button"
                      className="register-eligibility-note__action"
                      onClick={() => {
                        onNavigate('profile', { tab: ACCOUNT_MEMBERSHIP_TAB })
                        // Otra página: la cuenta tarda más en montar que un cambio de ficha.
                        revealAccountStep('[data-account-documents]', { timeoutMs: 4000 })
                      }}
                    >
                      {t('pages.register.documentsIncompleteAction')}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {flow === 'profile' && (
                // Contenedor en grilla + mode="sync": los dos pasos comparten
                // celda durante el crossfade, así la tarjeta no colapsa de alto
                // entre "Datos personales" (6 campos) y "Ubicación" (5).
                <div className="register-wizard-swap">
                  <MotionContentSwap
                    className="register-wizard"
                    direction={wizardDirection}
                    mode="sync"
                    swapKey={activeProfileStep.id}
                  >
                    {profileStepIndex === 0 && (
                      <FormSection
                        title={t('pages.register.personalTitle')}
                        description={t('pages.register.personalDesc')}
                      >
                        <div className="form-grid">
                          <Field
                            autoComplete="name"
                            className="field--span-2"
                            error={visibleErrors.fullName}
                            icon={User}
                            label={t('pages.register.fullName')}
                            name="fullName"
                            placeholder={t('pages.register.fullNamePlaceholder')}
                            value={form.fullName}
                            onBlur={blurField}
                            onChange={changeField}
                          />
                          <Select
                            error={visibleErrors.country}
                            icon={Globe}
                            label={t('pages.register.nationalityLabel')}
                            name="country"
                            value={form.country}
                            onBlur={blurField}
                            onChange={changeField}
                            options={formOptions.country}
                          />
                          <Field
                            disabled={!form.country}
                            error={visibleErrors.documentId}
                            icon={Hash}
                            inputMode={
                              form.country && form.country !== 'Argentina' ? 'text' : 'numeric'
                            }
                            label={
                              form.country && form.country !== 'Argentina'
                                ? t('pages.register.documentIdPassport')
                                : t('pages.register.documentIdLabel')
                            }
                            name="documentId"
                            placeholder={
                              form.country
                                ? form.country !== 'Argentina'
                                  ? t('pages.register.documentPlaceholderPassport')
                                  : t('pages.register.documentPlaceholder')
                                : t('pages.register.documentPlaceholderWaiting')
                            }
                            value={form.documentId}
                            onBlur={blurField}
                            onChange={changeField}
                          />
                          <DateField
                            error={visibleErrors.birthDate}
                            icon={Calendar}
                            label={t('pages.register.birthDate')}
                            name="birthDate"
                            value={form.birthDate}
                            onBlur={blurField}
                            onChange={changeField}
                          />
                          <Field
                            autoComplete="email"
                            error={visibleErrors.email}
                            icon={Mail}
                            label={t('pages.register.email')}
                            name="email"
                            placeholder={t('pages.register.emailPlaceholder')}
                            type="email"
                            value={form.email}
                            onBlur={blurField}
                            onChange={changeField}
                          />
                          <EmailFixHint
                            value={form.email}
                            onAccept={(fix) => onUpdateForm({ target: { name: 'email', value: fix } })}
                          />
                          <Field
                            autoComplete="tel"
                            error={visibleErrors.phone}
                            icon={Phone}
                            inputMode="tel"
                            label={t('pages.register.phone')}
                            name="phone"
                            placeholder={t('pages.register.phonePlaceholder')}
                            value={form.phone}
                            onBlur={blurField}
                            onChange={changeField}
                          />
                          <div className="field--span-2">
                            <Field
                              autoComplete="new-password"
                              error={visibleErrors.password}
                              icon={Lock}
                              label={t('login.password')}
                              name="password"
                              type={showPassword ? 'text' : 'password'}
                              value={form.password}
                              onBlur={blurField}
                              onChange={changeField}
                              trailing={
                                <button
                                  type="button"
                                  className="field__toggle"
                                  aria-label={
                                    showPassword ? t('login.hidePassword') : t('login.showPassword')
                                  }
                                  aria-pressed={showPassword}
                                  onClick={(event) => {
                                    event.preventDefault()
                                    setShowPassword((visible) => !visible)
                                  }}
                                  onMouseDown={(event) => event.preventDefault()}
                                >
                                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                </button>
                              }
                            />
                            <PasswordStrengthMeter password={form.password} t={t} />
                          </div>
                        </div>
                      </FormSection>
                    )}

                    {profileStepIndex === 1 && (
                      <FormSection
                        title={t('pages.register.locationTitle')}
                        description={t('pages.register.locationDesc')}
                      >
                        <div className="form-grid">
                          <Field
                            error={visibleErrors.province}
                            icon={MapPin}
                            label={t('pages.register.province')}
                            name="province"
                            placeholder={t('pages.register.provincePlaceholder')}
                            value={form.province}
                            onBlur={blurField}
                            onChange={changeField}
                          />
                          <Field
                            error={visibleErrors.city}
                            icon={MapPin}
                            label={t('pages.register.city')}
                            name="city"
                            placeholder={t('pages.register.cityPlaceholder')}
                            value={form.city}
                            onBlur={blurField}
                            onChange={changeField}
                          />
                          <AutocompleteField
                            error={visibleErrors.gym}
                            icon={Dumbbell}
                            label={t('pages.register.gym')}
                            name="gym"
                            placeholder={t('pages.register.gymPlaceholder')}
                            value={form.gym}
                            options={gyms}
                            onBlur={blurField}
                            onChange={changeField}
                          />
                          <ChoiceField
                            error={visibleErrors.sex}
                            label={t('pages.register.sexCompetitive')}
                            name="sex"
                            value={form.sex}
                            onBlur={blurField}
                            onChange={changeField}
                            options={formOptions.sex}
                          />
                        </div>
                      </FormSection>
                    )}
                  </MotionContentSwap>
                </div>
              )}

              {flow === 'competition' && changingMethod ? (
                <div className="register-competition-form register-competition-form--change-method">
                  <button
                    type="button"
                    className="register-topbar__back"
                    onClick={cancelPaymentMethodChange}
                  >
                    <ArrowLeft size={15} aria-hidden />
                    {visibleOrder?.paymentMethod === 'manual_link'
                      ? t('pages.register.backToTransfer')
                      : t('pages.register.backToMercadoPago')}
                  </button>
                  {coachSection}
                  {competitionFieldsSection}
                  <FormSection
                    className="register-stage register-stage--payment"
                    id="register-stage-payment"
                    title={t('pages.register.competitionPaymentTitle')}
                    description={t('pages.register.changePaymentLead')}
                  >
                    <RegisterSettle
                      cashEnabled={cashEnabled}
                      mercadoPagoEnabled={mercadoPagoEnabled}
                      wiseEnabled={wiseEnabled}
                      registrationWisePrice={eventPricing.wisePrice}
                      transferEnabled={transferEnabled}
                      onPaymentBlur={blurField}
                      onPaymentChange={changeField}
                      paymentError={errors.paymentMethod}
                      paymentHint={codeChannelHint}
                      paymentMethod={form.paymentMethod}
                      showPayment
                    />
                    {discountCodeSection}
                  </FormSection>
                </div>
              ) : flow === 'competition' ? (
                <div className="register-competition-form">
                  <RegisterStageRail
                    ariaLabel={t('pages.register.stagesAria')}
                    stages={competitionStages}
                    statusLabels={{
                      complete: t('pages.register.stageStatus.complete'),
                      current: t('pages.register.stageStatus.current'),
                      review: t('pages.register.stageStatus.review'),
                      pending: t('pages.register.stageStatus.pending'),
                    }}
                  />
                  <FormSection
                    className="register-stage"
                    id="register-stage-athlete"
                    step="01"
                    title={t('pages.register.stageAthleteTitle')}
                    description={t('pages.register.stageAthleteDesc')}
                  >
                  <div className="register-competition-fields__group">
                  {athlete && competitionProfileMissing.length === 0 ? (
                    <div className="register-profile-ready">
                      <RegisterAthleteAvatar name={tidyPersonName(athlete.fullName)} photoUrl={athlete.photoUrl} />
                      <span className="register-profile-ready__identity">
                        <strong className="register-profile-ready__name">{tidyPersonName(athlete.fullName)}</strong>
                        <span
                          className="register-profile-ready__summary"
                          title={competitionProfileSummary}
                        >
                          {competitionProfileMeta}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="register-profile-ready__review"
                        onClick={() => onNavigate?.('profile', { tab: 'account-personal-data' })}
                      >
                        {t('pages.register.competitionProfileReview')}
                      </button>
                    </div>
                  ) : (
                  <section
                    aria-labelledby="competition-profile-title"
                    className={`register-profile-readiness${competitionProfileMissing.length ? ' register-profile-readiness--incomplete' : ''}`}
                  >
                    <div className="register-profile-readiness__header">
                      <div>
                        <span className="register-profile-readiness__state">
                          <Check aria-hidden size={13} strokeWidth={2.5} />
                          {competitionProfileMissing.length
                            ? t('pages.register.competitionProfileStateIncomplete')
                            : t('pages.register.competitionProfileStateReady')}
                        </span>
                        <h3 id="competition-profile-title">
                          {t('pages.register.competitionProfileTitle')}
                        </h3>
                        <p>
                          {competitionProfileMissing.length
                            ? t('pages.register.competitionProfileMissing')
                            : t('pages.register.competitionProfileReady')}
                        </p>
                      </div>
                      <button
                        className={`register-profile-readiness__action${competitionProfileMissing.length ? '' : ' register-profile-readiness__action--quiet'}`}
                        type="button"
                        onClick={() => onNavigate?.('profile', { tab: 'account-personal-data' })}
                      >
                        <span>
                          {competitionProfileMissing.length
                            ? t('pages.register.competitionProfileAction')
                            : t('pages.register.competitionProfileReview')}
                        </span>
                        <ArrowRight aria-hidden size={15} strokeWidth={2.25} />
                      </button>
                    </div>
                    {competitionProfileMissing.length ? (
                      <p className="register-profile-readiness__missing">
                        {t('pages.register.competitionProfileMissingList', {
                          fields: competitionProfileMissing
                            .map((field) => t(COMPETITION_PROFILE_FIELD_LABELS[field]))
                            .join(', '),
                        })}
                      </p>
                    ) : null}
                    {/* Perfil incompleto: lo que ya está cargado queda a la vista.
                        El completo es una línea, más arriba. */}
                    {competitionProfileDetails.length ? (
                      <details
                        className="register-profile-readiness__disclosure"
                        open={competitionProfileMissing.length > 0}
                      >
                        <summary>
                          {competitionProfileMissing.length
                            ? t('pages.register.competitionProfileDetailsLoaded')
                            : competitionProfileSummary}
                        </summary>
                        <dl className="register-profile-readiness__details">
                          {competitionProfileDetails.map(([label, value]) => (
                            <div key={label}>
                              <dt>{label}</dt>
                              <dd title={value}>{value}</dd>
                            </div>
                          ))}
                        </dl>
                      </details>
                    ) : null}
                  </section>
                  )}
                  {coachSection}
                  </div>
                  </FormSection>
                  {/* Cuatro etapas en una sola página y un solo envío: el riel
                      ubica, no obliga a pasar por pantallas intermedias. */}
                  {competitionFieldsSection}

                  <FormSection
                    className="register-stage register-stage--payment"
                    id="register-stage-payment"
                    step="04"
                    title={t('pages.register.competitionPaymentTitle')}
                    description={t('pages.register.competitionPaymentDesc')}
                  >
                  <div className="register-competition-fields__group">
                  {showComboChoice || (isPaidCheckout && flow === 'competition') ? (
                    <RegisterSettle
                      comboComingSoon={comboComingSoon}
                      comboEnabled={comboEnabled}
                      comboOffer={comboAvailability.offer}
                      comboSavings={comboSavings}
                      cashEnabled={cashEnabled}
                      mercadoPagoEnabled={mercadoPagoEnabled}
                      wiseEnabled={wiseEnabled}
                      transferEnabled={transferEnabled}
                      membershipPrice={membershipListPrice}
                      onPaymentBlur={blurField}
                      onPaymentChange={changeField}
                      onPurchaseTypeChange={setPurchaseType}
                      paymentError={errors.paymentMethod}
                      paymentHint={codeChannelHint}
                      paymentMethod={form.paymentMethod}
                      purchaseType={effectivePurchaseType}
                      registrationPrice={registrationListPrice}
                      registrationManualPrice={eventPricing.registrationManual}
                      showPackage={showComboChoice}
                      showPayment={isPaidCheckout}
                    />
                  ) : null}

                  {/* Aumento programado de la inscripción: se dice junto al
                      checkout, donde el atleta decide cuándo pagar. Cuando la
                      fecha llega, el precio vigente ya es el nuevo y la nota
                      se retira sola (resolveEventPricing). */}
                  {(showComboChoice || (isPaidCheckout && flow === 'competition')) &&
                  eventPricing.upcoming ? (
                    <p className="register-price-upcoming">
                      {t('pages.register.priceIncreaseNotice', {
                        amount: money(eventPricing.upcoming.price, locale),
                        date: formatShortStamp(eventPricing.upcoming.effectiveAt, locale),
                      })}
                    </p>
                  ) : null}

                  {discountCodeSection}

                  {showEligibilityNote && (
                    <div className="register-eligibility-note" role="status">
                      <p>{t('pages.register.membershipRequiredForCompetition')}</p>
                      {onNavigate && !comboEnabled && (
                        <button
                          type="button"
                          className="register-eligibility-note__action"
                          onClick={() => onNavigate('membership')}
                        >
                          {t('pages.register.membershipRequiredAction')}
                        </button>
                      )}
                    </div>
                  )}
                  </div>
                  </FormSection>
                </div>
              ) : null}

              {submitNotice && !submitError ? (
                <div className="form-submit-notice" role="status">
                  <p>{submitNotice}</p>
                </div>
              ) : null}

              {submitError && !emailBlocked && !documentsBlocked && (
                <div className="form-submit-error" role="alert">
                  <p>
                    {membershipPaymentInProgress
                      ? t('pages.register.membershipPaymentInProgress')
                      : submitError}
                  </p>
                  {!membershipPaymentInProgress &&
                  submitErrorDetails?.message === submitError ? (
                    <ul className="form-submit-error__list">
                      {submitErrorDetails.items.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : null}
                  {membershipPaymentInProgress ? (
                    <button
                      type="button"
                      className="btn btn--outline"
                      onClick={() => onNavigate?.('membership')}
                    >
                      {t('pages.register.membershipPaymentInProgressAction')}
                    </button>
                  ) : null}
                </div>
              )}

              {paymentRecovery && !mpSettling ? (
                <PaymentRecoveryPanel
                  amount={paymentRecovery.amount}
                  concept={paymentRecovery.concept}
                  currency={paymentRecovery.currency}
                  onTransfer={() => void switchToTransfer()}
                  reference={paymentRecovery.reference}
                  transferAvailable={manualPaymentEnabled}
                  transferBusy={submitting}
                />
              ) : null}

              <div
                className={`register-card__footer form-actions${
                  flow === 'profile'
                    ? ` register-card__footer--profile register-card__footer--wizard${profileStepIndex > 0 ? ' register-card__footer--wizard-back' : ''}`
                    : isPaidCheckout
                      ? ' register-checkout'
                      : ' register-card__footer--checkout'
                }`}
              >
                {flow === 'membership' ? (
                  <RegisterSettle
                    cashEnabled={cashEnabled}
                    mercadoPagoEnabled={mercadoPagoEnabled}
                    transferEnabled={transferEnabled}
                    wiseEnabled={wiseEnabled}
                    registrationWisePrice={null}
                    onPaymentBlur={blurField}
                    onPaymentChange={changeField}
                    paymentError={errors.paymentMethod}
                    paymentHint={codeChannelHint || membershipPaymentHint}
                    paymentMethod={form.paymentMethod}
                    showPayment
                  />
                ) : null}

                {requiredAccessScopes.length ? (
                  accessLocked ? (
                    <div className="registration-access-locked">
                      <p>
                        <strong>{t('pages.register.accessGate.lockedTitle')}</strong>
                        {t('pages.register.accessGate.lockedText')}
                      </p>
                      <button
                        type="button"
                        onClick={() => setAccessGateOpen(true)}
                        disabled={submitting}
                      >
                        <LockKeyhole size={15} aria-hidden />
                        {t('pages.register.accessGate.lockedAction')}
                      </button>
                    </div>
                  ) : (
                    <p className="registration-access-unlocked">
                      <ShieldCheck size={15} aria-hidden />
                      {t('pages.register.accessGate.unlocked')}
                    </p>
                  )
                ) : null}

                {flow === 'profile' && profileStepIndex > 0 && (
                  <button
                    type="button"
                    className="register-card__back btn btn--outline"
                    onClick={goBackProfileStep}
                  >
                    <ArrowLeft size={15} aria-hidden />
                    {t('pages.register.back')}
                  </button>
                )}

                {flow === 'profile' && !isLastProfileStep ? (
                  <button
                    type="button"
                    className="btn register-card__submit"
                    onClick={advanceProfileStep}
                    disabled={advancing}
                    aria-busy={advancing || undefined}
                  >
                    {advancing ? t('common.loading') : t('pages.register.continue')}
                    {advancing ? (
                      <span className="plu-spinner" aria-hidden />
                    ) : (
                      <ArrowRight size={16} className="register-card__submit-arrow" aria-hidden />
                    )}
                  </button>
                ) : (
                  <>
                    {flow === 'competition' && competitionPicksLabel(form, t) ? (
                      // El aside con el resumen se oculta debajo de 900px: sin
                      // esta línea, en mobile se pagaba sin ver qué se eligió.
                      <p className="register-competition-picks-mobile">
                        {competitionPicksLabel(form, t)}
                      </p>
                    ) : null}
                    {flow === 'competition' && checkoutBreakdown?.length ? (
                      <dl className="register-competition-ticket__breakdown register-competition-breakdown-mobile">
                        {checkoutBreakdown.map((line) => (
                          <div key={line.key}>
                            <dt>{line.label}</dt>
                            <dd>{money(line.amount, locale)}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : null}
                    {isPaidCheckout ? (
                      <RegisterCheckoutBar
                        checkoutTotal={checkoutTotalLabel}
                        compareTotal={checkoutCompareTotal}
                        flow={flow}
                        packageLabel={
                          flow === 'membership'
                            ? t('pages.register.membershipPlanLabel')
                            : packageLabel
                        }
                        submitting={submitting}
                        disabled={accessRequirementsLoading || showDocumentsGate}
                      />
                    ) : (
                      <>
                        {flow !== 'profile' && (
                          <div className="register-card__total">
                            <span>{t('pages.register.total')}</span>
                            <strong>
                              {typeof checkoutTotalLabel === 'string'
                                ? checkoutTotalLabel
                                : money(checkoutTotal, locale)}
                            </strong>
                          </div>
                        )}
                        <button
                          type="submit"
                          className={[
                            'btn register-card__submit',
                            flow === 'profile' && profileProgress?.complete
                              ? 'register-card__submit--ready'
                              : '',
                            flow === 'membership' ? 'register-card__submit--membership' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          disabled={
                            submitting ||
                            accessRequirementsLoading ||
                            (flow === 'profile' && Boolean(visibleOrder))
                          }
                          aria-busy={submitting || undefined}
                        >
                          {submitting ? t('common.loading') : content[2]}
                          {submitting ? (
                            <span className="plu-spinner" aria-hidden />
                          ) : (
                            <ArrowRight
                              size={16}
                              className="register-card__submit-arrow"
                              aria-hidden
                            />
                          )}
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            </form>
          )}
        </div>
      </div>
      <TransferPayModal
        open={Boolean(
          transferOpen &&
            athlete &&
            (visibleOrder?.paymentMethod === 'manual_link' ||
              form.paymentMethod === 'manual_link' ||
              form.paymentMethod === 'wise_transfer'),
        )}
        amount={visibleOrder?.amount ?? checkoutTotal}
          currency={
            visibleOrder?.currency ?? (form.paymentMethod === 'wise_transfer' ? 'USD' : 'ARS')
          }
          channel={
            visibleOrder?.manualPaymentChannel ??
            (form.paymentMethod === 'wise_transfer' ? 'wise_transfer' : 'bank_transfer')
          }
          orderId={transferOrderId ?? visibleOrder?.paymentId ?? visibleOrder?.id ?? null}
          reference={visibleOrder?.reference ?? null}
          financingAllowed={visibleOrder?.financingAllowed === true}
          manualPaymentDeclaredAt={visibleOrder?.manualPaymentDeclaredAt ?? null}
          financedEntitlementsAt={visibleOrder?.financedEntitlementsAt ?? null}
          accountDetails={flow === 'membership' ? null : (accessRequirements.bankTransfer ?? null)}
          onClose={() => setTransferOpen(false)}
          purpose={flow === 'membership' ? 'membership' : 'competition'}
      />
      <RegistrationAccessGateModal
        open={Boolean(accessGateOpen && accessLocked)}
        scopes={requiredAccessScopes}
        eventSlug={event?.slug ?? null}
        onUnlock={handleAccessUnlock}
        onCancel={() => setAccessGateOpen(false)}
      />

      {/* El momento del canje. Acá la acción principal no navega —el atleta ya
          está en el checkout que va a cobrar el código—: cierra el anuncio y
          deja abajo el precio recalculado y, si el código destrabó el paquete,
          la tarjeta del combo. */}
      {revealPromotion && revealOpen ? (
        <PromotionRevealModal
          campaignDescription={revealPromotion.campaign?.description ?? ''}
          campaignName={revealPromotion.campaign?.name ?? ''}
          code={revealPromotion.code}
          continueLabel={t('promotionReveal.continueHere')}
          // Acá la acción plena no saca al atleta de ningún lado: cierra el
          // anuncio y deja abajo el precio recalculado. Cerrar ES la acción, así
          // que sale por la salida animada en vez de desaparecer en un frame.
          continueDismisses
          expiresAt={promotionScarcityPresentation(revealPromotion)?.expiresAt ?? null}
          headline={(() => {
            const benefit = promotionBenefitPresentation(revealPromotion)
            return t(`secretOfferRedeemer.benefit.${benefit.type}`, benefit)
          })()}
          onClose={() => setRevealOpen(false)}
          onContinue={() => setRevealOpen(false)}
          payment={promotionPaymentPresentation(revealPromotion, { mercadoPagoOpen })}
          remaining={promotionScarcityPresentation(revealPromotion)?.remaining ?? null}
        />
      ) : null}
      <GymNameConfirmationDialog
        open={Boolean(pendingGymConfirmation)}
        gymName={pendingGymConfirmation ?? ''}
        onCancel={cancelGymNameConfirmation}
        onConfirm={confirmGymName}
      />
    </main>
  )
}
