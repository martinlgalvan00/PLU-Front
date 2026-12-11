#!/usr/bin/env node
/**
 * audit-account-ticket-visibility.mjs — PLU ARG
 *
 * SOLO LECTURA. ¿Cada entrada pagada aparece en "Mis entradas" de la cuenta
 * que corresponde? Corre el mismo código de GET /api/tickets/mine
 * (listTicketsForAccount + serializeAccountTickets) contra la base del .env,
 * cuenta por cuenta. Pensado para correr antes y después de un pase a main.
 *
 * Una entrada la ve:
 * - la cuenta dueña de la orden (buyer_athlete_id / buyer_staff_user_id);
 * - si la orden no tiene dueño, la cuenta de atleta con ese mail CONFIRMADO;
 * - además, sin QR, la cuenta con el DNI del titular.
 *
 * No imprime mails, nombres ni documentos: conteos y referencias TORD.
 * Sale con código 1 si alguna entrada que debería verse no aparece.
 *
 * Uso:
 *   node scripts/audit-account-ticket-visibility.mjs
 *   node scripts/audit-account-ticket-visibility.mjs --event pitbull-classic-2026
 */

import { loadEnvFile } from 'node:process'

try {
  loadEnvFile()
} catch {
  // Las variables también pueden venir del entorno del proceso.
}

const { applyDeploymentEnvironmentDefaults } = await import('../server/lib/deploymentEnvironment.js')
applyDeploymentEnvironmentDefaults(process.env)

const { getPrisma, disconnectPrisma } = await import('../server/lib/prisma.js')
const { getSupabaseAdmin } = await import('../server/lib/supabaseAdmin.js')
const { createSupabaseTicketRepository } = await import('../server/modules/ticketing/supabaseTicketRepository.js')
const { serializeAccountTickets, documentKey } = await import('../server/modules/ticketing/accountTickets.js')

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1 || !process.argv[index + 1]) return fallback
  return process.argv[index + 1]
}

const eventFilter = arg('event')
const client = getSupabaseAdmin()
if (!client) {
  console.error('Falta la configuración de Supabase.')
  process.exit(2)
}
const prisma = getPrisma()
const repository = createSupabaseTicketRepository(client)

async function readAll(table, columns, scope = (query) => query) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await scope(client.from(table).select(columns)).range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

const groupBy = (rows, key) => {
  const map = new Map()
  for (const row of rows) {
    const value = key(row)
    if (value) map.set(value, [...(map.get(value) ?? []), row])
  }
  return map
}

