import { useEffect, useMemo, useRef, useState } from 'react'
import { Trophy } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatShortDate, money } from '../../lib/format.js'
import { useAgeDivisionOptions } from '../../hooks/useAgeDivisionOptions.js'
import { normalizeEventOffering } from '../../../shared/eventOffering.js'
import { suggestWeightClass, weightClassLabelsForSex } from '../../../shared/pluWeightClasses.js'
import { createManualRegistration } from '../../services/athleteApi.js'
import {
  defaultManualPaymentChoice,
  manualPaymentFor,
  manualRegistrationAmount,
  manualRegistrationEvents,
  newManualEntryKey,
} from '../../services/manualEntryService.js'
import AdminSheet, { AdminSheetSection } from './AdminSheet.jsx'
import {
  AdminAthletePicker,
  ManualEntryDone,
  ManualPaymentChoice,
  ManualReasonField,
} from './ManualEntryFields.jsx'

const EMPTY_COMPETITION = {
  division: '',
  addOpen: false,
  category: '',
  modality: '',
  bodyweightKg: '',
  declaredWeightClass: '',
  // La clase sigue al peso hasta que alguien la elige a mano.
  classTouched: false,
  firstMeet: false,
  totalKg: '',
}

/**
 * Inscripción manual: anota a un atleta en un torneo desde el panel. Las
 * reglas son las del checkout (edad, oferta del torneo, clase de peso, total
 * declarado, documentos, afiliación): las vuelve a aplicar el backend, que es
 * la última palabra. Lo que no aplica son los portones del checkout público
 * (fechas de venta, canales abiertos, códigos de acceso).
 */
