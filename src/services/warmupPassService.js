/**
 * Habilitados de la entrada en calor — PLU ARG
 *
 * Excepción por evento y por persona (event_warmup_passes): la credencial de
 * competidor abre la entrada en calor todos los días del torneo. La decide el
 * servidor; acá solo se llama a la API y se ordena lo que se muestra.
 */
import { apiDelete, apiGet, apiPut } from '../lib/api.js'

const base = (eventSlug) => `/events/${encodeURIComponent(eventSlug)}/warmup-passes`

/** Mínimo de letras para buscar: con menos, la búsqueda trae a medio padrón. */
export const WARMUP_SEARCH_MIN = 2

export async function listWarmupPasses(eventSlug, { signal } = {}) {
  const { passes } = await apiGet(base(eventSlug), { signal })
  return sortPasses(passes ?? [])
}

export async function searchWarmupPassCandidates(eventSlug, query, { signal } = {}) {
  const term = String(query ?? '').trim()
  if (term.length < WARMUP_SEARCH_MIN) return []
  const { candidates } = await apiGet(`${base(eventSlug)}/candidates?q=${encodeURIComponent(term)}`, { signal })
  return candidates ?? []
}

export async function grantWarmupPass(eventSlug, athleteId, note = '') {
  const clean = String(note ?? '').trim()
  const { passes } = await apiPut(`${base(eventSlug)}/${encodeURIComponent(athleteId)}`, {
    note: clean || null,
  })
  return sortPasses(passes ?? [])
}

export async function revokeWarmupPass(eventSlug, athleteId) {
  const { passes } = await apiDelete(`${base(eventSlug)}/${encodeURIComponent(athleteId)}`)
  return sortPasses(passes ?? [])
}

/** Por nombre, sin importar tildes ni mayúsculas. */
export function sortPasses(passes) {
  return [...passes].sort((a, b) =>
    String(a.name ?? '').localeCompare(String(b.name ?? ''), 'es', { sensitivity: 'base' }),
  )
}

/** Candidatos que todavía no están habilitados. */
export function pendingCandidates(candidates, passes) {
  const taken = new Set(passes.map((pass) => pass.athleteId))
  return candidates.filter((candidate) => !taken.has(candidate.athleteId))
}
