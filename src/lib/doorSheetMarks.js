/**
 * doorSheetMarks.js — PLU ARG
 *
 * Lectura de la planilla de puerta completa (Excel) marcada a mano. Es otra
 * forma de llegar a las mismas `entries` que arma `parsePaperLines`
 * (`{ ref, markedAt, operator?, note? }`) para `POST /api/tickets/checkin/paper`:
 * el servidor aplica la regla de ingreso, no pisa choques y traba el día de
 * los pases de 1 día según `markedAt`. Acá sólo se decide qué filas están
 * marcadas y cuáles no se entienden, para mostrarlo antes de enviar.
 *
 * Puro (sin red ni DOM): recibe las hojas como las devuelve read-excel-file.
 */

/** Primera celda de la hoja de datos: identifica una planilla generada por el panel. */
export const DOOR_SHEET_MARKER = 'plu-door-sheet'
/** Tope por envío de `POST /checkin/paper` (paperBatchSchema). */
export const PAPER_BATCH_SIZE = 50

const TIME_ZONE = 'America/Argentina/Buenos_Aires'
const ARGENTINA_OFFSET = '-03:00'
const DAY_MS = 86_400_000
const MAX_FUTURE_MS = 5 * 60 * 1000
// Mismo formato que acepta parsePaperRef para una entrada o una inscripción.
const REF_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,23}$/
const NEGATIVE_MARKS = new Set(['no', 'n', '0', '-', '—', 'false', 'falso'])

/**
 * Encabezados reconocidos por columna, normalizados (sin tildes, espacios ni
 * signos). Incluye los rótulos en español e inglés del panel: la planilla se
 * puede bajar en un idioma y subir con el panel en el otro.
 */
const HEADER_ALIASES = Object.freeze({
  ref: ['codigodeentradaref', 'entrycoderef', 'ref', 'referencia', 'codigodeentrada', 'reference'],
  mark: ['ingresox', 'enteredx', 'ingreso', 'entered'],
  time: ['hora', 'time', 'horadeingreso'],
  initials: ['iniciales', 'initials'],
  note: ['nota', 'note', 'observacion', 'notes'],
  name: ['nombre', 'name', 'nombreyapellido'],
})

export function normalizeHeader(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]/g, '')
}

function findHeader(data) {
  const limit = Math.min(data.length, 6)
  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const columns = {}
    ;(data[rowIndex] ?? []).forEach((cell, columnIndex) => {
      const normalized = normalizeHeader(cell)
      for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
        if (columns[key] === undefined && aliases.includes(normalized)) columns[key] = columnIndex
      }
    })
    if (columns.ref !== undefined && columns.mark !== undefined && columns.time !== undefined) {
      return { rowIndex, columns }
    }
  }
  return null
}

function hasValue(value) {
  if (value == null) return false
  if (value instanceof Date) return !Number.isNaN(value.getTime())
  return String(value).trim() !== ''
}

function isMarked(value) {
  if (value === false) return false
  if (!hasValue(value)) return false
  return !NEGATIVE_MARKS.has(String(value).trim().toLowerCase())
}

const pad = (value) => String(value).padStart(2, '0')

function localIso(year, month, day, hours, minutes) {
  return `${year}-${pad(month)}-${pad(day)}T${pad(hours)}:${pad(minutes)}:00${ARGENTINA_OFFSET}`
}

function validDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function withDay(day, hours, minutes) {
  if (hours > 23 || minutes > 59) return { error: 'bad_time' }
  const [year, month, date] = day.split('-').map(Number)
  return { markedAt: localIso(year, month, date, hours, minutes) }
}

/**
 * Excel guarda fecha y hora sin zona; read-excel-file las entrega como UTC.
 * Se toman los números tal cual (lo que se ve en la celda) como hora argentina.
 */
function fromExcelInstant(ms, day) {
  if (!Number.isFinite(ms)) return { error: 'bad_time' }
  const rounded = new Date(Math.round(ms / 60_000) * 60_000)
  const hours = rounded.getUTCHours()
  const minutes = rounded.getUTCMinutes()
  // Sólo hora (Excel la ancla al 30/12/1899): va con el día elegido.
  if (rounded.getUTCFullYear() < 1901) return withDay(day, hours, minutes)
  return {
    markedAt: localIso(
      rounded.getUTCFullYear(),
      rounded.getUTCMonth() + 1,
      rounded.getUTCDate(),
      hours,
      minutes,
    ),
  }
}

/**
 * La hora anotada en la fila, como instante con zona. Acepta "14:05", "14.05",
 * "14h05", "14:05 hs", fecha y hora ("12/12 14:05", "12/12/2026 14:05",
 * "2026-12-12 14:05") y las celdas de hora o fecha de Excel. Sin fecha, va con
 * `day` (AAAA-MM-DD, el día de las marcas).
 */
