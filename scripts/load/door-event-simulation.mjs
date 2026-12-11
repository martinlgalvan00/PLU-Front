#!/usr/bin/env node
/**
 * Simulación de un evento completo en la puerta, por las rutas reales de
 * Express contra un Supabase LOCAL (nunca la base hosteada: se niega si el
 * host no es local y no lee el `.env` del repo).
 *
 * A diferencia de `door-checkin-load.mjs` (RPC directa por PostgREST), acá cada
 * pedido pasa por sesión, permisos, zona del puesto, límites por cuenta y el
 * mapeo de veredictos que ve el operador. El guion:
 *
 *   1. Preparación: evento de dos jornadas, cuatro tipos de entrada, N
 *      asistentes emitidos por la ruta de cortesías (juego por persona, código
 *      de puerta), bajas y reemisiones antes de abrir.
 *   2. Corte de señal: un puesto guarda ingresos sin conexión; parte de esas
 *      entradas entra mientras tanto por otro puesto con señal.
 *   3. Apertura: llegadas con C pedidos en vuelo, QR y código dictado
 *      mezclados, intentos dobles simultáneos, reintentos por respuesta
 *      perdida, canceladas, QR viejos, otra jornada, otra zona, inexistentes.
 *   4. Reconexión: el puesto sin señal sincroniza su cola y la reenvía entera.
 *   5. Conciliación: lo que respondió la puerta contra consultas directas a la
 *      base. Cualquier diferencia corta con exit 1.
 *
 * El cambio de jornada no se simula acá (el servidor usa su propio reloj):
 * está cubierto a nivel de función en supabase/tests/*.sql.
 *
 * Uso (variables del runner de integración, ver scripts/run-integration-tests.mjs):
 *   node scripts/load/door-event-simulation.mjs --attendees 1500 --gates 8 --concurrency 40 --seed 7
 *   (--code-share 0.05 para corridas grandes: el límite de códigos dictados es por minuto)
 *
 * Con `--rate N` las llegadas dejan de esperar a que haya un lugar libre: entran
 * N por segundo (Poisson) pase lo que pase, como la fila real. Es la forma de
 * ver si la latencia se sostiene o se acumula a un ritmo dado; `--concurrency`
 * mide en cambio el techo del sistema.
 */
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

// El servidor llama a process.loadEnvFile() al importar: acá no puede traer
// las credenciales de producción del `.env` del repo.
process.loadEnvFile = () => {}

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, token, index, all) => {
    if (token.startsWith('--')) pairs.push([token.slice(2), all[index + 1]])
    return pairs
  }, []),
)
const ATTENDEES = Number(args.attendees ?? 1500)
const GATES = Number(args.gates ?? 8)
const CONCURRENCY = Number(args.concurrency ?? 40)
const SEED = Number(args.seed ?? 7)
const KEEP = args.keep === 'true'
// Parte de las llegadas que dictan el código en vez de mostrar el QR.
const CODE_SHARE = Number(args['code-share'] ?? 0.25)
// Llegadas por segundo a ritmo fijo (modelo abierto). Sin esto, modelo cerrado.
const RATE = args.rate ? Number(args.rate) : null

const supabaseUrl = process.env.SUPABASE_URL ?? ''
let supabaseHost = ''
try {
  supabaseHost = new URL(supabaseUrl).hostname
} catch {
  supabaseHost = ''
}
if (!['127.0.0.1', 'localhost', '::1'].includes(supabaseHost)) {
  console.error(`Se niega a correr contra "${supabaseHost || 'sin SUPABASE_URL'}": la simulación es sólo para una base local.`)
  process.exit(2)
}
if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Falta SUPABASE_SERVICE_ROLE_KEY (service role del Supabase local).')
  process.exit(2)
}

// Cuántas idas a la base cuesta cada escaneo: en producción cada una es un
// viaje de red desde la función, así que es lo que más pesa en la latencia.
const supabaseOrigin = new URL(supabaseUrl).origin
let databaseCalls = 0
const nativeFetch = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : (input?.url ?? String(input))
  if (url.startsWith(supabaseOrigin)) databaseCalls += 1
  return nativeFetch(input, init)
}

