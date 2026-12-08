#!/usr/bin/env node
/**
 * ticket-reconciliation.mjs — PLU ARG
 *
 * Detector de inconsistencias entre órdenes, entradas, pagos e ingresos.
 * SOLO LECTURA: no corrige nada. Cada hallazgo dice si la corrección es
 * mecánica o si alguien tiene que decidir (ver ticketReconciliation.js).
 *
 * Uso:
 *   node scripts/ticket-reconciliation.mjs
 *   node scripts/ticket-reconciliation.mjs --event pitbull-classic-2026
 *   node scripts/ticket-reconciliation.mjs --json
 *
 * Sale con código 1 si hay hallazgos críticos (un QR que la puerta acepta sin
 * pago que lo respalde, o un pago sin entradas).
 */

import { loadEnvFile } from 'node:process'

try {
  loadEnvFile()
} catch {
  // Las variables también pueden venir del entorno del proceso.
}

const { applyDeploymentEnvironmentDefaults } = await import('../server/lib/deploymentEnvironment.js')
applyDeploymentEnvironmentDefaults(process.env)
const { getSupabaseAdmin } = await import('../server/lib/supabaseAdmin.js')
const { findTicketInconsistencies, summarizeTicketInconsistencies } = await import(
  '../server/modules/ticketing/ticketReconciliation.js'
)

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? null : (process.argv[index + 1] ?? null)
}

const asJson = process.argv.includes('--json')
const eventSlug = arg('event')
const PAGE = 1000

const client = getSupabaseAdmin()
if (!client) {
  console.error('Sin credenciales de Supabase: no hay base para revisar.')
  process.exit(2)
}

/** Lee todas las filas en páginas (PostgREST corta en 1000). */
async function readAll(table, columns, scope) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    let query = client.from(table).select(columns).order('id').range(from, from + PAGE - 1)
    if (scope) query = scope(query)
    const { data, error } = await query
    if (error) throw new Error(`${table}: ${error.message}`)
    rows.push(...data)
    if (data.length < PAGE) return rows
  }
}

let eventId = null
if (eventSlug) {
  const { data, error } = await client.from('events').select('id').eq('slug', eventSlug).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) {
    console.error(`No existe el evento ${eventSlug}.`)
    process.exit(2)
  }
  eventId = data.id
}
const byEvent = (query) => (eventId ? query.eq('event_id', eventId) : query)

const orders = await readAll('ticket_orders', 'id, status, event_id, provider, needs_refund', byEvent).catch(
  // `needs_refund` llega con 20271211100000; sin esa migración se lee sin la columna.
  () => readAll('ticket_orders', 'id, status, event_id, provider', byEvent),
)
const tickets = await readAll('tickets', 'id, order_id, status, event_id, ticket_code', byEvent)
const payments = await readAll('ticket_payments', 'id, order_id, status')
const checkIns = await readAll('check_ins', 'id, ticket_id', (query) => byEvent(query.not('ticket_id', 'is', null)))

const findings = findTicketInconsistencies({ orders, tickets, payments, checkIns })
const summary = summarizeTicketInconsistencies(findings)
const codeById = new Map(tickets.map((ticket) => [ticket.id, ticket.ticket_code]))

if (asJson) {
  console.log(JSON.stringify({ scope: eventSlug ?? 'all', counts: { orders: orders.length, tickets: tickets.length, payments: payments.length, checkIns: checkIns.length }, summary, findings }, null, 2))
} else {
  console.log(`Alcance: ${eventSlug ?? 'todos los eventos'} — ${orders.length} órdenes, ${tickets.length} entradas, ${payments.length} pagos, ${checkIns.length} ingresos.`)
  console.log(`Hallazgos: ${summary.bySeverity.critical} críticos, ${summary.bySeverity.warning} avisos, ${summary.bySeverity.info} informativos.`)
  for (const finding of findings) {
    const codes = finding.ticketIds.map((id) => codeById.get(id) ?? id).join(', ')
    console.log(`\n[${finding.severity}] ${finding.code} (${finding.repair === 'mechanical' ? 'corrección mecánica' : 'requiere revisión'})`)
    console.log(`  orden ${finding.orderId ?? '—'}${codes ? ` · entradas ${codes}` : ''}`)
    console.log(`  ${finding.detail}`)
  }
}

process.exit(summary.bySeverity.critical > 0 ? 1 : 0)
