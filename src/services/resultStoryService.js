import { apiGet } from '../lib/api.js'
import { formatStoryDateRange, storyCardFilename } from './storyCardService.js'

/** Resultados oficiales del atleta logueado, el más reciente primero. */
export async function getMyMeetResults() {
  const { results } = await apiGet('/api/athletes/me/results')
  return Array.isArray(results) ? results : []
}

function formatKg(value, locale) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return ''
  return number.toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', { maximumFractionDigits: 1 })
}

/**
 * La historia "Resultado oficial" de un torneo. Sólo con datos de la planilla
 * oficial: un levantamiento sin dato no se muestra y no se calcula nada.
 */
export function resultStoryDesign(result, { athleteName = '', brand, locale = 'es', t }) {
  if (!result?.eventTitle || !(Number(result.totalKg) > 0)) return null
  const place = Number(result.place)
  const hasPlace = Number.isInteger(place) && place > 0
  const division = [result.division, result.category].filter(Boolean).join(' ')
  const placeLine = hasPlace
    ? [t('shareStory.resultPlace', { place }), division].filter(Boolean).join(' · ')
    : division
  return {
    id: `result-${result.eventSlug}`,
    label: t('shareStory.resultLabel', { event: result.eventTitle }),
    caption: t('shareStory.resultCaption'),
    filename: storyCardFilename('result', athleteName, result.eventSlug),
    shareText: t('shareStory.resultShareText', {
      event: result.eventTitle,
      total: formatKg(result.totalKg, locale),
    }),
    data: {
      kind: 'result',
      athleteName,
      eventSlug: result.eventSlug,
      result: {
        title: result.eventTitle,
        placeLine,
        podium: hasPlace && place <= 3,
        lifts: [
          { label: t('shareStory.resultSquat'), value: formatKg(result.bestSquatKg, locale) },
          { label: t('shareStory.resultBench'), value: formatKg(result.bestBenchKg, locale) },
          { label: t('shareStory.resultDeadlift'), value: formatKg(result.bestDeadliftKg, locale) },
        ],
        totalLabel: t('shareStory.resultTotal'),
        total: `${formatKg(result.totalKg, locale)} KG`,
        detail: formatStoryDateRange(result.startsAt, result.endsAt, locale),
      },
      labels: { ...brand, eyebrow: t('shareStory.resultEyebrow') },
    },
  }
}
