/**
 * scheduleSheetImport.js — PLU ARG
 *
 * Importa a la grilla un cronograma armado en Excel (el formato con el que la
 * organización arma el Pitbull Classic): bloques "Ronda 1.A" con columnas
 * N.° / Atleta / Edad / Modalidad / Peso, y debajo, por día, qué rondas van a
 * cada plataforma y en qué horario ("1.A & 2.A | 9 - 13:30HS").
 *
 * Tres pasos puros, sin red:
 *   1. `parseScheduleSheet(rows)`  → rondas con día, plataforma, horario y atletas.
 *   2. `matchScheduleAthletes(...)` → a qué inscripción corresponde cada nombre.
 *   3. `buildScheduleImportPlan(...)` → el plan que aplica `useEventBoard.applyPlan`.
 *
 * El cruce es por nombre porque el Excel no trae DNI. Nunca decide solo un
 * caso dudoso: un nombre que coincide con dos inscriptos, o sólo en parte, va
 * a revisión y lo resuelve la organización antes de aplicar. Asignar a otra
 * persona significa que en la puerta seguridad lea el día equivocado.
 */
import { isoFromLocalMinutes } from './eventBoardPlanner.js'

const ROUND_HEADER = /^(?:ronda|tanda|flight)\s*(\d{1,2})\s*[.\-\s]?\s*([a-z])$/i
const DAY_HEADER = /^d[ií]a\s*(\d{1,2})\b/i
const PLATFORM_LINE = /^(?:plataforma|tablado)\s*(\d{1,2})\s*:\s*(.+)$/i
const CODE = /(\d{1,2})\s*\.\s*([a-z])\b/gi
const TIME_RANGE =
  /(\d{1,2})(?:[:.](\d{2}))?\s*(?:hs?)?\s*(?:-|–|a)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(?:hs?)?/i

function cellText(value) {
  if (value === null || value === undefined) return ''
  return String(value).replace(/\s+/g, ' ').trim()
}

function roundCode(number, letter) {
  return `${Number(number)}.${String(letter).toUpperCase()}`
}

function codesIn(text) {
  return [...String(text).matchAll(CODE)].map((match) => roundCode(match[1], match[2]))
}

