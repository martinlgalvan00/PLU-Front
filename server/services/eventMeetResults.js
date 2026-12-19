import { dotsScore, mccullochCoefficient } from '../../shared/meetAwards.js'
import { HttpError } from '../lib/errors.js'
import {
  assertSupabaseResult,
  isMissingRelation,
  isMissingSchemaColumn,
} from '../lib/supabaseRpc.js'
import { attachAthleteMatch } from './liftingResultImport.js'

const SHEET_COLUMNS = [
  'athlete_name',
  'sex',
  'age',
  'division',
  'category',
  'bodyweight_kg',
  'equipment',
  'team_name',
  'place',
  'squat1_kg',
  'squat2_kg',
  'squat3_kg',
  'bench1_kg',
  'bench2_kg',
  'bench3_kg',
  'deadlift1_kg',
  'deadlift2_kg',
  'deadlift3_kg',
  'best_squat_kg',
  'best_bench_kg',
  'best_deadlift_kg',
  'total_kg',
].join(', ')

const MISSING_SHEET = 'La planilla de resultados todavía no está en la base.'
const SHEET_PAGE = 1000
const SHEET_MAX = 5000
const GYM_PAGE = 1000
const GYM_MAX = 20000

/**
 * Une una página al acumulado. Una página corta cierra la lectura.
 * Si la siguiente página pasaría el máximo, no se recorta: el llamador
 * tiene que fallar en vez de publicar un ganador con atletas faltantes.
 */
export function absorbPage(collected, page, { pageSize, max }) {
  const rows = Array.isArray(page) ? page : []
  if (collected.length + rows.length > max) {
    return { rows: collected, truncated: true, done: true }
  }
  return {
    rows: collected.concat(rows),
    truncated: false,
    done: rows.length < pageSize,
  }
}

function asNumber(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function readSheet(result, fallback) {
  if (result?.error && (isMissingRelation(result.error) || isMissingSchemaColumn(result.error))) {
    throw new HttpError(503, MISSING_SHEET)
  }
  return assertSupabaseResult(result, fallback)
}

export function toStoredMeetRow(row) {
  return {
    athlete_name: row.athleteName,
    sex: row.sex ?? null,
    age: row.age == null ? null : Math.trunc(Number(row.age)),
    division: row.division ?? null,
    category: row.category ?? null,
    bodyweight_kg: asNumber(row.bodyweightKg),
    equipment: row.equipment ?? null,
    team_name: row.teamName ?? null,
    place: row.place == null ? null : Math.trunc(Number(row.place)),
    squat1_kg: asNumber(row.squat1Kg),
    squat2_kg: asNumber(row.squat2Kg),
    squat3_kg: asNumber(row.squat3Kg),
    bench1_kg: asNumber(row.bench1Kg),
    bench2_kg: asNumber(row.bench2Kg),
    bench3_kg: asNumber(row.bench3Kg),
    deadlift1_kg: asNumber(row.deadlift1Kg),
    deadlift2_kg: asNumber(row.deadlift2Kg),
    deadlift3_kg: asNumber(row.deadlift3Kg),
    best_squat_kg: asNumber(row.bestSquatKg),
    best_bench_kg: asNumber(row.bestBenchKg),
    best_deadlift_kg: asNumber(row.bestDeadliftKg),
    total_kg: asNumber(row.totalKg),
    formula: 'dots',
    source: 'liftingcast',
  }
}

export function fromStoredMeetRow(row) {
  return {
    athleteName: row.athlete_name,
    sex: row.sex ?? null,
    age: asNumber(row.age),
    division: row.division ?? null,
    category: row.category ?? null,
    bodyweightKg: asNumber(row.bodyweight_kg),
    equipment: row.equipment ?? null,
    teamName: row.team_name ?? null,
    place: asNumber(row.place),
    squat1Kg: asNumber(row.squat1_kg),
    squat2Kg: asNumber(row.squat2_kg),
    squat3Kg: asNumber(row.squat3_kg),
    bench1Kg: asNumber(row.bench1_kg),
    bench2Kg: asNumber(row.bench2_kg),
    bench3Kg: asNumber(row.bench3_kg),
    deadlift1Kg: asNumber(row.deadlift1_kg),
    deadlift2Kg: asNumber(row.deadlift2_kg),
    deadlift3Kg: asNumber(row.deadlift3_kg),
    bestSquatKg: asNumber(row.best_squat_kg),
    bestBenchKg: asNumber(row.best_bench_kg),
    bestDeadliftKg: asNumber(row.best_deadlift_kg),
    totalKg: asNumber(row.total_kg),
  }
}

export async function loadSiteEvent(client, slug) {
  const event = readSheet(
    await client
      .from('events')
      .select('id, slug, title, published, starts_at')
      .eq('slug', slug)
      .maybeSingle(),
    'No se pudo leer el evento.',
  )
  if (!event?.id) throw new HttpError(404, 'No encontramos ese evento.')
  return event
}

export async function readMeetSheet(client, eventId) {
  let collected = []
  while (collected.length <= SHEET_MAX) {
    const from = collected.length
    const page = readSheet(
      await client
        .from('event_meet_results')
        .select(SHEET_COLUMNS)
        .eq('event_id', eventId)
        .order('place', { ascending: true, nullsFirst: false })
        .order('athlete_name', { ascending: true })
        .range(from, from + SHEET_PAGE - 1),
      'No se pudo leer la planilla.',
    )
    const step = absorbPage(collected, page, { pageSize: SHEET_PAGE, max: SHEET_MAX })
    if (step.truncated) {
      throw new HttpError(400, 'La planilla supera el máximo que podemos publicar.')
    }
    collected = step.rows
    if (step.done) break
  }
  return collected.map(fromStoredMeetRow)
}

const MASTER_DIVISION = /m[aá]ster|masters?/i
const SHEET_META_COLUMNS =
  'event_id, status, row_count, imported_at, published_at, source'

export function emptyMeetSheetMeta() {
  return {
    status: 'empty',
    rowCount: 0,
    importedAt: null,
    publishedAt: null,
    source: null,
  }
}

export function meetSheetMetaFromRow(row) {
  if (!row?.status) return emptyMeetSheetMeta()
  return {
    status: row.status === 'published' ? 'published' : 'draft',
    rowCount: Number(row.row_count) || 0,
    importedAt: row.imported_at ?? null,
    publishedAt: row.published_at ?? null,
    source: row.source ?? null,
  }
}

export function isMeetSheetPubliclyVisible(event, sheet, rowCount) {
  return event?.published === true && sheet?.status === 'published' && Number(rowCount) > 0
}

function scoreForStaffRow(row) {
  const dots = dotsScore(row.sex, row.bodyweightKg, row.totalKg)
  const age = row.age == null || row.age === '' ? null : Number(row.age)
  const missingMasterAge = MASTER_DIVISION.test(String(row.division ?? '')) && !Number.isFinite(age)
  if (dots == null || missingMasterAge) {
    return { dots: dots == null ? null : Math.round(dots * 10) / 10, score: null }
  }
  const coefficient = Number.isFinite(age) && age >= 40 ? mccullochCoefficient(age) : 1
  const score = coefficient == null ? null : dots * coefficient
  return {
    dots: Math.round(dots * 10) / 10,
    score: score == null ? null : Math.round(score * 10) / 10,
  }
}

export function staffMeetResultRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const scored = scoreForStaffRow(row)
    return {
      athleteName: row.athleteName,
      sex: row.sex ?? null,
      age: row.age ?? null,
      division: row.division ?? null,
      category: row.category ?? null,
      bodyweightKg: row.bodyweightKg ?? null,
      equipment: row.equipment ?? null,
      teamName: row.teamName ?? null,
      place: row.place ?? null,
      bestSquatKg: row.bestSquatKg ?? null,
      bestBenchKg: row.bestBenchKg ?? null,
      bestDeadliftKg: row.bestDeadliftKg ?? null,
      totalKg: row.totalKg ?? null,
      dots: scored.dots,
      score: scored.score,
    }
  })
}

