import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  Dumbbell,
  HeartPulse,
  IdCard,
  Loader2,
  Mail,
  Medal,
  Trash2,
} from 'lucide-react'
import {
  carryDeclaredTotalOnModeChange,
  isValidDeclaredTotalKg,
  optionalDeclaredTotalKg,
} from '../../../shared/declaredMeetTotal.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { AutocompleteField, DateField, Field, Select } from '../../components/ui/FormFields.jsx'
import GymNameConfirmationDialog from '../../components/ui/GymNameConfirmationDialog.jsx'
import { formatIdentityDocumentId, formatShortDate, initials, tidyPersonName } from '../../lib/format.js'
import { isNewGymName } from '../../lib/gymNormalize.js'
import { isProfileComplete, PROFILE_FIELD_GROUPS } from '../../lib/athleteProfile.js'
import { getFormOptions } from '../../lib/formOptions.js'
import { useAgeDivisionOptions } from '../../hooks/useAgeDivisionOptions.js'
import { fetchGyms, searchCoachCandidates } from '../../services/athleteApi.js'
import CoachField from '../../components/ui/CoachField.jsx'
import CoachAvailabilitySwitch from '../../components/ui/CoachAvailabilitySwitch.jsx'
import CoachPerson from '../../components/ui/CoachPerson.jsx'
import {
  coachAnswerFromAthlete,
  coachAnswerPayload,
  isCoachAnswerComplete,
  sameCoachAnswer,
} from '../../lib/athleteCoach.js'
import DocumentPackSection from './DocumentPackSection.jsx'
import PhotoOrInitials from '../../components/ui/PhotoOrInitials.jsx'
import { resolveUploadFileType, UPLOAD_IMAGE_ACCEPT } from '../../lib/uploadFileUtils.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const RING_RADIUS = 48
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function filledSummary(parts, fallback) {
  const filled = parts.map((value) => String(value ?? '').trim()).filter(Boolean)
  return filled.length ? filled.join(' · ') : fallback
}

function exclusiveGroups(openKey) {
  return {
    contact: openKey === 'contact',
    competition: openKey === 'competition',
    sports: openKey === 'sports',
    emergency: openKey === 'emergency',
  }
}

function firstIncompleteGroup(missing) {
  if (
    missing.some((field) =>
      ['phone', 'city', 'province', 'streetAddress', 'postalCode', 'email'].includes(field),
    )
  ) {
    return 'contact'
  }
  if (missing.some((field) => ['category', 'estimatedWeight'].includes(field))) {
    return 'competition'
  }
  if (missing.some((field) => ['gym', 'sex'].includes(field))) return 'sports'
  if (missing.some((field) => ['emergencyContactName', 'emergencyContactPhone'].includes(field))) {
    return 'emergency'
  }
  return null
}

function firstErrorGroup(nextErrors) {
  if (nextErrors.email || nextErrors.phone) return 'contact'
  if (nextErrors.category || nextErrors.estimatedWeight) return 'competition'
  if (
    nextErrors.instagramHandle ||
    nextErrors.bestTotalKg ||
    nextErrors.trainingBestTotalKg ||
    nextErrors.sex ||
    nextErrors.coach
  ) {
    return 'sports'
  }
  if (nextErrors.emergencyContactPhone) return 'emergency'
  return null
}

/**
 * El formulario tal como sale de la ficha guardada. Es también la base contra
 * la que se mide si hay cambios: "Guardar" se habilita sólo cuando algo difiere.
 */
function formFromAthlete(athlete) {
  return {
    email: athlete.email ?? '',
    phone: athlete.phone ?? '',
    city: athlete.city ?? '',
    province: athlete.province ?? '',
    streetAddress: athlete.streetAddress ?? '',
    postalCode: athlete.postalCode ?? '',
    gym: athlete.gym ?? '',
    sex: athlete.sex ?? '',
    fullName: athlete.fullName ?? '',
    birthDate: athlete.birthDate ?? '',
    country: athlete.country ?? '',
    emergencyContactName: athlete.emergencyContactName ?? '',
    emergencyContactPhone: athlete.emergencyContactPhone ?? '',
    instagramHandle: athlete.instagramHandle ?? '',
    coach: coachAnswerFromAthlete(athlete),
    isCoach: athlete.isCoach === true,
    ...(() => {
      const carried = carryDeclaredTotalOnModeChange({
        competition:
          athlete.bestTotalKg === null || athlete.bestTotalKg === undefined
            ? ''
            : String(athlete.bestTotalKg),
        training:
          athlete.trainingBestTotalKg === null || athlete.trainingBestTotalKg === undefined
            ? ''
            : String(athlete.trainingBestTotalKg),
        firstMeet: athlete.isFirstMeet === true,
      })
      return {
        bestTotalKg: String(carried.competition ?? ''),
        firstMeet: carried.firstMeet,
        trainingBestTotalKg: String(carried.training ?? ''),
      }
    })(),
    division: athlete.division ?? '',
    category: athlete.category ?? '',
    estimatedWeight:
      athlete.estimatedWeight === null || athlete.estimatedWeight === undefined
        ? ''
        : String(athlete.estimatedWeight),
  }
}