function clock(hours, minutes) {
  const h = Number(hours)
  const m = Number(minutes ?? 0)
  if (!Number.isInteger(h) || h > 23 || !Number.isInteger(m) || m > 59) return null
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** "9 - 13:30HS" → { start: '09:00', end: '13:30' }. null si no hay horario. */
export function parseTimeRange(text) {
  const match = TIME_RANGE.exec(cellText(text))
  if (!match) return null
  const start = clock(match[1], match[2])
  const end = clock(match[3], match[4])
  return start ? { start, end } : null
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(String(value).replace(',', '.'))
  return Number.isFinite(number) ? number : null
}

function isStopCell(text) {
  return (
    !text ||
    ROUND_HEADER.test(text) ||
    DAY_HEADER.test(text) ||
    PLATFORM_LINE.test(text) ||
    /^atleta$/i.test(text)
  )
}

/** Columnas del bloque: dónde está "Atleta" y sus vecinas, en la fila de títulos. */
function blockColumns(titles, from) {
  const columns = { name: null, ageGroup: null, modality: null, weight: null }
  for (let col = from; col < Math.min(titles.length, from + 6); col += 1) {
    const title = cellText(titles[col]).toLowerCase()
    if (title === 'atleta' && columns.name === null) columns.name = col
    else if (title === 'edad' && columns.ageGroup === null) columns.ageGroup = col
    else if (title.startsWith('modalidad') && columns.modality === null) columns.modality = col
    else if (title.startsWith('peso') && columns.weight === null) columns.weight = col
  }
  return columns
}

function readRoundAthletes(rows, headerRow, columns) {
  const athletes = []
  for (let row = headerRow + 2; row < rows.length; row += 1) {
    const name = cellText(rows[row]?.[columns.name])
    if (isStopCell(name)) break
    athletes.push({
      key: `${headerRow}:${columns.name}:${row}`,
      name,
      ageGroup: columns.ageGroup === null ? '' : cellText(rows[row][columns.ageGroup]),
      modality: columns.modality === null ? '' : cellText(rows[row][columns.modality]),
      weightClass: columns.weight === null ? null : numberOrNull(rows[row][columns.weight]),
    })
  }
  return athletes
}

/**
 * Lee la hoja. `rows` es la matriz de celdas tal como la devuelve
 * read-excel-file (filas de valores, null en las vacías).
 *
 * Devuelve las rondas en orden de aparición. `dayNumber`, `platformName` y
 * `start` salen de las líneas de cada "DÍA N"; si una ronda no figura ahí, el
 * día se deduce de la letra (A = día 1, B = día 2) y queda un aviso.
 */
export function parseScheduleSheet(rows = []) {
  const grid = Array.isArray(rows) ? rows : []
  const rounds = []
  const placementByCode = new Map()
  const warnings = []
  let currentDay = null
  let note = ''

  for (let row = 0; row < grid.length; row += 1) {
    const cells = Array.isArray(grid[row]) ? grid[row] : []
    for (let col = 0; col < cells.length; col += 1) {
      const text = cellText(cells[col])
      if (!text) continue

      const header = ROUND_HEADER.exec(text)
      if (header) {
        const columns = blockColumns(grid[row + 1] ?? [], col)
        if (columns.name === null) continue
        rounds.push({
          code: roundCode(header[1], header[2]),
          name: `Ronda ${roundCode(header[1], header[2])}`,
          athletes: readRoundAthletes(grid, row, columns),
        })
        continue
      }

      const day = DAY_HEADER.exec(text)
      if (day) {
        currentDay = Number(day[1])
        continue
      }

      const platform = PLATFORM_LINE.exec(text)
      if (platform && currentDay) {
        for (const code of codesIn(platform[2])) {
          const entry = placementByCode.get(code) ?? {}
          placementByCode.set(code, {
            ...entry,
            dayNumber: currentDay,
            platformName: `Plataforma ${Number(platform[1])}`,
          })
        }
        continue
      }

      // "1.A & 2.A" con el horario en la celda de al lado.
      const codes = currentDay ? codesIn(text) : []
      if (codes.length > 0 && !/^ronda/i.test(text)) {
        const range = parseTimeRange(cells[col + 1])
        if (range) {
          for (const code of codes) {
            const entry = placementByCode.get(code) ?? {}
            placementByCode.set(code, { dayNumber: currentDay, ...entry, ...range })
          }
        }
        continue
      }

      if (text.startsWith('*') && !note) note = text.replace(/^\*\s*/, '')
    }
  }

  const letters = [...new Set(rounds.map((round) => round.code.split('.')[1]))].sort()
  for (const round of rounds) {
    const placement = placementByCode.get(round.code)
    if (placement?.dayNumber) {
      Object.assign(round, {
        dayNumber: placement.dayNumber,
        platformName: placement.platformName ?? '',
        start: placement.start ?? null,
        end: placement.end ?? null,
      })
    } else {
      Object.assign(round, {
        dayNumber: letters.indexOf(round.code.split('.')[1]) + 1,
        platformName: '',
        start: null,
        end: null,
      })
      warnings.push({ type: 'day_from_letter', code: round.code })
    }
    if (!round.start && placement?.dayNumber) warnings.push({ type: 'no_time', code: round.code })
  }

  return { rounds, note, warnings }
}

/* ── Cruce de nombres ──────────────────────────────────────────────────── */

/** Minúsculas, sin tildes ni signos: "Lucía Sarmiento" → ['lucia', 'sarmiento']. */
export function nameTokens(name) {
  return String(name ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-zñ\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1)
}

/** Distancia de edición acotada: alcanza para un typo ("Castelano" / "Castellano"). */
function withinOneEdit(a, b) {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1
      j += 1
      continue
    }
    edits += 1
    if (edits > 1) return false
    if (a.length > b.length) i += 1
    else if (b.length > a.length) j += 1
    else {
      i += 1
      j += 1
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

function tokenMatches(a, b, fuzzy) {
  if (a === b) return true
  return fuzzy && a.length >= 5 && b.length >= 5 && withinOneEdit(a, b)
}

/** Cuántos tokens de `small` aparecen en `large` (cada uno se usa una vez). */
function coveredTokens(small, large, fuzzy) {
  const pool = [...large]
  let covered = 0
  for (const token of small) {
    const index = pool.findIndex((candidate) => tokenMatches(token, candidate, fuzzy))
    if (index >= 0) {
      covered += 1
      pool.splice(index, 1)
    }
  }
  return covered
}

/**
 * Nivel de coincidencia entre el nombre del Excel y el de la inscripción.
 * 3 = mismos nombres en cualquier orden ("QUIROGA AGOSTINA" / "Agostina Quiroga").
 * 2 = uno contiene al otro con al menos dos nombres ("Martin De La Vega" dentro
 *     de "Martín De La Vega Ríos").
 * 1 = coincidencia con un typo, o un solo nombre ("Nahuel").
 * 0 = no es la misma persona.
 */
export function nameMatchLevel(sheetName, registeredName) {
  const a = nameTokens(sheetName)
  const b = nameTokens(registeredName)
  if (a.length === 0 || b.length === 0) return 0
  const [small, large] = a.length <= b.length ? [a, b] : [b, a]
  const exact = coveredTokens(small, large, false)
  if (exact === small.length && small.length === large.length) return 3
  if (exact === small.length && small.length >= 2) return 2
  const fuzzy = coveredTokens(small, large, true)
  if (fuzzy === small.length && small.length >= 2) return 1
  if (small.length === 1 && exact === 1) return 1
  return 0
}

export const MATCH_STATUS = Object.freeze({
  SURE: 'sure',
  REVIEW: 'review',
  AMBIGUOUS: 'ambiguous',
  UNMATCHED: 'unmatched',
})

/**
 * Cruza cada atleta del cronograma con los inscriptos del evento.
 *
 * `registrations`: filas del tablero ({ registrationId, fullName, ... }).
 * Devuelve una entrada por atleta del Excel con su estado y candidatos, más
 * los inscriptos que no aparecen en ninguna ronda.
 *
 * Una misma inscripción elegida por dos filas del Excel deja de ser segura en
 * las dos: es un homónimo o un nombre repetido en el cronograma.
 */
export function matchScheduleAthletes(rounds = [], registrations = []) {
  const entries = []
  for (const round of rounds) {
    for (const athlete of round.athletes ?? []) {
      const scored = registrations
        .map((registration) => ({
          registration,
          level: nameMatchLevel(athlete.name, registration.fullName),
        }))
        .filter((item) => item.level > 0)
      const best = Math.max(0, ...scored.map((item) => item.level))
      const top = scored.filter((item) => item.level === best)
      const candidates = scored
        .sort((x, y) => y.level - x.level)
        .slice(0, 5)
        .map((item) => item.registration.registrationId)
      let status = MATCH_STATUS.UNMATCHED
      if (top.length === 1) status = best === 3 ? MATCH_STATUS.SURE : MATCH_STATUS.REVIEW
      else if (top.length > 1) status = MATCH_STATUS.AMBIGUOUS
      entries.push({
        key: athlete.key,
        roundCode: round.code,
        athlete,
        status,
        registrationId: top.length === 1 ? top[0].registration.registrationId : null,
        candidates,
      })
    }
  }

  const claims = new Map()
  for (const entry of entries) {
    if (!entry.registrationId) continue
    claims.set(entry.registrationId, (claims.get(entry.registrationId) ?? 0) + 1)
  }
  for (const entry of entries) {
    if (entry.registrationId && claims.get(entry.registrationId) > 1) {
      entry.status = MATCH_STATUS.AMBIGUOUS
      entry.registrationId = null
    }
  }

  return entries
}

/** Inscriptos que el cronograma no nombra (o que quedaron sin resolver). */
export function registrationsMissingFromSchedule(registrations = [], chosenIds = []) {
  const chosen = new Set(chosenIds)
  return registrations.filter((registration) => !chosen.has(registration.registrationId))
}

/* ── Plan para la grilla ───────────────────────────────────────────────── */

function sameName(a, b) {
  return (
    String(a ?? '')
      .trim()
      .toLowerCase() ===
    String(b ?? '')
      .trim()
      .toLowerCase()
  )
}

/**
 * Plan en la forma de `applyPlan`: tablados a asegurar, tandas nuevas, horario
 * y tablado de las que ya existían con el mismo nombre, y una ubicación por
 * atleta resuelto.
 *
 * `assignments`: Map clave-de-fila → registrationId (lo que la organización
 * confirmó). Una ronda cuyo día no existe en el evento no se crea: se informa
 * en `missingDays`.
 */
export function buildScheduleImportPlan({ rounds = [], assignments = new Map(), board }) {
  const days = board?.days ?? []
  const platforms = board?.platforms ?? []
  const platformDraft = platforms.map((platform) => ({ id: platform.id, name: platform.name }))
  const newSessions = []
  const sessionUpdates = []
  const placements = []
  const missingDays = new Set()

  for (const round of rounds) {
    const dayIndex = round.dayNumber - 1
    const day = days.find((item) => item.dayIndex === dayIndex)
    if (!day) {
      missingDays.add(round.dayNumber)
      continue
    }
    if (
      round.platformName &&
      !platformDraft.some((platform) => sameName(platform.name, round.platformName))
    ) {
      platformDraft.push({ name: round.platformName })
    }
    const minutes = round.start
      ? Number(round.start.slice(0, 2)) * 60 + Number(round.start.slice(3))
      : null
    const startsAt = minutes === null || !day.date ? '' : isoFromLocalMinutes(day.date, minutes)
    const session = {
      dayIndex,
      name: round.name,
      platform: round.platformName,
      ...(startsAt ? { startsAt } : {}),
    }
    const existing = (day.sessions ?? []).find((item) => sameName(item.name, round.name))
    if (existing) sessionUpdates.push(session)
    else newSessions.push(session)

    for (const athlete of round.athletes ?? []) {
      const registrationId = assignments.get(athlete.key)
      if (registrationId) placements.push({ registrationId, dayIndex, sessionName: round.name })
    }
  }

  return {
    newSessions,
    sessionUpdates,
    placements,
    leftover: [],
    platformDraft,
    missingDays: [...missingDays].sort((a, b) => a - b),
  }
}

/** Lee el archivo subido (xlsx/xlsm): la primera hoja que tenga rondas. */
export async function readScheduleSheetFile(file) {
  const { default: readXlsxFile } = await import('read-excel-file/browser')
  let sheets
  try {
    sheets = await readXlsxFile(file)
  } catch {
    return { ok: false, error: 'UNREADABLE' }
  }
  for (const sheet of Array.isArray(sheets) ? sheets : []) {
    const parsed = parseScheduleSheet(sheet.data)
    if (parsed.rounds.length > 0) return { ok: true, sheet: sheet.sheet, ...parsed }
  }
  return { ok: false, error: 'NO_ROUNDS' }
}
