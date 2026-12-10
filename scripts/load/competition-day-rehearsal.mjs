#!/usr/bin/env node
/**
 * Ensayo del día de la competencia: una sola corrida que pone a prueba la
 * puerta como va a trabajar el 12 y 13 de diciembre, contra un Supabase LOCAL.
 *
 * Se niega a correr si el stack resuelto no es de esta máquina, y nunca lee el
 * `.env` del repo (apunta a la base real, compartida por DEV y producción).
 * El stack se resuelve con `npx supabase status` (el `supabase/` del repo, o
 * una copia con otro project_id vía `--workdir`), igual que el e2e.
 *
 * Fases:
 *
 *   1. Puestos (en este proceso, por las rutas reales de Express): N puestos de
 *      la puerta general, cada uno un teléfono que hace M acciones en fila
 *      (vista previa "Cotejá y confirmá" + confirmación, como la pantalla):
 *        - personas nuevas, por QR o por código dictado;
 *        - la misma entrada confirmada en dos puestos en el mismo instante;
 *        - respuesta perdida: el puesto reenvía la confirmación;
 *        - re-escaneo de alguien que ya entró (captura compartida);
 *        - ENTRENADOR presentado en la puerta general; QR inexistente;
 *      un puesto de entrada en calor con las credenciales ENTRENADOR, y K
 *      puestos que se quedan sin señal en la mitad del turno: dejan pasar con
 *      la lista del teléfono (una parte, entradas que ya entraron por otro
 *      puesto) y al volver la señal sincronizan TODOS A LA VEZ, mientras el
 *      resto sigue escaneando. Después reenvían la cola entera (respuestas
 *      perdidas). Se concilia contra la base y contra el tablero del operativo.
 *   2. Simulación completa (`door-event-simulation.mjs`, sin cambios): bajas,
 *      reemisiones, pases de dos días, otra jornada, ritmo de llegadas.
 *   3. Piso de la RPC (`door-checkin-load.mjs`, opcional con --rpc-floor):
 *      siembra `seed-door-load.sql` en el Postgres del stack (sólo si el
 *      contenedor publica el puerto del DB_URL resuelto) y mide sin Express.
 *
 * Uso:
 *   npm run ensayo:competencia -- --workdir C:/tmp/plu-ensayo --stations 8 --scans 150
 *   npm run ensayo:competencia -- --stations 12 --scans 250 --offline-stations 3 --rpc-floor
 *   (--no-simulation para saltear la fase 2; --keep para dejar los datos; --out ensayo.json)
 *
 * Sale con 0 sólo si ninguna fase encontró una diferencia: dobles ingresos,
 * ingresos sin respuesta, respuestas sin ingreso, errores del servidor, o un
 * tablero que no coincide con la base. 2 = se negó a correr.
 */
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'

// El servidor llama a process.loadEnvFile() al importar: acá no puede traer
// las credenciales de producción del `.env` del repo.
process.loadEnvFile = () => {}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RUN_STARTED_AT = new Date().toISOString()

function parseArgs(argv) {
  const parsed = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) parsed[key] = 'true'
    else {
      parsed[key] = next
      index += 1
    }
  }
  return parsed
}
const args = parseArgs(process.argv.slice(2))
const STATIONS = Math.max(2, Number(args.stations ?? 8))
const SCANS = Math.max(10, Number(args.scans ?? 150))
const OFFLINE_STATIONS = Math.min(STATIONS - 1, Math.max(0, Number(args['offline-stations'] ?? 2)))
const CONFLICT_SHARE = Number(args['conflict-share'] ?? 0.25)
// Los códigos dictados tienen límite por minuto (90, por cuenta y por IP): al
// comprimir horas de puerta en segundos, una proporción alta mide esperas de
// 429 y no la puerta. 3 % ya ejercita el camino.
const CODE_SHARE = Number(args['code-share'] ?? 0.03)
const SYNC_CONCURRENCY = Math.max(1, Number(args['sync-concurrency'] ?? 4))
const THINK_MS = Number(args['think-ms'] ?? 0)
const SEED = Number(args.seed ?? 12)
const KEEP = args.keep === 'true'
const WITH_SIMULATION = args['no-simulation'] !== 'true'
const SIM_ATTENDEES = Number(args['sim-attendees'] ?? 600)
const SIM_CONCURRENCY = Number(args['sim-concurrency'] ?? 40)
const RPC_FLOOR = args['rpc-floor'] === 'true'
const RPC_TICKETS = Number(args['rpc-tickets'] ?? 6000)
const WORKDIR = args.workdir ?? process.env.SUPABASE_WORKDIR ?? null
const OUT = args.out ?? null

