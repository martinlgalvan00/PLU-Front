/**
 * Cortesías de un evento de punta a punta: por cada invitado emite su entrada
 * (o reusa la cortesía que ya tiene), la rotula para la puerta y deja un PDF
 * por persona, listo para mandar.
 *
 * Misma lógica que el panel (Eventos → Invitados): RPC
 * `staff_issue_guest_tickets`, `listGuestPasses` y el asiento
 * `ticket.guest_passes_exported`. No manda mails. Ayuda: --help.
 *
 *   npm run guests:passes -- --event pitbull-classic-2026 --list-types
 *   npm run guests:passes -- --event <slug> --type <id> --guest "Nombre Apellido, 12345678"
 *   npm run guests:passes -- --event <slug> --type <id> --file invitados.csv --confirm
 *
 * OJO: va contra la base del .env, que en este repo es PRODUCCIÓN.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { loadEnvFile } from 'node:process'
import { createClient } from '@supabase/supabase-js'
import { createSupabaseTicketRepository } from '../../server/modules/ticketing/supabaseTicketRepository.js'
import { OFFICIAL_APP_URL } from '../../server/lib/deploymentEnvironment.js'
import { eventHeroPath, headerDateFromDays, parseIssueArgs, USAGE } from './options.mjs'
import { renderGuestPdfs } from './render.mjs'

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.length === 0) {
  console.log(USAGE)
  process.exit(0)
}
const options = parseIssueArgs(argv, { readFile: (path) => readFileSync(path, 'utf8') })
if (options.errors.length) {
  for (const error of options.errors) console.error(`✗ ${error}`)
  console.error(`\n${USAGE}`)
  process.exit(1)
}

try {
  loadEnvFile()
} catch {
  // Las variables también pueden venir del entorno.
}
const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (en .env o el entorno).')
  process.exit(1)
}
const db = createClient(url, key, { auth: { persistSession: false } })
const repo = createSupabaseTicketRepository(db)
const actor = `script:guest-passes · ${options.actor || userInfo().username}`

function ok(result, what) {
  if (result.error) throw new Error(`${what}: ${result.error.message}`)
  return result.data
}

const event = ok(
  await db
    .from('events')
    .select('id, slug, title, status, venue, location, starts_at, rules')
    .eq('slug', options.event)
    .maybeSingle(),
  'evento',
)
if (!event) {
  console.error(`No existe el evento "${options.event}".`)
  process.exit(1)
}

if (options.listTypes) {
  const types = ok(
    await db.from('ticket_types').select('id, name, active').eq('event_id', event.id).order('created_at'),
    'tipos de entrada',
  )
  console.log(`${event.title} (${event.slug}) · estado ${event.status}\n`)
  for (const type of types) console.log(`${type.id}  ${type.active === false ? '(inactivo) ' : ''}${type.name}`)
  process.exit(0)
}

const type = ok(
  await db.from('ticket_types').select('id, name, event_id').eq('id', options.type).maybeSingle(),
  'tipo de entrada',
)
if (!type || type.event_id !== event.id) {
  console.error('Ese tipo de entrada no es de este evento (usá --list-types).')
  process.exit(1)
}

console.log(`${event.title} · ${type.name}`)
console.log(`Al escanear: ${options.label}${options.confirm ? '' : '  (ENSAYO)'}\n`)

// Cortesías vigentes por DNI, para reusar la de quien ya tiene.
const existing = new Map(
  (await repo.listGuestOrders(event.id))
    .filter((order) => order.status === 'aprobado')
    .map((order) => [order.dni, order]),
)

const report = []
for (const guest of options.guests) {
  const current = existing.get(guest.dni)
  if (current) {
    report.push({ guest, state: 'ya tenía cortesía (se rearma su PDF)', orderId: current.orderId })
    continue
  }
  if (!options.confirm) {
    report.push({ guest, state: 'se emitiría' })
    continue
  }
  try {
    const result = await repo.issueGuestTickets(
      { eventSlug: event.slug, ticketTypeId: type.id, guests: [guest], label: options.label },
      actor,
    )
    const issued = result?.issued?.[0]
    if (!issued?.order?.id) {
      const reason = result?.skipped?.[0]?.reason
      report.push({
        guest,
        state:
          reason === 'already_has_ticket'
            ? 'ya tiene una entrada comprada: no se emite cortesía'
            : `omitido (${reason ?? 'sin motivo'})`,
      })
      continue
    }
    // La puerta muestra en grande el credential_label (stationPerson en
    // server/routes/tickets.js). Es sólo texto: los accesos van por
    // credential_scopes. Con varias credenciales (ENTRENADOR = Espectador +
    // ENTRENADOR) se dejan las del tipo: la puerta las usa para distinguirlas.
    const tickets = issued.tickets ?? []
    if (tickets.length === 1) {
      ok(
        await db.from('tickets').update({ credential_label: options.label }).eq('id', tickets[0].id).select('id'),
        'rótulo de la credencial',
      )
    }
    report.push({ guest, state: 'emitida', orderId: issued.order.id })
  } catch (error) {
    report.push({
      guest,
      state: /cerrado/i.test(error.message)
        ? 'ERROR: el evento figura cerrado (falta la migración 20280111100000 en esta base)'
        : `ERROR: ${error.message}`,
    })
  }
}

for (const item of report) console.log(`- ${item.guest.fullName} (DNI ${item.guest.dni}): ${item.state}`)

if (!options.confirm) {
  console.log('\nENSAYO: no se escribió nada. Repetí con --confirm para emitir y armar los PDF.')
  process.exit(0)
}

const orderIds = report.map((item) => item.orderId).filter(Boolean)
if (!orderIds.length) {
  console.log('\nNo hay entradas para armar PDF.')
  process.exit(1)
}
const passes = await repo.listGuestPasses(event.id, orderIds)
// Sin rastro no se entregan, igual que en el panel.
await repo.recordAudit({
  action: 'ticket.guest_passes_exported',
  entityType: 'event',
  entityId: event.id,
  actorId: actor,
  metadata: {
    eventSlug: event.slug,
    requested: orderIds.length,
    orders: new Set(passes.map((pass) => pass.orderId)).size,
    tickets: passes.length,
    via: 'script',
  },
})

const heroPath = eventHeroPath(event)
const data = {
  appUrl: OFFICIAL_APP_URL,
  event: {
    slug: event.slug,
    title: event.title,
    date: headerDateFromDays(passes.flatMap((pass) => pass.accessDays ?? [])),
    dateISO: event.starts_at ? String(event.starts_at).slice(0, 10) : '',
    venue: event.venue || event.location || '',
    heroImageUrl: heroPath ? db.storage.from('event-media').getPublicUrl(heroPath).data.publicUrl : null,
  },
  passes,
}

const outDir = resolve(options.out || join('tmp', 'guest-passes', event.slug))
console.log('\nArmando los PDF…')
const pdfs = await renderGuestPdfs(data, outDir)
// Los QR en crudo, por si hay que rearmar sin volver a la base. Es tan
// sensible como las entradas: queda junto a los PDF, fuera de git.
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, '.passes.json'), JSON.stringify(data, null, 2))

console.log('')
for (const pdf of pdfs) {
  console.log(`${pdf.holder} · ${pdf.access} · ${pdf.dayLabel} · código de puerta ${pdf.gateCode}`)
  console.log(`  ${pdf.path}`)
}
console.log(`\nListo: ${pdfs.length} PDF en ${outDir}`)
