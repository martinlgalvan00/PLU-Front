#!/usr/bin/env node
/**
 * Prueba de carga y concurrencia de la puerta contra un Supabase LOCAL.
 *
 * Mide la autoridad de acreditación (la RPC `staff_check_in_ticket` vía
 * PostgREST, el mismo camino que usa Express en producción) y verifica el
 * efecto en la base, no solo las respuestas:
 *
 *   same      N pedidos simultáneos con la MISMA entrada  -> 1 ingreso, N-1 PLU06
 *   distinct  M entradas distintas con C pedidos en vuelo -> latencias p50/p95/p99
 *   retry     K entradas mandadas dos veces a la vez      -> 1 fila por entrada
 *   dashboard Command Center consultado cada segundo DURANTE `distinct`
 *
 * No toca Express ni la red de Vercel: el número es el piso del backend, no
 * el tiempo que ve el operador (ver docs/ACCREDITATION_SECURITY.md §Carga).
 *
 * Uso (con la base sembrada por seed-door-load.sql):
 *   LOAD_SERVICE_KEY=... node scripts/load/door-checkin-load.mjs \
 *     --slug load-door --same 1000 --distinct 5000 --concurrency 50 --retry 300
 */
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
const SAME = Number(args.same ?? 1000)
const DISTINCT = Number(args.distinct ?? 2000)
const CONCURRENCY = Number(args.concurrency ?? 50)
const RETRY = Number(args.retry ?? 200)

const host = new URL(BASE).hostname
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`Se niega a correr contra ${host}: esta prueba es solo para una base local.`)
  process.exit(2)
}
if (!KEY) {
  console.error('Falta LOAD_SERVICE_KEY (service role del Supabase local).')
  process.exit(2)
}

const headers = {
  apikey: KEY,
  Authorization: `Bearer ${KEY}`,
  'Content-Type': 'application/json',
}

