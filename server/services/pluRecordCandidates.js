import { COMPETITION_DIVISIONS, normalizeCompetitionDivision } from '../../shared/ageDivision.js'
import { normalizeEquipment, normalizeGender } from '../../shared/competitionLexicon.js'
import { canonicalDeclaredWeightClass } from '../../shared/pluWeightClasses.js'

const RECORD_LIFTS = Object.freeze(['squat', 'bench', 'deadlift', 'total'])
const RECORD_MARGIN_KG = 0.5

const LIFT_FIELDS = Object.freeze({
  squat: 'bestSquatKg',
  bench: 'bestBenchKg',
  deadlift: 'bestDeadliftKg',
  total: 'totalKg',
})

export function candidateBeatsRecord(markKg, currentMarkKg, margin = RECORD_MARGIN_KG) {
  const mark = Number(markKg)
  if (!Number.isFinite(mark) || mark <= 0) return false
  if (currentMarkKg == null || currentMarkKg === '') return true
  const current = Number(currentMarkKg)
  if (!Number.isFinite(current)) return true
  return mark >= current + margin
}

export function weightClassFromSheetCategory(category) {
  const direct = canonicalDeclaredWeightClass(category)
  if (direct) return direct
  const raw = String(category ?? '')
  const match = raw.match(/(\d+(?:[.,]\d+)?)\s*\+?/)
  if (!match) return ''
  const plus = raw.includes('+')
  return canonicalDeclaredWeightClass(plus ? `${match[1]}+` : match[1])
}

function classKey(item) {
  return [item.sex, item.division, item.weightClass, item.equipment, item.lift].join('|')
}

export function buildSheetRecordProposals(rows = [], event = {}) {
  const proposals = []
  const skipped = []

  for (const row of Array.isArray(rows) ? rows : []) {
    const sex = normalizeGender(row?.sex)
    const division = normalizeCompetitionDivision(row?.division)
    const weightClass = weightClassFromSheetCategory(row?.category)
    const equipment = normalizeEquipment(row?.equipment)
    const athleteName = String(row?.athleteName ?? '').trim()

    if (!sex || !COMPETITION_DIVISIONS.includes(division) || !weightClass || !equipment || !athleteName) {
      skipped.push({ athleteName: athleteName || null, reason: 'incomplete_class' })
      continue
    }

    for (const lift of RECORD_LIFTS) {
      const markKg = Number(row?.[LIFT_FIELDS[lift]])
      if (!Number.isFinite(markKg) || markKg <= 0) continue
      proposals.push({
        sex,
        division,
        weightClass,
        equipment,
        lift,
        markKg,
        athleteName,
        eventId: event.eventId ?? event.id ?? null,
        eventSlug: event.eventSlug ?? event.slug ?? null,
        eventTitle: event.eventTitle ?? event.title ?? null,
        achievedOn: event.achievedOn ?? null,
        source: 'meet_sheet',
      })
    }
  }

  return { proposals, skipped }
}

export function selectRecordCandidates(proposals = [], published = [], margin = RECORD_MARGIN_KG) {
  const best = new Map()
  for (const item of proposals) {
    const key = classKey(item)
    const current = best.get(key)
    if (!current || item.markKg > current.markKg) best.set(key, item)
  }

  const publishedByKey = new Map()
  for (const row of published) {
    const sex = row.sex === 'women' ? 'Female' : row.sex === 'men' ? 'Male' : row.sex
    const weightClass = canonicalDeclaredWeightClass(row.weightClass ?? row.weight_class) || row.weightClass || row.weight_class
    const key = classKey({
      sex,
      division: row.division,
      weightClass,
      equipment: row.equipment,
      lift: row.lift,
    })
    publishedByKey.set(key, row.markKg ?? row.mark_kg ?? row.mark)
  }

  const selected = []
  for (const [key, item] of best) {
    const currentMark = publishedByKey.get(key) ?? null
    if (candidateBeatsRecord(item.markKg, currentMark, margin)) {
      selected.push({ ...item, currentMarkKg: currentMark == null ? null : Number(currentMark) })
    }
  }
  return selected
}