const { createApp } = await import('../../server/app.js')
const { authHeaders, buildStaffUser, createPrismaDouble, loginStaff } = await import(
  '../../tests/integration/helpers/staffSession.js'
)
const { createSupabaseTestClient, listen } = await import('../../tests/integration/helpers/supabaseTestClient.js')

// ── utilidades ──────────────────────────────────────────────────────────────

function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}
const random = mulberry32(SEED)
const chance = (probability) => random() < probability
const pick = (list) => list[Math.floor(random() * list.length)]
function shuffle(list) {
  const copy = [...list]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1))
    ;[copy[index], copy[other]] = [copy[other], copy[index]]
  }
  return copy
}

async function pool(tasks, concurrency) {
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
      while (cursor < tasks.length) {
        const task = tasks[cursor]
        cursor += 1
        await task()
      }
    }),
  )
}

function percentiles(samples) {
  if (!samples.length) return { n: 0 }
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (q) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 10) / 10
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
}

const admin = createSupabaseTestClient()
function must({ data, error }, label) {
  if (error) throw new Error(`${label}: ${error.message}`)
  return data
}
async function selectAll(table, columns, eventId) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const page = must(
      await admin.from(table).select(columns).eq('event_id', eventId).order('id').range(from, from + 999),
      table,
    )
    rows.push(...page)
    if (page.length < 1000) return rows
  }
}

const AR_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
const arDate = (offsetDays = 0) => AR_DAY.format(new Date(Date.now() + offsetDays * 86_400_000))
const GATE_ZONE = 'gate_tickets'
const WARMUP_ZONE = 'athletes_coaches'

const violations = []
const counters = {}
const count = (key, by = 1) => {
  counters[key] = (counters[key] ?? 0) + by
}
function expectOutcome(label, result, expected) {
  const outcome = result.status === 200 ? result.body?.outcome : `http_${result.status}`
  count(`outcome.${outcome}`)
  if (![].concat(expected).includes(outcome)) {
    violations.push({ label, expected, got: outcome, message: result.body?.message ?? result.body?.error ?? null })
  }
  return outcome
}

// ── preparación ─────────────────────────────────────────────────────────────

const startedAt = new Date().toISOString()
const prismaUsers = []
const zones = []
const target = listen(createApp({ supabaseAdmin: admin, prisma: createPrismaDouble(prismaUsers, { zones }) }))

const event = must(
  await admin
    .from('events')
    .insert({
      slug: `sim-puerta-${randomUUID()}`,
      title: 'Simulación de puerta',
      venue: 'Local',
      location: 'Local',
      starts_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      ends_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      published: true,
      status: 'cupos_limitados',
      rules: { ticketsEnabled: true },
    })
    .select('id, slug')
    .single(),
  'evento',
)
const days = must(
  await admin
    .from('event_days')
    .insert([
      { event_id: event.id, day_index: 0, label: 'Día 1', date: arDate(0) },
      { event_id: event.id, day_index: 1, label: 'Día 2', date: arDate(1) },
    ])
    .select('id, day_index'),
  'jornadas',
)
const today = days.find((day) => day.day_index === 0).id
const tomorrow = days.find((day) => day.day_index === 1).id

async function createType({ name, mode, usage, dayIds, credentials }) {
  const type = must(
    await admin
      .from('ticket_types')
      .insert({ event_id: event.id, name, price: 0, qr_validity_mode: mode, access_usage_mode: usage })
      .select('id')
      .single(),
    name,
  )
  must(
    await admin
      .from('ticket_type_days')
      .insert(dayIds.map((dayId) => ({ ticket_type_id: type.id, event_day_id: dayId })))
      .select('ticket_type_id'),
    `${name}: jornadas`,
  )
  if (credentials) {
    must(
      await admin
        .from('ticket_type_credentials')
        .insert(
          credentials.map((credential, index) => ({
            ticket_type_id: type.id,
            label: credential.label,
            zone_scopes: credential.scopes,
            sort_order: index,
          })),
        )
        .select('id'),
      `${name}: credenciales`,
    )
  }
  return type.id
}

