import { useState } from 'react'
import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { verifyAuditLedger } from '../../services/auditService.js'

/**
 * Verificación del libro encadenado bajo demanda. El veredicto lo calcula el
 * servidor (hashes + firmas): acá solo se lo traduce, sin interpretar nada.
 */
export default function AuditLedgerCheck({ verify = verifyAuditLedger }) {
  const { t } = useI18n()
  const [state, setState] = useState({ status: 'idle', result: null })

  async function run() {
    setState({ status: 'loading', result: null })
    try {
      setState({ status: 'done', result: await verify() })
    } catch {
      setState({ status: 'error', result: null })
    }
  }

  const result = state.result
  let tone = 'neutral'
  let Icon = ShieldQuestion
  const lines = []
  if (state.status === 'error') {
    tone = 'danger'
    lines.push(t('admin.audit.ledger.error'))
  } else if (result?.status === 'ok') {
    const signed = result.checkpoints?.signed ?? 0
    const unsigned = result.checkpoints?.unsigned ?? 0
    // "Íntegro" en verde exige sellos firmados y ninguno sin firma: una cadena
    // sin firmas sólo prueba que nadie la recalculó mal, no que nadie la
    // recalculó. Sin eso queda en neutro y se dice qué falta.
    const proven = signed > 0 && unsigned === 0 && result.seal !== 'failed'
    tone = proven ? 'success' : 'neutral'
    Icon = proven ? ShieldCheck : ShieldQuestion
    lines.push(t('admin.audit.ledger.ok', { entries: result.entries, signed }))
    if (unsigned) lines.push(t('admin.audit.ledger.unsigned', { count: unsigned }))
    if (!signed && !unsigned) lines.push(t('admin.audit.ledger.noSeals'))
    if (result.seal === 'failed') lines.push(t('admin.audit.ledger.sealFailed'))
    if (result.pending) lines.push(t('admin.audit.ledger.pending', { count: result.pending }))
    if (result.ephemeralKey) lines.push(t('admin.audit.ledger.ephemeral'))
  } else if (result?.status === 'broken') {
    tone = 'danger'
    Icon = ShieldAlert
    lines.push(
      t('admin.audit.ledger.broken', {
        seq: result.break?.seq ?? '?',
        reason: t(`admin.audit.ledger.reasons.${result.break?.reason}`),
      }),
    )
  } else if (result?.status === 'partial') {
    lines.push(t('admin.audit.ledger.partial', { entries: result.verifiedThrough }))
  } else if (result?.status === 'unavailable') {
    lines.push(t('admin.audit.ledger.unavailable'))
  }

  return (
    <section className={`audit-ledger audit-ledger--${tone}`} aria-labelledby="audit-ledger-title">
      <Icon className="audit-ledger__icon" size={20} aria-hidden />
      <div className="audit-ledger__copy">
        <h2 id="audit-ledger-title" className="audit-ledger__title">
          {t('admin.audit.ledger.title')}
        </h2>
        <p className="audit-ledger__lead">{t('admin.audit.ledger.lead')}</p>
        <div aria-live="polite">
          {lines.map((line) => (
            <p key={line} className="audit-ledger__result" role={tone === 'danger' ? 'alert' : undefined}>
              {line}
            </p>
          ))}
        </div>
      </div>
      <Button variant="outline" className="btn--small" onClick={run} disabled={state.status === 'loading'}>
        {state.status === 'loading' ? t('admin.audit.ledger.verifying') : t('admin.audit.ledger.verify')}
      </Button>
    </section>
  )
}
