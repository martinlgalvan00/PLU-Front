#!/usr/bin/env node
/**
 * dev-seed-day-change.mjs — PLU ARG
 *
 * Datos para ver "Cambiar día" en Mi cuenta → Mis entradas, contra el
 * Supabase LOCAL (nunca la base hosteada del `.env`):
 *
 *   - Evento `demo-cambio-dia`, jornadas 12 y 13 de diciembre de 2026.
 *   - Un pase de 1 día a elección (se puede mover) y uno de 2 días (no).
 *   - Una atleta con mail verificado que compró ambos, con el pago acreditado.
 *
 * Es idempotente: si ya existe, vuelve a dejar las entradas sin día elegido.
 *
 *   node scripts/dev-seed-day-change.mjs
 *   npm run dev:local        # y entrar con las credenciales que imprime
 */

import { createHash, randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { resolveLocalSupabase } from '../e2e/local-supabase.js'
import { LOCAL_WEB_URL } from '../e2e/local-env.js'
import { hashPassword } from '../server/services/passwordService.js'

const SLUG = 'demo-cambio-dia'
const EMAIL = 'cambio.dia@local.test'
const PASSWORD = 'cambio-de-dia-2026'
const DNI = '41222333'

const supabase = resolveLocalSupabase()
const admin = createClient(supabase.url, supabase.serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
})

function must({ data, error }, what) {
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}

async function ensureEvent() {
  const existing = must(
    await admin.from('events').select('id').eq('slug', SLUG).maybeSingle(),
    'leer evento',
  )
  if (existing) return existing.id
  return must(
    await admin
      .from('events')
      .insert({
        slug: SLUG,
        title: 'Demo cambio de día',
        venue: 'Sede de prueba',
        location: 'Banfield, Buenos Aires',
        starts_at: '2026-12-12T10:00:00-03:00',
        ends_at: '2026-12-13T20:00:00-03:00',
        published: true,
        status: 'inscripcion_abierta',
        currency: 'ARS',
        rules: { ticketsEnabled: true },
      })
      .select('id')
      .single(),
    'crear evento',
  ).id
}

async function ensureDays(eventId) {
  const ids = []
  for (const [dayIndex, label, date] of [
    [0, 'Día 1', '2026-12-12'],
    [1, 'Día 2', '2026-12-13'],
  ]) {
    must(
      await admin
        .from('event_days')
        .upsert({ event_id: eventId, day_index: dayIndex, label, date }, { onConflict: 'event_id,day_index' }),
      'crear jornada',
    )
    ids.push(
      must(
        await admin.from('event_days').select('id').eq('event_id', eventId).eq('day_index', dayIndex).single(),
        'leer jornada',
      ).id,
    )
  }
  return ids
}

async function ensureType(eventId, dayIds, { name, price, sortOrder, mode }) {
  const found = must(
    await admin.from('ticket_types').select('id').eq('event_id', eventId).eq('name', name).maybeSingle(),
    'leer tipo',
  )
  const id =
    found?.id ??
    must(
      await admin
        .from('ticket_types')
        .insert({
          event_id: eventId,
          name,
          price,
          quota: 50,
          sort_order: sortOrder,
          active: true,
          qr_validity_mode: mode,
          access_usage_mode: 'once_total',
        })
        .select('id')
        .single(),
      'crear tipo',
    ).id
  must(
    await admin
      .from('ticket_type_days')
      .upsert(dayIds.map((eventDayId) => ({ ticket_type_id: id, event_day_id: eventDayId })), {
        onConflict: 'ticket_type_id,event_day_id',
        ignoreDuplicates: true,
      }),
    'vincular jornadas',
  )
  return id
}

async function ensureAthlete() {
  const found = must(
    await admin.from('athletes').select('id').eq('email', EMAIL).maybeSingle(),
    'leer atleta',
  )
  const row = {
    full_name: 'Camila Cambio',
    document_id: DNI,
    email: EMAIL,
    status: 'registrado',
    birth_date: '1994-05-18',
    sex: 'Femenino',
    gym: 'PLU Test Team',
    phone: '+5491100000000',
    country: 'Argentina',
    province: 'Buenos Aires',
    city: 'CABA',
    division: 'Open',
    category: 'Raw',
    estimated_weight: 60,
    email_verified_at: new Date().toISOString(),
  }
  let athleteId = found?.id
  if (athleteId) {
    must(await admin.from('athletes').update(row).eq('id', athleteId), 'actualizar atleta')
  } else {
    athleteId = must(await admin.from('athletes').insert(row).select('id').single(), 'crear atleta').id
  }
  // La clave vive aparte del perfil (athlete_credentials), no en la fila del atleta.
  must(
    await admin
      .from('athlete_credentials')
      .upsert({ athlete_id: athleteId, password_hash: await hashPassword(PASSWORD) }, { onConflict: 'athlete_id' }),
    'guardar clave',
  )
  return athleteId
}