const types = {
  general: await createType({ name: 'Público 1 día', mode: 'first_entry_day', usage: 'once_total', dayIds: [today, tomorrow] }),
  pass: await createType({ name: 'Pase 2 días', mode: 'event_days', usage: 'once_per_event_day', dayIds: [today, tomorrow] }),
  coach: await createType({
    name: 'Entrenador 1 día',
    mode: 'first_entry_day',
    usage: 'once_total',
    dayIds: [today, tomorrow],
    credentials: [
      { label: 'Espectador', scopes: [GATE_ZONE] },
      { label: 'ENTRENADOR', scopes: [WARMUP_ZONE] },
    ],
  }),
  tomorrow: await createType({ name: 'Sólo día 2', mode: 'event_days', usage: 'once_total', dayIds: [tomorrow] }),
}

async function account(key, { role = 'seguridad_plu_arg', zone = null } = {}) {
  const user = await buildStaffUser({
    role,
    email: `sim-${key}-${randomUUID().slice(0, 8)}@pluarg.test`,
    eventId: role === 'seguridad_plu_arg' ? event.id : null,
    eventSlug: role === 'seguridad_plu_arg' ? event.slug : null,
  })
  if (zone) {
    const row = { id: `zone-${zones.length + 1}`, eventId: event.id, name: `Puesto ${key}`, scope: zone, sortOrder: zones.length, shiftStart: null, shiftEnd: null }
    zones.push(row)
    user.securityZoneId = row.id
    user.securityZone = row
  }
  prismaUsers.push(user)
  const { cookie } = await loginStaff(target.url, {
    email: user.email,
    eventSlug: role === 'seguridad_plu_arg' ? event.slug : undefined,
  })
  return cookie
}

const adminCookie = await account('admin', { role: 'admin_plu_arg' })
const gates = []
for (let index = 0; index < GATES; index += 1) gates.push(await account(`puerta-${index + 1}`, { zone: GATE_ZONE }))
const warmupCookie = await account('calor', { zone: WARMUP_ZONE })
const offlineGate = gates[gates.length - 1]
const onlineGates = gates.slice(0, -1)

async function api(cookie, path, body) {
  const started = performance.now()
  const response = await fetch(`${target.url}${path}`, { method: 'POST', headers: authHeaders(cookie), body: JSON.stringify(body) })
  const parsed = await response.json().catch(() => null)
  return {
    status: response.status,
    body: parsed,
    ms: performance.now() - started,
    resetSeconds: Number(response.headers.get('ratelimit-reset')) || null,
  }
}
const latencies = []
/**
 * Un escaneo del puesto. Ante un 429 hace lo que el puesto real: espera lo que
 * indica el límite y reintenta. Sólo pasa con códigos dictados (90 por minuto
 * por cuenta) cuando la simulación comprime horas de puerta en segundos.
 */
async function scan(cookie, code) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await api(cookie, '/api/tickets/checkin/station', { eventSlug: event.slug, code })
    if (result.status !== 429 || attempt >= 4) {
      latencies.push(result.ms)
      return result
    }
    count('throttled429')
    await new Promise((resolve) => setTimeout(resolve, Math.min(65, (result.resetSeconds ?? 20) + 1) * 1000))
  }
}
const sync = (cookie, payload) =>
  api(cookie, '/api/tickets/checkin/station/sync', { eventSlug: event.slug, kind: 'ticket', ...payload })

