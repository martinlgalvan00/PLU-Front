export const MEET_RESULTS_PAGE_SIZE = 50

function fold(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function sexKey(value) {
  const raw = fold(value)
  if (['m', 'male', 'man', 'hombre', 'masculino', 'masc', 'mx'].includes(raw)) return 'M'
  if (['f', 'female', 'woman', 'mujer', 'femenino', 'fem'].includes(raw)) return 'F'
  return null
}

export function filterMeetResultRows(rows = [], { query = '', sex = 'all', division = 'all' } = {}) {
  const needle = fold(query)
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    if (needle && !fold(row.athleteName).includes(needle)) return false
    if (sex !== 'all' && sexKey(row.sex) !== sex) return false
    if (division !== 'all' && String(row.division ?? '') !== division) return false
    return true
  })
}

export function sortMeetResultRows(rows = [], sort = 'place') {
  const list = [...(Array.isArray(rows) ? rows : [])]
  return list.sort((a, b) => {
    if (sort === 'dots') {
      const delta = (Number(b.dots) || 0) - (Number(a.dots) || 0)
      if (delta) return delta
    } else if (sort === 'total') {
      const delta = (Number(b.totalKg) || 0) - (Number(a.totalKg) || 0)
      if (delta) return delta
    } else {
      const placeA = a.place == null ? Number.POSITIVE_INFINITY : Number(a.place)
      const placeB = b.place == null ? Number.POSITIVE_INFINITY : Number(b.place)
      if (placeA !== placeB) return placeA - placeB
    }
    return String(a.athleteName ?? '').localeCompare(String(b.athleteName ?? ''), 'es')
  })
}

export function paginateMeetResultRows(rows = [], page = 1, pageSize = MEET_RESULTS_PAGE_SIZE) {
  const list = Array.isArray(rows) ? rows : []
  const safePage = Math.max(1, Number(page) || 1)
  const start = (safePage - 1) * pageSize
  return list.slice(start, start + pageSize)
}

const MASTER_DIVISION = /m[aá]ster|masters?/i

export function meetResultRowGaps(row) {
  const gaps = []
  if (!String(row?.sex ?? '').trim()) gaps.push('missingSex')
  if (row?.bodyweightKg == null || row.bodyweightKg === '') gaps.push('missingBodyweight')
  const age = row?.age == null || row.age === '' ? null : Number(row.age)
  if (MASTER_DIVISION.test(String(row?.division ?? '')) && !Number.isFinite(age)) {
    gaps.push('mastersMissingAge')
  }
  return gaps
}

export function meetResultDivisions(rows = []) {
  return [
    ...new Set(
      (Array.isArray(rows) ? rows : [])
        .map((row) => String(row.division ?? '').trim())
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b, 'es'))
}
