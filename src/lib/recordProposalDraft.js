/**
 * Borrador de una propuesta de récord.
 * El torneo y la categoría quedan. Al guardar se vacían las cuatro marcas,
 * el atleta y la nota. El margen de 0,5 kg es el mismo que homologar exige.
 */

import { resolveCompetitionDivision } from '../../shared/ageDivision.js'
import { normalizeGender } from '../../shared/competitionLexicon.js'
import {
  canonicalDeclaredWeightClass,
  isDeclaredWeightClassForSex,
  weightClassLabelsForSex,
} from '../../shared/pluWeightClasses.js'

export const RECORD_PROPOSAL_MARGIN_KG = 0.5

export const RECORD_LIFTS = Object.freeze(['squat', 'bench', 'deadlift', 'total'])

export function emptyRecordMarks() {
  return { squat: '', bench: '', deadlift: '', total: '' }
}

export const EMPTY_RECORD_DRAFT = Object.freeze({
  sex: 'Male',
  division: 'Open',
  weightClass: '82,5',
  equipment: 'Raw',
  marks: Object.freeze(emptyRecordMarks()),
  athleteName: '',
  athleteId: null,
  eventId: null,
  eventTitle: '',
  eventSlug: '',
  achievedOn: '',
  source: 'manual',
  notes: '',
})

const QUEUE_STATUSES = ['pending', 'observed', 'homologated', 'published']

