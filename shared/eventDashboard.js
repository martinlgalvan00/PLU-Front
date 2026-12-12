/**
 * eventDashboard.js — PLU ARG
 *
 * Filas del «Tablero en Excel» de un evento (ver `docs/EXPORTS.md`). Recibe las
 * tablas crudas que lee el servidor y devuelve filas ya normalizadas, en
 * castellano y en hora argentina, listas para el libro
 * (`shared/eventDashboardWorkbook.js`). Función pura: sin red ni base.
 *
 * Reglas:
 * - Entradas: una fila por persona (credencial principal). Un juego de 2 QR
 *   cuenta una vez y sus ingresos se suman al de la principal.
 * - Los escaneos anteriores a las 00:00 del primer día del evento son pruebas
 *   de la puerta: no cuentan como ingreso.
 * - Sin datos de contacto: ni DNI, ni mail, ni teléfono. El operador de la
 *   puerta se muestra sin su id interno y, si es un mail, solo antes de la @.
 */

export const DASHBOARD_TIME_ZONE = 'America/Argentina/Buenos_Aires'

const WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

const TICKET_STATUS = {
  pagada: 'Válida',
  pendiente_pago: 'Pendiente de pago',
  cancelada: 'Cancelada',
}

const ORDER_STATUS = {
  aprobado: 'Pagada',
  pendiente: 'Pendiente de pago',
  creado: 'Pendiente de pago',
  validacion_manual: 'A validar',
  rechazado: 'Rechazada',
  cancelado: 'Cancelada',
  reembolsado: 'Reembolsada',
}

const REGISTRATION_STATUS = {
  confirmada: 'Confirmada',
  pagada: 'Pagada',
  pendiente_pago: 'Pendiente de pago',
  observada: 'Observada',
  borrador: 'Borrador',
  cancelada: 'Cancelada',
}

const ATTENDEE_KIND = {
  athlete: 'Competidor',
  competitor: 'Competidor',
  spectator: 'Público',
  staff: 'Staff',
  coach: 'Entrenador',
}

const DIVISION_ORDER = ['Youth', 'Junior', 'Open', 'Sub-Masters', 'Masters']

export const ALL_DAYS = 'Todos los días'
export const BOTH_DAYS = 'Ambos días'
export const NO_DAY = 'Sin día'

const localParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: DASHBOARD_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** Fecha y hora en Buenos Aires: { date: 'YYYY-MM-DD', time: 'HH:mm', hour }. */
export function toLocalParts(value) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const parts = Object.fromEntries(localParts.formatToParts(date).map((p) => [p.type, p.value]))
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    hour: Number(parts.hour),
  }
}

function localDate(value) {
  return toLocalParts(value)?.date ?? ''
}

function localStamp(value) {
  const parts = toLocalParts(value)
  return parts ? `${parts.date} ${parts.time}` : ''
}

function text(value, fallback = '') {
  const clean = typeof value === 'string' ? value.trim() : value == null ? '' : String(value)
  return clean || fallback
}

/** «PÚBLICO GENERAL 1 DÍA (Incluye…)» → «Público general 1 día». */
export function shortTicketTypeName(name) {
  const base = text(name).replace(/\s*\(.*$/s, '').trim()
  if (!base) return 'Sin tipo'
  if (base === base.toLocaleUpperCase('es') && /\p{L}/u.test(base)) {
    const lower = base.toLocaleLowerCase('es')
    return lower.charAt(0).toLocaleUpperCase('es') + lower.slice(1)
  }
  return base
}

export function paymentChannelLabel(order) {
  const manual = order?.manual_payment_channel
  if (manual === 'courtesy') return 'Cortesía'
  if (manual === 'cash_pitbull') return 'Efectivo en sede'
  if (manual === 'wise_transfer') return 'Wise'
  if (manual === 'bank_transfer') return 'Transferencia'
  if (order?.provider === 'mercado_pago') return 'Mercado Pago'
  if (order?.provider === 'manual') return 'Transferencia'
  return text(order?.provider, 'Sin dato')
}

export function operatorLabel(label) {
  const clean = text(label).replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:/i, '')
  if (!clean) return 'Sin dato'
  return clean.includes('@') ? clean.split('@')[0] : clean
}

