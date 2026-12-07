import { useState } from 'react'
import '../../styles/components/coach-card.css'
import { CheckCircle2, Dumbbell } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import CoachField from './CoachField.jsx'
import {
  coachAnswerFromAthlete,
  coachAnswerPayload,
  isCoachAnswerComplete,
  isCoachQuestionPending,
} from '../../lib/athleteCoach.js'

/**
 * Aviso de Mi cuenta: "¿Quién es tu entrenador/a?". Le aparece a todo atleta
 * que todavía no respondió y se responde ahí mismo, sin ir al formulario.
 * La línea con el ícono de información deja claro que se valida en el pesaje:
 * es lo que desalienta a poner a cualquiera.
 *
 * `onSave(athleteId, coach)` → `{ coach }` o `{ error }` (useAppData).
 */
export default function CoachQuestionBanner({ athlete, onSave, onSearch }) {
  const { t } = useI18n()
  const [answer, setAnswer] = useState(() => coachAnswerFromAthlete(athlete))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  if (done) {
    return (
      <aside
        className="account-verify account-verify--verified account-verify--coach coach-card coach-card--done"
        role="status"
      >
        <span className="account-verify__icon" aria-hidden>
          <CheckCircle2 size={18} />
        </span>
        <div className="account-verify__copy">
          <p className="account-verify__title">{t('account.coachQuestion.saved')}</p>
        </div>
      </aside>
    )
  }

  if (!athlete || !onSave || !isCoachQuestionPending(athlete)) return null

  async function submit(event) {
    event.preventDefault()
    if (!isCoachAnswerComplete(answer)) {
      setError(t('account.personalData.errorCoach'))
      return
    }
    setSaving(true)
    setError('')
    const result = await onSave(athlete.id, coachAnswerPayload(answer))
    setSaving(false)
    if (result?.error) {
      setError(result.error)
      return
    }
    setDone(true)
  }

  return (
    <aside
      className="account-verify account-verify--coach coach-card"
      aria-labelledby="coach-question-title"
    >
      <div className="coach-card__head">
        <span className="coach-card__icon" aria-hidden>
          <Dumbbell size={18} />
        </span>
        <div className="coach-card__titles">
          <p className="coach-card__eyebrow">{t('account.coachQuestion.eyebrow')}</p>
          <p className="account-verify__title coach-card__title" id="coach-question-title">
            {t('account.coachQuestion.title')}
          </p>
        </div>
      </div>
      <div className="account-verify__copy coach-card__body">
        <form className="account-coach-question" onSubmit={submit} noValidate>
          <div className="account-coach-question__row">
            <CoachField
              label={t('account.coachQuestion.title')}
              hideLabel
              name="coachQuestion"
              placeholder={t('account.personalData.coachPlaceholder')}
              linkedNote={t('account.personalData.coachLinked')}
              verifyNote={t('account.personalData.coachVerify')}
              selfCoachedLabel={t('account.personalData.coachSelf')}
              coachedLabel={(count) =>
                count === 1
                  ? t('account.personalData.coachCoachedOne')
                  : t('account.personalData.coachCoachedMany', { count })
              }
              error={error}
              value={answer}
              onSearch={onSearch}
              onChange={(next) => {
                setAnswer(next)
                if (error) setError('')
              }}
            />
            <button type="submit" className="account-verify__otp-submit" disabled={saving}>
              {saving ? t('account.coachQuestion.saving') : t('account.coachQuestion.save')}
            </button>
          </div>
        </form>
      </div>
    </aside>
  )
}