export default function PersonalDataSection({
  athlete,
  onUpdateProfile,
  onUpdatePhoto,
  onRemovePhoto,
  onUploadDocument = null,
  showMemberDocuments = false,
}) {
  const { t } = useI18n()
  const [form, setForm] = useState(() => formFromAthlete(athlete))
  // Lo último guardado. La división que se completa sola por edad cuenta como
  // cambio (difiere de la ficha), así que esa ficha sigue pudiendo guardarse.
  const [savedForm, setSavedForm] = useState(() => formFromAthlete(athlete))
  const hasChanges = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(savedForm),
    [form, savedForm],
  )
  const [errors, setErrors] = useState({})
  const [message, setMessage] = useState('')
  const [messageTone, setMessageTone] = useState('success') // 'success' | 'error'
  const [saving, setSaving] = useState(false)
  const [photoStatus, setPhotoStatus] = useState('idle') // 'idle' | 'uploading' | 'error'
  const [photoError, setPhotoError] = useState('')
  const [photoPreview, setPhotoPreview] = useState(null)
  const [isDraggingPhoto, setIsDraggingPhoto] = useState(false)
  const [openGroups, setOpenGroups] = useState(() =>
    exclusiveGroups(firstIncompleteGroup(isProfileComplete(athlete).missing)),
  )
  const formRef = useRef(null)
  const [gyms, setGyms] = useState([])
  const [gymsReady, setGymsReady] = useState(false)
  const [pendingGymConfirmation, setPendingGymConfirmation] = useState('')
  const pendingGymSaveRef = useRef(false)
  const confirmedGymNameRef = useRef('')
  const fileInputRef = useRef(null)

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

  // Libera el object URL del preview anterior cada vez que cambia o al desmontar.
  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview)
    }
  }, [photoPreview])

  // Una vez que la foto real llega por props (subida confirmada o eliminada),
  // el preview local ya cumplió su función.
  useEffect(() => {
    setPhotoPreview(null)
  }, [athlete.photoUrl])

  // Evaluar completitud del perfil mezclando lo que hay en BD + cambios locales del form
  const athleteWithForm = { ...athlete, ...form }
  const profileStatus = isProfileComplete(athleteWithForm)
  const formOptions = useMemo(() => getFormOptions(t), [t])
  const ageDivision = useAgeDivisionOptions({
    birthDate: form.birthDate || athlete.birthDate,
    allDivisions: formOptions.division,
    currentDivision: form.division,
  })

  // Auto-completa / clampa división cuando hay DOB (franja natural + Open).
  useEffect(() => {
    if (!ageDivision.changed || !ageDivision.value) return
    setForm((current) =>
      current.division === ageDivision.value
        ? current
        : { ...current, division: ageDivision.value },
    )
  }, [ageDivision.changed, ageDivision.value])

  const contactSummary = filledSummary(
    [form.phone, form.city, form.province],
    t('account.personalData.contactSummary'),
  )
  const competitionSummary = filledSummary(
    [
      form.division,
      form.category,
      form.estimatedWeight ? `${String(form.estimatedWeight).trim()} kg` : '',
    ],
    t('account.personalData.competitionSummaryFallback'),
  )
  const teamSummary = filledSummary(
    [
      form.gym,
      form.sex,
      athlete.coachAvailabilityEnabled && form.isCoach
        ? t('account.personalData.coachSummary')
        : '',
    ],
    t('account.personalData.sportsSummary'),
  )
  const missingOfficialFields = ['fullName', 'birthDate', 'country'].filter(
    (field) => !String(athlete[field] ?? '').trim(),
  )
  const documentLabel =
    athlete.country === 'Argentina' || !athlete.country
      ? t('account.personalData.documentId')
      : t('account.personalData.documentIdPassport')
  const documentDisplay = formatIdentityDocumentId(athlete.documentId)
  const isStaffDocument = documentDisplay === 'Staff'

  async function processPhotoFile(file) {
    if (!file || !onUpdatePhoto) return
    const resolvedType = resolveUploadFileType(file, { allowPdf: false })
    if (!resolvedType) {
      setPhotoStatus('error')
      setPhotoError('Formato no admitido. Usá JPG, PNG o WEBP.')
      return
    }

    setPhotoPreview(resolvedType === 'image/heic' || resolvedType === 'image/heif' ? null : URL.createObjectURL(file))
    setPhotoStatus('uploading')
    setPhotoError('')
    let result
    try {
      result = await onUpdatePhoto(athlete.id, file)
    } catch {
      // Una falla que no es de la API (sin señal, no bajó un módulo) no puede
      // dejar la foto en "subiendo" con el botón trabado hasta recargar.
      result = { error: t('account.personalData.photoUploadFailed') }
    }
    if (result?.error) {
      setPhotoStatus('error')
      setPhotoError(result.error)
      setPhotoPreview(null)
      return
    }
    setPhotoStatus('idle')
  }

  async function handlePhotoChange(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    await processPhotoFile(file)
  }

  function handlePhotoDragOver(event) {
    event.preventDefault()
    if (photoStatus !== 'uploading') setIsDraggingPhoto(true)
  }

  function handlePhotoDragLeave() {
    setIsDraggingPhoto(false)
  }

  async function handlePhotoDrop(event) {
    event.preventDefault()
    setIsDraggingPhoto(false)
    if (photoStatus === 'uploading') return
    const file = event.dataTransfer.files?.[0]
    await processPhotoFile(file)
  }

  async function handlePhotoRemove() {
    if (!onRemovePhoto) return
    setPhotoStatus('uploading')
    setPhotoError('')
    const result = await onRemovePhoto(athlete.id)
    if (result?.error) {
      setPhotoStatus('error')
      setPhotoError(result.error)
      return
    }
    setPhotoStatus('idle')
  }

  function changeField(event) {
    const { name, value } = event.target
    setForm((current) => ({ ...current, [name]: value }))
    if (name === 'gym' && confirmedGymNameRef.current !== String(value ?? '').trim()) {
      confirmedGymNameRef.current = ''
    }
    setMessage('')
  }

  function toggleGroup(group) {
    setOpenGroups((current) => exclusiveGroups(current[group] ? null : group))
  }

  function focusMissingField(field) {
    const group = PROFILE_FIELD_GROUPS[field]
    if (group) setOpenGroups(exclusiveGroups(group))
    window.requestAnimationFrame(() => {
      formRef.current?.querySelector(`[name="${field}"]`)?.focus()
    })
  }

  function ensureGymNameConfirmed() {
    const gymName = String(form.gym ?? '').trim()
    if (!gymsReady || !isNewGymName(gyms, gymName) || confirmedGymNameRef.current === gymName) {
      return true
    }
    pendingGymSaveRef.current = true
    setPendingGymConfirmation(gymName)
    return false
  }

  function cancelGymNameConfirmation() {
    pendingGymSaveRef.current = false
    setPendingGymConfirmation('')
    window.requestAnimationFrame(() => document.querySelector('[name="gym"]')?.focus())
  }

  function confirmGymName() {
    const gymName = pendingGymConfirmation
    const shouldSave = pendingGymSaveRef.current
    confirmedGymNameRef.current = gymName
    pendingGymSaveRef.current = false
    setPendingGymConfirmation('')
    if (shouldSave) void handleSubmit({ preventDefault() {} })
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const nextErrors = {}
    if (!EMAIL_PATTERN.test(form.email)) nextErrors.email = t('account.personalData.errorEmail')
    if (!form.phone.trim()) nextErrors.phone = t('account.personalData.errorPhone')
    if (!['Masculino', 'Femenino'].includes(form.sex)) nextErrors.sex = t('validation.sex')
    if (missingOfficialFields.includes('fullName') && form.fullName.trim().length < 3) {
      nextErrors.fullName = t('account.personalData.errorFullName')
    }
    if (missingOfficialFields.includes('birthDate') && !form.birthDate) {
      nextErrors.birthDate = t('account.personalData.errorBirthDate')
    }
    if (missingOfficialFields.includes('country') && !form.country) {
      nextErrors.country = t('account.personalData.errorCountry')
    }
    if (form.emergencyContactPhone.trim()) {
      const digits = form.emergencyContactPhone.replace(/\D/g, '')
      if (digits.length < 8 || digits.length > 15) {
        nextErrors.emergencyContactPhone = t('account.personalData.errorEmergencyPhone')
      }
    }
    // Obligatoria sólo cuando la base ya tiene la pregunta (20271204100000).
    if (athlete.coachQuestionEnabled && !isCoachAnswerComplete(form.coach)) {
      nextErrors.coach = t('account.personalData.errorCoach')
    }
    const instagramHandle = form.instagramHandle.trim().replace(/^@/, '')
    if (instagramHandle && !/^[A-Za-z0-9._]{1,30}$/.test(instagramHandle)) {
      nextErrors.instagramHandle = t('account.personalData.errorInstagram')
    }
    if (form.bestTotalKg.trim() && !isValidDeclaredTotalKg(form.bestTotalKg)) {
      nextErrors.bestTotalKg = t('account.personalData.errorBestTotal')
    }
    if (form.trainingBestTotalKg.trim() && !isValidDeclaredTotalKg(form.trainingBestTotalKg)) {
      nextErrors.trainingBestTotalKg = t('account.personalData.errorBestTotal')
    }
    if (!formOptions.category.includes(form.category)) {
      nextErrors.category = t('account.personalData.errorCategory')
    }
    const estimatedWeight = Number(
      String(form.estimatedWeight)
        .replace(',', '.')
        .replace(/\s*kg$/i, ''),
    )
    if (!Number.isFinite(estimatedWeight) || estimatedWeight < 10 || estimatedWeight > 250) {
      nextErrors.estimatedWeight = t('account.personalData.errorEstimatedWeight')
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      setOpenGroups(exclusiveGroups(firstErrorGroup(nextErrors)))
      return
    }

    if (!ensureGymNameConfirmed()) return

    setErrors({})
    setSaving(true)
    const bestTotalKg = optionalDeclaredTotalKg(form.bestTotalKg)
    const trainingBestTotalKg = optionalDeclaredTotalKg(form.trainingBestTotalKg)
    // El entrenador viaja sólo si cambió: así un guardado no lo reescribe.
    const coachChanged = !sameCoachAnswer(form.coach, coachAnswerFromAthlete(athlete))
    const { coach: _coach, isCoach, ...profileFields } = form
    // "Soy entrenador/a" también viaja sólo si cambió (y si la base ya lo tiene).
    const isCoachChanged =
      athlete.coachAvailabilityEnabled && isCoach !== (athlete.isCoach === true)
    const result = await onUpdateProfile(athlete.id, {
      ...profileFields,
      ...(coachChanged ? { coach: coachAnswerPayload(form.coach) } : {}),
      ...(isCoachChanged ? { isCoach } : {}),
      instagramHandle,
      bestTotalKg,
      firstMeet: form.firstMeet === true,
      trainingBestTotalKg,
      estimatedWeight,
    })
    setSaving(false)
    if (result?.error) {
      setMessage(result.error)
      setMessageTone('error')
      return
    }
    setSavedForm(form)
    setMessage(t('account.personalData.saved'))
    setMessageTone('success')
  }

  const progressPercent = Math.round((profileStatus.filled / profileStatus.total) * 100)
  const ringOffset = RING_CIRCUMFERENCE * (1 - progressPercent / 100)
  const contactPending = profileStatus.missing.some((field) =>
    ['phone', 'city', 'province'].includes(field),
  )
  const competitionPending = profileStatus.missing.some((field) =>
    ['category', 'estimatedWeight'].includes(field),
  )
  const teamPending =
    profileStatus.missing.includes('gym') ||
    (athlete.coachQuestionEnabled && !isCoachAnswerComplete(form.coach))

  return (
    <section id="account-personal-data" className="account-section account-section--gold">
      <header className="account-section__heading account-section__heading--personal">
        <div className="account-section__heading-copy">
          <span className="account-section__eyebrow">{t('account.personalData.eyebrow')}</span>
          <h2>
            {t('account.personalData.title')}
            {profileStatus.complete ? (
              <span
                className="account-profile-status account-profile-status--ok"
                title={t('account.personalData.profileComplete')}
              >
                <CheckCircle2 size={16} strokeWidth={2} aria-hidden />
                <span className="visually-hidden">{t('account.personalData.profileComplete')}</span>
              </span>
            ) : null}
          </h2>
          {!profileStatus.complete ? (
            <p className="account-profile-status account-profile-status--pending" role="status">
              {t(
                `account.personalData.profileIncomplete_${profileStatus.missing.length === 1 ? 'one' : 'other'}`,
                {
                  count: profileStatus.missing.length,
                },
              )}
            </p>
          ) : null}
        </div>
      </header>

      {showMemberDocuments ? (
        <DocumentPackSection
          athlete={athlete}
          onUploadDocument={onUploadDocument}
          variant="member"
        />
      ) : null}

      {!profileStatus.complete ? (
        <div className="account-profile-checklist" role="status">
          <p className="account-profile-checklist__lead">
            {t('account.personalData.checklistLead')}
          </p>
          <ul className="account-profile-checklist__list">
            {profileStatus.missing.map((field) => (
              <li key={field}>
                <button
                  type="button"
                  className="account-profile-checklist__item"
                  onClick={() => focusMissingField(field)}
                >
                  {t(`account.personalData.${field}`)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="account-section__lead account-section__lead--compact">
        {t('account.personalData.lead')}
      </p>

      {/* Identidad: foto + datos oficiales readonly en una sola franja */}
      <div className="account-identity">
        <div className="account-identity__photo">
          <div className="account-photo__ring">
            <svg viewBox="0 0 104 104" aria-hidden="true">
              <circle className="account-photo__ring-track" cx="52" cy="52" r={RING_RADIUS} />
              <circle
                className="account-photo__ring-fill"
                cx="52"
                cy="52"
                r={RING_RADIUS}
                style={{ strokeDasharray: RING_CIRCUMFERENCE, strokeDashoffset: ringOffset }}
              />
            </svg>
            <button
              type="button"
              className={`account-photo__avatar${isDraggingPhoto ? ' account-photo__avatar--dragging' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={handlePhotoDragOver}
              onDragLeave={handlePhotoDragLeave}
              onDrop={handlePhotoDrop}
              disabled={photoStatus === 'uploading'}
              aria-busy={photoStatus === 'uploading'}
              aria-label={
                athlete.photoUrl
                  ? t('account.personalData.photoChange')
                  : t('account.personalData.photoUpload')
              }
            >
              <span className="account-photo__avatar-frame">
                <PhotoOrInitials
                  src={photoPreview || athlete.photoUrl}
                  fallback={<span aria-hidden>{initials(tidyPersonName(athlete.fullName))}</span>}
                />
                <span className="account-photo__scrim" aria-hidden>
                  <Camera size={20} strokeWidth={1.75} />
                </span>
              </span>
              <span className="account-photo__badge" aria-hidden>
                {photoStatus === 'uploading' ? (
                  <Loader2 size={13} strokeWidth={2.25} />
                ) : (
                  <Camera size={13} strokeWidth={2.25} />
                )}
              </span>
            </button>
          </div>
          <div className="account-identity__photo-actions">
            <p className="account-photo__hint">{t('account.personalData.photoHint')}</p>
            <input
              ref={fileInputRef}
              type="file"
              accept={UPLOAD_IMAGE_ACCEPT}
              className="account-photo__input"
              onChange={handlePhotoChange}
            />
            <span className="visually-hidden" role="status">
              {photoStatus === 'uploading' ? t('account.personalData.photoUploading') : ''}
            </span>
            {athlete.photoUrl && (
              <button
                type="button"
                className="account-secondary-action account-secondary-action--danger"
                onClick={handlePhotoRemove}
                disabled={photoStatus === 'uploading'}
              >
                <Trash2 size={14} aria-hidden />
                {t('account.personalData.photoRemove')}
              </button>
            )}
            {photoStatus === 'error' && (
              <p className="account-photo__error" role="alert">
                {photoError}
              </p>
            )}
          </div>
        </div>

        <div className="account-identity__official">
          <p className="account-identity__eyebrow">{t('account.personalData.officialGroup')}</p>
          <h3 className="account-identity__name">{tidyPersonName(athlete.fullName)}</h3>
          <dl className="account-identity__meta">
            <div className="account-identity__meta-item">
              <dt>{t('pages.register.country')}</dt>
              <dd>{athlete.country || '—'}</dd>
            </div>
            <div className="account-identity__meta-item">
              <dt>{documentLabel}</dt>
              <dd
                className={isStaffDocument ? undefined : 'account-identity__document'}
                title={athlete.documentId || undefined}
              >
                {documentDisplay || '—'}
              </dd>
            </div>
            <div className="account-identity__meta-item">
              <dt>{t('account.personalData.birthDate')}</dt>
              <dd>{formatShortDate(athlete.birthDate) || '—'}</dd>
            </div>
          </dl>
          <p className="account-identity__note">{t('account.personalData.readonlyNote')}</p>
        </div>
      </div>

      <form ref={formRef} className="account-personal-form" onSubmit={handleSubmit} noValidate>
        {missingOfficialFields.length ? (
          <section className="account-data-group account-data-group--official-completion account-data-group--required">
            <div className="account-data-group__meta">
              <span className="account-data-group__icon" aria-hidden>
                <IdCard size={16} strokeWidth={1.75} />
              </span>
              <div className="account-data-group__summary-text">
                <p className="account-data-group__title">
                  {t('account.personalData.officialCompletionTitle')}
                </p>
                <p className="account-data-group__note">
                  {t('account.personalData.officialCompletionNote')}
                </p>
              </div>
            </div>
            <div className="form-grid form-grid--account account-data-group__content">
              {missingOfficialFields.includes('fullName') ? (
                <Field
                  error={errors.fullName}
                  label={`${t('account.personalData.fullName')} *`}
                  name="fullName"
                  value={form.fullName}
                  onChange={changeField}
                />
              ) : null}
              {missingOfficialFields.includes('birthDate') ? (
                <DateField
                  error={errors.birthDate}
                  label={`${t('account.personalData.birthDate')} *`}
                  name="birthDate"
                  value={form.birthDate}
                  onChange={changeField}
                />
              ) : null}
              {missingOfficialFields.includes('country') ? (
                <Select
                  error={errors.country}
                  label={`${t('pages.register.country')} *`}
                  name="country"
                  options={formOptions.country}
                  value={form.country}
                  onChange={changeField}
                />
              ) : null}
            </div>
          </section>
        ) : null}
        <section
          className={`account-data-group account-data-group--disclosure account-data-group--required${openGroups.contact ? ' is-open' : ''}`}
        >
          <button
            type="button"
            className="account-data-group__summary"
            aria-expanded={openGroups.contact}
            aria-controls="account-contact-fields"
            onClick={() => toggleGroup('contact')}
          >
            <span className="account-data-group__summary-copy">
              <span className="account-data-group__icon" aria-hidden>
                <Mail size={16} strokeWidth={1.75} />
              </span>
              <span className="account-data-group__summary-text">
                <span className="account-data-group__title">
                  {t('account.personalData.contactGroup')}
                </span>
                <span className="account-data-group__summary-note">{contactSummary}</span>
              </span>
            </span>
            <span className="account-data-group__summary-side">
              {contactPending ? (
                <span className="account-data-group__pending-note">
                  {t('account.personalData.pending')}
                </span>
              ) : null}
              <ChevronDown size={18} aria-hidden />
            </span>
          </button>
          <div
            id="account-contact-fields"
            className="form-grid form-grid--account account-data-group__content"
            hidden={!openGroups.contact}
          >
            <Field
              error={errors.email}
              label={t('account.personalData.email')}
              name="email"
              type="email"
              value={form.email}
              onChange={changeField}
            />
            <Field
              error={errors.phone}
              label={`${t('account.personalData.phone')} *`}
              name="phone"
              value={form.phone}
              onChange={changeField}
            />
            <Field
              label={`${t('account.personalData.city')} *`}
              name="city"
              value={form.city}
              onChange={changeField}
            />
            <Field
              label={`${t('account.personalData.province')} *`}
              name="province"
              value={form.province}
              onChange={changeField}
            />
            <Field
              label={t('account.personalData.streetAddress')}
              name="streetAddress"
              value={form.streetAddress}
              onChange={changeField}
              placeholder={t('account.personalData.streetAddressPlaceholder')}
            />
            <Field
              label={t('account.personalData.postalCode')}
              name="postalCode"
              value={form.postalCode}
              onChange={changeField}
              placeholder={t('account.personalData.postalCodePlaceholder')}
            />
          </div>
        </section>

        <section
          className={`account-data-group account-data-group--disclosure account-data-group--required${openGroups.competition ? ' is-open' : ''}`}
        >
          <button
            type="button"
            className="account-data-group__summary"
            aria-expanded={openGroups.competition}
            aria-controls="account-competition-fields"
            onClick={() => toggleGroup('competition')}
          >
            <span className="account-data-group__summary-copy">
              <span className="account-data-group__icon" aria-hidden>
                <Medal size={16} strokeWidth={1.75} />
              </span>
              <span className="account-data-group__summary-text">
                <span className="account-data-group__title">
                  {t('account.personalData.competitionGroup')}
                </span>
                <span className="account-data-group__summary-note">{competitionSummary}</span>
              </span>
            </span>
            <span className="account-data-group__summary-side">
              {competitionPending ? (
                <span className="account-data-group__pending-note">
                  {t('account.personalData.pending')}
                </span>
              ) : null}
              <ChevronDown size={18} aria-hidden />
            </span>
          </button>
          <div
            id="account-competition-fields"
            className="form-grid form-grid--account account-data-group__content"
            hidden={!openGroups.competition}
          >
            <Select
              error={errors.category}
              label={`${t('account.personalData.category')} *`}
              name="category"
              options={[['', t('formOptions.selectPlaceholder')], ...formOptions.category]}
              value={form.category}
              onChange={changeField}
            />
            <Field
              error={errors.estimatedWeight}
              inputMode="decimal"
              label={`${t('account.personalData.estimatedWeight')} *`}
              name="estimatedWeight"
              placeholder={t('account.personalData.estimatedWeightPlaceholder')}
              value={form.estimatedWeight}
              onChange={changeField}
            />
            {ageDivision.hasAgeRule && ageDivision.suggested ? (
              <p className="account-data-group__note form-grid__span-full" role="status">
                {t('account.personalData.divisionByAge', {
                  division: ageDivision.suggested,
                })}
              </p>
            ) : null}
            <p className="account-data-group__note form-grid__span-full">
              {t('account.personalData.competitionDefaultsNote')}
            </p>
          </div>
        </section>

        <section
          className={`account-data-group account-data-group--disclosure account-data-group--required${openGroups.sports ? ' is-open' : ''}`}
        >
          <button
            type="button"
            className="account-data-group__summary"
            aria-expanded={openGroups.sports}
            aria-controls="account-sports-fields"
            onClick={() => toggleGroup('sports')}
          >
            <span className="account-data-group__summary-copy">
              <span className="account-data-group__icon" aria-hidden>
                <Dumbbell size={16} strokeWidth={1.75} />
              </span>
              <span className="account-data-group__summary-text">
                <span className="account-data-group__title">
                  {t('account.personalData.sportsGroup')}
                </span>
                <span className="account-data-group__summary-note">{teamSummary}</span>
              </span>
            </span>
            <span className="account-data-group__summary-side">
              {teamPending ? (
                <span className="account-data-group__pending-note">
                  {t('account.personalData.pending')}
                </span>
              ) : null}
              <ChevronDown size={18} aria-hidden />
            </span>
          </button>
          <div
            id="account-sports-fields"
            className="form-grid form-grid--account account-data-group__content"
            hidden={!openGroups.sports}
          >
            <AutocompleteField
              label={`${t('account.personalData.gym')} *`}
              name="gym"
              value={form.gym}
              options={gyms}
              onChange={changeField}
            />
            <Select
              error={errors.sex}
              label={`${t('pages.register.sexCompetitive')} *`}
              name="sex"
              options={[
                ['', t('formOptions.selectPlaceholder')],
                ['Masculino', t('formOptions.sex.male')],
                ['Femenino', t('formOptions.sex.female')],
              ]}
              value={form.sex}
              onChange={changeField}
            />
            <CoachField
              label={
                athlete.coachQuestionEnabled
                  ? t('account.personalData.coach')
                  : t('account.personalData.coachOptional')
              }
              placeholder={t('account.personalData.coachPlaceholder')}
              linkedNote={t('account.personalData.coachLinked')}
              verifyNote={
                athlete.coachQuestionEnabled ? t('account.personalData.coachVerify') : null
              }
              selfCoachedLabel={
                athlete.coachQuestionEnabled ? t('account.personalData.coachSelf') : null
              }
              coachedLabel={(count) =>
                count === 1
                  ? t('account.personalData.coachCoachedOne')
                  : t('account.personalData.coachCoachedMany', { count })
              }
              error={errors.coach}
              value={form.coach}
              onSearch={searchCoachCandidates}
              onChange={(coach) => {
                setForm((current) => ({ ...current, coach }))
                if (errors.coach) setErrors((current) => ({ ...current, coach: '' }))
              }}
            />
            <Field
              label={t('account.personalData.instagram')}
              name="instagramHandle"
              placeholder={t('account.personalData.instagramPlaceholder')}
              value={form.instagramHandle}
              error={errors.instagramHandle}
              onChange={changeField}
            />
            <label className="account-first-meet">
              <input
                type="checkbox"
                className="check-input"
                name="firstMeet"
                checked={form.firstMeet === true}
                onChange={(event) => {
                  setForm((current) => {
                    const carried = carryDeclaredTotalOnModeChange({
                      competition: current.bestTotalKg,
                      training: current.trainingBestTotalKg,
                      firstMeet: event.target.checked,
                    })
                    return {
                      ...current,
                      firstMeet: carried.firstMeet,
                      bestTotalKg: String(carried.competition ?? ''),
                      trainingBestTotalKg: String(carried.training ?? ''),
                    }
                  })
                  setErrors((current) => ({
                    ...current,
                    bestTotalKg: '',
                    trainingBestTotalKg: '',
                  }))
                }}
              />
              <span>
                <span className="account-first-meet__label">
                  {t('account.personalData.firstMeet')}
                </span>
                <span className="account-first-meet__note">
                  {t('account.personalData.firstMeetNote')}
                </span>
              </span>
            </label>
            <Field
              key={form.firstMeet === true ? 'training-total' : 'competition-total'}
              error={form.firstMeet === true ? errors.trainingBestTotalKg : errors.bestTotalKg}
              inputMode="decimal"
              label={
                form.firstMeet === true
                  ? t('account.personalData.trainingBestTotal')
                  : t('account.personalData.bestTotal')
              }
              name={form.firstMeet === true ? 'trainingBestTotalKg' : 'bestTotalKg'}
              placeholder={
                form.firstMeet === true
                  ? t('account.personalData.trainingBestTotalPlaceholder')
                  : t('account.personalData.bestTotalPlaceholder')
              }
              value={form.firstMeet === true ? form.trainingBestTotalKg : form.bestTotalKg}
              onChange={changeField}
            />
            {/* Cierra el grupo: es una decisión sobre la persona (aparecer en el
                buscador de otros), no un dato del formulario. Al final y a lo
                ancho, la grilla de dos columnas de arriba queda pareja. */}
            {athlete.coachAvailabilityEnabled ? (
              <CoachAvailabilitySwitch
                checked={form.isCoach === true}
                label={t('account.personalData.coachSwitchLabel')}
                onHint={t('account.personalData.coachSwitchOn')}
                offHint={t('account.personalData.coachSwitchOff')}
                previewLabel={t('account.personalData.coachSwitchPreview')}
                preview={
                  <CoachPerson
                    fullName={tidyPersonName(athlete.fullName)}
                    meta={[form.gym, form.city].filter(Boolean).join(' · ')}
                  />
                }
                note={
                  form.isCoach !== savedForm.isCoach
                    ? t('account.personalData.coachSwitchPending')
                    : ''
                }
                onChange={(isCoach) => setForm((current) => ({ ...current, isCoach }))}
              />
            ) : null}
          </div>
        </section>

        <section
          className={`account-data-group account-data-group--disclosure${openGroups.emergency ? ' is-open' : ''}`}
        >
          <button
            type="button"
            className="account-data-group__summary"
            aria-expanded={openGroups.emergency}
            aria-controls="account-emergency-fields"
            onClick={() => toggleGroup('emergency')}
          >
            <span className="account-data-group__summary-copy">
              <span className="account-data-group__icon" aria-hidden>
                <HeartPulse size={16} strokeWidth={1.75} />
              </span>
              <span className="account-data-group__summary-text">
                <span className="account-data-group__title">
                  {t('account.personalData.emergencyGroup')}
                </span>
                <span className="account-data-group__summary-note">
                  {t('account.personalData.emergencyNote')}
                </span>
              </span>
            </span>
            <span className="account-data-group__summary-side">
              <span className="account-data-group__optional-note">
                {t('account.personalData.optional')}
              </span>
              <ChevronDown size={18} aria-hidden />
            </span>
          </button>
          <div
            id="account-emergency-fields"
            className="form-grid form-grid--account account-data-group__content"
            hidden={!openGroups.emergency}
          >
            <Field
              label={t('account.personalData.emergencyName')}
              name="emergencyContactName"
              value={form.emergencyContactName}
              onChange={changeField}
            />
            <Field
              error={errors.emergencyContactPhone}
              label={t('account.personalData.emergencyPhone')}
              name="emergencyContactPhone"
              inputMode="tel"
              value={form.emergencyContactPhone}
              onChange={changeField}
            />
          </div>
        </section>

        <div className="account-data-group__footer">
          <button
            type="submit"
            className="account-primary-action"
            disabled={saving || !hasChanges}
            aria-busy={saving}
          >
            {saving ? '…' : t('account.personalData.save')}
          </button>
          {message && (
            <p
              className={`account-save-result${messageTone === 'error' ? ' account-save-result--error' : ''}`}
              role="status"
            >
              {messageTone === 'success' && <CheckCircle2 size={14} aria-hidden />}
              {message}
            </p>
          )}
        </div>
      </form>
      <GymNameConfirmationDialog
        open={Boolean(pendingGymConfirmation)}
        gymName={pendingGymConfirmation ?? ''}
        onCancel={cancelGymNameConfirmation}
        onConfirm={confirmGymName}
      />
    </section>
  )
}
