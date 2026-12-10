/*
 * Formateadores de Intl reutilizados. Crear un Intl.DateTimeFormat (o llamar
 * a toLocaleDateString con opciones, que crea uno por dentro) cuesta mucho más
 * que formatear: en un calendario con decenas de fechas era lo que más CPU
 * gastaba al montar la página en un teléfono. Mismas opciones, mismo resultado.
 */
const formatters = new Map()

function cachedFormatter(Ctor, locale, options) {
  const key = `${Ctor.name}|${locale}|${JSON.stringify(options)}`
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Ctor(locale, options)
    formatters.set(key, formatter)
  }
  return formatter
}

const dateFormatter = (locale, options) => cachedFormatter(Intl.DateTimeFormat, locale, options)
const uiLocale = (locale) => (locale === 'en' ? 'en-US' : 'es-AR')

export function money(value, locale = 'es', currency = 'ARS') {
  const normalized = String(currency ?? 'ARS').toUpperCase()
  return cachedFormatter(Intl.NumberFormat, uiLocale(locale), {
    style: 'currency',
    currency: normalized,
    // ARS no usa centavos en la práctica; USD/otras monedas sí.
    maximumFractionDigits: normalized === 'ARS' ? 0 : 2,
  }).format(value)
}

export function splitFullName(fullName) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { firstName: '', lastName: '' }
  if (parts.length === 1) return { firstName: parts[0], lastName: '' }
  return {
    firstName: parts.slice(0, -1).join(' '),
    lastName: parts.at(-1),
  }
}

export function sessionDisplayName(session, { short = false } = {}) {
  if (!session) return ''

  const name = String(session.name ?? '').trim()
  if (name) {
    if (short) {
      const { firstName } = splitFullName(name)
      return firstName || name
    }
    return name
  }

  const email = String(session.email ?? '').trim()
  if (email) return email.split('@')[0]

  return 'Cuenta'
}

export function sessionInitial(session) {
  const label = sessionDisplayName(session, { short: true }) || sessionDisplayName(session)
  return label.charAt(0).toUpperCase() || '?'
}

export function sessionPhotoUrl(session) {
  if (!session) return ''
  const url = session.photoUrl ?? session.avatarUrl ?? session.picture ?? ''
  return String(url).trim()
}

export function initials(name = '') {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

/** Partículas que van en minúscula dentro de un nombre ("Tomás de la Vega"). */
const NAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'da', 'di', 'van', 'von'])

/**
 * Nombre para mostrar: los atletas lo tipean como quieren ("Martinez santos
 * julian"). Pone en mayúscula la inicial de cada palabra que arranca en
 * minúscula, salvo las partículas, y no toca lo que ya viene bien escrito
 * (mayúsculas internas, apóstrofes, "McDonald").
 */
export function tidyPersonName(name = '') {
  return String(name)
    .trim()
    .split(/\s+/)
    .map((word, index) => {
      const first = word[0]
      if (!first || first !== first.toLowerCase() || first === first.toUpperCase()) return word
      if (index > 0 && NAME_PARTICLES.has(word.toLowerCase())) return word
      return first.toUpperCase() + word.slice(1)
    })
    .join(' ')
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10)
}

export function formatShortDate(iso, locale = 'es') {
  if (!iso) return ''
  const date = new Date(`${iso}T12:00:00`)
  if (Number.isNaN(date.getTime())) return iso
  return dateFormatter(uiLocale(locale), { day: '2-digit', month: 'short', year: 'numeric' })
    .format(date)
    .replace('.', '')
}

/**
 * Fecha corta de un timestamp COMPLETO, siempre en ART. `formatShortDate`
 * asume 'YYYY-MM-DD' (le agrega T12:00:00) y devuelve un timestamp crudo tal
 * cual; esta variante es para columnas timestamptz como `price_effective_at`,
 * donde la medianoche ART serializada en UTC no puede leerse como el día
 * anterior o siguiente.
 */
