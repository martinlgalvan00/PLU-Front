// Auditoría de credenciales de un evento, de SOLO LECTURA.
//
// Persona por persona (atletas inscriptos y entradas compradas online): ¿su QR,
// su código XXX-XXX, su DNI y la lista sin señal del puesto la dejan pasar el
// día del evento? ¿Puede ver su QR? Ver scripts/audit/eventCredentialsAudit.js.
//
// Garantías:
//   - No escribe: el cliente de Supabase está envuelto (readOnlySupabase.js) y
//     tira ante cualquier insert/update/upsert/delete o una función que no esté
//     en la lista de funciones `stable`.
//   - No llama a la API (ni preview ni lookup): no deja rastro en el panel.
//   - La salida no lleva nombres, mails, DNI ni tokens: códigos de entrada,
//     referencias de compra, ids cortos y conteos.
//
// Uso:
//   node scripts/audit-event-credentials.mjs --event pitbull-classic-2026
//   node scripts/audit-event-credentials.mjs --event <slug> --out .tmp/auditoria
//   node scripts/audit-event-credentials.mjs --event <slug> --base-real   (si SUPABASE_URL no es local)
//
// Lee SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY del entorno (no lee .env).
// Sale con 1 si hay hallazgos bloqueantes, con 2 si no pudo correr.
// Primero el cargador: la auditoría usa piezas de src/ escritas para Vite.
import './audit/viteEnvLoader.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { readOnlySupabase } from './audit/readOnlySupabase.js'
import { loadEventSnapshot } from './audit/loadEventSnapshot.js'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'
import { createSupabaseAthleteRepository } from '../server/modules/athletes/supabaseAthleteRepository.js'
import {
  createSignedTicketResolver,
  issueTicketCredential,
  supabaseSignedTicketLoader,
} from '../server/modules/ticketCredentials/ticketCredentialService.js'
import {
  createTicketSigningKeys,
  runtimeCredentialEnvironment,
} from '../server/modules/ticketCredentials/ticketSigningKeys.js'

// Dinámico: tiene que cargarse después de registrar el cargador.
const { SEVERITY, auditEventCredentials } = await import('./audit/eventCredentialsAudit.js')

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name, fallback = null) => {
  const inline = args.find((arg) => arg.startsWith(`--${name}=`))
  if (inline) return inline.slice(name.length + 3)
  const index = args.indexOf(`--${name}`)
  return index === -1 ? fallback : args[index + 1]
}

function fail(message) {
  console.error(`✖ ${message}`)
  process.exit(2)
}

const eventSlug = option('event')
if (!eventSlug) fail('Falta --event <slug>.')
const url = String(process.env.SUPABASE_URL ?? '').trim()
const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
if (!url || !key) fail('Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en el entorno.')
const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(url)
if (!local && !flag('base-real')) {
  fail(
    `${new URL(url).host} no es una base local. Para leer la base real (sólo lectura) pasá --base-real.`,
  )
}

const raw = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const client = readOnlySupabase(raw)
const ticketRepo = createSupabaseTicketRepository(client)
const athleteRepo = createSupabaseAthleteRepository(client)

let signing = null
const keys = createTicketSigningKeys(process.env)
const keysFromEnv = Boolean(String(process.env.PLU_TICKET_SIGNING_KEYS ?? '').trim())
if (keys?.canIssue) {
  signing = {
    issue: (ticket) => issueTicketCredential(keys, ticket),
    resolver: createSignedTicketResolver({ keys, loadTicket: supabaseSignedTicketLoader(client) }),
  }
}

const started = Date.now()
const snapshot = await loadEventSnapshot(client, eventSlug).catch((error) => fail(error.message))
const report = await auditEventCredentials({
  snapshot,
  ticketRepo,
  athleteRepo,
  signing,
  concurrency: Number(option('concurrency', 6)) || 6,
})
report.signing = signing
  ? `${keysFromEnv ? 'claves de PLU_TICKET_SIGNING_KEYS' : 'clave efímera de desarrollo'} (entorno ${runtimeCredentialEnvironment(process.env)})`
  : 'sin claves: no se verificó'
report.source = local ? 'base local' : 'base real (solo lectura)'
report.elapsedSeconds = Math.round((Date.now() - started) / 100) / 10

printReport(report)
const outDir = option('out')
if (outDir) {
  await mkdir(outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const base = join(outDir, `credenciales-${eventSlug}-${stamp}`)
  await writeFile(`${base}.json`, JSON.stringify(report, null, 2))
  await writeFile(`${base}.csv`, toCsv(report.findings))
  console.log(`\nReporte: ${base}.json y .csv`)
}
process.exit(report.counts[SEVERITY.BLOCKER] > 0 ? 1 : 0)

function printReport(r) {
  const days = r.event.days.join(', ') || 'sin jornadas cargadas'
  console.log(`\nAuditoría de credenciales · ${r.event.slug} · jornadas: ${days} · ${r.source}`)
  console.log(`Firma de QR: ${r.signing}`)
  console.log('\nEntradas')
  console.log(
    `  ${r.tickets.paid} pagadas de ${r.tickets.total} · ${r.tickets.notPaid} sin pago acreditado`,
  )
  console.log(`  ${r.tickets.ok} pagadas sin ningún problema en las 4 vías y la entrega`)
  for (const [day, count] of Object.entries(r.tickets.readyByDay))
    console.log(`  pasan el ${day}: ${count}`)
  if (r.reveal.earliest) {
    console.log(
      `  el QR se ve en la cuenta desde ${r.reveal.earliest} (${r.reveal.leadMinutes / 60} h antes de su vigencia)`,
    )
  }
  console.log('\nAtletas')
  console.log(
    `  ${r.athletes.confirmed} confirmados de ${r.athletes.total} inscriptos · ${r.athletes.notConfirmed} sin confirmar`,
  )
  console.log(`  ${r.athletes.ok} confirmados sin ningún problema en las 4 vías y la cuenta`)
  for (const [day, count] of Object.entries(r.athletes.readyByDay))
    console.log(`  pasan el ${day}: ${count}`)

  console.log(
    `\nHallazgos: ${r.counts[SEVERITY.BLOCKER]} bloqueantes · ${r.counts[SEVERITY.WARNING]} avisos · ${r.counts[SEVERITY.INFO]} informativos`,
  )
  const byCheck = new Map()
  for (const finding of r.findings) {
    const group = byCheck.get(finding.check) ?? { ...finding, items: [] }
    group.items.push(finding)
    byCheck.set(finding.check, group)
  }
  const order = [SEVERITY.BLOCKER, SEVERITY.WARNING, SEVERITY.INFO]
  for (const group of [...byCheck.values()].sort(
    (a, b) => order.indexOf(a.severity) - order.indexOf(b.severity),
  )) {
    const sample = group.items
      .slice(0, 8)
      .map((item) => [item.ref, item.order, item.detail].filter(Boolean).join(' '))
      .join(' | ')
    console.log(`  [${group.severity}] ${group.items.length} × ${group.message}`)
    console.log(`      ${sample}${group.items.length > 8 ? ' | …' : ''}`)
  }
  console.log(`\n(${r.elapsedSeconds} s)`)
}

function toCsv(findings) {
  const columns = ['severity', 'check', 'kind', 'ref', 'order', 'detail', 'message']
  const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`
  return [
    columns.join(','),
    ...findings.map((finding) => columns.map((column) => escape(finding[column])).join(',')),
  ].join('\n')
}