function sexLabel(value) {
  const key = text(value).toLowerCase()
  if (['m', 'male', 'masculino', 'hombre'].includes(key)) return 'Masculino'
  if (['f', 'female', 'femenino', 'mujer'].includes(key)) return 'Femenino'
  return text(value, 'Sin dato')
}

// El rótulo siempre termina en «· Día N» (o es «Día N»): Google Sheets en
// español toma «Domingo 13/12» o «13/12» como FECHA al elegirlo en el filtro, y
// entonces deja de ser igual al texto de las filas y el filtro da cero.
function dayLabel(day, index) {
  const name = text(day?.label, `Día ${index + 1}`)
  if (!day?.date) return /^d[ií]a\b/i.test(name) ? name : `${name} · Día ${index + 1}`
  const [y, m, d] = String(day.date).slice(0, 10).split('-').map(Number)
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  return `${weekday} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')} · ${name}`
}

/** Orden natural: «Ronda 2.A» antes que «Ronda 10.A». */
export function naturalCompare(a, b) {
  return String(a).localeCompare(String(b), 'es', { numeric: true, sensitivity: 'base' })
}

export function divisionCompare(a, b) {
  const ia = DIVISION_ORDER.indexOf(a)
  const ib = DIVISION_ORDER.indexOf(b)
  if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
  return naturalCompare(a, b)
}

function byDate(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''))
}

/**
 * @param {object} raw tablas crudas (snake_case, como las devuelve PostgREST)
 * @param {{ now?: Date }} [options]
 */
