/**
 * peopleExport.js — PLU ARG
 *
 * Catálogo del exportador a medida: a quiénes se puede traer, qué datos de cada
 * persona y cómo se escribe cada valor. Lo comparten la pantalla, la API (que
 * solo entrega los campos pedidos) y el PDF. Puro, sin I/O.
 */
import { MEMBERSHIP_SHIRT_SIZES } from './membershipShirt.js'

export const PEOPLE_EXPORT_FORMATS = Object.freeze(['pdf', 'xlsx', 'csv', 'emails'])
export const PEOPLE_NAME_FIELD = 'fullName'
export const PEOPLE_TITLE_MAX = 80

const EVENT_PREFIX = 'event:'
const EVENT_GROUP = /^event:[a-z0-9][a-z0-9-]{0,119}$/

const GROUP_LABELS = Object.freeze({
  members: { es: 'Afiliados vigentes', en: 'Current members' },
  any_membership: { es: 'Con alguna afiliación', en: 'Any membership' },
  non_members: { es: 'Sin afiliación vigente', en: 'No current membership' },
  missing_shirt: { es: 'Afiliados sin talle de remera', en: 'Members with no t-shirt size' },
  all: { es: 'Todas las cuentas', en: 'All accounts' },
})

export const PEOPLE_GROUPS = Object.freeze(Object.keys(GROUP_LABELS))
export const eventGroup = (slug) => `${EVENT_PREFIX}${slug}`
export const isEventGroup = (group) => EVENT_GROUP.test(String(group))
export const eventGroupSlug = (group) => String(group).slice(EVENT_PREFIX.length)
export const isPeopleGroup = (group) => Object.hasOwn(GROUP_LABELS, group) || isEventGroup(group)

/**
 * `width` es el ancho mínimo en mm de la columna del PDF. `grow` marca las que
 * se reparten el lugar que sobra; `groupable`, las que pueden agrupar la lista.
 */
const FIELD_CATALOG = [
  [
    'person',
    [
      [PEOPLE_NAME_FIELD, 'Nombre', 'Name', { width: 38, grow: true }],
      ['documentId', 'DNI', 'ID', { width: 18 }],
      ['birthDate', 'Nacimiento', 'Birth date', { width: 19, type: 'date' }],
      ['age', 'Edad', 'Age', { width: 11 }],
      ['sex', 'Sexo', 'Sex', { width: 19, groupable: true }],
    ],
  ],
  [
    'contact',
    [
      ['email', 'Email', 'Email', { width: 46, grow: true }],
      ['phone', 'Teléfono', 'Phone', { width: 27 }],
      ['instagram', 'Instagram', 'Instagram', { width: 28 }],
      ['country', 'País', 'Country', { width: 20, groupable: true }],
      ['province', 'Provincia', 'Province', { width: 26, groupable: true }],
      ['city', 'Ciudad', 'City', { width: 26, grow: true, groupable: true }],
      ['address', 'Dirección', 'Address', { width: 38, grow: true }],
      [
        'emergencyContact',
        'Contacto de emergencia',
        'Emergency contact',
        { width: 42, grow: true },
      ],
    ],
  ],
  [
    'sport',
    [
      ['gym', 'Gimnasio', 'Gym', { width: 30, grow: true, groupable: true }],
      ['coach', 'Entrenador', 'Coach', { width: 30, grow: true, groupable: true }],
      ['division', 'División', 'Division', { width: 21, groupable: true }],
      ['category', 'Categoría', 'Category', { width: 21, groupable: true }],
    ],
  ],
  [
    'membership',
    [
      ['membershipStatus', 'Afiliación', 'Membership', { width: 24, groupable: true }],
      ['memberCode', 'Código de socio', 'Member code', { width: 36 }],
      ['membershipStart', 'Afiliado desde', 'Member since', { width: 23, type: 'date' }],
      ['membershipEnd', 'Vence', 'Expires', { width: 19, type: 'date' }],
      ['shirtSize', 'Talle de remera', 'T-shirt size', { width: 25, groupable: true }],
      ['shirtStatus', 'Entrega de remera', 'T-shirt delivery', { width: 28, groupable: true }],
      ['documents', 'Legajo DNI', 'ID dossier', { width: 20, groupable: true }],
    ],
  ],
  [
    'registration',
    [
      ['events', 'Eventos', 'Events', { width: 34, grow: true, groupable: true }],
      ['registrationStatus', 'Inscripción', 'Registration', { width: 26, groupable: true }],
      ['eventDivision', 'División en el evento', 'Event division', { width: 32, groupable: true }],
      [
        'weightClass',
        'Categoría de peso',
        'Weight class',
        { width: 29, type: 'number', groupable: true },
      ],
      ['bodyweight', 'Peso (kg)', 'Bodyweight (kg)', { width: 25, type: 'number' }],
      ['modalities', 'Modalidad', 'Lifts', { width: 28, groupable: true }],
    ],
  ],
]

