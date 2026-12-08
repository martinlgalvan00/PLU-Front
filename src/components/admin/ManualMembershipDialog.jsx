import { useEffect, useMemo, useRef, useState } from 'react'
import { BadgeCheck } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { money } from '../../lib/format.js'
import { createManualMembership } from '../../services/athleteApi.js'
import { listMembershipPlans } from '../../services/paymentService.js'
import {
  defaultManualPaymentChoice,
  manualMembershipPlans,
  manualPaymentFor,
  manualPlanPrice,
  newManualEntryKey,
} from '../../services/manualEntryService.js'
import AdminSheet, { AdminSheetSection } from './AdminSheet.jsx'
import {
  AdminAthletePicker,
  ManualEntryDone,
  ManualPaymentChoice,
  ManualReasonField,
} from './ManualEntryFields.jsx'

/**
 * Afiliación manual: alta desde cero para quien pagó fuera de la web.
 * Mismo camino que una compra online (misma orden y RPC); la diferencia es
 * que el cobro lo declara el staff, con motivo, y queda auditado.
 */
export default function ManualMembershipDialog({
  canSettle = false,
  initialAthlete = null,
  onClose,
  onCreated,
}) {
  const { t, locale } = useI18n()
  const athleteRef = useRef(null)
  const [athlete, setAthlete] = useState(initialAthlete)
  const [plans, setPlans] = useState(null)
  const [plansError, setPlansError] = useState(false)
  const [planCode, setPlanCode] = useState('')
  const [choice, setChoice] = useState(() => defaultManualPaymentChoice(canSettle))
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [requestKey, setRequestKey] = useState(newManualEntryKey)

  useEffect(() => {
    let cancelled = false
    listMembershipPlans()
      .then((response) => {
        if (cancelled) return
        const available = manualMembershipPlans(response?.plans)
        setPlans(available)
        setPlanCode((current) => current || available[0]?.code || '')
      })
      .catch(() => {
        if (!cancelled) setPlansError(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const plan = useMemo(() => plans?.find((item) => item.code === planCode) ?? null, [plans, planCode])
  const amount = manualPlanPrice(plan)
  const amountLabel = amount != null ? money(amount, locale, plan?.currency) : ''
  const approvedNow = manualPaymentFor(choice)?.collected === true

  const submit = async (event) => {
    event.preventDefault()
    const nextErrors = {}
    if (!athlete) nextErrors.athlete = t('admin.manualEntry.errors.athleteRequired')
    if (!plan) nextErrors.plan = t('admin.manualEntry.membership.planRequired')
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
      const created = await createManualMembership({
        athleteId: athlete.id,
        planCode: plan.code,
        channel: payment.channel,
        collected: payment.collected,
        reason: reason.trim(),
        idempotencyKey: requestKey,
      })
      setResult({ ...created, athlete, plan, payment })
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
        title={t('admin.manualEntry.membership.title')}
        eyebrow={t('admin.manualEntry.eyebrow')}
        icon={BadgeCheck}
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
              ? t('admin.manualEntry.membership.doneApproved')
              : t('admin.manualEntry.donePending')
          }
          lead={
            result.approved
              ? t('admin.manualEntry.membership.doneApprovedLead', { name: result.athlete.fullName })
              : t('admin.manualEntry.membership.donePendingLead', { name: result.athlete.fullName })
          }
          facts={[
            { label: t('admin.manualEntry.athlete.label'), value: result.athlete.fullName },
            { label: t('admin.manualEntry.membership.plan'), value: result.plan.name },
            {
              label: t('admin.manualEntry.amount'),
              value: charged != null ? money(charged, locale, result.plan.currency) : '',
            },
            {
              label: t('admin.manualEntry.payment.title'),
              value: t(`admin.manualEntry.payment.${choice}`),
            },
          ]}
        />
      </AdminSheet>
    )
  }

  return (
    <AdminSheet
      title={t('admin.manualEntry.membership.title')}
      eyebrow={t('admin.manualEntry.eyebrow')}
      description={t('admin.manualEntry.membership.lead')}
      icon={BadgeCheck}
      busy={busy}
      onClose={onClose}
      initialFocusRef={initialAthlete ? null : athleteRef}
      footer={
        <>
          <p className="admin-sheet__summary" aria-live="polite">
            <span>{t('admin.manualEntry.amount')}</span>
            <strong>{amountLabel || '—'}</strong>
          </p>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>
            {t('admin.manualEntry.cancel')}
          </button>
          <button type="submit" form="manual-membership-form" className="btn" disabled={busy || !plans?.length}>
            {busy
              ? t('admin.manualEntry.saving')
              : approvedNow
                ? t('admin.manualEntry.membership.submit')
                : t('admin.manualEntry.submitPending')}
          </button>
        </>
      }
    >
      <form id="manual-membership-form" noValidate onSubmit={submit}>
        <AdminSheetSection step={1} title={t('admin.manualEntry.stepAthlete')}>
          <AdminAthletePicker
            ref={athleteRef}
            value={athlete}
            onChange={(next) => {
              setAthlete(next)
              setErrors((current) => ({ ...current, athlete: '' }))
            }}
            error={errors.athlete}
            disabled={busy}
          />
        </AdminSheetSection>

        <AdminSheetSection
          step={2}
          title={t('admin.manualEntry.membership.plan')}
          hint={t('admin.manualEntry.membership.planHint')}
        >
          {plansError ? (
            <p className="admin-sheet__error-text" role="alert">
              {t('admin.manualEntry.membership.plansError')}
            </p>
          ) : plans === null ? (
            <p className="admin-sheet__help">{t('admin.manualEntry.loading')}</p>
          ) : plans.length === 0 ? (
            <p className="admin-sheet__help">{t('admin.manualEntry.membership.noPlans')}</p>
          ) : (
            <fieldset className="admin-sheet__choices">
              <legend className="visually-hidden">{t('admin.manualEntry.membership.plan')}</legend>
              {plans.map((item) => {
                const price = manualPlanPrice(item)
                const selected = item.code === planCode
                return (
                  <label key={item.code} className={`admin-sheet__choice${selected ? ' is-selected' : ''}`}>
                    <input
                      type="radio"
                      name="manual-membership-plan"
                      value={item.code}
                      checked={selected}
                      disabled={busy}
                      onChange={() => setPlanCode(item.code)}
                    />
                    <span className="admin-sheet__choice-title">{item.name}</span>
                    <span className="admin-sheet__choice-meta">
                      {price != null ? money(price, locale, item.currency) : ''}
                    </span>
                    {item.description ? (
                      <span className="admin-sheet__choice-hint">{item.description}</span>
                    ) : null}
                  </label>
                )
              })}
            </fieldset>
          )}
          {errors.plan ? <p className="admin-sheet__error-text">{errors.plan}</p> : null}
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
