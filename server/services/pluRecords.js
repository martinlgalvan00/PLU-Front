import { COMPETITION_DIVISIONS, normalizeCompetitionDivision } from '../../shared/ageDivision.js'
import { normalizeEquipment, normalizeGender } from '../../shared/competitionLexicon.js'
import { canonicalDeclaredWeightClass } from '../../shared/pluWeightClasses.js'
import { HttpError } from '../lib/errors.js'
import { buildSheetRecordProposals, selectRecordCandidates } from './pluRecordCandidates.js'
import { PRIMARY_ORGANIZATION_ID } from '../lib/organizations.js'
import {
  assertSupabaseResult,
  isMissingRelation,
  requireSupabaseClient,
} from '../lib/supabaseRpc.js'

export const RECORD_LIFTS = Object.freeze(['squat', 'bench', 'deadlift', 'total'])
export const RECORD_STATUSES = Object.freeze([
  'pending',
  'observed',
  'homologated',
  'published',
  'superseded',
  'rejected',
])
export const RECORD_MARGIN_KG = 0.5

const RECORD_COLUMNS = [
  'id',
  'sex',
  'division',
  'weight_class',
  'equipment',
  'lift',
  'mark_kg',
  'athlete_id',
  'athlete_name',
  'event_id',
  'event_slug',
  'event_title',
  'achieved_on',
  'status',
  'source',
  'notes',
  'proposed_by',
  'reviewed_by',
  'reviewed_at',
  'published_at',
  'superseded_by',
  'created_at',
  'updated_at',
].join(', ')

const MISSING_SCHEMA = 'El padrón de récords todavía no está en la base.'

function asNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function readRows(result, message) {
  if (result?.error && isMissingRelation(result.error)) {
    throw new HttpError(503, MISSING_SCHEMA)
  }
  return assertSupabaseResult(result, message)
}

export function mapPublicRecord(row) {
  const sex = row.sex === 'Female' ? 'women' : row.sex === 'Male' ? 'men' : null
  const division = String(row.division ?? '')
  const group = division.toLowerCase().replace(/\s+/g, '-')
  const mark = asNumber(row.mark_kg)
  return {
    id: row.id,
    lift: row.lift,
    mark,
    markLabel: mark == null ? '—' : `${mark} kg`,
    athlete: row.athlete_name,
    meet: row.event_title ?? '',
    meetSlug: row.event_slug ?? '',
    category: `${row.equipment} · ${row.weight_class} kg`,
    division,
    sex,
    group: ['open', 'youth', 'junior', 'sub-masters', 'masters'].includes(group)
      ? group
      : 'other',
    weightClass: `${row.weight_class} kg`,
    equipment: row.equipment,
    dateISO: row.achieved_on ?? '',
    status: row.status,
  }
}

