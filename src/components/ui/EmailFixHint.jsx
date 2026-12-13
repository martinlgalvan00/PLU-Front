import { useI18n } from '../../i18n/I18nProvider.jsx'
import { suggestEmailFix } from '../../lib/emailTypo.js'
import '../../styles/components/email-fix-hint.css'

/**
 * "¿Quisiste decir …@gmail.com?" debajo de un campo de mail. Un dominio mal
 * tipeado (gamil, hotmial…) deja a la persona sin el QR ni el aviso; se
 * sugiere el dominio conocido y se acepta con un toque, nunca se cambia solo.
 * No muestra nada si el mail no tiene un error probable.
 */
export default function EmailFixHint({ value, onAccept, disabled = false, className = '' }) {
  const { t } = useI18n()
  const fix = suggestEmailFix(value)
  if (!fix) return null
  return (
    <button
      type="button"
      className={['email-fix-hint', className].filter(Boolean).join(' ')}
      disabled={disabled}
      onClick={() => onAccept(fix)}
    >
      {t('common.emailFix', { email: fix })}
    </button>
  )
}