export const PEOPLE_FIELD_CATEGORIES = Object.freeze(
  FIELD_CATALOG.map(([key, fields]) =>
    Object.freeze({ key, fields: Object.freeze(fields.map(([field]) => field)) }),
  ),
)

const FIELDS = new Map(
  FIELD_CATALOG.flatMap(([category, fields]) =>
    fields.map(([key, es, en, options]) => [
      key,
      Object.freeze({ key, category, label: { es, en }, ...options }),
    ]),
  ),
)

export const PEOPLE_FIELDS = Object.freeze([...FIELDS.keys()])
export const PEOPLE_GROUPABLE_FIELDS = Object.freeze(
  PEOPLE_FIELDS.filter((key) => FIELDS.get(key).groupable),
)

export const PEOPLE_FIELD_PRESETS = Object.freeze({
  contact: [PEOPLE_NAME_FIELD, 'email', 'phone', 'gym', 'city'],
  shirts: [PEOPLE_NAME_FIELD, 'documentId', 'gym', 'shirtSize', 'shirtStatus', 'phone'],
  accreditation: [
    PEOPLE_NAME_FIELD,
    'documentId',
    'events',
    'registrationStatus',
    'weightClass',
    'membershipStatus',
    'documents',
  ],
  full: PEOPLE_FIELDS,
})

const VALUE_LABELS = Object.freeze({
  membershipStatus: {
    activa: { es: 'Vigente', en: 'Current' },
    programada: { es: 'Programada', en: 'Scheduled' },
    pendiente_pago: { es: 'Pago pendiente', en: 'Payment pending' },
    vencida: { es: 'Vencida', en: 'Expired' },
    cancelada: { es: 'Cancelada', en: 'Cancelled' },
    reembolsada: { es: 'Reembolsada', en: 'Refunded' },
    none: { es: 'Sin afiliación', en: 'No membership' },
  },
  registrationStatus: {
    confirmada: { es: 'Confirmada', en: 'Confirmed' },
    pendiente_pago: { es: 'Pago pendiente', en: 'Payment pending' },
    observada: { es: 'Observada', en: 'Under review' },
  },
  modalities: {
    full_power: { es: 'Full Power', en: 'Full Power' },
    push_pull: { es: 'Push-Pull', en: 'Push-Pull' },
    squat: { es: 'Sentadilla', en: 'Squat' },
    bench: { es: 'Banco', en: 'Bench' },
    deadlift: { es: 'Peso muerto', en: 'Deadlift' },
  },
  shirtSize: { missing: { es: 'Sin talle', en: 'No size' } },
  shirtStatus: {
    missing: { es: 'Sin talle', en: 'No size' },
    pending: { es: 'Por entregar', en: 'To deliver' },
    delivered: { es: 'Entregada', en: 'Delivered' },
  },
  documents: {
    complete: { es: 'Completo', en: 'Complete' },
    pending: { es: 'Pendiente', en: 'Pending' },
  },
})

const lang = (locale) => (locale === 'en' ? 'en' : 'es')
export const peopleField = (key) => FIELDS.get(key)
export const peopleFieldLabel = (key, locale) => FIELDS.get(key)?.label[lang(locale)] ?? key

/** `eventTitles`: slug → título, para nombrar los grupos de cada evento. */
export function peopleGroupLabel(group, locale, eventTitles = {}) {
  if (isEventGroup(group)) return eventTitles[eventGroupSlug(group)] ?? eventGroupSlug(group)
  return GROUP_LABELS[group]?.[lang(locale)] ?? group
}