async function rest(path, init = {}) {
  const response = await fetch(`${BASE}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers } })
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: response.status, body, headers: response.headers }
}

async function checkIn(qrToken, gate) {
  const started = performance.now()
  try {
    const { status, body } = await rest('rpc/staff_check_in_ticket', {
      method: 'POST',
      body: JSON.stringify({ p_qr_token: qrToken, p_gate: gate, p_actor: 'load-test', p_zone_scope: null }),
    })
    const ms = performance.now() - started
    if (status === 200) return { result: 'checked_in', ms }
    return { result: body?.code ?? `http_${status}`, ms }
  } catch (error) {
    return { result: `network:${error.cause?.code ?? error.message}`, ms: performance.now() - started }
  }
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

function tally(results) {
  return results.reduce((acc, { result }) => ({ ...acc, [result]: (acc[result] ?? 0) + 1 }), {})
}

/** Pedidos que no llegaron a la base: el puesto los muestra como "incierto". */
function transportErrors(results) {
  return results.filter(({ result }) => result.startsWith('network:') || result.startsWith('http_5')).length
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

async function eventId() {
  const { body } = await rest(`events?select=id&slug=eq.${encodeURIComponent(SLUG)}`)
  if (!body?.[0]?.id) throw new Error(`No existe el evento ${SLUG}: correr seed-door-load.sql`)
  return body[0].id
}

async function freshTokens(id, count) {
  // Anti-join en PostgREST: sólo entradas sin ningún ingreso. (Leer check_ins
  // aparte se corta en max_rows = 1000 y devuelve entradas ya usadas.)
  const tokens = []
  for (let offset = 0; tokens.length < count; offset += 1000) {
    const { body } = await rest(
      `tickets?select=id,qr_token,check_ins(id)&check_ins=is.null&event_id=eq.${id}&status=eq.pagada&order=ticket_code&limit=1000&offset=${offset}`,
    )
    if (!Array.isArray(body) || !body.length) break
    for (const row of body) if (tokens.length < count) tokens.push({ id: row.id, qr_token: row.qr_token })
  }
  if (tokens.length < count) throw new Error(`Faltan entradas sin usar: hay ${tokens.length}, se piden ${count}`)
  return tokens
}

async function checkInRows(ticketIds) {
  let total = 0
  for (let i = 0; i < ticketIds.length; i += 200) {
    const slice = ticketIds.slice(i, i + 200)
    const { headers: h } = await rest(
      `check_ins?select=id&ticket_id=in.(${slice.join(',')})`,
      { method: 'HEAD', headers: { Prefer: 'count=exact' } },
    )
    total += Number(h.get('content-range')?.split('/')[1] ?? 0)
  }
  return total
}

const report = { base: BASE, slug: SLUG, startedAt: new Date().toISOString(), node: process.version }
const id = await eventId()
const needed = 1 + DISTINCT + RETRY
const tokens = await freshTokens(id, needed)
const sameTicket = tokens[0]
const distinctTickets = tokens.slice(1, 1 + DISTINCT)
const retryTickets = tokens.slice(1 + DISTINCT)

// 1. La misma entrada N veces, todas a la vez (varias puertas y reintentos).
{
  const started = performance.now()
  const results = await Promise.all(
    Array.from({ length: SAME }, (_, index) => checkIn(sameTicket.qr_token, `Puerta ${index % 8}`)),
  )
  const rows = await checkInRows([sameTicket.id])
  report.same = {
    attempts: SAME,
    outcomes: tally(results),
    checkInRows: rows,
    wallMs: Math.round(performance.now() - started),
    latency: stats(results.map((r) => r.ms)),
    transportErrors: transportErrors(results),
    // Integridad: un solo ingreso pase lo que pase. Disponibilidad: cuántos
    // pedidos recibieron un veredicto (los demás, "incierto" en el puesto).
    integrityPass: rows === 1 && tally(results).checked_in === 1,
    pass: rows === 1 && tally(results).checked_in === 1 && transportErrors(results) === 0,
  }
  console.log('same', JSON.stringify(report.same))
}

// 2. Entradas distintas con C en vuelo, y el tablero sondeando a la vez.
{
  let dashboardOn = true
  const dashboardSamples = []
  const dashboard = (async () => {
    while (dashboardOn) {
      const started = performance.now()
      const { status } = await rest('rpc/staff_get_event_command_center', {
        method: 'POST',
        body: JSON.stringify({ p_event_slug: SLUG, p_rate_minutes: 30 }),
      })
      dashboardSamples.push({ ms: performance.now() - started, status })
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  })()
  const started = performance.now()
  const results = await pool(distinctTickets, CONCURRENCY, (ticket, index) =>
    checkIn(ticket.qr_token, `Puerta ${index % 8}`),
  )
  const wallMs = performance.now() - started
  dashboardOn = false
  await dashboard
  const rows = await checkInRows(distinctTickets.map((ticket) => ticket.id))
  report.distinct = {
    tickets: DISTINCT,
    concurrency: CONCURRENCY,
    outcomes: tally(results),
    checkInRows: rows,
    wallMs: Math.round(wallMs),
    throughputPerSecond: Math.round((DISTINCT / wallMs) * 1000),
    latency: stats(results.map((r) => r.ms)),
    transportErrors: transportErrors(results),
    pass: rows === DISTINCT && tally(results).checked_in === DISTINCT,
  }
  report.dashboardDuringLoad = {
    samples: dashboardSamples.length,
    errors: dashboardSamples.filter((s) => s.status !== 200).length,
    latency: stats(dashboardSamples.map((s) => s.ms)),
  }
  console.log('distinct', JSON.stringify(report.distinct))
  console.log('dashboard', JSON.stringify(report.dashboardDuringLoad))
}

// 3. Doble envío de la misma operación (timeout del cliente + reintento).
{
  const results = await pool(retryTickets, Math.max(1, Math.floor(CONCURRENCY / 2)), async (ticket) =>
    Promise.all([checkIn(ticket.qr_token, 'Puerta R'), checkIn(ticket.qr_token, 'Puerta R')]),
  )
  const flat = results.flat()
  const rows = await checkInRows(retryTickets.map((ticket) => ticket.id))
  report.retry = {
    tickets: RETRY,
    requests: flat.length,
    outcomes: tally(flat),
    checkInRows: rows,
    transportErrors: transportErrors(flat),
    pass: rows === RETRY && tally(flat).checked_in === RETRY,
  }
  console.log('retry', JSON.stringify(report.retry))
}

report.finishedAt = new Date().toISOString()
report.pass = Boolean(report.same.pass && report.distinct.pass && report.retry.pass)
console.log(JSON.stringify(report, null, 2))
process.exit(report.pass ? 0 : 1)