export default function ManualRegistrationDialog({
  events = [],
  initialEventSlug = '',
  canSettle = false,
  onClose,
  onCreated,
}) {
  const { t, locale } = useI18n()
  const athleteRef = useRef(null)
  const eligibleEvents = useMemo(() => manualRegistrationEvents(events), [events])
  const [athlete, setAthlete] = useState(null)
  const [eventSlug, setEventSlug] = useState(
    () => initialEventSlug || (eligibleEvents.length === 1 ? eligibleEvents[0].slug : ''),
  )
  const [form, setForm] = useState(EMPTY_COMPETITION)
  const [choice, setChoice] = useState(() => defaultManualPaymentChoice(canSettle))
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [requestKey, setRequestKey] = useState(newManualEntryKey)

  const event = useMemo(
    () => events.find((item) => item.slug === eventSlug) ?? null,
    [events, eventSlug],
  )
  const offering = useMemo(() => normalizeEventOffering(event?.offering), [event])
  const divisionState = useAgeDivisionOptions({
    birthDate: athlete?.birthDate ?? null,
    eventDate: event?.startsAt?.slice(0, 10) ?? null,
    allDivisions: offering.divisions,
    currentDivision: form.division,
  })
  const weightClasses = weightClassLabelsForSex(athlete?.sex)

  // La división sugerida por edad entra sola; la categoría y la modalidad, la
  // primera que ofrece el torneo. Todo editable.
  useEffect(() => {
    setForm((current) => {
      const next = { ...current }
      if (divisionState.value && divisionState.value !== current.division) next.division = divisionState.value
      if (!offering.categories.includes(current.category)) next.category = offering.categories[0] ?? ''
      if (!offering.modalities.includes(current.modality)) next.modality = offering.modalities[0] ?? ''
      if (next.division === 'Open' || !offering.divisions.includes('Open')) next.addOpen = false
      return next
    })
  }, [divisionState.value, offering])

  const update = (patch) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) => {
      const cleared = { ...current }
      for (const key of Object.keys(patch)) delete cleared[key]
      return cleared
    })
  }

  const onBodyweight = (value) => {
    const suggested = suggestWeightClass(athlete?.sex, String(value).replace(',', '.'))
    update({
      bodyweightKg: value,
      ...(form.classTouched ? {} : { declaredWeightClass: suggested }),
    })
  }

  const selection = {
    secondaryDivision: form.addOpen ? 'Open' : '',
    category: form.category,
    modalities: form.modality ? [form.modality] : [],
  }
  const amount = event ? manualRegistrationAmount(event, selection) : null
  const amountLabel = amount != null ? money(amount, locale) : ''
  const approvedNow = manualPaymentFor(choice)?.collected === true

  const submit = async (submitEvent) => {
    submitEvent.preventDefault()
    const required = t('admin.manualEntry.errors.required')
    const nextErrors = {}
    if (!athlete) nextErrors.athlete = t('admin.manualEntry.errors.athleteRequired')
    if (!event) nextErrors.eventSlug = t('admin.manualEntry.registration.eventRequired')
    if (!form.division) nextErrors.division = required
    if (!form.category) nextErrors.category = required
    if (!form.modality) nextErrors.modality = required
    const bodyweight = Number(String(form.bodyweightKg).replace(',', '.'))
    if (!Number.isFinite(bodyweight) || bodyweight <= 0) nextErrors.bodyweightKg = required
    if (!form.declaredWeightClass) nextErrors.declaredWeightClass = required
    const total = Number(String(form.totalKg).replace(',', '.'))
    if (!Number.isFinite(total) || total <= 0) nextErrors.totalKg = required
    if (reason.trim().length < 3) nextErrors.reason = t('admin.manualEntry.errors.reasonRequired')
    setErrors(nextErrors)
    setSubmitError('')
    if (Object.keys(nextErrors).length) {
      if (nextErrors.athlete) athleteRef.current?.focus()
      return
    }
    const payment = manualPaymentFor(choice)
    setBusy(true)
    try {
      const created = await createManualRegistration({
        athleteId: athlete.id,
        eventSlug: event.slug,
        division: form.division,
        ...(form.addOpen ? { secondaryDivision: 'Open' } : {}),
        category: form.category,
        categories: [form.category],
        modalities: [form.modality],
        bodyweightKg: bodyweight,
        declaredWeightClass: form.declaredWeightClass,
        firstMeet: form.firstMeet,
        ...(form.firstMeet ? { trainingBestTotalKg: total } : { competitionBestTotalKg: total }),
        channel: payment.channel,
        collected: payment.collected,
        reason: reason.trim(),
        idempotencyKey: requestKey,
      })
      setResult({ ...created, athlete, event, choice })
      onCreated?.(created)
    } catch (cause) {
      setSubmitError(cause?.message || t('admin.manualEntry.errors.generic'))
    } finally {
      setBusy(false)
    }
  }

  const startAnother = () => {
    setResult(null)
    setAthlete(null)
    setForm(EMPTY_COMPETITION)
    setReason('')
    setErrors({})
    setSubmitError('')
    setRequestKey(newManualEntryKey())
    window.requestAnimationFrame(() => athleteRef.current?.focus())
  }

  if (result) {
    const charged = result.order?.amount ?? amount
    return (
      <AdminSheet
        title={t('admin.manualEntry.registration.title')}
        eyebrow={t('admin.manualEntry.eyebrow')}
        icon={Trophy}
        onClose={onClose}
        footer={
          <>
            <button type="button" className="btn btn--secondary" onClick={startAnother}>
              {t('admin.manualEntry.another')}
            </button>
            <button type="button" className="btn" onClick={onClose}>
              {t('admin.manualEntry.finish')}
            </button>
          </>
        }
      >
        <ManualEntryDone
          approved={result.approved}
          title={
            result.approved
              ? t('admin.manualEntry.registration.doneApproved')
              : t('admin.manualEntry.donePending')
          }
          lead={t(
            result.approved
              ? 'admin.manualEntry.registration.doneApprovedLead'
              : 'admin.manualEntry.registration.donePendingLead',
            { name: result.athlete.fullName, event: result.event.title },
          )}
          facts={[
            { label: t('admin.manualEntry.athlete.label'), value: result.athlete.fullName },
            { label: t('admin.manualEntry.registration.event'), value: result.event.title },
            {
              label: t('admin.manualEntry.registration.division'),
              value: [form.division, form.addOpen ? 'Open' : ''].filter(Boolean).join(' + '),
            },
            {
              label: t('admin.manualEntry.registration.weightClass'),
              value: form.declaredWeightClass ? `${form.declaredWeightClass} kg` : '',
            },
            { label: t('admin.manualEntry.amount'), value: charged != null ? money(charged, locale) : '' },
            {
              label: t('admin.manualEntry.payment.title'),
              value: t(`admin.manualEntry.payment.${result.choice}`),
            },
          ]}
        />
      </AdminSheet>
    )
  }

  const fieldError = (key) =>
    errors[key] ? <p className="admin-sheet__error-text">{errors[key]}</p> : null

  return (
    <AdminSheet
      title={t('admin.manualEntry.registration.title')}
      eyebrow={t('admin.manualEntry.eyebrow')}
      description={t('admin.manualEntry.registration.lead')}
      icon={Trophy}
      busy={busy}
      onClose={onClose}
      initialFocusRef={athleteRef}
      footer={
        <>
          <p className="admin-sheet__summary" aria-live="polite">
            <span>{t('admin.manualEntry.amount')}</span>
            <strong>{amountLabel || '—'}</strong>
          </p>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>
            {t('admin.manualEntry.cancel')}
          </button>
          <button
            type="submit"
            form="manual-registration-form"
            className="btn"
            disabled={busy || eligibleEvents.length === 0}
          >
            {busy
              ? t('admin.manualEntry.saving')
              : approvedNow
                ? t('admin.manualEntry.registration.submit')
                : t('admin.manualEntry.submitPending')}
          </button>
        </>
      }
    >
      <form id="manual-registration-form" noValidate onSubmit={submit}>
        <AdminSheetSection step={1} title={t('admin.manualEntry.registration.stepWho')}>
          <AdminAthletePicker
            ref={athleteRef}
            value={athlete}
            onChange={(next) => {
              setAthlete(next)
              setForm((current) => ({ ...current, division: '', declaredWeightClass: '', classTouched: false }))
              setErrors((current) => ({ ...current, athlete: '' }))
            }}
            error={errors.athlete}
            disabled={busy}
          />
          <div className="admin-sheet__field admin-sheet__field--wide">
            <label className="admin-sheet__label" htmlFor="manual-registration-event">
              {t('admin.manualEntry.registration.event')}
            </label>
            {eligibleEvents.length ? (
              <select
                id="manual-registration-event"
                value={eventSlug}
                disabled={busy}
                aria-invalid={errors.eventSlug ? true : undefined}
                onChange={(change) => {
                  setEventSlug(change.target.value)
                  setErrors((current) => ({ ...current, eventSlug: '' }))
                }}
              >
                <option value="">{t('admin.manualEntry.registration.eventPlaceholder')}</option>
                {eligibleEvents.map((item) => (
                  <option key={item.slug} value={item.slug}>
                    {item.startsAt
                      ? `${item.title} · ${formatShortDate(item.startsAt.slice(0, 10), locale)}`
                      : item.title}
                  </option>
                ))}
              </select>
            ) : (
              <p className="admin-sheet__help" role="status">
                {t('admin.manualEntry.registration.noEvents')}
              </p>
            )}
            {fieldError('eventSlug')}
          </div>
        </AdminSheetSection>

        <AdminSheetSection
          step={2}
          title={t('admin.manualEntry.registration.stepCompetition')}
          hint={t('admin.manualEntry.registration.competitionHint')}
        >
          <div className="admin-sheet__grid">
            <div className="admin-sheet__field">
              <label className="admin-sheet__label" htmlFor="manual-registration-division">
                {t('admin.manualEntry.registration.division')}
              </label>
              <select
                id="manual-registration-division"
                value={form.division}
                disabled={busy || !event}
                aria-invalid={errors.division ? true : undefined}
                onChange={(change) => update({ division: change.target.value })}
              >
                <option value="">{t('admin.manualEntry.select')}</option>
                {divisionState.options.map((division) => (
                  <option key={division} value={division}>
                    {division}
                  </option>
                ))}
              </select>
              {fieldError('division')}
            </div>
            <div className="admin-sheet__field">
              <label className="admin-sheet__label" htmlFor="manual-registration-category">
                {t('admin.manualEntry.registration.category')}
              </label>
              <select
                id="manual-registration-category"
                value={form.category}
                disabled={busy || !event}
                aria-invalid={errors.category ? true : undefined}
                onChange={(change) => update({ category: change.target.value })}
              >
                {offering.categories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
              {fieldError('category')}
            </div>
            <div className="admin-sheet__field admin-sheet__field--wide">
              <label className="admin-sheet__label" htmlFor="manual-registration-modality">
                {t('admin.manualEntry.registration.modality')}
              </label>
              <select
                id="manual-registration-modality"
                value={form.modality}
                disabled={busy || !event}
                aria-invalid={errors.modality ? true : undefined}
                onChange={(change) => update({ modality: change.target.value })}
              >
                {offering.modalities.map((modality) => (
                  <option key={modality} value={modality}>
                    {t(`pages.register.modalityOptions.${modality}`)}
                  </option>
                ))}
              </select>
              {fieldError('modality')}
            </div>
            {form.division && form.division !== 'Open' && offering.divisions.includes('Open') ? (
              <label className="admin-sheet__check admin-sheet__field--wide">
                <input
                  type="checkbox"
                  checked={form.addOpen}
                  disabled={busy}
                  onChange={(change) => update({ addOpen: change.target.checked })}
                />
                <span>{t('admin.manualEntry.registration.addOpen')}</span>
              </label>
            ) : null}
            <div className="admin-sheet__field">
              <label className="admin-sheet__label" htmlFor="manual-registration-bodyweight">
                {t('admin.manualEntry.registration.bodyweight')}
              </label>
              <input
                id="manual-registration-bodyweight"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={form.bodyweightKg}
                disabled={busy}
                aria-invalid={errors.bodyweightKg ? true : undefined}
                onChange={(change) => onBodyweight(change.target.value)}
              />
              {fieldError('bodyweightKg')}
            </div>
            <div className="admin-sheet__field">
              <label className="admin-sheet__label" htmlFor="manual-registration-class">
                {t('admin.manualEntry.registration.weightClass')}
              </label>
              <select
                id="manual-registration-class"
                value={form.declaredWeightClass}
                disabled={busy || !weightClasses.length}
                aria-invalid={errors.declaredWeightClass ? true : undefined}
                onChange={(change) => update({ declaredWeightClass: change.target.value, classTouched: true })}
              >
                <option value="">{t('admin.manualEntry.select')}</option>
                {weightClasses.map((label) => (
                  <option key={label} value={label}>
                    {label} kg
                  </option>
                ))}
              </select>
              {athlete && !weightClasses.length ? (
                <p className="admin-sheet__help">{t('admin.manualEntry.registration.sexMissing')}</p>
              ) : null}
              {fieldError('declaredWeightClass')}
            </div>
            <label className="admin-sheet__check admin-sheet__field--wide">
              <input
                type="checkbox"
                checked={form.firstMeet}
                disabled={busy}
                onChange={(change) => update({ firstMeet: change.target.checked })}
              />
              <span>{t('admin.manualEntry.registration.firstMeet')}</span>
            </label>
            <div className="admin-sheet__field admin-sheet__field--wide">
              <label className="admin-sheet__label" htmlFor="manual-registration-total">
                {form.firstMeet
                  ? t('admin.manualEntry.registration.trainingTotal')
                  : t('admin.manualEntry.registration.competitionTotal')}
              </label>
              <input
                id="manual-registration-total"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={form.totalKg}
                disabled={busy}
                aria-invalid={errors.totalKg ? true : undefined}
                onChange={(change) => update({ totalKg: change.target.value })}
              />
              {fieldError('totalKg')}
            </div>
          </div>
        </AdminSheetSection>

        <AdminSheetSection
          step={3}
          title={t('admin.manualEntry.payment.title')}
          hint={t('admin.manualEntry.payment.hint')}
        >
          <ManualPaymentChoice value={choice} onChange={setChoice} canSettle={canSettle} />
          <ManualReasonField
            value={reason}
            onChange={(next) => {
              setReason(next)
              if (errors.reason) setErrors((current) => ({ ...current, reason: '' }))
            }}
            error={errors.reason}
            disabled={busy}
          />
        </AdminSheetSection>

        {submitError ? (
          <p className="admin-sheet__alert" role="alert">
            {submitError}
          </p>
        ) : null}
      </form>
    </AdminSheet>
  )
}