// ── stack local o nada ──────────────────────────────────────────────────────

const { isLocalUrl, resolveLocalSupabase } = await import('../../e2e/local-supabase.js')
if (WORKDIR) process.env.SUPABASE_WORKDIR = WORKDIR

function refuse(message) {
  console.error(`Ensayo cancelado: ${message}`)
  process.exit(2)
}

let stack
try {
  stack = resolveLocalSupabase()
} catch (error) {
  refuse(`no hay un Supabase local corriendo${WORKDIR ? ` en ${WORKDIR}` : ''} (${error.message.split('\n')[0]}).`)
}
if (!isLocalUrl(stack.url) || !isLocalUrl(stack.databaseUrl)) {
  refuse(`el stack resuelto no es local (${stack.url}).`)
}
// Segundo freno, por si alguien copió la URL real a un config local: el host
// del `.env` del repo nunca puede ser el destino.
try {
  const envFile = readFileSync(join(ROOT, '.env'), 'utf8')
  const remote = envFile.match(/^\s*SUPABASE_URL\s*=\s*["']?([^"'\s#]+)/m)?.[1]
  if (remote && new URL(remote).host === new URL(stack.url).host) refuse('el destino coincide con el SUPABASE_URL del .env.')
} catch (error) {
  if (error?.code !== 'ENOENT') throw error
}

// Entorno de un servidor local: nada de integraciones reales aunque la terminal
// tenga secretos exportados.
const localEnv = {
  SUPABASE_URL: stack.url,
  SUPABASE_SERVICE_ROLE_KEY: stack.serviceRoleKey,
  DATABASE_URL: '',
  AUTH_SECRET: 'ensayo-competencia-solo-local',
  PAYMENTS_MOCK: 'true',
  APP_PRODUCTION: 'false',
  MERCADO_PAGO_ACCESS_TOKEN: '',
  BREVO_API_KEY: '',
  BREVO_SENDER_EMAIL: '',
  SHARED_RATE_LIMIT_ENABLED: 'false',
  SECURITY_USER_LIFECYCLE_JOB_ENABLED: 'false',
}
Object.assign(process.env, localEnv)
console.error(`Ensayo contra ${stack.url} (db ${new URL(stack.databaseUrl).port}) · ${STATIONS} puestos × ${SCANS} acciones · ${OFFLINE_STATIONS} sin señal · semilla ${SEED}`)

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
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

async function pool(items, concurrency, worker) {
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const item = items[cursor]
        cursor += 1
        await worker(item)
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
const today = AR_DAY.format(new Date())
const GATE_ZONE = 'gate_tickets'
const WARMUP_ZONE = 'athletes_coaches'

const violations = []
const observations = []
const counters = {}
const count = (key, by = 1) => {
  counters[key] = (counters[key] ?? 0) + by
}
function violate(label, expected, got, extra = {}) {
  violations.push({ label, expected, got, ...extra })
}

// ── fase 1: puestos ─────────────────────────────────────────────────────────

const prismaUsers = []
const zones = []
const target = listen(createApp({ supabaseAdmin: admin, prisma: createPrismaDouble(prismaUsers, { zones }) }))
const run = randomUUID().slice(0, 8)

const event = must(
  await admin
    .from('events')
    .insert({
      slug: `ensayo-competencia-${run}`,
      title: `Ensayo día de competencia ${run}`,
      venue: 'Local',
      location: 'Local',
      starts_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      ends_at: new Date(Date.now() + 86_400_000).toISOString(),
      published: true,
      status: 'cupos_limitados',
      rules: { ticketsEnabled: true },
    })
    .select('id, slug')
    .single(),
  'evento',
)
const dayRow = must(
  await admin.from('event_days').insert({ event_id: event.id, day_index: 0, label: 'Día 1', date: today }).select('id').single(),
  'jornada',
)

async function createType({ name, credentials }) {
  const type = must(
    await admin
      .from('ticket_types')
      .insert({ event_id: event.id, name, price: 0, qr_validity_mode: 'first_entry_day', access_usage_mode: 'once_total' })
      .select('id')
      .single(),
    name,
  )
  must(await admin.from('ticket_type_days').insert({ ticket_type_id: type.id, event_day_id: dayRow.id }).select('ticket_type_id'), `${name}: jornada`)
  if (credentials) {
    must(
      await admin
        .from('ticket_type_credentials')
        .insert(credentials.map((credential, index) => ({ ticket_type_id: type.id, label: credential.label, zone_scopes: credential.scopes, sort_order: index })))
        .select('id'),
      `${name}: credenciales`,
    )
  }
  return type.id
}
const types = {
  general: await createType({ name: 'Público 1 día' }),
  coach: await createType({
    name: 'Entrenador 1 día',
    credentials: [
      { label: 'Espectador', scopes: [GATE_ZONE] },
      { label: 'ENTRENADOR', scopes: [WARMUP_ZONE] },
    ],
  }),
}

async function account(key, { role = 'seguridad_plu_arg', zone = null } = {}) {
  const user = await buildStaffUser({
    role,
    email: `ensayo-${key}-${run}@pluarg.test`,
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
  const { cookie } = await loginStaff(target.url, { email: user.email, eventSlug: role === 'seguridad_plu_arg' ? event.slug : undefined })
  return { key, cookie, userId: user.id }
}

const adminAccount = await account('admin', { role: 'admin_plu_arg' })
const stations = []
for (let index = 0; index < STATIONS; index += 1) stations.push(await account(`puerta-${index + 1}`, { zone: GATE_ZONE }))
const warmupStation = await account('calor', { zone: WARMUP_ZONE })
const offlineStations = new Set(stations.slice(-OFFLINE_STATIONS))

// Emisión por la ruta de cortesías, de a 200: cubre cada acción con margen.
const generalCount = Math.ceil(STATIONS * SCANS * 0.9) + 50
const coachCount = Math.max(10, Math.round(generalCount * 0.08))
let dni = 60_000_000 + Math.floor(random() * 1_000_000)
async function issue(typeId, total) {
  for (let offset = 0; offset < total; offset += 200) {
    const guests = Array.from({ length: Math.min(200, total - offset) }, () => {
      dni += 1
      return { fullName: `Asistente ${dni}`, dni: String(dni), email: '' }
    })
    const response = await fetch(`${target.url}/api/tickets/guests/${event.slug}`, {
      method: 'POST',
      headers: authHeaders(adminAccount.cookie),
      body: JSON.stringify({ ticketTypeId: typeId, sendEmail: false, guests }),
    })
    if (response.status !== 201) throw new Error(`emisión: ${response.status} ${await response.text()}`)
  }
}
const issueStarted = performance.now()
await issue(types.general, generalCount)
await issue(types.coach, coachCount)
const issueMs = performance.now() - issueStarted

const issued = await selectAll('tickets', 'id, qr_token, gate_code, attendee_dni, credential_scopes, ticket_type_id', event.id)
const byDni = new Map()
for (const ticket of issued) {
  if (!byDni.has(ticket.attendee_dni)) byDni.set(ticket.attendee_dni, [])
  byDni.get(ticket.attendee_dni).push(ticket)
}
const people = [...byDni.values()].map((own) => {
  const spectator = own.find((ticket) => (ticket.credential_scopes ?? [GATE_ZONE]).includes(GATE_ZONE))
  const trainer = own.find((ticket) => !(ticket.credential_scopes ?? [GATE_ZONE]).includes(GATE_ZONE)) ?? null
  return { spectator, trainer, coach: Boolean(trainer) }
})
if (people.some((person) => !person.spectator)) throw new Error('alguna persona quedó sin credencial de puerta general')

// Estado compartido de la puerta.
const freshGeneral = shuffle(people.filter((person) => !person.coach))
const freshCoach = shuffle(people.filter((person) => person.coach))
function claimFresh({ allowCoach = true } = {}) {
  if (allowCoach && freshCoach.length && chance(freshCoach.length / (freshCoach.length + freshGeneral.length))) {
    return freshCoach.pop()
  }
  return freshGeneral.pop() ?? (allowCoach ? freshCoach.pop() : undefined)
}
const admittedOnline = [] // personas con el Espectador confirmado por un puesto con señal
const warmupQueue = [] // entrenadores cuyo Espectador ya entró
const expectedAdmitted = new Set()
const latency = { preview: [], commit: [], sync: [], admission: [] }
let throttleWaits = 0

async function post(cookie, path, body) {
  for (let attempt = 0; ; attempt += 1) {
    const started = performance.now()
    let status
    let parsed = null
    let resetSeconds = null
    try {
      const response = await fetch(`${target.url}${path}`, { method: 'POST', headers: authHeaders(cookie), body: JSON.stringify(body) })
      status = response.status
      parsed = await response.json().catch(() => null)
      resetSeconds = Number(response.headers.get('ratelimit-reset')) || null
    } catch (error) {
      count('errors.network')
      return { status: 0, body: { error: error.message }, ms: performance.now() - started }
    }
    const ms = performance.now() - started
    // Un 429 es lo que hace el puesto real: espera lo que indica el límite.
    if (status === 429 && attempt < 4) {
      count('throttled429')
      throttleWaits += 1
      await sleep(Math.min(65, (resetSeconds ?? 20) + 1) * 1000)
      continue
    }
    if (status >= 500 || status === 429) count(`errors.http_${status}`)
    return { status, body: parsed, ms }
  }
}
const scanRequest = (station, code, mode) =>
  post(station.cookie, '/api/tickets/checkin/station', { eventSlug: event.slug, code, ...(mode ? { mode } : {}) })
const outcomeOf = (result) => (result.status === 200 ? result.body?.outcome : `http_${result.status}`)

function expectOutcome(label, result, expected) {
  const outcome = outcomeOf(result)
  count(`outcome.${outcome}`)
  if (![].concat(expected).includes(outcome)) {
    violate(label, expected, outcome, { message: result.body?.message ?? result.body?.error ?? null })
  }
  return outcome
}
const presented = (ticket) => (chance(CODE_SHARE) ? ticket.gate_code : ticket.qr_token)

async function preview(station, code, label, expected = 'identified') {
  const result = await scanRequest(station, code, 'preview')
  latency.preview.push(result.ms)
  return { outcome: expectOutcome(`${label} (vista previa)`, result, expected), ms: result.ms }
}
async function commit(station, code, label, expected = 'checked_in') {
  const result = await scanRequest(station, code)
  latency.commit.push(result.ms)
  return { outcome: expectOutcome(label, result, expected), ms: result.ms, body: result.body }
}
function admitted(person, station, ticket = person.spectator) {
  expectedAdmitted.add(ticket.id)
  if (ticket === person.spectator) {
    // Quién lo dejó pasar: si después el MISMO puesto lo reescanea sin señal,
    // el servidor contesta PLU06 con `byCurrentAccount: true`, y eso es correcto.
    person.admittedBy = station
    admittedOnline.push(person)
    if (person.coach) warmupQueue.push(person)
  }
}

/** Una persona nueva: "Cotejá y confirmá" y "Confirmar ingreso". */
async function admitFresh(station, person) {
  const code = presented(person.spectator)
  const first = await preview(station, code, 'persona nueva')
  if (first.outcome !== 'identified') return
  const second = await commit(station, code, 'persona nueva')
  latency.admission.push(first.ms + second.ms)
  if (second.outcome === 'checked_in') admitted(person, station)
}

/** Dos teléfonos con la ficha abierta para la misma entrada confirman a la vez. */
async function racePair(station, other, person) {
  const codes = [person.spectator.qr_token, chance(0.5) ? person.spectator.gate_code : person.spectator.qr_token]
  await Promise.all([preview(station, codes[0], 'carrera'), preview(other, codes[1], 'carrera')])
  const results = await Promise.all([
    commit(station, codes[0], 'carrera entre puestos', ['checked_in', 'already_used']),
    commit(other, codes[1], 'carrera entre puestos', ['checked_in', 'already_used']),
  ])
  const wins = results.filter((result) => result.outcome === 'checked_in').length
  count('races')
  if (wins !== 1) violate('carrera entre puestos', '1 ingreso', `${wins} ingresos`)
  if (wins >= 1) admitted(person, results[0].outcome === 'checked_in' ? station : other)
}

/** La respuesta se perdió: el mismo puesto reenvía y tiene que reconocerse. */
async function lostResponse(station, person) {
  const code = presented(person.spectator)
  await preview(station, code, 'respuesta perdida')
  const first = await commit(station, code, 'respuesta perdida')
  if (first.outcome !== 'checked_in') return
  admitted(person, station)
  const again = await commit(station, code, 'reenvío tras respuesta perdida', 'already_used')
  count('lostResponses')
  if (again.outcome === 'already_used' && again.body?.previous?.byCurrentAccount !== true) {
    violate('reenvío tras respuesta perdida', 'previous.byCurrentAccount = true', again.body?.previous?.byCurrentAccount ?? null)
  }
}

// Corte de señal: los K puestos pierden la señal en la mitad del turno y la
// recuperan todos juntos (el wifi del estadio vuelve para todos a la vez).
const offlineFrom = Math.floor(SCANS * 0.35)
const offlineTo = Math.floor(SCANS * 0.65)
const queues = new Map([...offlineStations].map((station) => [station, []]))
let reachedReconnect = 0
let reconnect
const reconnected = new Promise((done) => {
  reconnect = done
})
if (!offlineStations.size) reconnect()
const syncStats = { queued: 0, accepted: 0, conflicts: 0, replayedOwn: 0, replayedForeign: 0, unexpected: 0 }
let syncBurstMs = null

async function syncQueue(station, { replay = false } = {}) {
  const queue = queues.get(station)
  await pool(queue, SYNC_CONCURRENCY, async (entry) => {
    const result = await post(station.cookie, '/api/tickets/checkin/station/sync', {
      eventSlug: event.slug,
      kind: 'ticket',
      qrToken: entry.ticket.qr_token,
      deviceId: `ensayo-${station.key}`,
      clientId: entry.clientId,
      offlineScannedAt: entry.offlineScannedAt,
    })
    latency.sync.push(result.ms)
    const conflict = result.status === 409 && result.body?.code === 'PLU06'
    const own = result.body?.checkIn?.byCurrentAccount
    if (!replay) {
      if (!entry.expectConflict && result.status === 200) {
        syncStats.accepted += 1
        entry.accepted = true
        expectedAdmitted.add(entry.ticket.id)
        return
      }
      if (entry.expectConflict && conflict && own === Boolean(entry.expectOwn)) {
        syncStats.conflicts += 1
        return
      }
    } else if (conflict && own === Boolean(entry.accepted || entry.expectOwn)) {
      syncStats[entry.accepted || entry.expectOwn ? 'replayedOwn' : 'replayedForeign'] += 1
      return
    }
    syncStats.unexpected += 1
    violate(replay ? 'reenvío de la cola' : 'sincronización', entry.expectConflict || replay ? '409 PLU06' : 200, result.status, {
      code: result.body?.code ?? null,
      own: own ?? null,
    })
  })
}

async function stationShift(station, index) {
  const offline = offlineStations.has(station)
  const others = stations.filter((other) => other !== station && !offlineStations.has(other))
  let arrived = false
  // Cada puesto sin señal llega una sola vez a la reconexión, aunque se quede
  // sin personas antes: si no, los demás esperarían para siempre.
  const arrive = () => {
    if (!offline || arrived) return
    arrived = true
    reachedReconnect += 1
    if (reachedReconnect === offlineStations.size) reconnect()
  }
  try {
    await shift()
  } finally {
    arrive()
  }

  async function shift() {
    for (let action = 0; action < SCANS; action += 1) {
      if (THINK_MS) await sleep(random() * THINK_MS)
      if (offline && action === offlineTo) {
        arrive()
        await reconnected
        await syncBurst
      }
      if (offline && action >= offlineFrom && action < offlineTo) {
        // Sin señal: decide la lista del teléfono, el servidor no ve nada.
        const conflict = admittedOnline.length > 0 && chance(CONFLICT_SHARE)
        const person = conflict ? pick(admittedOnline) : claimFresh({ allowCoach: false })
        if (!person) break
        queues.get(station).push({
          ticket: person.spectator,
          clientId: randomUUID(),
          offlineScannedAt: new Date().toISOString(),
          expectConflict: conflict,
          expectOwn: conflict && person.admittedBy === station,
        })
        syncStats.queued += 1
        continue
      }
      const roll = random()
      if (roll < 0.06 && admittedOnline.length) {
        const person = pick(admittedOnline)
        await preview(station, person.spectator.qr_token, 're-escaneo de alguien que ya entró', 'already_used')
      } else if (roll < 0.12 && others.length) {
        const person = claimFresh()
        if (!person) break
        await racePair(station, pick(others), person)
      } else if (roll < 0.16) {
        const person = claimFresh()
        if (!person) break
        await lostResponse(station, person)
      } else if (roll < 0.18) {
        await preview(station, randomUUID(), 'QR inexistente', 'not_found')
      } else if (roll < 0.21 && freshCoach.length) {
        const person = pick(freshCoach)
        await preview(station, person.trainer.qr_token, 'ENTRENADOR en la puerta general', 'wrong_zone')
      } else {
        const person = claimFresh()
        if (!person) break
        await admitFresh(station, person)
      }
      if (index === 0 && action % 25 === 0) process.stderr.write('.')
    }
  }
}

let stationsDone = false
async function warmupShift() {
  // Sólo entrenadores cuyo Espectador ya entró: si la persona pasara primero
  // por el calor, el Espectador "ya ingresó" (regla de un juego por persona).
  while (!stationsDone || warmupQueue.length) {
    const person = warmupQueue.shift()
    if (!person) {
      await sleep(20)
      continue
    }
    await preview(warmupStation, person.trainer.qr_token, 'ENTRENADOR en el calor')
    const result = await commit(warmupStation, person.trainer.qr_token, 'ENTRENADOR en el calor')
    if (result.outcome === 'checked_in') expectedAdmitted.add(person.trainer.id)
    if (chance(0.15)) await preview(warmupStation, person.trainer.qr_token, 'ENTRENADOR repetido en el calor', 'already_used')
    if (chance(0.05)) await preview(warmupStation, person.spectator.qr_token, 'Espectador en el calor', 'wrong_zone')
  }
}

// La ráfaga: todos los puestos sin señal sincronizan a la vez, con el resto escaneando.
const syncBurst = reconnected.then(async () => {
  const started = performance.now()
  await Promise.all([...offlineStations].map((station) => syncQueue(station)))
  syncBurstMs = Math.round(performance.now() - started)
})

const doorStarted = performance.now()
const warmup = warmupShift()
await Promise.all(stations.map((station, index) => stationShift(station, index)))
stationsDone = true
reconnect()
await syncBurst
await warmup
const doorWallMs = performance.now() - doorStarted
process.stderr.write('\n')

// Reenvío de la cola entera (el puesto no supo si llegaron las respuestas).
const rowsBeforeReplay = (await selectAll('check_ins', 'id', event.id)).length
await Promise.all([...offlineStations].map((station) => syncQueue(station, { replay: true })))
const rowsAfterReplay = (await selectAll('check_ins', 'id', event.id)).length
if (rowsAfterReplay !== rowsBeforeReplay) violate('reenvío de la cola', 'sin filas nuevas', `${rowsAfterReplay - rowsBeforeReplay} filas nuevas`)

// ── conciliación ────────────────────────────────────────────────────────────

const tickets = await selectAll('tickets', 'id, bundle_id, credential_scopes', event.id)
const checkIns = await selectAll('check_ins', 'id, ticket_id, access_window_key', event.id)
const ticketById = new Map(tickets.map((ticket) => [ticket.id, ticket]))
const admittedInDb = new Set(checkIns.map((row) => row.ticket_id))
const windowKeys = new Set(checkIns.map((row) => `${row.ticket_id}|${row.access_window_key}`))
const generalByBundle = new Map()
for (const row of checkIns) {
  const ticket = ticketById.get(row.ticket_id)
  if (!ticket?.bundle_id || !(ticket.credential_scopes ?? [GATE_ZONE]).includes(GATE_ZONE)) continue
  generalByBundle.set(ticket.bundle_id, (generalByBundle.get(ticket.bundle_id) ?? 0) + 1)
}
const personsInside = new Set(checkIns.map((row) => ticketById.get(row.ticket_id)?.bundle_id ?? row.ticket_id))
const confirmedAdmissions = (counters['outcome.checked_in'] ?? 0) + syncStats.accepted
const reconciliation = {
  checkInRows: checkIns.length,
  personsInside: personsInside.size,
  confirmedAdmissions,
  doubleEntries: checkIns.length - windowKeys.size,
  bundlesWithTwoGeneralEntries: [...generalByBundle.values()].filter((entries) => entries > 1).length,
  missingInDb: [...expectedAdmitted].filter((id) => !admittedInDb.has(id)).length,
  unexplainedInDb: [...admittedInDb].filter((id) => !expectedAdmitted.has(id)).length,
}
for (const key of ['doubleEntries', 'bundlesWithTwoGeneralEntries', 'missingInDb', 'unexplainedInDb']) {
  if (reconciliation[key] !== 0) violate(`conciliación.${key}`, 0, reconciliation[key])
}
if (confirmedAdmissions !== checkIns.length) {
  violate('conciliación.ingresos', `${checkIns.length} filas`, `${confirmedAdmissions} ingresos respondidos`)
}

// El tablero del operativo contra la base.
const boardResponse = await fetch(`${target.url}/api/tickets/checkin/command-center/${event.slug}`, { headers: authHeaders(adminAccount.cookie) })
const board = await boardResponse.json().catch(() => null)
const commandCenter = { status: boardResponse.status }
if (boardResponse.status === 200 && board) {
  Object.assign(commandCenter, {
    spectatorsInTotal: board.people?.spectatorsInTotal,
    attempts: board.attempts,
  })
  if (board.people?.spectatorsInTotal !== personsInside.size) {
    violate('tablero.personas', personsInside.size, board.people?.spectatorsInTotal)
  }
  if (board.attempts?.admitted !== checkIns.length) violate('tablero.ingresos', checkIns.length, board.attempts?.admitted)
  if (board.attempts?.offline !== syncStats.accepted) violate('tablero.sinSeñal', syncStats.accepted, board.attempts?.offline)
  // Un conflicto que no llega al tablero es grave (nadie lo revisa); de más,
  // sólo se anota: el reenvío de un ingreso propio también deja un rechazo.
  if ((board.attempts?.rejectedOffline ?? 0) < syncStats.conflicts) {
    violate('tablero.conflictos', `>= ${syncStats.conflicts}`, board.attempts?.rejectedOffline)
  } else if (board.attempts.rejectedOffline !== syncStats.conflicts) {
    observations.push(
      `El tablero cuenta ${board.attempts.rejectedOffline} rechazos sin señal para ${syncStats.conflicts} conflictos reales: ` +
        `los ${board.attempts.rejectedOffline - syncStats.conflicts} de más son reenvíos de la cola (respuesta perdida) que el servidor registra como "ya usada".`,
    )
  }
} else {
  violate('tablero', 200, boardResponse.status)
}

const errorCount = Object.entries(counters)
  .filter(([key]) => key.startsWith('errors.'))
  .reduce((total, [, value]) => total + value, 0)
if (errorCount) violate('errores del servidor o de red', 0, errorCount)

const requests = latency.preview.length + latency.commit.length + latency.sync.length
const stationsPhase = {
  stations: STATIONS,
  scansPerStation: SCANS,
  offlineStations: OFFLINE_STATIONS,
  seed: SEED,
  ticketsIssued: issued.length,
  issueMs: Math.round(issueMs),
  doorWallMs: Math.round(doorWallMs),
  requests,
  requestsPerSecond: Math.round((requests / doorWallMs) * 1000),
  admissionsPerSecond: Math.round((confirmedAdmissions / doorWallMs) * 10_000) / 10,
  latencyMs: {
    preview: percentiles(latency.preview),
    commit: percentiles(latency.commit),
    admission: percentiles(latency.admission),
    sync: percentiles(latency.sync),
  },
  syncBurstMs,
  throttleWaits,
  outcomes: Object.fromEntries(Object.entries(counters).sort()),
  offline: syncStats,
  reconciliation,
  commandCenter,
  errors: errorCount,
  violations: violations.slice(0, 40),
  violationCount: violations.length,
  observations,
  pass: violations.length === 0,
}

if (!KEEP) {
  for (const table of ['checkin_scan_events', 'check_ins', 'tickets', 'ticket_orders', 'ticket_types', 'event_days']) {
    await admin.from(table).delete().eq('event_id', event.id)
  }
  await admin.from('events').delete().eq('id', event.id)
}
await target.close()

// ── fases 2 y 3: scripts existentes como procesos aparte ───────────────────

function lastJson(text) {
  const start = text.startsWith('{') ? 0 : text.lastIndexOf('\n{\n') + 1
  try {
    return JSON.parse(text.slice(start))
  } catch {
    return null
  }
}
function runScript(script, scriptArgs, env) {
  return new Promise((done) => {
    const started = performance.now()
    const child = spawn(process.execPath, [join(ROOT, script), ...scriptArgs], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let stdout = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.on('exit', (code) => done({ code, wallMs: Math.round(performance.now() - started), report: lastJson(stdout.trim()) }))
  })
}

let simulation = null
if (WITH_SIMULATION) {
  console.error('Fase 2: door-event-simulation.mjs')
  const result = await runScript(
    'scripts/load/door-event-simulation.mjs',
    ['--attendees', String(SIM_ATTENDEES), '--gates', String(STATIONS), '--concurrency', String(SIM_CONCURRENCY), '--seed', String(SEED), '--code-share', String(CODE_SHARE)],
    localEnv,
  )
  const report = result.report
  simulation = {
    exitCode: result.code,
    wallMs: result.wallMs,
    pass: result.code === 0 && report?.pass === true,
    ...(report
      ? {
          attendees: report.attendees,
          throughputPerSecond: report.throughputPerSecond,
          latencyMs: report.latencyMs,
          offline: report.offline,
          duplicateRows: report.reconciliation?.duplicateRows,
          missingInDb: report.reconciliation?.missingInDb,
          unexplainedInDb: report.reconciliation?.unexplainedInDb,
          violationCount: report.violationCount,
          violations: report.violations,
        }
      : { error: 'la simulación no devolvió su resumen' }),
  }
}

/** Contenedor de Postgres de ESTE stack: el que publica el puerto del DB_URL. */
function databaseContainer() {
  const port = new URL(stack.databaseUrl).port
  const names = execFileSync('docker', ['ps', '--filter', `publish=${port}`, '--format', '{{.Names}}'], { encoding: 'utf8' })
    .split('\n')
    .map((name) => name.trim())
    .filter(Boolean)
  const name = names.find((candidate) => candidate.startsWith('supabase_db_'))
  if (!name || names.length !== 1) throw new Error(`no se identificó un único contenedor supabase_db_* en el puerto ${port}`)
  return name
}

let rpcFloor = null
if (RPC_FLOOR) {
  console.error('Fase 3: seed-door-load.sql + door-checkin-load.mjs')
  const container = databaseContainer()
  const slug = `ensayo-rpc-${run}`
  const seedPath = join(ROOT, 'scripts', 'load', 'seed-door-load.sql')
  if (!existsSync(seedPath)) throw new Error('falta scripts/load/seed-door-load.sql')
  const dockerEnv = { ...process.env, MSYS_NO_PATHCONV: '1' }
  execFileSync('docker', ['cp', seedPath, `${container}:/tmp/ensayo-seed-door-load.sql`], { env: dockerEnv })
  execFileSync(
    'docker',
    ['exec', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', `n=${RPC_TICKETS}`, '-v', `slug=${slug}`, '-f', '/tmp/ensayo-seed-door-load.sql'],
    { env: dockerEnv, stdio: ['ignore', 'ignore', 'inherit'] },
  )
  // 200 pedidos a la vez con la misma entrada: más de 16 veces los puestos
  // reales. Con 1.000 sockets simultáneos lo que se medía era el reenvío de
  // puertos de Docker Desktop en Windows (UND_ERR_SOCKET), no la base.
  const same = Math.min(200, Math.floor(RPC_TICKETS / 6))
  const retry = Math.min(300, Math.floor(RPC_TICKETS / 10))
  const distinct = RPC_TICKETS - same - retry - 10
  const result = await runScript(
    'scripts/load/door-checkin-load.mjs',
    ['--slug', slug, '--same', String(same), '--distinct', String(distinct), '--concurrency', '50', '--retry', String(retry)],
    { LOAD_SUPABASE_URL: stack.url, LOAD_SERVICE_KEY: stack.serviceRoleKey },
  )
  rpcFloor = {
    exitCode: result.code,
    pass: result.code === 0 && result.report?.pass === true,
    same: result.report?.same,
    distinct: result.report?.distinct,
    retry: result.report?.retry,
    dashboardDuringLoad: result.report?.dashboardDuringLoad,
  }
  if (!KEEP) {
    execFileSync(
      'docker',
      ['exec', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c',
        `delete from public.checkin_scan_events where event_id in (select id from public.events where slug = '${slug}');
         delete from public.check_ins where event_id in (select id from public.events where slug = '${slug}');
         delete from public.tickets where event_id in (select id from public.events where slug = '${slug}');
         delete from public.ticket_orders where event_id in (select id from public.events where slug = '${slug}');
         delete from public.ticket_types where event_id in (select id from public.events where slug = '${slug}');
         delete from public.events where slug = '${slug}';`],
      { env: dockerEnv, stdio: ['ignore', 'ignore', 'inherit'] },
    )
  }
}

const summary = {
  startedAt: RUN_STARTED_AT,
  target: stack.url,
  stations: stationsPhase,
  simulation,
  rpcFloor,
  pass: stationsPhase.pass && (simulation?.pass ?? true) && (rpcFloor?.pass ?? true),
}
console.log(JSON.stringify(summary, null, 2))
if (OUT) writeFileSync(OUT, JSON.stringify(summary, null, 2))

const line = (label, value) => console.error(`  ${label.padEnd(34)} ${value}`)
console.error('\nEnsayo del día de la competencia')
line('puestos × acciones', `${STATIONS} × ${SCANS} (${OFFLINE_STATIONS} sin señal)`)
line('pedidos / s', stationsPhase.requestsPerSecond)
line('ingresos / s', stationsPhase.admissionsPerSecond)
line('confirmación p50 / p95 / p99 (ms)', `${stationsPhase.latencyMs.commit.p50} / ${stationsPhase.latencyMs.commit.p95} / ${stationsPhase.latencyMs.commit.p99}`)
line('persona (vista+confirma) p95 (ms)', stationsPhase.latencyMs.admission.p95)
line('sync p50 / p95 / p99 (ms)', `${stationsPhase.latencyMs.sync.p50 ?? '-'} / ${stationsPhase.latencyMs.sync.p95 ?? '-'} / ${stationsPhase.latencyMs.sync.p99 ?? '-'}`)
line('ingresos (filas en la base)', reconciliation.checkInRows)
line('dobles ingresos', reconciliation.doubleEntries)
line('sin señal: aceptados / conflictos', `${syncStats.accepted} / ${syncStats.conflicts}`)
line('errores', errorCount)
line('fase puestos', stationsPhase.pass ? 'OK' : `FALLA (${violations.length})`)
if (simulation) line('fase simulación', simulation.pass ? 'OK' : `FALLA (${simulation.violationCount ?? simulation.exitCode})`)
if (rpcFloor) line('fase RPC', rpcFloor.pass ? 'OK' : 'FALLA')
for (const note of observations) console.error(`  · ${note}`)
process.exit(summary.pass ? 0 : 1)