// Emisión por la ruta real, de a 200 personas.
const plan = { general: 0.6, pass: 0.25, coach: 0.1, tomorrow: 0.05 }
const people = []
let dni = 50_000_000
for (const [kind, share] of Object.entries(plan)) {
  const total = Math.round(ATTENDEES * share)
  for (let offset = 0; offset < total; offset += 200) {
    const guests = Array.from({ length: Math.min(200, total - offset) }, () => {
      dni += 1
      return { fullName: `Asistente ${dni}`, dni: String(dni), email: '' }
    })
    const response = await fetch(`${target.url}/api/tickets/guests/${event.slug}`, {
      method: 'POST',
      headers: authHeaders(adminCookie),
      body: JSON.stringify({ ticketTypeId: types[kind], sendEmail: false, guests }),
    })
    if (response.status !== 201) throw new Error(`emisión ${kind}: ${response.status} ${await response.text()}`)
    for (const guest of guests) people.push({ kind, dni: guest.dni })
  }
}
const issuedTickets = await selectAll('tickets', 'id, order_id, qr_token, gate_code, bundle_id, status, credential_scopes, attendee_dni', event.id)
const byDni = new Map()
for (const ticket of issuedTickets) {
  if (!byDni.has(ticket.attendee_dni)) byDni.set(ticket.attendee_dni, [])
  byDni.get(ticket.attendee_dni).push(ticket)
}
for (const person of people) {
  const own = byDni.get(person.dni) ?? []
  person.spectator = own.find((ticket) => (ticket.credential_scopes ?? [GATE_ZONE]).includes(GATE_ZONE))
  person.coach = own.find((ticket) => !(ticket.credential_scopes ?? [GATE_ZONE]).includes(GATE_ZONE)) ?? null
  if (!person.spectator) throw new Error(`la persona ${person.dni} quedó sin credencial de puerta general`)
}
const gateCodes = issuedTickets.map((ticket) => ticket.gate_code)
if (new Set(gateCodes).size !== gateCodes.length || gateCodes.some((code) => !code)) {
  violations.push({ label: 'emisión', expected: 'un código de puerta único por credencial', got: 'repetidos o vacíos' })
}

// Antes de abrir: bajas y reemisiones sobre el público general.
const generalPeople = shuffle(people.filter((person) => person.kind === 'general'))
const cancelledPeople = generalPeople.slice(0, Math.round(generalPeople.length * 0.03))
const reissuedPeople = generalPeople.slice(cancelledPeople.length, cancelledPeople.length + Math.round(generalPeople.length * 0.02))
await pool(
  cancelledPeople.map((person) => async () => {
    const result = await api(adminCookie, `/api/tickets/guests/${event.slug}/${person.spectator.order_id}/cancel`, {
      reason: 'simulación: baja antes de abrir',
    })
    if (result.status !== 200) violations.push({ label: 'baja', expected: 200, got: result.status })
    person.cancelled = true
  }),
  8,
)
await pool(
  reissuedPeople.map((person) => async () => {
    const result = await api(adminCookie, `/api/ticket-credentials/tickets/${person.spectator.id}/reissue`, {
      rotateLegacy: true,
      reason: 'simulación: captura filtrada',
    })
    if (result.status !== 200) violations.push({ label: 'reemisión', expected: 200, got: result.status })
    const fresh = must(await admin.from('tickets').select('qr_token, gate_code').eq('id', person.spectator.id).single(), 'reemitida')
    person.staleQr = person.spectator.qr_token
    person.spectator = { ...person.spectator, qr_token: fresh.qr_token, gate_code: fresh.gate_code }
  }),
  8,
)

// ── guion de la puerta ──────────────────────────────────────────────────────

/** Tickets que el guion espera con ingreso; se concilia contra la base. */
const expectedAdmitted = new Set()
const presented = (ticket) => (chance(CODE_SHARE) ? ticket.gate_code : ticket.qr_token)
const usable = people.filter((person) => !person.cancelled)

// Corte de señal: un puesto guarda ingresos; una parte entra igual por otro puesto.
const outagePool = shuffle(usable.filter((person) => person.kind === 'general' && !person.staleQr))
const offlineQueue = outagePool.slice(0, Math.round(outagePool.length * 0.1)).map((person) => ({
  person,
  clientId: randomUUID(),
  offlineScannedAt: new Date().toISOString(),
  alsoOnline: chance(0.2),
}))
const offlinePeople = new Set(offlineQueue.map((entry) => entry.person))
await pool(
  offlineQueue
    .filter((entry) => entry.alsoOnline)
    .map((entry) => async () => {
      expectOutcome('entrada guardada sin señal, presentada en otro puesto', await scan(pick(onlineGates), presented(entry.person.spectator)), 'checked_in')
      expectedAdmitted.add(entry.person.spectator.id)
    }),
  CONCURRENCY,
)