async function buy(athleteId, attendees) {
  const key = `dev-seed-day-change-${randomUUID()}`
  const order = must(
    await admin.rpc('create_ticket_order_v2', {
      p_event_slug: SLUG,
      p_attendees: attendees,
      p_buyer: { name: 'Camila Cambio', email: EMAIL, provider: 'mercado_pago' },
      p_idempotency_key: key,
      p_access_token_hash: createHash('sha256').update(key).digest('hex'),
    }),
    'comprar',
  ).order
  must(
    await admin.from('ticket_orders').update({ status: 'aprobado', buyer_athlete_id: athleteId }).eq('id', order.id),
    'acreditar orden',
  )
  must(await admin.from('tickets').update({ status: 'pagada' }).eq('order_id', order.id), 'acreditar entradas')
  return order.reference
}

const eventId = await ensureEvent()
const dayIds = await ensureDays(eventId)
const oneDay = await ensureType(eventId, dayIds, {
  name: 'PÚBLICO GENERAL 1 DÍA (sea día 1 o día 2)',
  price: 17000,
  sortOrder: 0,
  mode: 'first_entry_day',
})
const twoDays = await ensureType(eventId, dayIds, {
  name: 'PÚBLICO GENERAL 2 DÍAS',
  price: 28000,
  sortOrder: 1,
  mode: 'event_days',
})
const athleteId = await ensureAthlete()

// Entradas anteriores de esta demo fuera: se vuelve a empezar sin día elegido.
const old = must(await admin.from('ticket_orders').select('id').eq('event_id', eventId), 'leer órdenes')
if (old.length) {
  const ids = old.map((order) => order.id)
  must(await admin.from('tickets').delete().in('order_id', ids), 'limpiar entradas')
  must(await admin.from('ticket_orders').delete().in('id', ids), 'limpiar órdenes')
}

/**
 * Como competidora: afiliación vigente + inscripción confirmada con división,
 * categoría, peso, modalidad y tanda. Es lo que ve seguridad al escanear la
 * credencial (Mi cuenta → Credencial → "Mostrar en la puerta").
 */
async function ensureCompetitor(athleteId, eventId, dayId) {
  must(
    await admin.from('memberships').upsert(
      {
        athlete_id: athleteId,
        year: '2026',
        status: 'activa',
        start_date: '2026-01-15',
        expiration_date: '2027-01-31',
        member_code: 'PLU-ARG-2026-0042',
      },
      { onConflict: 'athlete_id,year' },
    ),
    'afiliación',
  )
  const platform = must(
    await admin
      .from('event_platforms')
      .upsert({ event_id: eventId, name: 'Plataforma 1', sort_order: 0 }, { onConflict: 'event_id,name' })
      .select('id')
      .single(),
    'plataforma',
  )
  const session = must(
    await admin
      .from('event_sessions')
      .upsert(
        {
          event_id: eventId,
          event_day_id: dayId,
          name: 'Tanda 1',
          platform: 'Plataforma 1',
          platform_id: platform.id,
          weigh_in_at: '2026-12-12T08:30:00-03:00',
          starts_at: '2026-12-12T11:00:00-03:00',
          sort_order: 0,
        },
        { onConflict: 'event_id,name' },
      )
      .select('id')
      .single(),
    'tanda',
  )
  must(
    await admin.from('event_registrations').upsert(
      {
        athlete_id: athleteId,
        event_id: eventId,
        division: 'Open',
        category: 'Raw',
        status: 'confirmada',
        bodyweight_kg: 59.4,
        declared_weight_class: '60',
        modalities: ['full_power'],
        is_first_meet: false,
        competition_best_total_kg: 285,
        event_day_id: dayId,
        event_session_id: session.id,
      },
      { onConflict: 'event_id,athlete_id' },
    ),
    'inscripción',
  )
}
await ensureCompetitor(athleteId, eventId, dayIds[0])

const refs = [
  await buy(athleteId, [
    { fullName: 'Camila Cambio', dni: DNI, ticketTypeId: oneDay },
    { fullName: 'Santi Cambio', dni: '41222334', ticketTypeId: oneDay },
  ]),
  await buy(athleteId, [{ fullName: 'Rocío Dos Días', dni: '41222335', ticketTypeId: twoDays }]),
]

console.log('\n──────── Demo "Cambiar día" (base local) ────────')
console.log(`  Login        ${LOCAL_WEB_URL}/login`)
console.log(`  Mail         ${EMAIL}`)
console.log(`  Clave        ${PASSWORD}`)
console.log(`  Compras      ${refs.join('  ')}`)
console.log('  Después: Mi cuenta → Mis entradas  ·  Credencial (competidora, Open/Raw/60 kg)')
console.log('─────────────────────────────────────────────────\n')