export function buildEventDashboardRows(raw, { now = new Date() } = {}) {
  const event = raw?.event ?? {}
  const days = [...(raw?.days ?? [])].sort((a, b) => (a.day_index ?? 0) - (b.day_index ?? 0))
  const dayById = new Map()
  const dayByDate = new Map()
  const dayLabels = days.map((day, index) => {
    const label = dayLabel(day, index)
    dayById.set(day.id, label)
    if (day.date) dayByDate.set(String(day.date).slice(0, 10), label)
    return label
  })

  // Escaneos de prueba: todo lo anterior al primer día (00:00, hora argentina).
  const firstDay = days.find((day) => day.date)?.date
  const cutoffDate = firstDay ? String(firstDay).slice(0, 10) : localDate(event.starts_at)
  // El acceso a la zona de calor (`warmup:`) no es un ingreso al evento: la
  // planilla de puerta tampoco lo cuenta (server/modules/events/doorSheet.js).
  const isWarmup = (scan) => String(scan.access_window_key ?? '').startsWith('warmup:')
  const counts = (scan) => {
    if (isWarmup(scan)) return false
    const date = localDate(scan.scanned_at)
    return Boolean(date) && (!cutoffDate || date >= cutoffDate)
  }

  const typeById = new Map((raw?.ticketTypes ?? []).map((type) => [type.id, type]))
  const daysByType = new Map()
  for (const link of raw?.ticketTypeDays ?? []) {
    if (!dayById.has(link.event_day_id)) continue
    const list = daysByType.get(link.ticket_type_id) ?? []
    list.push(link.event_day_id)
    daysByType.set(link.ticket_type_id, list)
  }
  const dayOrder = new Map(days.map((day, index) => [day.id, index]))
  function ticketDays(ticket) {
    if (ticket.chosen_event_day_id && dayById.has(ticket.chosen_event_day_id)) {
      return dayById.get(ticket.chosen_event_day_id)
    }
    const ids = [...(daysByType.get(ticket.ticket_type_id) ?? [])].sort(
      (a, b) => dayOrder.get(a) - dayOrder.get(b),
    )
    if (!ids.length) return ALL_DAYS
    if (dayLabels.length > 1 && ids.length === dayLabels.length) return BOTH_DAYS
    return ids.map((id) => dayById.get(id)).join(' + ')
  }

  const orderById = new Map((raw?.orders ?? []).map((order) => [order.id, order]))
  const ticketById = new Map((raw?.tickets ?? []).map((ticket) => [ticket.id, ticket]))

  // Día del evento de un escaneo; fuera de las jornadas, «Otro día dd/mm» (con
  // texto adelante para que Sheets no lo lea como fecha).
  const scanDay = (scan) => {
    const date = localDate(scan.scanned_at)
    return dayByDate.get(date) ?? `Otro día ${date.slice(8, 10)}/${date.slice(5, 7)}`
  }

  // Ingresos válidos, agrupados por persona (juego de QR = una persona).
  const scans = (raw?.checkIns ?? []).filter(counts)
  const warmupScans = (raw?.checkIns ?? []).filter(isWarmup).length
  const discardedScans = (raw?.checkIns ?? []).length - scans.length - warmupScans
  const sortedScans = [...scans].sort((a, b) => byDate(a.scanned_at, b.scanned_at))
  const entryByTicketKey = new Map()
  const entryByRegistration = new Map()
  for (const scan of sortedScans) {
    if (scan.ticket_id) {
      const ticket = ticketById.get(scan.ticket_id)
      const key = ticket?.bundle_id ? `b:${ticket.bundle_id}` : `t:${scan.ticket_id}`
      const entry = entryByTicketKey.get(key)
      const day = scanDay(scan)
      if (entry) {
        entry.count += 1
        if (!entry.days.includes(day)) entry.days.push(day)
      } else {
        entryByTicketKey.set(key, { first: scan.scanned_at, gate: text(scan.gate), count: 1, days: [day] })
      }
    }
    if (scan.registration_id) {
      const entry = entryByRegistration.get(scan.registration_id)
      if (entry) entry.count += 1
      else entryByRegistration.set(scan.registration_id, { first: scan.scanned_at, count: 1 })
    }
  }

  const tickets = (raw?.tickets ?? [])
    .filter((ticket) => ticket.is_primary_credential !== false)
    .map((ticket) => {
      const order = orderById.get(ticket.order_id) ?? {}
      const key = ticket.bundle_id ? `b:${ticket.bundle_id}` : `t:${ticket.id}`
      const entry = entryByTicketKey.get(key)
      return {
        code: text(ticket.ticket_code),
        attendee: text(ticket.attendee_name, text(order.buyer_name)),
        buyer: text(order.buyer_name),
        type: shortTicketTypeName(typeById.get(ticket.ticket_type_id)?.name),
        day: ticketDays(ticket),
        channel: paymentChannelLabel(order),
        status: TICKET_STATUS[ticket.status] ?? text(ticket.status, 'Sin dato'),
        price: Number(ticket.unit_price) || 0,
        boughtOn: localDate(order.created_at ?? ticket.created_at),
        paidOn: localDate(order.approved_at),
        entered: Boolean(entry),
        firstEntryAt: entry ? localStamp(entry.first) : '',
        gate: entry?.gate || '',
        scans: entry?.count ?? 0,
        enteredDays: entry?.days ?? [],
        _sort: order.created_at ?? ticket.created_at ?? '',
      }
    })
    .sort((a, b) => byDate(a._sort, b._sort) || naturalCompare(a.code, b.code))
    .map(({ _sort, ...row }) => row)

  const primaryByOrder = new Map()
  for (const ticket of raw?.tickets ?? []) {
    if (ticket.is_primary_credential === false) continue
    primaryByOrder.set(ticket.order_id, (primaryByOrder.get(ticket.order_id) ?? 0) + 1)
  }
  const orders = [...(raw?.orders ?? [])]
    .sort((a, b) => byDate(a.created_at, b.created_at))
    .map((order) => ({
      reference: text(order.reference),
      buyer: text(order.buyer_name),
      boughtOn: localDate(order.created_at),
      paidOn: localDate(order.approved_at),
      channel: paymentChannelLabel(order),
      status: ORDER_STATUS[order.status] ?? text(order.status, 'Sin dato'),
      tickets: primaryByOrder.get(order.id) ?? 0,
      amount: Number(order.amount) || 0,
      currency: text(order.currency, 'ARS').toUpperCase(),
    }))

  const athleteById = new Map((raw?.athletes ?? []).map((athlete) => [athlete.id, athlete]))
  const sessionById = new Map((raw?.sessions ?? []).map((session) => [session.id, session]))
  const competitors = (raw?.registrations ?? [])
    .map((registration) => {
      const athlete = athleteById.get(registration.athlete_id) ?? {}
      const entry = entryByRegistration.get(registration.id)
      const session = sessionById.get(registration.event_session_id)
      const bodyweight = Number(registration.weigh_in_bodyweight_kg)
      const firstMeet = registration.is_first_meet ?? athlete.is_first_meet
      return {
        name: text(athlete.full_name, 'Sin nombre'),
        sex: sexLabel(athlete.sex),
        division: text(registration.division, 'Sin dato'),
        modality: text(registration.category, 'Sin dato'),
        weightClass: text(registration.official_weight_class, text(registration.declared_weight_class)),
        day: dayById.get(registration.event_day_id) ?? NO_DAY,
        session: text(session?.name, 'Sin tanda'),
        status: REGISTRATION_STATUS[registration.status] ?? text(registration.status, 'Sin dato'),
        gym: text(athlete.gym, 'Sin dato'),
        province: text(athlete.province, 'Sin dato'),
        firstMeet: firstMeet === true,
        bodyweight: Number.isFinite(bodyweight) && registration.weigh_in_bodyweight_kg != null ? bodyweight : null,
        entered: Boolean(entry),
        firstEntryAt: entry ? localStamp(entry.first) : '',
        _dayIndex: dayOrder.get(registration.event_day_id) ?? 99,
        _sessionOrder: session?.sort_order ?? 9999,
      }
    })
    .sort(
      (a, b) =>
        a._dayIndex - b._dayIndex ||
        a._sessionOrder - b._sessionOrder ||
        naturalCompare(a.session, b.session) ||
        a.name.localeCompare(b.name, 'es'),
    )
    .map(({ _dayIndex, _sessionOrder, ...row }) => row)

  const scanRows = sortedScans.map((scan) => {
    const parts = toLocalParts(scan.scanned_at)
    const ticket = scan.ticket_id ? ticketById.get(scan.ticket_id) : null
    const kind = scan.registration_id && !scan.ticket_id ? 'Competidor' : null
    return {
      date: parts.date,
      day: scanDay(scan),
      time: parts.time,
      hour: parts.hour,
      kind: kind ?? ATTENDEE_KIND[scan.attendee_kind] ?? text(scan.attendee_kind, 'Sin dato'),
      ticketType: ticket
        ? shortTicketTypeName(typeById.get(ticket.ticket_type_id)?.name)
        : scan.registration_id
          ? 'Competidor'
          : 'Sin tipo',
      gate: text(scan.gate, 'Sin puerta'),
      operator: operatorLabel(scan.scanned_by_label),
    }
  })

  const nowParts = toLocalParts(now)
  return {
    event: {
      title: text(event.title, 'Evento'),
      slug: text(event.slug),
      startsOn: localDate(event.starts_at),
      endsOn: localDate(event.ends_at),
      cutoff: now.toISOString(),
      cutoffLabel: nowParts ? `${nowParts.date.split('-').reverse().join('/')} ${nowParts.time}` : '',
    },
    days: dayLabels,
    tickets,
    orders,
    competitors,
    scans: scanRows,
    discardedScans,
    warmupScans,
  }
}