export function formatShortStamp(iso, locale = 'es') {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return String(iso)
  return dateFormatter(uiLocale(locale), {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
    .format(date)
    .replace('.', '')
}

/**
 * Cierre comercial de una promo con día de la semana, siempre en ART.
 * 2026-08-28T23:59:59-03:00 y su equivalente UTC no pueden leerse como sábado 29.
 */
export function formatPromoDeadline(iso, locale = 'es') {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return String(iso)
  const label = dateFormatter(uiLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(date)
  return locale === 'en' ? label : label.replace(',', '')
}

export function formatDayMonth(iso, locale = 'es') {
  if (!iso) return ''
  const date = new Date(`${iso}T12:00:00`)
  if (Number.isNaN(date.getTime())) return iso
  return dateFormatter(uiLocale(locale), { day: 'numeric', month: 'short' })
    .format(date)
    .replace('.', '')
}

/** Mes + año editorial (ej. "diciembre 2026") para grupos de calendario. */
export function formatMonthYear(isoOrYm, locale = 'es') {
  if (!isoOrYm) return ''
  const raw = String(isoOrYm).trim()
  const ym = raw.length >= 7 ? raw.slice(0, 7) : raw
  const date = new Date(`${ym}-01T12:00:00`)
  if (Number.isNaN(date.getTime())) return raw
  const label = dateFormatter(uiLocale(locale), { month: 'long', year: 'numeric' })
    .format(date)
    .replace('.', '')
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/**
 * Abreviatura visual de códigos PLU-ARG-… para tablas densas.
 * El valor completo se muestra vía title/tooltip; no altera el código real.
 */
export function formatShortMemberCode(code, { keepTail = 8 } = {}) {
  const value = String(code ?? '').trim()
  if (!value) return ''
  if (value.length <= keepTail + 1) return value
  const segments = value.split('-').filter(Boolean)
  if (segments.length >= 2) {
    const tail = segments.slice(-2).join('-')
    if (tail.length <= keepTail + 4) return `…${tail}`
  }
  return `…${value.slice(-keepTail)}`
}

/** Tiempo relativo corto para listas live (inscriptos recientes). */
export function formatRelativeTime(iso, locale = 'es', now = Date.now()) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''

  const diffMs = date.getTime() - now
  const absSeconds = Math.abs(Math.round(diffMs / 1000))
  const rtf = cachedFormatter(Intl.RelativeTimeFormat, locale === 'en' ? 'en' : 'es', {
    numeric: 'auto',
  })

  if (absSeconds < 45) return locale === 'en' ? 'just now' : 'ahora'
  if (absSeconds < 3600) return rtf.format(Math.round(diffMs / 60_000), 'minute')
  if (absSeconds < 86_400) return rtf.format(Math.round(diffMs / 3_600_000), 'hour')
  if (absSeconds < 86_400 * 7) return rtf.format(Math.round(diffMs / 86_400_000), 'day')
  return formatShortDate(String(iso).slice(0, 10), locale)
}

const ARGENTINA_TZ = 'America/Argentina/Buenos_Aires'

/** Fecha calendario YYYY-MM-DD en zona dada (default AR). */
export function calendarDateInTimeZone(value = new Date(), timeZone = ARGENTINA_TZ) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return dateFormatter('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

/** ¿El instante cae en el día calendario de hoy en Argentina? */
export function isCalendarTodayInArgentina(iso, now = Date.now()) {
  if (!iso) return false
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return false
  return calendarDateInTimeZone(date) === calendarDateInTimeZone(new Date(now))
}

export function generateId(prefix, index) {
  return `${prefix}-${String(index).padStart(3, '0')}`
}

/**
 * El operador de puerta coteja el número contra el documento físico: decirle
 * qué tipo esperar (DNI para el padrón argentino, ID/pasaporte para el resto)
 * evita pedirle un DNI a un extranjero. El tipo se infiere del formato: el
 * registro solo acepta 7 u 8 dígitos como DNI.
 */
export function documentKind(documentId) {
  const value = String(documentId ?? '').trim()
  if (!value) return ''
  return /^\d{7,8}$/.test(value.replace(/[.\-\s]/g, '')) ? 'DNI' : 'ID'
}

export function formatDocumentWithKind(documentId) {
  const value = String(documentId ?? '').trim()
  if (!value) return ''
  // Documento recortado de la lista offline (···1234): no se sabe de qué tipo es.
  if (value.startsWith('···')) return value
  return `${documentKind(value)} ${value}`
}

/** Display label for identity strip: staff synthetic IDs collapse to "Staff". */
export function formatIdentityDocumentId(documentId) {
  const value = String(documentId ?? '').trim()
  if (!value) return ''
  if (/^STAFF[-_]/i.test(value)) return 'Staff'
  return value
}

/**
 * Fecha corta de un evento para listas: "6–7 mar" con dos jornadas del mismo
 * mes, "12 dic" con una. Los eventos que solo existen en la base no traen el
 * `date` editorial de los estáticos y la lista los mostraba "a confirmar".
 * @param {{ date?: string, dateISO?: string, eventDays?: { date?: string }[] }} event
 */
export function compactEventDate(event, locale = 'es') {
  if (!event) return ''
  if (event.date) return event.date
  const days = [
    ...new Set(
      (event.eventDays ?? [])
        .map((day) => String(day?.date ?? '').slice(0, 10))
        .filter((iso) => /^\d{4}-\d{2}-\d{2}$/.test(iso)),
    ),
  ].sort()
  if (days.length >= 2 && days[0].slice(0, 7) === days.at(-1).slice(0, 7)) {
    // "7 mar" en es, "Mar 7" en en: el día de inicio va pegado al número.
    const parts = dateFormatter(uiLocale(locale), { day: 'numeric', month: 'short' }).formatToParts(
      new Date(`${days.at(-1)}T12:00:00`),
    )
    const firstDay = String(Number(days[0].slice(8, 10)))
    return parts
      .map((part) => (part.type === 'day' ? `${firstDay}–${part.value}` : part.value.replace('.', '')))
      .join('')
  }
  if (days.length >= 2) return `${formatDayMonth(days[0], locale)} – ${formatDayMonth(days.at(-1), locale)}`
  return formatDayMonth(days[0] ?? event.dateISO ?? '', locale)
}
