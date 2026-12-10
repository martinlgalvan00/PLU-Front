#!/usr/bin/env node
/**
 * Caos de la puerta por el camino de producción (RPC `staff_check_in_ticket`
 * vía PostgREST, motor de acreditación apagado): Postgres se reinicia en plena
 * carga de ingresos. Sólo contra un Supabase LOCAL (se niega si el host no es
 * local). `accreditation-chaos.mjs` cubre lo mismo para el motor, que en
 * producción está apagado.
 *
 * Verifica contra la base, no contra las respuestas:
 *   1. Durabilidad: todo ingreso que la puerta vio confirmado (200) tiene su
 *      fila después del reinicio.
 *   2. Sin duplicados: ninguna entrada queda con dos filas.
 *   3. Convergencia: reintentar lo que quedó sin respuesta termina con una
 *      fila por entrada, y lo que el servidor había guardado sin llegar a
 *      contestar vuelve como PLU06 (ya usada), nunca como un segundo ingreso.
 *
 * Uso (base sembrada con seed-door-load.sql):
 *   LOAD_SERVICE_KEY=... node scripts/load/door-restart-chaos.mjs \
 *     --slug load-door --container supabase_db_<proyecto> --tickets 1500 --concurrency 25
 */
import { spawn } from 'node:child_process'
import { performance } from 'node:perf_hooks'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, token, index, all) => {
    if (token.startsWith('--')) pairs.push([token.slice(2), all[index + 1]])
    return pairs
  }, []),
)
const BASE = process.env.LOAD_SUPABASE_URL ?? 'http://127.0.0.1:57201'
const KEY = process.env.LOAD_SERVICE_KEY
const SLUG = args.slug ?? 'load-door'
const CONTAINER = args.container
const TICKETS = Number(args.tickets ?? 1500)
const CONCURRENCY = Number(args.concurrency ?? 25)
const RESTART_AFTER = Number(args['restart-after'] ?? Math.floor(TICKETS / 3))

const host = new URL(BASE).hostname
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`Se niega a correr contra ${host}: esta prueba es sólo para una base local.`)
  process.exit(2)
}
if (!KEY || !CONTAINER) {
  console.error('Faltan LOAD_SERVICE_KEY o --container (contenedor de Postgres del Supabase local).')
  process.exit(2)
}

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }

