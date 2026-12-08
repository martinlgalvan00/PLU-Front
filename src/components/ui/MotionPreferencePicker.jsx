import '../../styles/components/motion-preference-picker.css'
import { useId } from 'react'
import { useMotionPreference } from '../../hooks/useMotionPreference.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useMotionConfig } from '../../motion'

/**
 * Animaciones, versión del perfil: las tres opciones como una escala de "más
 * liviano" a "más animado", cada una con lo que cambia y cuánto movimiento
 * deja (tres marcas). Debajo, qué está pasando ahora en este equipo: en
 * Automático, lo que el sitio decidió según el equipo y el sistema.
 *
 * Misma preferencia que la fila compacta del panel de ayuda
 * (MotionPreferenceChoice): guardada en este dispositivo, sin recargar.
 * Radios nativos: flechas para moverse, foco visible, nombre accesible.
 */
const OPTIONS = [
  { value: 'performance', level: 0 },
  { value: 'auto', level: 2 },
  { value: 'aesthetic', level: 3 },
]

const LEVELS = 3

function statusKey(preference, { reducedMotion, tier }) {
  if (preference === 'performance') return 'motionPreference.picker.statusPerformance'
  if (preference === 'aesthetic') return 'motionPreference.picker.statusAesthetic'
  if (reducedMotion) return 'motionPreference.picker.statusAutoReduced'
  if (tier === 'low') return 'motionPreference.picker.statusAutoLow'
  if (tier === 'mid') return 'motionPreference.picker.statusAutoMid'
  return 'motionPreference.picker.statusAutoHigh'
}

export default function MotionPreferencePicker() {
  const { t } = useI18n()
  const [preference, setPreference] = useMotionPreference()
  const motion = useMotionConfig()
  const name = useId()
  const leadId = useId()
  const statusId = useId()

  return (
    <fieldset className="motion-picker" aria-describedby={`${leadId} ${statusId}`}>
      <legend className="motion-picker__legend">{t('motionPreference.label')}</legend>
      <p className="motion-picker__lead" id={leadId}>
        {t('motionPreference.picker.lead')}
      </p>

      <div className="motion-picker__scale" aria-hidden="true">
        <span>{t('motionPreference.picker.scaleLight')}</span>
        <span>{t('motionPreference.picker.scaleRich')}</span>
      </div>

      <div className="motion-picker__options">
        {OPTIONS.map((option) => {
          const checked = preference === option.value
          const id = `${name}-${option.value}`
          return (
            <label
              key={option.value}
              className={`motion-picker__option${checked ? ' is-checked' : ''}`}
            >
              <input
                className="motion-picker__input"
                type="radio"
                name={name}
                value={option.value}
                checked={checked}
                onChange={() => setPreference(option.value)}
                aria-labelledby={`${id}-title`}
                aria-describedby={`${id}-desc ${id}-meter`}
              />
              <span className="motion-picker__title">
                <span className="motion-picker__radio" aria-hidden="true" />
                <span id={`${id}-title`}>{t(`motionPreference.${option.value}`)}</span>
                {option.value === 'auto' ? (
                  <span className="motion-picker__tag">{t('motionPreference.picker.recommended')}</span>
                ) : null}
              </span>
              <span className="motion-picker__desc" id={`${id}-desc`}>
                {t(`motionPreference.picker.desc.${option.value}`)}
              </span>
              <span className="motion-picker__meter">
                <span className="motion-picker__meter-label">
                  {t('motionPreference.picker.meterLabel')}
                </span>
                <span className="motion-picker__ticks" aria-hidden="true">
                  {Array.from({ length: LEVELS }, (_, i) => (
                    <span key={i} className={i < option.level ? 'is-on' : undefined} />
                  ))}
                </span>
                <span className="motion-picker__meter-value" id={`${id}-meter`}>
                  {t(`motionPreference.picker.meter.${option.value}`)}
                </span>
              </span>
            </label>
          )
        })}
      </div>

      <p className="motion-picker__status" id={statusId} aria-live="polite">
        {t(statusKey(preference, motion))}
      </p>
    </fieldset>
  )
}