export function describePeopleGroups({ groups, match }, locale, eventTitles) {
  const joiner = match === 'all' ? ' + ' : lang(locale) === 'en' ? ' or ' : ' o '
  return groups.map((group) => peopleGroupLabel(group, locale, eventTitles)).join(joiner)
}

function labelOf(key, value, locale) {
  return VALUE_LABELS[key]?.[value]?.[lang(locale)] ?? String(value)
}

function formatOne(key, value, locale) {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'object') {
    return `${value.season}: ${labelOf(key, value.value, locale)}`
  }
  if (key === 'modalities') {
    return String(value)
      .split('+')
      .map((item) => labelOf(key, item, locale))
      .join(' + ')
  }
  if (FIELDS.get(key)?.type === 'date') {
    const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value)) ?? []
    return day ? `${day}/${month}/${year}` : ''
  }
  if (FIELDS.get(key)?.type === 'number' && lang(locale) === 'es') {
    return String(value).replace('.', ',')
  }
  return labelOf(key, value, locale)
}

/** Texto de una celda. Con varias inscripciones o temporadas junta los valores distintos. */
export function formatPeopleValue(key, value, locale = 'es') {
  const values = Array.isArray(value) ? value : [value]
  return [...new Set(values.map((item) => formatOne(key, item, locale)).filter(Boolean))].join(
    ' / ',
  )
}

function groupRank(key, value) {
  if (key !== 'shirtSize') return 0
  const index = MEMBERSHIP_SHIRT_SIZES.indexOf(value)
  return index === -1 ? MEMBERSHIP_SHIRT_SIZES.length : index
}

/**
 * Filas listas para escribir: valores como texto, orden A–Z y, si se pide,
 * agrupadas. `group` queda vacío en quien no tiene ese dato y va al final.
 */
export function preparePeopleRows(rows, { fields, groupBy = null, locale = 'es' }) {
  const prepared = rows.map((row) => ({
    group: groupBy ? formatPeopleValue(groupBy, row[groupBy], locale) : '',
    name: formatPeopleValue(PEOPLE_NAME_FIELD, row[PEOPLE_NAME_FIELD], locale),
    values: Object.fromEntries(
      fields.map((key) => [key, formatPeopleValue(key, row[key], locale)]),
    ),
  }))
  const compare = (left, right) =>
    left.localeCompare(right, 'es', { sensitivity: 'base', numeric: true })
  return prepared.sort(
    (left, right) =>
      Number(left.group === '') - Number(right.group === '') ||
      groupRank(groupBy, left.group) - groupRank(groupBy, right.group) ||
      compare(left.group, right.group) ||
      compare(left.name, right.name),
  )
}

// A4 con margen de 12 mm. Lo usan el PDF y el aviso de formato de la pantalla.
const ORDER_WIDTH = 9
const PORTRAIT_WIDTH = 186
const LANDSCAPE_WIDTH = 273

/** Tabla vertical u horizontal según lo que entre; si no entra, una ficha por persona. */
export function resolvePeopleLayout(fields) {
  const needed = fields.reduce((total, key) => total + FIELDS.get(key).width, ORDER_WIDTH)
  if (needed <= PORTRAIT_WIDTH) return { kind: 'table', orientation: 'portrait' }
  if (needed <= LANDSCAPE_WIDTH) return { kind: 'table', orientation: 'landscape' }
  return { kind: 'cards', orientation: 'portrait' }
}

/** Reparte el ancho útil: primero el mínimo de cada columna, después lo que sobra. */
export function resolvePeopleColumns(fields, usableWidth) {
  const growers = fields.filter((key) => FIELDS.get(key).grow)
  const targets = growers.length ? growers : fields
  const used = fields.reduce((total, key) => total + FIELDS.get(key).width, ORDER_WIDTH)
  const extra = Math.max(0, usableWidth - used) / targets.length
  let x = ORDER_WIDTH
  return fields.map((key) => {
    const width = FIELDS.get(key).width + (targets.includes(key) ? extra : 0)
    const column = { key, x, width }
    x += width
    return column
  })
}

export const PEOPLE_ORDER_WIDTH = ORDER_WIDTH