export function readMarkTime(value, day) {
  if (!hasValue(value)) return { error: 'no_time' }
  if (value instanceof Date) return fromExcelInstant(value.getTime(), day)
  if (typeof value === 'number') {
    if (value < 0) return { error: 'bad_time' }
    if (value < 1) {
      const minutes = Math.round(value * 1440)
      return minutes >= 1440 ? { error: 'bad_time' } : withDay(day, Math.floor(minutes / 60), minutes % 60)
    }
    // Número de serie de Excel (días desde 1899-12-30) con fracción de hora.
    return fromExcelInstant(Math.round((value - 25_569) * DAY_MS), day)
  }
  const text = String(value).trim().toLowerCase()
  const time = /^(\d{1,2})\s*[:.h]\s*(\d{2})(?::\d{2})?\s*(?:hs?\.?)?$/.exec(text)
  if (time) return withDay(day, Number(time[1]), Number(time[2]))
  const dayFirst =
    /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?,?\s+(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(?:hs?\.?)?$/.exec(text)
  if (dayFirst) {
    const [defaultYear] = day.split('-').map(Number)
    const rawYear = dayFirst[3] ? Number(dayFirst[3]) : defaultYear
    const year = rawYear < 100 ? 2000 + rawYear : rawYear
    const month = Number(dayFirst[2])
    const date = Number(dayFirst[1])
    if (!validDate(year, month, date)) return { error: 'bad_time' }
    const hours = Number(dayFirst[4])
    const minutes = Number(dayFirst[5])
    if (hours > 23 || minutes > 59) return { error: 'bad_time' }
    return { markedAt: localIso(year, month, date, hours, minutes) }
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})[ t](\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text)
  if (iso) {
    const [year, month, date, hours, minutes] = iso.slice(1).map(Number)
    if (!validDate(year, month, date) || hours > 23 || minutes > 59) return { error: 'bad_time' }
    return { markedAt: localIso(year, month, date, hours, minutes) }
  }
  return { error: 'bad_time' }
}

/** "AAAA-MM-DD" en Argentina. */
export function argentinaDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function cellText(row, index) {
  if (index === undefined) return ''
  const value = row?.[index]
  if (value == null) return ''
  return String(value).trim()
}

function readMeta(sheets) {
  const sheet = sheets.find((item) => String(item?.data?.[0]?.[0] ?? '') === DOOR_SHEET_MARKER)
  if (!sheet) return null
  const values = Object.fromEntries(
    sheet.data.slice(1).map((row) => [String(row?.[0] ?? '').trim(), String(row?.[1] ?? '').trim()]),
  )
  return {
    eventSlug: values.event || null,
    reference: values.reference || null,
    generatedAt: values.generatedAt || null,
  }
}

/**
 * Lee las hojas del archivo subido.
 *
 * Una fila cuenta como marcada si tiene algo en "Ingresó (X)" (que no sea
 * "no"/"0"/"-") o una hora. Toda fila marcada necesita referencia. Con hora,
 * la hora decide el día; con la X sola, el día es el de las marcas y la hora
 * queda como no anotada. El día traba los pases de 1 día. Lo que no se entiende
 * sale en `issues` con la fila de Excel y el motivo, y no se envía.
 *
 * @param {Array<{ sheet: string, data: unknown[][] }>} sheets
 * @param {{ day: string, now?: Date }} options `day` = AAAA-MM-DD de las marcas sin fecha.
 */
export function parseDoorSheet(sheets, { day, now = new Date() } = {}) {
  const list = Array.isArray(sheets) ? sheets : []
  const meta = readMeta(list)
  let main = null
  for (const sheet of list) {
    if (String(sheet?.data?.[0]?.[0] ?? '') === DOOR_SHEET_MARKER) continue
    const header = findHeader(sheet?.data ?? [])
    if (header) {
      main = { sheet, header }
      break
    }
  }
  if (!main) return { ok: false, error: 'NO_HEADER', meta }

  const { columns, rowIndex: headerRow } = main.header
  const entries = []
  const marks = []
  const issues = []
  const seen = new Set()
  let total = 0
  let unmarked = 0
  const today = argentinaDay(now)
  const latest = now.getTime() + MAX_FUTURE_MS

  main.sheet.data.slice(headerRow + 1).forEach((row, offset) => {
    if (!Array.isArray(row) || !row.some(hasValue)) return
    total += 1
    const line = headerRow + offset + 2
    const name = cellText(row, columns.name)
    const markCell = row[columns.mark]
    const timeCell = row[columns.time]
    if (!isMarked(markCell) && !hasValue(timeCell)) {
      unmarked += 1
      return
    }
    const ref = cellText(row, columns.ref).toUpperCase().replaceAll(/\s+/g, '')
    const issue = (reason) => issues.push({ line, name, ref, reason })
    if (!ref) return issue('no_ref')
    if (!REF_PATTERN.test(ref)) return issue('bad_ref')
    if (seen.has(ref)) return issue('duplicate')
    const operator = cellText(row, columns.initials).slice(0, 12)
    const note = cellText(row, columns.note).slice(0, 200)
    const extra = { ...(operator ? { operator } : {}), ...(note ? { note } : {}) }
    // Sólo la X, sin hora: entra con el día de las marcas y sin hora. El
    // servidor no la inventa: registra la de la carga y anota que no se anotó.
    if (!hasValue(timeCell)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day ?? ''))) return issue('no_time')
      if (day > today) return issue('future')
      seen.add(ref)
      entries.push({ ref, markedDay: day, ...extra })
      marks.push({ line, ref, name, markedAt: null, timeUnknown: true, otherDay: day !== today })
      return
    }
    const time = readMarkTime(timeCell, day)
    if (time.error) return issue(time.error)
    if (Date.parse(time.markedAt) > latest) return issue('future')
    seen.add(ref)
    entries.push({ ref, markedAt: time.markedAt, ...extra })
    marks.push({
      line,
      ref,
      name,
      markedAt: time.markedAt,
      otherDay: argentinaDay(new Date(time.markedAt)) !== today,
    })
  })

  return { ok: true, meta, entries, marks, issues, total, unmarked }
}

/** Tandas del tamaño que acepta el servidor, en orden. */
export function chunkEntries(entries, size = PAPER_BATCH_SIZE) {
  const chunks = []
  for (let index = 0; index < entries.length; index += size) {
    chunks.push(entries.slice(index, index + size))
  }
  return chunks
}
