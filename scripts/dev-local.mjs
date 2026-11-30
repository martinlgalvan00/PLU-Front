#!/usr/bin/env node
/**
 * dev-local.mjs — PLU ARG
 *
 * Levanta la app completa (API + web) contra el Supabase LOCAL de Docker, con
 * pagos simulados y sin integraciones reales. Es el mismo entorno que usan los
 * E2E (e2e/local-env.js), así que lo que se ve acá es lo que testea Playwright.
 *
 * Nunca toca la base hosteada del `.env`: Supabase sale de `npx supabase status`.
 *
 * Uso:
 *   npm run dev:local            # levanta API (3011) y web (5183)
 *   npm run dev:local -- --seed  # además crea un evento de prueba con entradas
 *                                # pagas, un pase de 1 día a elección y una
 *                                # cuenta de puerta, e imprime cómo entrar.
 *
 * Prerrequisito: `npx supabase start` (Docker Desktop prendido).
 */

import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { resolveLocalSupabase } from '../e2e/local-supabase.js'
import {
  LOCAL_API_URL,
  LOCAL_WEB_URL,
  buildLocalServerEnv,
  buildLocalWebEnv,
} from '../e2e/local-env.js'
import { buildSecurityGatePath } from '../src/lib/securityGateRoute.js'
import { TICKETS_PATH } from '../src/lib/ticketsRoute.js'

const seed = process.argv.includes('--seed')

let supabase
try {
  supabase = resolveLocalSupabase()
} catch (error) {
  console.error('No encontré el Supabase local. Prendé Docker y corré `npx supabase start`.')
  console.error(error.message)
  process.exit(1)
}

function argentinaDate(offsetDays = 0) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(new Date())
  const [year, month, day] = today.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + offsetDays)).toISOString().slice(0, 10)
}

/** Compra paga por la misma RPC del sitio. Devuelve lo que necesita el comprador. */
async function buyPaid(admin, eventSlug, { fullName, dni, ticketTypeId }) {
  const key = `dev-local-${randomUUID()}`
  const email = `${dni}@local.test`
  const { data, error } = await admin.rpc('create_ticket_order_v2', {
    p_event_slug: eventSlug,
    p_attendees: [{ fullName, dni, ticketTypeId }],
    p_buyer: { name: fullName, email, provider: 'mercado_pago' },
    p_idempotency_key: key,
    p_access_token_hash: createHash('sha256').update(key).digest('hex'),
  })
  if (error) throw new Error(error.message)
  const orderId = data.order.id
  await admin.from('ticket_orders').update({ status: 'aprobado' }).eq('id', orderId)
  await admin.from('tickets').update({ status: 'pagada' }).eq('order_id', orderId)
  const { data: pass } = await admin
    .from('tickets')
    .select('gate_code, qr_token')
    .eq('order_id', orderId)
    .order('is_primary_credential', { ascending: false })
    .limit(1)
    .single()
  return { fullName, reference: data.order.reference, email, gateCode: pass?.gate_code, qrToken: pass?.qr_token }
}

/**
 * El suite E2E borra al arrancar todo lo que empieza con `e2e-` (eventos y
 * cuentas de staff). Los datos de esta demo pasan a `demo-` para sobrevivir a
 * una corrida de tests en el medio.
 */
async function promoteToDemo(admin, fixture) {
  const slug = fixture.ticketEventSlug.replace(/^e2e-/, 'demo-')
  const title = fixture.ticketEventTitle.replace(/^E2E /, 'Demo ')
  const renamed = await admin.from('events').update({ slug, title }).eq('id', fixture.ticketEventId)
  if (renamed.error) throw new Error(renamed.error.message)

  const { createPrisma } = await import('../e2e/staff-fixture.js')
  const prisma = createPrisma()
  const emails = {}
  try {
    await prisma.eventSecurityZone.updateMany({
      where: { eventId: fixture.ticketEventId },
      data: { eventSlug: slug },
    })
    for (const key of ['gateEmail', 'warmupEmail', 'adminEmail']) {
      const from = fixture[key]
      if (!from) continue
      const to = from.replace(/^e2e-/, 'demo-')
      await prisma.user.updateMany({
        where: { email: from },
        data: { email: to, ...(key === 'adminEmail' ? {} : { eventSlug: slug }) },
      })
      emails[key] = to
    }
  } finally {
    await prisma.$disconnect()
  }
  return { ...fixture, ...emails, ticketEventSlug: slug, ticketEventTitle: title }
}

