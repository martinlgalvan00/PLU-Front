#!/usr/bin/env node
/**
 * Motor de acreditación (fase 03): concurrencia, carga y caos contra un
 * Supabase LOCAL. Nunca contra la base hosteada (se niega si el host no es
 * local). Usa el mismo módulo que Express (server/modules/checkin/
 * accreditationEngine.js) y cuenta filas en la base al final de cada fase.
 *
 * Fases (--phases same,instances,distinct,rps,interleave,realtime,restart):
 *   same        N acreditaciones simultáneas de UNA entrada, claves distintas
 *   instances   K procesos Node (instancias del backend) sobre las mismas
 *               entradas; la misma clave viaja por todas las instancias
 *   distinct    10k entradas distintas con C en vuelo
 *   rps         carga a tasa fija (10/25/50/100/250 rps): p50/p95/p99,
 *               throughput, errores, esperas de lock, deadlocks, CPU/memoria
 *   interleave  una reemisión con el lock tomado mientras llega el ingreso
 *               con el token viejo (motor vs. RPC previa)
 *   realtime    el aviso realtime sólo existe para ingresos commiteados
 *   restart     reinicio de Postgres (o terminate de backends) en plena carga:
 *               todo ACCEPTED confirmado está persistido y los reintentos
 *               con la misma clave convergen sin duplicar
 *
 * Uso (base sembrada con seed-door-load.sql, n >= 25000):
 *   LOAD_SERVICE_KEY=... node scripts/load/accreditation-chaos.mjs \
 *     --slug load-door --container supabase_db_plu-accred --phases same,rps
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { createClient } from '@supabase/supabase-js'
import {
  ACCREDITATION_OUTCOMES as O,
  BUSINESS_OUTCOMES,
  accredit,
} from '../../server/modules/checkin/accreditationEngine.js'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, token, index, all) => {
    if (token.startsWith('--')) pairs.push([token.slice(2), all[index + 1]])
    return pairs
  }, []),
)
const BASE = process.env.LOAD_SUPABASE_URL ?? 'http://127.0.0.1:57201'
const KEY = process.env.LOAD_SERVICE_KEY
const SLUG = args.slug ?? 'load-door'
const CONTAINER = args.container ?? 'supabase_db_plu-accred'
const PHASES = new Set((args.phases ?? 'same,instances,distinct,rps,interleave,realtime,restart').split(','))
const SAME = Number(args.same ?? 1000)
const INSTANCES = Number(args.instances ?? 4)
const INSTANCE_TICKETS = Number(args['instance-tickets'] ?? 400)
const DISTINCT = Number(args.distinct ?? 10_000)
const CONCURRENCY = Number(args.concurrency ?? 50)
const RATES = (args.rates ?? '10,25,50,100,250').split(',').map(Number)
const RATE_SECONDS = Number(args['rate-seconds'] ?? 20)
const RESTART_TICKETS = Number(args['restart-tickets'] ?? 2000)
const CHAOS = args.chaos ?? 'restart'

const host = new URL(BASE).hostname
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`Se niega a correr contra ${host}: esta prueba es solo para una base local.`)
  process.exit(2)
}
if (!KEY) {
  console.error('Falta LOAD_SERVICE_KEY (service role del Supabase local).')
  process.exit(2)
}

const supabase = createClient(BASE, KEY, { auth: { persistSession: false, autoRefreshToken: false } })

// ---------------------------------------------------------------------------
// utilidades
// ---------------------------------------------------------------------------
function psql(sql) {
  // El SQL va por stdin: una lista de 10k ids no entra en la línea de comandos.
  const result = spawnSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], {
    input: sql,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error(`psql (${result.status ?? result.error?.code}): ${result.stderr}`)
  return result.stdout.trim()
}

function percentile(sorted, p) {
  if (!sorted.length) return null
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return Math.round(sorted[Math.max(0, index)] * 10) / 10
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  return {
    n: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: sorted.length ? Math.round(sorted[sorted.length - 1] * 10) / 10 : null,
  }
}

function tally(verdicts) {
  return verdicts.reduce((acc, v) => ({ ...acc, [v.outcome]: (acc[v.outcome] ?? 0) + 1 }), {})
}

async function pool(items, size, worker) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const index = next++
        results[index] = await worker(items[index], index)
      }
    }),
  )
  return results
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function timed(input) {
  const started = performance.now()
  const verdict = await accredit(supabase, input)
  return { ...verdict, ms: performance.now() - started }
}

function input(eventId, ticket, overrides = {}) {
  return {
    eventId,
    actorId: 'load-actor',
    deviceId: 'load-device',
    idempotencyKey: `load-${randomUUID()}`,
    kind: 'ticket',
    qrToken: ticket.qr_token,
    gate: 'Puerta Carga',
    actorLabel: 'carga',
    ...overrides,
  }
}

let ticketCursor = 0
let ticketPool = []
function takeTickets(count) {
  if (ticketCursor + count > ticketPool.length) {
    throw new Error(`Faltan entradas sin usar: quedan ${ticketPool.length - ticketCursor}, se piden ${count}`)
  }
  const slice = ticketPool.slice(ticketCursor, ticketCursor + count)
  ticketCursor += count
  return slice
}

function countCheckIns(ticketIds) {
  if (!ticketIds.length) return 0
  return Number(psql(`select count(*) from public.check_ins where ticket_id in (${ticketIds.map((id) => `'${id}'`).join(',')})`))
}

function maxCheckInsPerTicket(ticketIds) {
  if (!ticketIds.length) return 0
  return Number(psql(`select coalesce(max(c), 0) from (select count(*) c from public.check_ins where ticket_id in (${ticketIds.map((id) => `'${id}'`).join(',')}) group by ticket_id) s`))
}

function dbCounters() {
  const [deadlocks, commits, rollbacks] = psql(
    "select deadlocks, xact_commit, xact_rollback from pg_stat_database where datname = 'postgres'",
  ).split('|').map(Number)
  return { deadlocks, commits, rollbacks }
}

function lockWaiters() {
  return Number(psql("select count(*) from pg_stat_activity where wait_event_type = 'Lock'"))
}

function containerResources() {
  const result = spawnSync('docker', ['stats', '--no-stream', '--format', '{{.CPUPerc}}|{{.MemUsage}}', CONTAINER], { encoding: 'utf8' })
  const [cpu, mem] = result.stdout.trim().split('|')
  return { cpu, mem }
}

// ---------------------------------------------------------------------------
// modo trabajador (una "instancia del backend")
// ---------------------------------------------------------------------------
if (args.role === 'worker') {
  let raw = ''
  for await (const chunk of process.stdin) raw += chunk
  const payload = JSON.parse(raw)
  // Cada instancia tiene su propio pool acotado, como un backend real; lo que
  // no recibe veredicto reintenta con SU clave (backoff con jitter).
  const jobs = payload.tickets.flatMap((ticket, index) => [
    // Misma clave en todas las instancias (el reintento que cae en otra).
    input(payload.eventId, ticket, { idempotencyKey: `shared-${payload.run}-${index}`, deviceId: 'shared-device' }),
    // Clave propia de esta instancia (otro puesto con el mismo QR).
    input(payload.eventId, ticket, { deviceId: `instance-${payload.instance}` }),
  ])
  const verdicts = await pool(jobs, 25, (job) => timed(job))
  for (let round = 0; round < 12; round += 1) {
    const pending = verdicts.map((v, i) => (BUSINESS_OUTCOMES.has(v.outcome) ? null : i)).filter((i) => i != null)
    if (!pending.length) break
    await sleep(Math.min(4000, 100 * 2 ** round) * (0.5 + Math.random() / 2))
    const retried = await pool(pending, 25, (i) => timed(jobs[i]))
    pending.forEach((i, j) => { verdicts[i] = retried[j] })
  }
  process.stdout.write(JSON.stringify(verdicts.map((v, i) => ({
    ticketIndex: Math.floor(i / 2),
    shared: i % 2 === 0,
    outcome: v.outcome,
    operationId: v.operationId ?? null,
    checkInId: v.checkIn?.id ?? null,
    replayed: Boolean(v.replayed),
    ms: v.ms,
  }))))
  process.exit(0)
}

// ---------------------------------------------------------------------------
// preparación
// ---------------------------------------------------------------------------
const eventId = psql(`select id from public.events where slug = '${SLUG.replace(/'/g, "''")}'`)
if (!eventId) throw new Error(`No existe el evento ${SLUG}: correr seed-door-load.sql`)
ticketPool = psql(
  `select t.id || ',' || t.qr_token from public.tickets t where t.event_id = '${eventId}' and t.status = 'pagada'
     and not exists (select 1 from public.check_ins c where c.ticket_id = t.id) order by t.ticket_code`,
).split('\n').filter(Boolean).map((line) => {
  const [id, qr_token] = line.split(',')
  return { id, qr_token }
})

const report = {
  base: BASE,
  slug: SLUG,
  startedAt: new Date().toISOString(),
  node: process.version,
  postgres: psql('show server_version'),
  freshTickets: ticketPool.length,
  phases: {},
}
const record = (name, value) => {
  report.phases[name] = value
  console.log(name, JSON.stringify(value))
}

// ---------------------------------------------------------------------------
// same: N simultáneos, una entrada
// ---------------------------------------------------------------------------
if (PHASES.has('same')) {
  const [ticket] = takeTickets(1)
  const before = dbCounters()
  const started = performance.now()
  const sameInputs = Array.from({ length: SAME }, (_, i) => input(eventId, ticket, { deviceId: `same-${i}` }))
  const verdicts = await Promise.all(sameInputs.map((item) => timed(item)))
  const firstOutcomes = tally(verdicts)
  // Los que no recibieron veredicto reintentan con SU clave hasta tenerlo.
  const final = [...verdicts]
  let retryAttempts = 0
  for (let round = 0; round < 12; round += 1) {
    const pending = final.map((v, i) => (BUSINESS_OUTCOMES.has(v.outcome) ? null : i)).filter((i) => i != null)
    if (!pending.length) break
    await sleep(Math.min(4000, 100 * 2 ** round) * (0.5 + Math.random() / 2))
    const retried = await pool(pending, 50, (i) => timed(sameInputs[i]))
    retryAttempts += pending.length
    pending.forEach((i, j) => { final[i] = retried[j] })
  }
  const rows = countCheckIns([ticket.id])
  const ops = Number(psql(`select count(*) from public.checkin_operations where ticket_id = '${ticket.id}'`))
  const outcomes = tally(final)
  record('same', {
    attempts: SAME,
    firstPass: firstOutcomes,
    retryAttempts,
    final: outcomes,
    freshAccepted: final.filter((v) => v.outcome === O.ACCEPTED && !v.replayed).length,
    checkInRows: rows,
    operationRows: ops,
    wallMs: Math.round(performance.now() - started),
    firstPassLatency: stats(verdicts.map((v) => v.ms)),
    deadlocks: dbCounters().deadlocks - before.deadlocks,
    pass: rows === 1 && ops === SAME && outcomes[O.ACCEPTED] === 1
      && outcomes[O.ALREADY_CHECKED_IN] === SAME - 1,
  })
}

// ---------------------------------------------------------------------------
// instances: K procesos sobre las mismas entradas
// ---------------------------------------------------------------------------
if (PHASES.has('instances')) {
  const tickets = takeTickets(INSTANCE_TICKETS)
  const run = randomUUID().slice(0, 8)
  const self = fileURLToPath(import.meta.url)
  const started = performance.now()
  const outputs = await Promise.all(
    Array.from({ length: INSTANCES }, (_, instance) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [self, '--role', 'worker'], {
        env: process.env,
        stdio: ['pipe', 'pipe', 'inherit'],
      })
      child.stdin.end(JSON.stringify({ eventId, tickets, run, instance }))
      let out = ''
      child.stdout.on('data', (chunk) => { out += chunk })
      child.on('exit', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`instancia ${instance} salió ${code}`))))
    })),
  )
  const all = outputs.flat()
  const ids = tickets.map((t) => t.id)
  const rows = countCheckIns(ids)
  const maxPerTicket = maxCheckInsPerTicket(ids)
  const sharedOps = Number(psql(`select count(*) from public.checkin_operations where idempotency_key like 'shared-${run}-%'`))
  // Toda respuesta con la clave compartida de una entrada apunta a la misma operación.
  const sharedByTicket = new Map()
  for (const v of all.filter((x) => x.shared && x.operationId)) {
    sharedByTicket.set(v.ticketIndex, (sharedByTicket.get(v.ticketIndex) ?? new Set()).add(v.operationId))
  }
  const sharedConsistent = [...sharedByTicket.values()].every((set) => set.size === 1)
  const accepted = all.filter((v) => v.outcome === O.ACCEPTED && !v.replayed).length
  record('instances', {
    instances: INSTANCES,
    tickets: INSTANCE_TICKETS,
    requests: all.length,
    outcomes: tally(all),
    freshAccepted: accepted,
    checkInRows: rows,
    maxCheckInsPerTicket: maxPerTicket,
    sharedKeyOperationRows: sharedOps,
    sharedKeyConsistent: sharedConsistent,
    wallMs: Math.round(performance.now() - started),
    latency: stats(all.map((v) => v.ms)),
    pass: rows === INSTANCE_TICKETS && maxPerTicket === 1 && accepted === INSTANCE_TICKETS
      && sharedOps === INSTANCE_TICKETS && sharedConsistent,
  })
}

// ---------------------------------------------------------------------------
// distinct: 10k entradas distintas
// ---------------------------------------------------------------------------
if (PHASES.has('distinct')) {
  const tickets = takeTickets(DISTINCT)
  const before = dbCounters()
  const started = performance.now()
  const verdicts = await pool(tickets, CONCURRENCY, (ticket) => timed(input(eventId, ticket)))
  const wallMs = performance.now() - started
  const rows = countCheckIns(tickets.map((t) => t.id))
  const after = dbCounters()
  record('distinct', {
    tickets: DISTINCT,
    concurrency: CONCURRENCY,
    outcomes: tally(verdicts),
    checkInRows: rows,
    wallMs: Math.round(wallMs),
    throughputPerSecond: Math.round((DISTINCT / wallMs) * 1000),
    latency: stats(verdicts.map((v) => v.ms)),
    deadlocks: after.deadlocks - before.deadlocks,
    resources: containerResources(),
    pass: rows === DISTINCT && tally(verdicts)[O.ACCEPTED] === DISTINCT,
  })
}

// ---------------------------------------------------------------------------
// rps: tasa fija (lazo abierto: el envío no espera la respuesta anterior)
// ---------------------------------------------------------------------------
if (PHASES.has('rps')) {
  const steps = []
  for (const rate of RATES) {
    const total = rate * RATE_SECONDS
    const tickets = takeTickets(total)
    const before = dbCounters()
    const lockSamples = []
    let sampling = true
    const sampler = (async () => {
      while (sampling) {
        lockSamples.push(lockWaiters())
        await sleep(1000)
      }
    })()
    const started = performance.now()
    const inflight = []
    for (let i = 0; i < total; i += 1) {
      const due = started + (i * 1000) / rate
      const wait = due - performance.now()
      if (wait > 0) await sleep(wait)
      inflight.push(timed(input(eventId, tickets[i])))
    }
    const verdicts = await Promise.all(inflight)
    const wallMs = performance.now() - started
    sampling = false
    await sampler
    const after = dbCounters()
    const resources = containerResources()
    const rows = countCheckIns(tickets.map((t) => t.id))
    const outcomes = tally(verdicts)
    const latency = stats(verdicts.map((v) => v.ms))
    steps.push({
      targetRps: rate,
      seconds: RATE_SECONDS,
      requests: total,
      achievedRps: Math.round((total / wallMs) * 1000 * 10) / 10,
      outcomes,
      errors: total - (outcomes[O.ACCEPTED] ?? 0),
      checkInRows: rows,
      latency,
      lockWaitersMax: Math.max(0, ...lockSamples),
      deadlocks: after.deadlocks - before.deadlocks,
      rollbacks: after.rollbacks - before.rollbacks,
      resourcesAtEnd: resources,
      meetsP95: latency.p95 <= 300,
      meetsP99: latency.p99 <= 800,
      pass: rows === total && outcomes[O.ACCEPTED] === total,
    })
    console.log('rps', JSON.stringify(steps.at(-1)))
  }
  record('rps', steps)
}

// ---------------------------------------------------------------------------
// interleave: reemisión con el lock tomado vs. ingreso con el token viejo
// ---------------------------------------------------------------------------
async function interleave(useEngine) {
  const [ticket] = takeTickets(1)
  // La reemisión toma el lock, rota el token y se queda 1,5 s antes del commit.
  const holder = spawn('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-c',
    `begin; select public.staff_reissue_ticket_credential('${ticket.id}', 'chaos', true, 'interleave'); select pg_sleep(1.5); commit;`])
  // Esperar a que la reemisión esté dentro de su transacción, con el lock.
  for (let i = 0; i < 50; i += 1) {
    if (Number(psql("select count(*) from pg_stat_activity where query like '%pg_sleep(1.5)%' and wait_event = 'PgSleep'")) > 0) break
    await sleep(50)
  }
  let outcome
  if (useEngine) {
    outcome = (await timed(input(eventId, ticket))).outcome
  } else {
    const { error } = await supabase.rpc('staff_check_in_ticket', {
      p_qr_token: ticket.qr_token, p_gate: 'Puerta Carga', p_actor: 'carga', p_zone_scope: null,
    })
    outcome = error ? error.code : 'checked_in'
  }
  await new Promise((resolve) => holder.on('exit', resolve))
  return { outcome, checkInRows: countCheckIns([ticket.id]) }
}

if (PHASES.has('interleave')) {
  const engine = await interleave(true)
  const legacy = await interleave(false)
  record('interleave', {
    engine,
    legacy,
    // El motor rechaza el token rotado mientras esperaba el lock; la RPC
    // previa sola no lo verifica después del lock (riesgo residual del
    // camino sin clave, ver docs/ACCREDITATION_ENGINE.md §Riesgos).
    pass: engine.outcome === O.REVOKED && engine.checkInRows === 0,
  })
}

// ---------------------------------------------------------------------------
// realtime: sólo lo commiteado se anuncia
// ---------------------------------------------------------------------------
if (PHASES.has('realtime')) {
  const topic = `event-checkin:${SLUG}`
  const count = () => Number(psql(`select count(*) from realtime.messages where topic = '${topic}'`))
  const [ticket, revoked] = takeTickets(2)
  const start = count()
  const accepted = input(eventId, ticket)
  const a = await timed(accepted)
  const afterAccepted = count()
  await timed(accepted)
  const afterReplay = count()
  await timed(input(eventId, ticket))
  const afterAlready = count()
  psql(`select public.staff_reissue_ticket_credential('${revoked.id}', 'chaos', false, 'realtime')`)
  const afterReissue = count()
  const r = await timed(input(eventId, revoked, { expectedGeneration: 0 }))
  const afterRevoked = count()
  record('realtime', {
    acceptedOutcome: a.outcome,
    revokedOutcome: r.outcome,
    messagesAfterAccepted: afterAccepted - start,
    messagesAfterReplay: afterReplay - afterAccepted,
    messagesAfterAlreadyCheckedIn: afterAlready - afterReplay,
    messagesAfterReissue: afterReissue - afterAlready,
    messagesAfterRevoked: afterRevoked - afterReissue,
    pass: afterAccepted - start === 1 && afterReplay === afterAccepted && afterAlready === afterReplay
      && afterRevoked === afterReissue && r.outcome === O.REVOKED,
  })
}

// ---------------------------------------------------------------------------
// restart: la base se cae en plena carga
// ---------------------------------------------------------------------------
if (PHASES.has('restart')) {
  const tickets = takeTickets(RESTART_TICKETS)
  const inputs = tickets.map((ticket) => input(eventId, ticket))
  let sent = 0
  let chaosAt = null
  const chaosTrigger = Math.floor(RESTART_TICKETS * 0.3)
  const started = performance.now()
  const first = await pool(inputs, CONCURRENCY, async (item) => {
    sent += 1
    if (sent === chaosTrigger && !chaosAt) {
      chaosAt = Math.round(performance.now() - started)
      if (CHAOS === 'terminate') {
        spawn('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-c',
          "select count(pg_terminate_backend(pid)) from pg_stat_activity where usename = 'authenticator' and pid <> pg_backend_pid()"])
      } else {
        spawn('docker', ['restart', '-t', '0', CONTAINER])
      }
    }
    return timed(item)
  })
  const firstOutcomes = tally(first)
  // Esperar a que la base vuelva.
  for (let i = 0; i < 60; i += 1) {
    try {
      psql('select 1')
      break
    } catch {
      await sleep(1000)
    }
  }
  // 1. Lo confirmado como ACCEPTED está persistido (acknowledged ⊆ persisted).
  const acknowledged = first
    .map((v, i) => (v.outcome === O.ACCEPTED ? tickets[i].id : null))
    .filter(Boolean)
  const acknowledgedPersisted = countCheckIns(acknowledged)
  // 2. Reintentos con la MISMA clave, con backoff y jitter, hasta un veredicto de negocio.
  const final = [...first]
  const retryStats = { attempts: 0, rounds: 0 }
  for (let round = 0; round < 12; round += 1) {
    const pending = final.map((v, i) => (BUSINESS_OUTCOMES.has(v.outcome) ? null : i)).filter((i) => i != null)
    if (!pending.length) break
    retryStats.rounds += 1
    await sleep(Math.min(8000, 250 * 2 ** round) * (0.5 + Math.random() / 2))
    const retried = await pool(pending, CONCURRENCY, (i) => timed(inputs[i]))
    retryStats.attempts += pending.length
    pending.forEach((i, j) => { final[i] = retried[j] })
  }
  const ids = tickets.map((t) => t.id)
  const rows = countCheckIns(ids)
  const maxPerTicket = maxCheckInsPerTicket(ids)
  const finalOutcomes = tally(final)
  record('restart', {
    chaos: CHAOS,
    tickets: RESTART_TICKETS,
    chaosAtMs: chaosAt,
    firstPass: firstOutcomes,
    technicalCodes: first.reduce((acc, v) => (v.technicalCode
      ? { ...acc, [v.technicalCode]: (acc[v.technicalCode] ?? 0) + 1 } : acc), {}),
    acknowledgedAccepted: acknowledged.length,
    acknowledgedPersisted,
    retry: retryStats,
    final: finalOutcomes,
    replayedAfterRetry: final.filter((v) => v.replayed).length,
    checkInRows: rows,
    maxCheckInsPerTicket: maxPerTicket,
    pass: acknowledgedPersisted === acknowledged.length && maxPerTicket <= 1
      && rows === RESTART_TICKETS && finalOutcomes[O.ACCEPTED] === RESTART_TICKETS,
  })
}

report.finishedAt = new Date().toISOString()
report.pass = Object.values(report.phases).every((phase) =>
  Array.isArray(phase) ? phase.every((step) => step.pass) : phase.pass,
)
console.log(JSON.stringify(report, null, 2))
process.exit(report.pass ? 0 : 1)
