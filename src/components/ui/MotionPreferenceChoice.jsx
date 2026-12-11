import { useId } from 'react'
import { useMotionPreference } from '../../hooks/useMotionPreference.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import PreferenceChoice from './PreferenceChoice.jsx'

const HINT_KEY = {
  auto: 'motionPreference.hintAuto',
  performance: 'motionPreference.hintPerformance',
  aesthetic: 'motionPreference.hintAesthetic',
}

/**
 * Animaciones: Automático / Rendimiento / Estética, guardado en este
 * dispositivo (lib/motionPreference.js). Se aplica al instante, sin recargar.
 * Debajo, qué hace la opción elegida: la palabra sola no alcanza.
 */
export default function MotionPreferenceChoice({ className = '' }) {
  const { t } = useI18n()
  const [preference, setPreference] = useMotionPreference()
  const hintId = useId()

  return (
    <div className={`motion-preference${className ? ` ${className}` : ''}`}>
      <PreferenceChoice
        label={t('motionPreference.label')}
        options={[
          { value: 'auto', label: t('motionPreference.auto') },
          { value: 'performance', label: t('motionPreference.performance') },
          { value: 'aesthetic', label: t('motionPreference.aesthetic') },
        ]}
        value={preference}
        onChange={setPreference}
        describedBy={hintId}
      />
      <p className="motion-preference__hint" id={hintId} aria-live="polite">
        {t(HINT_KEY[preference])}
      </p>
    </div>
  )
}