export async function readMeetSheetMeta(client, eventId) {
  const row = readSheet(
    await client
      .from('event_meet_sheets')
      .select(SHEET_META_COLUMNS)
      .eq('event_id', eventId)
      .maybeSingle(),
    'No se pudo leer el estado de la planilla.',
  )
  return meetSheetMetaFromRow(row)
}

export async function replaceMeetSheet(client, eventId, rows, actor = null) {
  const inserted = readSheet(
    await client.rpc('replace_event_meet_results', {
      p_event_id: eventId,
      p_rows: rows.map(toStoredMeetRow),
      p_actor: actor,
    }),
    'No se pudo guardar la planilla.',
  )
  const count = Number(inserted)
  if (!Number.isFinite(count) || count < 1) {
    throw new HttpError(400, 'No hay filas válidas para guardar.')
  }
  return count
}

export async function publishMeetSheet(client, eventId, actor = null) {
  const status = readSheet(
    await client.rpc('publish_event_meet_sheet', {
      p_event_id: eventId,
      p_actor: actor,
    }),
    'No se pudo publicar la planilla.',
  )
  if (status !== 'published') {
    throw new HttpError(400, 'No hay una planilla para publicar.')
  }
  return status
}

export async function unpublishMeetSheet(client, eventId, actor = null) {
  const status = readSheet(
    await client.rpc('unpublish_event_meet_sheet', {
      p_event_id: eventId,
      p_actor: actor,
    }),
    'No se pudo retirar la planilla.',
  )
  if (status !== 'draft') {
    throw new HttpError(400, 'No hay una planilla para retirar.')
  }
  return status
}

export async function listPublishedMeetSlugs(client) {
  const rows = readSheet(
    await client.rpc('list_published_meet_slugs'),
    'No se pudo leer las planillas publicadas.',
  )
  if (!Array.isArray(rows)) return []
  return rows.map((row) => (typeof row === 'string' ? row : row?.slug)).filter(Boolean)
}

/**
 * El equipo del CSV manda. Si viene vacío, se usa el gimnasio de la ficha
 * solo cuando el nombre coincide con una sola persona.
 */
export async function matchAthleteGyms(client, rows) {
  let collected = []
  let truncated = false
  while (!truncated && collected.length <= GYM_MAX) {
    const from = collected.length
    const page = readSheet(
      await client
        .from('athletes')
        .select('full_name, gym')
        .not('gym', 'is', null)
        .order('id', { ascending: true })
        .range(from, from + GYM_PAGE - 1),
      'No se pudo leer el padrón de gimnasios.',
    )
    const step = absorbPage(collected, page, { pageSize: GYM_PAGE, max: GYM_MAX })
    collected = step.rows
    truncated = step.truncated
    if (step.done) break
  }
  // Un padrón cortado puede hacer ver único a un nombre que se repite más adelante.
  const athletes = truncated
    ? []
    : collected
        .filter((athlete) => athlete?.full_name && athlete?.gym)
        .map((athlete) => ({
          firstName: athlete.full_name,
          lastName: '',
          gym: athlete.gym,
        }))
  return attachAthleteMatch(rows, athletes)
}