// Apertura.
const arrivals = []
for (const person of shuffle(people)) {
  if (offlinePeople.has(person)) continue
  const { spectator, coach } = person
  if (person.cancelled) {
    arrivals.push(async () => expectOutcome('cancelada', await scan(pick(onlineGates), presented(spectator)), 'not_ready'))
    continue
  }
  if (person.kind === 'tomorrow') {
    arrivals.push(async () => expectOutcome('otra jornada', await scan(pick(onlineGates), presented(spectator)), 'not_yet_valid'))
    continue
  }
  if (person.kind === 'coach') {
    const order = random()
    arrivals.push(async () => {
      if (order < 0.3) {
        // El QR de ENTRENADOR en la puerta general no abre ni se gasta.
        expectOutcome('ENTRENADOR en puerta general', await scan(pick(onlineGates), presented(coach)), 'wrong_zone')
      }
      if (order > 0.9) {
        // Primero a la entrada en calor: la persona ya ingresó.
        expectOutcome('ENTRENADOR en calor (primero)', await scan(warmupCookie, presented(coach)), 'checked_in')
        expectedAdmitted.add(coach.id)
        expectOutcome('Espectador después del calor', await scan(pick(onlineGates), presented(spectator)), 'already_used')
        return
      }
      // Las dos credenciales a la vez en dos puestos de la puerta general.
      const gateIndex = Math.floor(random() * onlineGates.length)
      const [first, second] = await Promise.all([
        scan(onlineGates[gateIndex], presented(spectator)),
        order > 0.6 ? scan(onlineGates[(gateIndex + 1) % onlineGates.length], presented(coach)) : null,
      ])
      expectOutcome('Espectador del juego', first, 'checked_in')
      expectedAdmitted.add(spectator.id)
      if (second) expectOutcome('segunda persona con ENTRENADOR en puerta', second, 'wrong_zone')
      expectOutcome('ENTRENADOR en calor', await scan(warmupCookie, presented(coach)), 'checked_in')
      expectedAdmitted.add(coach.id)
      expectOutcome('ENTRENADOR en calor (repetido)', await scan(warmupCookie, coach.qr_token), 'already_used')
    })
    continue
  }
  if (person.staleQr) {
    arrivals.push(async () => {
      expectOutcome('QR anterior a la reemisión', await scan(pick(onlineGates), person.staleQr), 'not_found')
      expectOutcome('QR reemitido', await scan(pick(onlineGates), spectator.qr_token), 'checked_in')
      expectedAdmitted.add(spectator.id)
    })
    continue
  }
  const behaviour = random()
  if (behaviour < 0.08) {
    // Intento doble: la misma entrada en varios puestos a la vez, por QR y código.
    const copies = 2 + Math.floor(random() * 3)
    arrivals.push(async () => {
      const results = await Promise.all(
        Array.from({ length: copies }, (_, index) => scan(onlineGates[index % onlineGates.length], index % 2 ? spectator.gate_code : spectator.qr_token)),
      )
      const outcomes = results.map((result) => expectOutcome('intento doble', result, ['checked_in', 'already_used']))
      const admittedCount = outcomes.filter((outcome) => outcome === 'checked_in').length
      count('duplicateGroups')
      count('duplicateRejections', outcomes.length - admittedCount)
      if (admittedCount !== 1) violations.push({ label: 'intento doble', expected: '1 ingreso', got: `${admittedCount} ingresos` })
      expectedAdmitted.add(spectator.id)
    })
  } else if (behaviour < 0.13) {
    // Respuesta perdida: el puesto reintenta el mismo pedido.
    arrivals.push(async () => {
      const gate = pick(onlineGates)
      const code = presented(spectator)
      expectOutcome('ingreso', await scan(gate, code), 'checked_in')
      expectedAdmitted.add(spectator.id)
      expectOutcome('reintento tras respuesta perdida', await scan(gate, code), 'already_used')
    })
  } else {
    arrivals.push(async () => {
      expectOutcome('ingreso', await scan(pick(onlineGates), presented(spectator)), 'checked_in')
      expectedAdmitted.add(spectator.id)
    })
  }
  if (chance(0.02)) {
    arrivals.push(async () => expectOutcome('QR inexistente', await scan(pick(onlineGates), randomUUID()), 'not_found'))
  }
}
const doorStarted = performance.now()
const databaseCallsAtDoor = databaseCalls
const requestsAtDoor = latencies.length
let maxInFlight = 0
if (RATE) {
  let inFlight = 0
  let at = 0
  await Promise.all(
    shuffle(arrivals).map((task) => {
      at += (-Math.log(1 - random()) / RATE) * 1000
      return new Promise((resolve) => setTimeout(resolve, at)).then(async () => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        try {
          await task()
        } finally {
          inFlight -= 1
        }
      })
    }),
  )
} else {
  await pool(shuffle(arrivals), CONCURRENCY)
}
const doorWallMs = performance.now() - doorStarted
const doorRequests = latencies.length - requestsAtDoor
const databaseCallsPerScan = doorRequests ? Math.round(((databaseCalls - databaseCallsAtDoor) / doorRequests) * 100) / 100 : null

