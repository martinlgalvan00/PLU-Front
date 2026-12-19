/**
 * Resumen de competencia a partir de planillas ya publicadas.
 * No mezcla tráfico del sitio ni planillas en borrador.
 */

export function summarizePublishedCompetition(meets = []) {
  const published = (Array.isArray(meets) ? meets : []).filter(
    (meet) => meet?.status === 'published' && Number(meet.athletes) > 0,
  )
  let bestCoefficient = null
  let athletes = 0
  for (const meet of published) {
    athletes += Number(meet.athletes) || 0
    const candidate = meet.bestCoefficient
    if (candidate?.score == null || !Number.isFinite(Number(candidate.score))) continue
    if (!bestCoefficient || Number(candidate.score) > Number(bestCoefficient.score)) {
      bestCoefficient = {
        athleteName: candidate.athleteName,
        score: Number(candidate.score),
        totalKg: candidate.totalKg ?? null,
        eventSlug: meet.slug,
        eventTitle: meet.title,
      }
    }
  }
  return {
    publishedMeets: published.length,
    athletes,
    bestCoefficient,
    meets: published.map((meet) => ({
      slug: meet.slug,
      title: meet.title,
      athletes: Number(meet.athletes) || 0,
      bestCoefficient: meet.bestCoefficient ?? null,
    })),
  }
}