export function mapAdminRecord(row) {
  return {
    id: row.id,
    sex: row.sex,
    division: row.division,
    weightClass: row.weight_class,
    equipment: row.equipment,
    lift: row.lift,
    markKg: asNumber(row.mark_kg),
    athleteId: row.athlete_id,
    athleteName: row.athlete_name,
    eventId: row.event_id,
    eventSlug: row.event_slug,
    eventTitle: row.event_title,
    achievedOn: row.achieved_on,
    status: row.status,
    source: row.source,
    notes: row.notes,
    proposedBy: row.proposed_by,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    publishedAt: row.published_at,
    supersededBy: row.superseded_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function normalizeRecordDraft(input = {}) {
  const sex = normalizeGender(input.sex)
  const division = normalizeCompetitionDivision(input.division)
  const weightClass = canonicalDeclaredWeightClass(input.weightClass ?? input.weight_class)
  const equipment = normalizeEquipment(input.equipment)
  const lift = String(input.lift ?? '')
    .trim()
    .toLowerCase()
  const markKg = asNumber(input.markKg ?? input.mark_kg)
  const athleteName = String(input.athleteName ?? input.athlete_name ?? '').trim()

  if (!sex) throw new HttpError(400, 'Indicá el sexo de la categoría.')
  if (!COMPETITION_DIVISIONS.includes(division)) {
    throw new HttpError(400, 'La división no pertenece al reglamento PLU.')
  }
  if (!weightClass) throw new HttpError(400, 'La clase de peso no pertenece al reglamento PLU.')
  if (!equipment) throw new HttpError(400, 'El equipamiento no pertenece al léxico PLU.')
  if (!RECORD_LIFTS.includes(lift)) throw new HttpError(400, 'El movimiento no es válido.')
  if (markKg == null || markKg <= 0) throw new HttpError(400, 'La marca tiene que ser mayor a 0.')
  if (!athleteName) throw new HttpError(400, 'Falta el nombre del atleta.')

  return {
    sex,
    division,
    weightClass,
    equipment,
    lift,
    markKg,
    athleteName,
    athleteId: input.athleteId || input.athlete_id || null,
    eventId: input.eventId || input.event_id || null,
    eventSlug: String(input.eventSlug ?? input.event_slug ?? '').trim() || null,
    eventTitle: String(input.eventTitle ?? input.event_title ?? '').trim() || null,
    achievedOn: String(input.achievedOn ?? input.achieved_on ?? '').trim() || null,
    source: String(input.source ?? '').trim() || null,
    notes: String(input.notes ?? '').trim() || null,
  }
}

async function writeRevision(client, recordId, action, actor, payload) {
  const result = await client.from('plu_record_revisions').insert({
    record_id: recordId,
    action,
    actor: actor ?? null,
    payload: payload ?? {},
  })
  if (result.error && !isMissingRelation(result.error)) {
    assertSupabaseResult(result, 'No se pudo auditar el récord.')
  }
}

export async function listPublishedRecords(client, { includeHistory = false } = {}) {
  requireSupabaseClient(client)
  let query = client
    .from('plu_records')
    .select(RECORD_COLUMNS)
    .eq('organization_id', PRIMARY_ORGANIZATION_ID)
  query = includeHistory
    ? query.in('status', ['published', 'superseded'])
    : query.eq('status', 'published')
  const result = await query.order('sex').order('division').order('weight_class')
  if (result.error && isMissingRelation(result.error)) {
    return { records: [], schemaReady: false }
  }
  const rows = assertSupabaseResult(result, 'No se pudieron leer los récords.')
  return { records: (rows ?? []).map(mapPublicRecord), schemaReady: true }
}

export async function listAdminRecords(client) {
  requireSupabaseClient(client)
  const rows = readRows(
    await client
      .from('plu_records')
      .select(RECORD_COLUMNS)
      .eq('organization_id', PRIMARY_ORGANIZATION_ID)
      .order('updated_at', { ascending: false }),
    'No se pudieron leer los récords.',
  )
  return (rows ?? []).map(mapAdminRecord)
}

export async function listRecordRevisions(client, recordId) {
  requireSupabaseClient(client)
  const rows = readRows(
    await client
      .from('plu_record_revisions')
      .select('id, action, actor, payload, created_at')
      .eq('record_id', recordId)
      .order('created_at', { ascending: false }),
    'No se pudo leer el historial del récord.',
  )
  return rows ?? []
}

async function loadRecord(client, recordId) {
  const row = readRows(
    await client
      .from('plu_records')
      .select(RECORD_COLUMNS)
      .eq('id', recordId)
      .eq('organization_id', PRIMARY_ORGANIZATION_ID)
      .maybeSingle(),
    'No se pudo leer el récord.',
  )
  if (!row) throw new HttpError(404, 'No encontramos ese récord.')
  return row
}

async function currentPublished(client, draft) {
  const result = await client
    .from('plu_records')
    .select(RECORD_COLUMNS)
    .eq('organization_id', PRIMARY_ORGANIZATION_ID)
    .eq('status', 'published')
    .eq('sex', draft.sex)
    .eq('division', draft.division)
    .eq('weight_class', draft.weightClass)
    .eq('equipment', draft.equipment)
    .eq('lift', draft.lift)
    .maybeSingle()
  if (result.error && isMissingRelation(result.error)) {
    throw new HttpError(503, MISSING_SCHEMA)
  }
  return assertSupabaseResult(result, 'No se pudo leer el récord vigente.')
}

export async function proposeRecord(client, input, actor) {
  requireSupabaseClient(client)
  const draft = normalizeRecordDraft(input)
  const inserted = readRows(
    await client
      .from('plu_records')
      .insert({
        organization_id: PRIMARY_ORGANIZATION_ID,
        sex: draft.sex,
        division: draft.division,
        weight_class: draft.weightClass,
        equipment: draft.equipment,
        lift: draft.lift,
        mark_kg: draft.markKg,
        athlete_id: draft.athleteId,
        athlete_name: draft.athleteName,
        event_id: draft.eventId,
        event_slug: draft.eventSlug,
        event_title: draft.eventTitle,
        achieved_on: draft.achievedOn,
        status: 'pending',
        source: draft.source,
        notes: draft.notes,
        proposed_by: actor ?? null,
      })
      .select(RECORD_COLUMNS)
      .single(),
    'No se pudo registrar la propuesta.',
  )
  await writeRevision(client, inserted.id, 'proposed', actor, draft)
  return mapAdminRecord(inserted)
}

export async function reviewRecord(client, recordId, { decision, notes } = {}, actor) {
  requireSupabaseClient(client)
  const current = await loadRecord(client, recordId)
  if (!['pending', 'observed'].includes(current.status)) {
    throw new HttpError(409, 'Solo se revisan propuestas pendientes u observadas.')
  }

  const nextStatus =
    decision === 'homologate' ? 'homologated' : decision === 'observe' ? 'observed' : decision === 'reject' ? 'rejected' : null
  if (!nextStatus) throw new HttpError(400, 'La decisión de revisión no es válida.')

  if (nextStatus === 'homologated') {
    const published = await currentPublished(client, {
      sex: current.sex,
      division: current.division,
      weightClass: current.weight_class,
      equipment: current.equipment,
      lift: current.lift,
    })
    const currentMark = asNumber(published?.mark_kg)
    const proposed = asNumber(current.mark_kg)
    if (currentMark != null && proposed < currentMark + RECORD_MARGIN_KG) {
      throw new HttpError(
        409,
        `La marca tiene que superar el récord vigente por al menos ${RECORD_MARGIN_KG} kg.`,
      )
    }
  }

  const updated = readRows(
    await client
      .from('plu_records')
      .update({
        status: nextStatus,
        notes: notes != null ? String(notes).trim() || current.notes : current.notes,
        reviewed_by: actor ?? null,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', recordId)
      .select(RECORD_COLUMNS)
      .single(),
    'No se pudo revisar el récord.',
  )
  await writeRevision(client, recordId, nextStatus, actor, { decision, notes: notes ?? null })
  return mapAdminRecord(updated)
}

export async function publishRecord(client, recordId, actor) {
  requireSupabaseClient(client)
  const current = await loadRecord(client, recordId)
  if (current.status !== 'homologated') {
    throw new HttpError(409, 'Solo se publica un récord homologado.')
  }

  const published = await currentPublished(client, {
    sex: current.sex,
    division: current.division,
    weightClass: current.weight_class,
    equipment: current.equipment,
    lift: current.lift,
  })
  const currentMark = asNumber(published?.mark_kg)
  const proposed = asNumber(current.mark_kg)
  if (currentMark != null && proposed < currentMark + RECORD_MARGIN_KG) {
    throw new HttpError(
      409,
      `La marca tiene que superar el récord vigente por al menos ${RECORD_MARGIN_KG} kg.`,
    )
  }

  if (published?.id) {
    readRows(
      await client
        .from('plu_records')
        .update({
          status: 'superseded',
          superseded_by: current.id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', published.id)
        .eq('status', 'published')
        .select('id')
        .single(),
      'No se pudo archivar el récord anterior.',
    )
    await writeRevision(client, published.id, 'superseded', actor, { replacedBy: current.id })
  }

  const updated = readRows(
    await client
      .from('plu_records')
      .update({
        status: 'published',
        published_at: new Date().toISOString(),
        reviewed_by: actor ?? current.reviewed_by,
        updated_at: new Date().toISOString(),
      })
      .eq('id', recordId)
      .eq('status', 'homologated')
      .select(RECORD_COLUMNS)
      .single(),
    'No se pudo publicar el récord.',
  )
  await writeRevision(client, recordId, 'published', actor, {
    previousId: published?.id ?? null,
  })
  return mapAdminRecord(updated)
}

function proposalFingerprint(row) {
  return [
    row.sex,
    row.division,
    row.weightClass ?? row.weight_class,
    row.equipment,
    row.lift,
    row.athleteName ?? row.athlete_name,
    Number(row.markKg ?? row.mark_kg),
  ].join('|')
}

export async function proposeRecordsFromSheet(client, event, rows, actor) {
  requireSupabaseClient(client)
  const achievedOn = String(event.starts_at ?? event.startsAt ?? '').slice(0, 10) || null
  const { proposals, skipped } = buildSheetRecordProposals(rows, {
    id: event.id,
    slug: event.slug,
    title: event.title,
    achievedOn,
  })

  const existing = readRows(
    await client
      .from('plu_records')
      .select(RECORD_COLUMNS)
      .eq('organization_id', PRIMARY_ORGANIZATION_ID)
      .in('status', ['pending', 'observed', 'homologated', 'published']),
    'No se pudieron leer los récords.',
  )

  const published = (existing ?? []).filter((row) => row.status === 'published')
  const selected = selectRecordCandidates(proposals, published)
  const known = new Set((existing ?? []).map(proposalFingerprint))
  const created = []
  let duplicates = 0

  for (const candidate of selected.slice(0, 80)) {
    if (known.has(proposalFingerprint(candidate))) {
      duplicates += 1
      continue
    }
    const record = await proposeRecord(client, candidate, actor)
    created.push(record)
    known.add(proposalFingerprint(candidate))
  }

  return {
    proposed: created.length,
    duplicates,
    skipped: skipped.length,
    records: created,
  }
}