// Reconexión: la cola del puesto sin señal, y después la cola entera otra vez.
const syncStats = { accepted: 0, conflicts: 0, replayedOwn: 0, unexpected: 0 }
await pool(
  offlineQueue.map((entry) => async () => {
    const result = await sync(offlineGate, {
      qrToken: entry.person.spectator.qr_token,
      deviceId: 'sim-puesto-sin-senal',
      clientId: entry.clientId,
      offlineScannedAt: entry.offlineScannedAt,
    })
    if (!entry.alsoOnline && result.status === 200) {
      syncStats.accepted += 1
      expectedAdmitted.add(entry.person.spectator.id)
    } else if (entry.alsoOnline && result.status === 409 && result.body?.code === 'PLU06' && result.body?.checkIn?.byCurrentAccount === false) {
      syncStats.conflicts += 1
    } else {
      syncStats.unexpected += 1
      violations.push({ label: 'sincronización', expected: entry.alsoOnline ? '409 PLU06 ajeno' : 200, got: result.status, message: result.body?.message })
    }
  }),
  CONCURRENCY,
)
await pool(
  offlineQueue.map((entry) => async () => {
    const result = await sync(offlineGate, {
      qrToken: entry.person.spectator.qr_token,
      deviceId: 'sim-puesto-sin-senal',
      clientId: entry.clientId,
      offlineScannedAt: entry.offlineScannedAt,
    })
    const own = result.body?.checkIn?.byCurrentAccount === true
    if (result.status === 409 && result.body?.code === 'PLU06' && own === !entry.alsoOnline) {
      syncStats.replayedOwn += own ? 1 : 0
    } else {
      syncStats.unexpected += 1
      violations.push({ label: 'reenvío de la cola', expected: '409 PLU06', got: result.status, own })
    }
  }),
  CONCURRENCY,
)

// ── conciliación contra la base ─────────────────────────────────────────────

const tickets = await selectAll('tickets', 'id, status, bundle_id, ticket_type_id, credential_scopes', event.id)
const checkIns = await selectAll('check_ins', 'id, ticket_id, access_window_key, gate', event.id)
const ticketById = new Map(tickets.map((ticket) => [ticket.id, ticket]))
const admittedInDb = new Set(checkIns.map((row) => row.ticket_id))

