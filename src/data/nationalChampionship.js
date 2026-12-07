/**
 * Campeonato Nacional PLU Argentina — datos por edición.
 *
 * Fuente única de lo que la página muestra como dato. Cada temporada se agrega
 * o actualiza una edición acá; la página no se reescribe. `null` significa
 * "todavía no confirmado oficialmente" y la UI lo muestra como "A confirmar":
 * no completar con valores supuestos.
 *
 * Confirmado (publicación oficial de Maximal / PLU Argentina, 11/09/2026):
 * - El Nacional PLU Argentina 2027 existe y clasifica por Totales Mínimos según
 *   categoría de peso.
 * - "Prime Time": tanda especial que reúne a los atletas Open de mayor
 *   rendimiento entre quienes ya clasificaron, por ranking DOTS. No es una
 *   categoría aparte: cada atleta sigue compitiendo en su categoría de peso por
 *   el título de Campeón Nacional.
 * Pendiente de confirmar: fechas, sede, tabla de Totales Mínimos, competencias
 * clasificatorias, cupo de Prime Time, costos, plazos y cronograma.
 */

export const NATIONAL_CHAMPIONSHIP_SOURCES = Object.freeze([
  Object.freeze({
    id: 'instagram-prime-time-2026-09',
    label: 'Maximal · Instagram, 11/09/2026',
    url: 'https://www.instagram.com/p/DdKb96UGEu2/',
  }),
])

export const NATIONAL_CHAMPIONSHIP_EDITIONS = Object.freeze([
  Object.freeze({
    id: 'nacional-2027',
    year: 2027,
    /**
     * Mientras sea true, /competencias/nacional muestra solo la portada
     * "Próximamente" con el himno. Pasar a false cuando se publique la edición.
     */
    comingSoon: true,
    /** Inicio y fin de la competencia (ISO 8601). */
    startsAt: null,
    endsAt: null,
    venue: null,
    city: null,
    registration: Object.freeze({
      opensAt: null,
      closesAt: null,
      /** Slug del evento en el calendario cuando exista: habilita "Inscribirme". */
      eventSlug: null,
    }),
    qualification: Object.freeze({
      method: 'minimum_totals',
      /** PDF o página oficial con la tabla de Totales Mínimos por categoría. */
      minimumTotalsUrl: null,
      /** Competencias que habilitan la marca clasificatoria. */
      qualifyingEvents: null,
    }),
    primeTime: Object.freeze({
      ranking: 'DOTS',
      division: 'Open',
      slots: null,
    }),
    /** Slug del evento en Resultados cuando la planilla esté publicada. */
    resultsEventSlug: null,
    sourceIds: Object.freeze(['instagram-prime-time-2026-09']),
  }),
])