async function seedDemo() {
  const { default: globalSetup, FIXTURE_PATH } = await import('../e2e/global-setup.js')
  await globalSetup()
  const admin = createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const fixture = await promoteToDemo(admin, JSON.parse(await readFile(FIXTURE_PATH, 'utf8')))

  // Pase de 1 día a elección: ayer y hoy, como "sea día 1 o día 2" el día 2.
  const days = []
  for (const [dayIndex, offset, label] of [
    [80, -1, 'Día 1 (ayer)'],
    [81, 0, 'Día 2 (hoy)'],
  ]) {
    // Una sola jornada por fecha: si el fixture ya tiene la de hoy, se reusa.
    const { data: sameDate } = await admin
      .from('event_days')
      .select('id')
      .eq('event_id', fixture.ticketEventId)
      .eq('date', argentinaDate(offset))
      .limit(1)
      .maybeSingle()
    if (sameDate) {
      days.push(sameDate.id)
      continue
    }
    const { data } = await admin
      .from('event_days')
      .upsert(
        { event_id: fixture.ticketEventId, day_index: dayIndex, label, date: argentinaDate(offset) },
        { onConflict: 'event_id,day_index' },
      )
      .select('id')
      .single()
    days.push(data.id)
  }
  const { data: oneDay, error: typeError } = await admin
    .from('ticket_types')
    .insert({
      event_id: fixture.ticketEventId,
      name: 'Público 1 día (sea día 1 o día 2)',
      price: 17000,
      manual_price: 15000,
      quota: 50,
      sort_order: 5,
      active: true,
      qr_validity_mode: 'first_entry_day',
      access_usage_mode: 'once_total',
    })
    .select('id')
    .single()
  if (typeError) throw new Error(typeError.message)
  await admin
    .from('ticket_type_days')
    .insert(days.map((eventDayId) => ({ ticket_type_id: oneDay.id, event_day_id: eventDayId })))
  await admin.rpc('staff_merge_ticket_type_credentials', {
    p_event_slug: fixture.ticketEventSlug,
    p_credentials: [
      { ticketTypeId: oneDay.id, credentials: [{ label: 'Pase 1 día', zoneScopes: ['gate_tickets'] }] },
    ],
  })

  const buyers = [
    await buyPaid(admin, fixture.ticketEventSlug, {
      fullName: 'Ana General',
      dni: '40100200',
      ticketTypeId: fixture.generalTypeId,
    }),
    await buyPaid(admin, fixture.ticketEventSlug, {
      fullName: 'Santi Domingo',
      dni: '40100201',
      ticketTypeId: oneDay.id,
    }),
  ]
  return { fixture, buyers }
}

function line(label, value) {
  console.log(`  ${label.padEnd(18)} ${value}`)
}

function printSeed({ fixture, buyers }) {
  const ticketsUrl = `${LOCAL_WEB_URL}${TICKETS_PATH}?evento=${encodeURIComponent(fixture.ticketEventSlug)}`
  console.log('\n──────────────── Datos de prueba (base local) ────────────────')
  line('Evento', fixture.ticketEventTitle)
  line('Entradas', ticketsUrl)
  line('Puerta', `${LOCAL_WEB_URL}${buildSecurityGatePath(fixture.ticketEventSlug)}`)
  line('Usuario puerta', fixture.gateEmail)
  line('Clave puerta', fixture.gatePassword)
  if (fixture.adminEmail) {
    line('Panel admin', `${LOCAL_WEB_URL}/admin`)
    line('Usuario admin', fixture.adminEmail)
    line('Clave admin', fixture.adminPassword)
  }
  console.log('\n  Compras pagas (en Entradas → "¿Ya compraste?"):')
  for (const buyer of buyers) {
    console.log(
      `   · ${buyer.fullName.padEnd(14)} código ${buyer.reference}  mail ${buyer.email}  puerta ${buyer.gateCode}`,
    )
  }
  console.log('\n  En la puerta, modo "Código": tipeá el código de puerta o pegá')
  console.log(`  /?credencial=<qr_token>&tipo=ticket&evento=${fixture.ticketEventSlug}`)
  console.log('──────────────────────────────────────────────────────────────\n')
}

/**
 * `shell` sólo para `npx` en Windows (es un .cmd). Node va directo: con shell,
 * "C:\Program Files\nodejs\node.exe" se corta en el espacio.
 */
function run(name, command, args, env, { shell = false } = {}) {
  const child = spawn(command, args, { env, shell, stdio: ['ignore', 'pipe', 'pipe'] })
  const prefix = name === 'api' ? '\x1b[35m[api]\x1b[0m ' : '\x1b[36m[web]\x1b[0m '
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      for (const text of String(chunk).split(/\r?\n/)) if (text.trim()) process.stdout.write(`${prefix}${text}\n`)
    })
  }
  return child
}

if (seed) {
  try {
    printSeed(await seedDemo())
  } catch (error) {
    console.error('No se pudieron crear los datos de prueba:', error.message)
    process.exit(1)
  }
}

const children = [
  run('api', process.execPath, ['server/index.js'], buildLocalServerEnv(supabase)),
  run(
    'web',
    'npx',
    ['vite', '--port', String(new URL(LOCAL_WEB_URL).port), '--strictPort'],
    buildLocalWebEnv(supabase),
    { shell: process.platform === 'win32' },
  ),
]

console.log(`App local: ${LOCAL_WEB_URL}  ·  API: ${LOCAL_API_URL}  (Ctrl+C para cortar)`)

function shutdown(code = 0) {
  for (const child of children) child.kill()
  process.exit(code)
}
process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
for (const child of children) {
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`Un proceso terminó con código ${code}; corto el resto.`)
      shutdown(code)
    }
  })
}