async function rest(path, init = {}) {
  const response = await fetch(`${BASE}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers } })
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: response.status, body }
}

/** Reintenta la lectura mientras la base vuelve a levantar. */
async function restWhenUp(path) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const result = await rest(path)
      if (result.status === 200) return result.body
    } catch {
      // La base todavía no acepta conexiones.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error(`La base no volvió a responder: ${path}`)
}

/** PostgREST corta cada respuesta en 1.000 filas: se lee por páginas. */
async function restAll(path, limit = Infinity) {
  const rows = []
  while (rows.length < limit) {
    const page = await restWhenUp(`${path}&order=id&limit=1000&offset=${rows.length}`)
    rows.push(...page)
    if (page.length < 1000) break
  }
  return rows.slice(0, limit)
}

async function checkIn(qrToken) {
  try {
    const result = await rest('rpc/staff_check_in_ticket', {
      method: 'POST',
      body: JSON.stringify({ p_qr_token: qrToken, p_gate: 'Caos', p_actor: 'load:chaos', p_zone_scope: null }),
    })
    if (result.status === 200) return 'checked_in'
    return result.body?.code === 'PLU06' ? 'PLU06' : `http_${result.status}:${result.body?.code ?? ''}`
  } catch (error) {
    return `network:${error?.cause?.code ?? error?.name ?? 'error'}`
  }
}

async function pool(items, concurrency, worker) {
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const item = items[cursor]
        cursor += 1
        await worker(item, cursor)
      }
    }),
  )
}

const [event] = await restWhenUp(`events?slug=eq.${SLUG}&select=id`)
if (!event) {
  console.error(`No existe el evento ${SLUG}: sembrá con seed-door-load.sql.`)
  process.exit(2)
}
// Entradas sin ingreso: la corrida es repetible sobre la misma siembra.
const used = new Set((await restAll(`check_ins?event_id=eq.${event.id}&select=ticket_id`)).map((row) => row.ticket_id))
const candidates = await restAll(`tickets?event_id=eq.${event.id}&select=id,qr_token`, TICKETS + used.size)
const tickets = candidates.filter((ticket) => !used.has(ticket.id)).slice(0, TICKETS)
if (tickets.length < TICKETS) {
  console.error(`Sólo quedan ${tickets.length} entradas sin usar: volvé a sembrar.`)
  process.exit(2)
}

const firstOutcome = new Map()
let restartedAt = null
let restart = null
const started = performance.now()
await pool(tickets, CONCURRENCY, async (ticket, position) => {
  if (position === RESTART_AFTER && !restart) {
    restartedAt = Math.round(performance.now() - started)
    restart = new Promise((resolve) => {
      spawn('docker', ['restart', CONTAINER], { stdio: 'ignore' }).on('exit', resolve)
    })
  }
  firstOutcome.set(ticket.id, await checkIn(ticket.qr_token))
})
await restart
const loadMs = Math.round(performance.now() - started)

const rowsAfterLoad = await restAll(`check_ins?event_id=eq.${event.id}&gate=eq.Caos&select=ticket_id`)
const rowCount = new Map()
for (const row of rowsAfterLoad) rowCount.set(row.ticket_id, (rowCount.get(row.ticket_id) ?? 0) + 1)

const confirmed = tickets.filter((ticket) => firstOutcome.get(ticket.id) === 'checked_in')
const unanswered = tickets.filter((ticket) => firstOutcome.get(ticket.id) !== 'checked_in')
const confirmedWithoutRow = confirmed.filter((ticket) => rowCount.get(ticket.id) !== 1).length
const savedWithoutAnswer = unanswered.filter((ticket) => rowCount.get(ticket.id) === 1).length

// Reintento de todo lo que quedó sin respuesta, como haría la cola del puesto.
const retryOutcome = new Map()
for (let round = 0; round < 5; round += 1) {
  const remaining = unanswered.filter((ticket) => !['checked_in', 'PLU06'].includes(retryOutcome.get(ticket.id)))
  if (!remaining.length) break
  await pool(remaining, CONCURRENCY, async (ticket) => {
    retryOutcome.set(ticket.id, await checkIn(ticket.qr_token))
  })
}

const finalRows = await restAll(`check_ins?event_id=eq.${event.id}&gate=eq.Caos&select=ticket_id`)
const finalCount = new Map()
for (const row of finalRows) finalCount.set(row.ticket_id, (finalCount.get(row.ticket_id) ?? 0) + 1)

const tally = (map) => {
  const counts = {}
  for (const value of map.values()) {
    const key = value.startsWith('network:') || value.startsWith('http_') ? value.split(':')[0] : value
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}
const summary = {
  base: BASE,
  tickets: tickets.length,
  concurrency: CONCURRENCY,
  restartedAtMs: restartedAt,
  loadMs,
  firstPass: tally(firstOutcome),
  confirmed: confirmed.length,
  unanswered: unanswered.length,
  confirmedWithoutRow,
  savedWithoutAnswer,
  retry: tally(retryOutcome),
  // Lo guardado sin respuesta tiene que volver como "ya usada" al reintentar.
  savedWithoutAnswerReplayedAsUsed: unanswered.filter(
    (ticket) => rowCount.get(ticket.id) === 1 && retryOutcome.get(ticket.id) === 'PLU06',
  ).length,
  finalRows: finalRows.length,
  ticketsWithoutRow: tickets.filter((ticket) => !finalCount.has(ticket.id)).length,
  ticketsWithTwoRows: tickets.filter((ticket) => (finalCount.get(ticket.id) ?? 0) > 1).length,
}
summary.pass =
  restartedAt !== null &&
  summary.unanswered > 0 &&
  summary.confirmedWithoutRow === 0 &&
  summary.ticketsWithoutRow === 0 &&
  summary.ticketsWithTwoRows === 0 &&
  summary.savedWithoutAnswerReplayedAsUsed === summary.savedWithoutAnswer
console.log(JSON.stringify(summary, null, 2))
process.exit(summary.pass ? 0 : 1)