function eventDay(event) {
  const raw = String(event?.startsAt || event?.dateISO || '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : ''
}

export function weightClassForSex(sex, current) {
  if (isDeclaredWeightClassForSex(sex, current)) return canonicalDeclaredWeightClass(current)
  return weightClassLabelsForSex(sex)[0] ?? ''
}

export function applyMark(draft, lift, value) {
  if (!RECORD_LIFTS.includes(lift)) return draft
  return { ...draft, marks: { ...emptyRecordMarks(), ...draft.marks, [lift]: value } }
}

export function applyDraftChange(draft, name, value) {
  if (name === 'sex') {
    return { ...draft, sex: value, weightClass: weightClassForSex(value, draft.weightClass) }
  }
  if (RECORD_LIFTS.includes(name)) return applyMark(draft, name, value)
  return { ...draft, [name]: value }
}

export function applyAthlete(draft, athlete, referenceDate = '') {
  if (!athlete) return { ...draft, athleteId: null, athleteName: '' }
  const sex = normalizeGender(athlete.sex) || draft.sex
  const day = String(referenceDate || draft.achievedOn || '').slice(0, 10)
  const fromBirth = athlete.birthDate
    ? resolveCompetitionDivision(athlete.birthDate, day || undefined)
    : ''
  return {
    ...draft,
    athleteId: athlete.id ?? null,
    athleteName: String(athlete.fullName ?? '').trim(),
    sex,
    division: fromBirth || draft.division,
    weightClass: weightClassForSex(sex, draft.weightClass),
  }
}

export function applyMeet(draft, event, today = new Date().toISOString().slice(0, 10)) {
  if (!event) {
    return { ...draft, eventId: null, eventSlug: '', eventTitle: '', achievedOn: '' }
  }
  const day = eventDay(event)
  return {
    ...draft,
    eventId: event.id ?? null,
    eventSlug: event.slug ?? '',
    eventTitle: event.title || event.slug || '',
    achievedOn: day && day <= today ? day : '',
    source: 'manual',
  }
}

export function clearProposalFields(draft) {
  return {
    ...draft,
    marks: emptyRecordMarks(),
    athleteName: '',
    athleteId: null,
    notes: '',
  }
}

export function clearMarks(draft, lifts) {
  const marks = { ...emptyRecordMarks(), ...draft.marks }
  for (const lift of lifts) {
    if (RECORD_LIFTS.includes(lift)) marks[lift] = ''
  }
  return { ...draft, marks }
}

export function publishedRecordForClass(records, draft) {
  const weightClass = canonicalDeclaredWeightClass(draft?.weightClass)
  return (
    (records ?? []).find((record) => {
      if (record?.status !== 'published') return false
      return (
        record.sex === draft.sex &&
        record.division === draft.division &&
        canonicalDeclaredWeightClass(record.weightClass) === weightClass &&
        record.equipment === draft.equipment &&
        record.lift === draft.lift
      )
    }) ?? null
  )
}

export function markVersusPublished(markKg, publishedMarkKg, margin = RECORD_PROPOSAL_MARGIN_KG) {
  const mark = Number(markKg)
  if (!Number.isFinite(mark) || mark <= 0) return 'empty'
  const current = Number(publishedMarkKg)
  if (publishedMarkKg == null || publishedMarkKg === '' || !Number.isFinite(current)) return 'open'
  return mark >= current + margin ? 'beats' : 'short'
}

export function countRecordsByStatus(records = []) {
  const counts = { pending: 0, observed: 0, homologated: 0, published: 0, all: 0 }
  for (const record of records) {
    counts.all += 1
    if (QUEUE_STATUSES.includes(record?.status)) counts[record.status] += 1
  }
  return counts
}

function sameClass(record, draft) {
  return (
    record?.sex === draft?.sex &&
    record?.division === draft?.division &&
    canonicalDeclaredWeightClass(record?.weightClass) === canonicalDeclaredWeightClass(draft?.weightClass) &&
    record?.equipment === draft?.equipment
  )
}

function personKey(name) {
  return String(name ?? '').trim().toLocaleLowerCase('es')
}

export function filledProposalLifts(draft) {
  const marks = draft?.marks
  if (marks && typeof marks === 'object') {
    return RECORD_LIFTS.filter((lift) => {
      const mark = Number(marks[lift])
      return Number.isFinite(mark) && mark > 0
    })
  }
  const mark = Number(draft?.markKg)
  return Number.isFinite(mark) && mark > 0 && draft?.lift ? [draft.lift] : []
}

export function proposalPayload(draft, lift = draft?.lift) {
  const athleteName = String(draft.athleteName ?? '').trim()
  const eventSlug = String(draft.eventSlug ?? '').trim()
  const eventTitle = String(draft.eventTitle ?? '').trim() || eventSlug
  const achievedOn = String(draft.achievedOn ?? '').trim()
  const notes = String(draft.notes ?? '').trim()
  const markSource = draft?.marks && lift in draft.marks ? draft.marks[lift] : draft?.markKg
  return {
    sex: draft.sex,
    division: draft.division,
    weightClass: draft.weightClass,
    equipment: draft.equipment,
    lift,
    markKg: Number(markSource),
    athleteName,
    athleteId: draft.athleteId || null,
    eventId: draft.eventId || null,
    eventSlug: eventSlug || null,
    eventTitle: eventTitle || null,
    achievedOn: achievedOn || null,
    source: 'manual',
    notes: notes || null,
  }
}

export function proposalPayloads(draft) {
  return filledProposalLifts(draft).map((lift) => proposalPayload(draft, lift))
}

export function duplicateLifts(records, draft) {
  const lifts = new Set(filledProposalLifts(draft))
  if (!lifts.size) return []
  const name = personKey(draft?.athleteName)
  const athleteId = draft?.athleteId || null
  const found = new Set()
  for (const record of records ?? []) {
    if (!['pending', 'observed'].includes(record?.status)) continue
    if (!lifts.has(record.lift) || found.has(record.lift)) continue
    const sameId = athleteId && record.athleteId && record.athleteId === athleteId
    const sameName = name && personKey(record.athleteName) === name
    if (!sameId && !sameName) continue
    if (!sameClass(record, draft)) continue
    found.add(record.lift)
  }
  return RECORD_LIFTS.filter((lift) => found.has(lift))
}

export function queueVerdict(records, record) {
  if (!record || ['published', 'rejected', 'superseded'].includes(record.status)) {
    return { verdict: 'empty', published: null }
  }
  const published = publishedRecordForClass(records, record)
  return {
    published,
    verdict: markVersusPublished(record.markKg, published?.markKg),
  }
}
