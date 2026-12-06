import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { getEventCountdownHeadline, resolveEventStartsAt } from '../lib/countdown.js'

const COUNT_REFRESH_MS = 60_000

/**
 * "Faltan 8 semanas" del meet, armado con la regla de la card de Pitbull
 * (semanas → días → horas). Se recalcula cada minuto, así pasa solo a
 * "6 días" y "5 horas" sin recargar. `null` sin fecha o con el meet empezado.
 */
export function useMeetCountdown(event) {
  const { t } = useI18n()
  const startsAt = useMemo(() => resolveEventStartsAt(event), [event])
  const [headline, setHeadline] = useState(() => getEventCountdownHeadline(startsAt))

  useEffect(() => {
    setHeadline(getEventCountdownHeadline(startsAt))
    if (!startsAt) return undefined
    const id = window.setInterval(
      () => setHeadline(getEventCountdownHeadline(startsAt)),
      COUNT_REFRESH_MS,
    )
    return () => window.clearInterval(id)
  }, [startsAt])

  if (!headline) return null
  const plural = headline.value === 1 ? 'one' : 'other'
  const unit = `${headline.unit[0].toUpperCase()}${headline.unit.slice(1)}`
  return [
    t(`pages.pitbull.countdownIntroLead_${plural}`),
    headline.value,
    t(`pages.pitbull.countdownIntro${unit}_${plural}`),
    t('pages.pitbull.countdownIntroTrail'),
  ]
    .filter(Boolean)
    .join(' ')
}
