import { HttpError } from '../lib/errors.js'

const GITLAB_HOST = 'gitlab.com'
const PROJECT = 'openpowerlifting%2Fopl-data'
const TREE_PATH = 'meet-data/plu'
const RAW_BASE = `https://${GITLAB_HOST}/openpowerlifting/opl-data/-/raw/main/meet-data/plu`
const USER_AGENT = 'PLU-ARG-staff/1.0'
const MEET_ID = /^\d{3,6}$/
const INDEX_TTL_MS = 12 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 8000
const MAX_CSV_BYTES = 700_000
const TREE_PAGE_SIZE = 100
const TREE_PAGE_CAP = 8
const MEET_FETCH_CONCURRENCY = 4

let indexCache = { at: 0, meets: null }
let indexInflight = null
let blockedUntil = 0

export function isOpenPowerliftingMeetId(value) {
  return MEET_ID.test(String(value ?? '').trim())
}

export function parseOpenPowerliftingMeetCsv(text, meetId) {
  const lines = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 2) return null
  const cells = lines[1].split(',')
  if (cells.length < 6) return null
  const federation = cells[0]?.trim()
  const date = cells[1]?.trim()
  const country = cells[2]?.trim()
  const town = cells[4]?.trim()
  const name = cells.slice(5).join(',').trim()
  if (federation !== 'PLU' || country !== 'Argentina' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) {
    return null
  }
  return {
    meetId: String(meetId),
    date,
    name,
    town: town || null,
    country,
  }
}

export function suggestOpenPowerliftingMeet(meets, startsAt) {
  const day = String(startsAt ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const matches = (Array.isArray(meets) ? meets : []).filter((meet) => meet.date === day)
  return matches.length === 1 ? matches[0].meetId : null
}

function gitlabUrl(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new HttpError(502, 'OpenPowerlifting devolvió una dirección inválida.')
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== GITLAB_HOST) {
    throw new HttpError(502, 'OpenPowerlifting devolvió una dirección inválida.')
  }
  return parsed
}

async function readText(url, fetchImpl) {
  const response = await fetchImpl(gitlabUrl(url), {
    headers: { Accept: 'text/plain, application/json', 'User-Agent': USER_AGENT },
    redirect: 'error',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (response.status === 429) {
    blockedUntil = Date.now() + 5 * 60 * 1000
    throw new HttpError(503, 'OpenPowerlifting pidió esperar. Probá de nuevo en unos minutos.')
  }
  if (response.status === 404) {
    throw new HttpError(404, 'No encontramos ese meet en OpenPowerlifting.')
  }
  if (!response.ok) {
    throw new HttpError(502, 'No se pudo leer OpenPowerlifting.')
  }
  const text = await response.text()
  if (text.length > MAX_CSV_BYTES) {
    throw new HttpError(400, 'El archivo de OpenPowerlifting supera el tamaño permitido.')
  }
  return text
}

async function mapPool(items, limit, worker) {
  const list = Array.isArray(items) ? items : []
  const out = new Array(list.length)
  let next = 0
  async function run() {
    while (next < list.length) {
      const index = next
      next += 1
      out[index] = await worker(list[index], index)
    }
  }
  const workers = Array.from({ length: Math.min(limit, list.length) }, () => run())
  await Promise.all(workers)
  return out
}

async function listMeetIds(fetchImpl) {
  const ids = []
  for (let page = 1; page <= TREE_PAGE_CAP; page += 1) {
    const url =
      `https://${GITLAB_HOST}/api/v4/projects/${PROJECT}/repository/tree` +
      `?path=${encodeURIComponent(TREE_PATH)}&per_page=${TREE_PAGE_SIZE}&page=${page}`
    const text = await readText(url, fetchImpl)
    let rows
    try {
      rows = JSON.parse(text)
    } catch {
      throw new HttpError(502, 'No se pudo leer el listado de meets de OpenPowerlifting.')
    }
    if (!Array.isArray(rows) || rows.length === 0) break
    for (const row of rows) {
      if (row?.type === 'tree' && isOpenPowerliftingMeetId(row.name)) ids.push(String(row.name))
    }
    if (rows.length < TREE_PAGE_SIZE) break
  }
  return ids
}

async function buildArgentinaIndex(fetchImpl) {
  const ids = await listMeetIds(fetchImpl)
  const parsed = await mapPool(ids, MEET_FETCH_CONCURRENCY, async (meetId) => {
    try {
      const csv = await readText(`${RAW_BASE}/${meetId}/meet.csv`, fetchImpl)
      return parseOpenPowerliftingMeetCsv(csv, meetId)
    } catch (error) {
      if (error?.status === 404) return null
      throw error
    }
  })
  return parsed
    .filter(Boolean)
    .sort((left, right) => right.date.localeCompare(left.date) || right.meetId.localeCompare(left.meetId))
}

export async function listArgentinaPluMeets({ fetchImpl = fetch, now = Date.now() } = {}) {
  if (indexCache.meets && now - indexCache.at < INDEX_TTL_MS) return indexCache.meets
  if (now < blockedUntil) {
    throw new HttpError(503, 'OpenPowerlifting pidió esperar. Probá de nuevo en unos minutos.')
  }
  if (!indexInflight) {
    indexInflight = buildArgentinaIndex(fetchImpl)
      .then((meets) => {
        indexCache = { at: Date.now(), meets }
        return meets
      })
      .finally(() => {
        indexInflight = null
      })
  }
  return indexInflight
}

export async function fetchOpenPowerliftingEntries(meetId, { fetchImpl = fetch } = {}) {
  const id = String(meetId ?? '').trim()
  if (!isOpenPowerliftingMeetId(id)) {
    throw new HttpError(400, 'El meet de OpenPowerlifting no es válido.')
  }
  return readText(`${RAW_BASE}/${id}/entries.csv`, fetchImpl)
}

export function resetOpenPowerliftingMeetCache() {
  indexCache = { at: 0, meets: null }
  indexInflight = null
  blockedUntil = 0
}