const windowKeys = new Set(checkIns.map((row) => `${row.ticket_id}|${row.access_window_key}`))
const reconciliation = {
  ticketsIssued: tickets.length,
  people: people.length,
  ticketsPaid: tickets.filter((ticket) => ticket.status === 'pagada').length,
  ticketsCancelled: tickets.filter((ticket) => ticket.status !== 'pagada').length,
  checkInRows: checkIns.length,
  admittedByDoor: expectedAdmitted.size,
  admittedResponses: counters['outcome.checked_in'] ?? 0,
  duplicateRows: checkIns.length - windowKeys.size,
  missingInDb: [...expectedAdmitted].filter((id) => !admittedInDb.has(id)).length,
  unexplainedInDb: [...admittedInDb].filter((id) => !expectedAdmitted.has(id)).length,
  checkInsOnUnpaid: checkIns.filter((row) => ticketById.get(row.ticket_id)?.status !== 'pagada').length,
  checkInsOnOtherDay: checkIns.filter((row) => ticketById.get(row.ticket_id)?.ticket_type_id === types.tomorrow).length,
  wrongWindowKey: checkIns.filter((row) => row.access_window_key !== `event_day:${arDate(0)}`).length,
}
// Un juego: a lo sumo un ingreso por la puerta general.
const generalEntriesByBundle = new Map()
for (const row of checkIns) {
  const ticket = ticketById.get(row.ticket_id)
  if (!ticket?.bundle_id || !(ticket.credential_scopes ?? [GATE_ZONE]).includes(GATE_ZONE)) continue
  generalEntriesByBundle.set(ticket.bundle_id, (generalEntriesByBundle.get(ticket.bundle_id) ?? 0) + 1)
}
reconciliation.bundlesWithTwoGeneralEntries = [...generalEntriesByBundle.values()].filter((entries) => entries > 1).length

// Las respuestas de la sincronización suman a los ingresos confirmados.
const confirmedAdmissions = reconciliation.admittedResponses + syncStats.accepted
for (const [key, expected] of Object.entries({
  duplicateRows: 0,
  missingInDb: 0,
  unexplainedInDb: 0,
  checkInsOnUnpaid: 0,
  checkInsOnOtherDay: 0,
  wrongWindowKey: 0,
  bundlesWithTwoGeneralEntries: 0,
})) {
  if (reconciliation[key] !== expected) violations.push({ label: `conciliación.${key}`, expected, got: reconciliation[key] })
}
if (confirmedAdmissions !== reconciliation.checkInRows) {
  violations.push({ label: 'conciliación.ingresos', expected: `${reconciliation.checkInRows} filas`, got: `${confirmedAdmissions} ingresos respondidos` })
}

// El tablero del operativo cuenta lo mismo que la base.
const boardResponse = await fetch(`${target.url}/api/tickets/checkin/command-center/${event.slug}`, { headers: authHeaders(adminCookie) })
const board = await boardResponse.json().catch(() => null)

const summary = {
  startedAt,
  seed: SEED,
  attendees: ATTENDEES,
  gates: GATES,
  concurrency: RATE ? null : CONCURRENCY,
  arrivalRatePerSecond: RATE,
  maxInFlight: RATE ? maxInFlight : null,
  databaseCallsPerScan,
  codeShare: CODE_SHARE,
  requests: latencies.length,
  doorWallMs: Math.round(doorWallMs),
  throughputPerSecond: Math.round((arrivals.length / doorWallMs) * 1000),
  latencyMs: percentiles(latencies),
  outcomes: Object.fromEntries(Object.entries(counters).sort()),
  offline: { queued: offlineQueue.length, ...syncStats },
  reconciliation,
  commandCenter: { status: boardResponse.status, keys: board ? Object.keys(board) : [] },
  violations: violations.slice(0, 40),
  violationCount: violations.length,
  pass: violations.length === 0,
}
console.log(JSON.stringify(summary, null, 2))

if (!KEEP) {
  for (const table of ['checkin_scan_events', 'check_ins', 'tickets', 'ticket_orders', 'ticket_types']) {
    await admin.from(table).delete().eq('event_id', event.id)
  }
  await admin.from('events').delete().eq('id', event.id)
}
await target.close()
process.exit(summary.pass ? 0 : 1)