try {
  const orders = (
    await readAll(
      'ticket_orders',
      'id, reference, buyer_email, buyer_athlete_id, buyer_staff_user_id, event:events(slug)',
      (query) => query.eq('status', 'aprobado'),
    )
  ).filter((order) => !eventFilter || order.event?.slug === eventFilter)
  const tickets = await readAll('tickets', 'id, order_id, status, attendee_document_key')
  const athletes = await readAll('athletes', 'id, email, email_verified_at, document_id')
  const staff = await prisma.user.findMany({ select: { id: true, email: true } })

  const ticketsByOrder = groupBy(tickets, (ticket) => ticket.order_id)
  const athleteById = new Map(athletes.map((athlete) => [athlete.id, athlete]))
  const athletesByEmail = groupBy(athletes, (athlete) => athlete.email?.trim().toLowerCase())
  const athletesByDocument = groupBy(athletes, (athlete) => documentKey(athlete.document_id))
  const staffById = new Map(staff.map((user) => [user.id, user]))
  const staffEmails = new Set(staff.map((user) => user.email?.trim().toLowerCase()).filter(Boolean))

  const athleteAccount = (athlete) => ({
    kind: 'athlete',
    id: athlete.id,
    email: athlete.email?.trim().toLowerCase() ?? null,
    emailVerified: Boolean(athlete.email_verified_at),
    documentKeys: [documentKey(athlete.document_id)].filter(Boolean),
  })
  const views = new Map()
  async function mine(account) {
    const key = `${account.kind}:${account.id}`
    if (!views.has(key)) views.set(key, serializeAccountTickets(await repository.listTicketsForAccount(account)))
    return views.get(key)
  }

  const tally = new Map()
  const bump = (label, amount = 1) => tally.set(label, (tally.get(label) ?? 0) + amount)
  const review = []
  let missingTotal = 0

  for (const order of orders) {
    const paid = (ticketsByOrder.get(order.id) ?? []).filter((ticket) => ticket.status === 'pagada')
    if (!paid.length) continue
    let account = null
    let via = null
    if (order.buyer_athlete_id) {
      const athlete = athleteById.get(order.buyer_athlete_id)
      if (athlete) [account, via] = [athleteAccount(athlete), 'cuenta dueña (atleta)']
      else review.push(`${order.reference}: la cuenta de atleta dueña ya no existe`)
    } else if (order.buyer_staff_user_id) {
      const user = staffById.get(order.buyer_staff_user_id)
      if (user) {
        account = { kind: 'staff', id: user.id, email: user.email?.toLowerCase() ?? null, emailVerified: false, documentKeys: [] }
        via = 'cuenta dueña (panel)'
      } else review.push(`${order.reference}: la cuenta de panel dueña ya no existe`)
    } else {
      const email = order.buyer_email?.trim().toLowerCase()
      const candidates = athletesByEmail.get(email) ?? []
      const confirmed = candidates.find((athlete) => athlete.email_verified_at)
      if (confirmed) [account, via] = [athleteAccount(confirmed), 'mail confirmado (compra sin cuenta)']
      else if (candidates.length) {
        bump('cuenta con ese mail SIN confirmar: la ve al confirmar', paid.length)
        review.push(`${order.reference}: la cuenta con ese mail no lo confirmó`)
      } else if (staffEmails.has(email)) {
        bump('solo hay cuenta de panel con ese mail: no reclama por mail', paid.length)
        review.push(`${order.reference}: mail de una cuenta de panel`)
      } else bump('comprador sin cuenta: la ve al crearla y confirmar el mail', paid.length)
    }

    if (account) {
      const view = await mine(account)
      const shown = new Map(view.orders.flatMap((entry) => entry.tickets).map((ticket) => [ticket.id, ticket]))
      const missing = paid.filter((ticket) => !shown.has(ticket.id))
      if (missing.length) {
        missingTotal += missing.length
        review.push(`${order.reference}: ${missing.length}/${paid.length} NO aparecen en Mis entradas (${via})`)
      }
      for (const ticket of paid.filter((item) => shown.has(item.id))) {
        const seen = shown.get(ticket.id)
        bump(`visible — ${via}`)
        if (seen.qr_token || seen.signed_credential) bump('  con QR ya visible')
        else if (seen.pass_sealed) bump(`  QR sellado hasta ${seen.reveal_at}`)
        else bump(`  sin QR (${seen.credential_state ?? seen.status})`)
      }
    }
    for (const ticket of paid) {
      const holders = (athletesByDocument.get(ticket.attendee_document_key) ?? []).filter(
        (athlete) => athlete.id !== account?.id,
      )
      if (holders.length) bump('además la ve, sin QR, la cuenta del titular por DNI')
    }
  }

  const paidCount = orders.reduce(
    (sum, order) => sum + (ticketsByOrder.get(order.id) ?? []).filter((ticket) => ticket.status === 'pagada').length,
    0,
  )
  console.log(`Órdenes acreditadas: ${orders.length} · entradas pagadas: ${paidCount}${eventFilter ? ` · evento ${eventFilter}` : ''}`)
  for (const [label, count] of [...tally].sort()) console.log(String(count).padStart(5), label)
  console.log(`A revisar: ${review.length}`)
  for (const line of review) console.log(`  ${line}`)
  if (missingTotal > 0) {
    console.error(`FALLA: ${missingTotal} entradas pagadas no aparecen en la cuenta que debería verlas.`)
    process.exitCode = 1
  }
} finally {
  await disconnectPrisma?.()
}
