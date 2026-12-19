import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { FIXTURE_PATH } from './global-setup.js'
import { resolveLocalSupabase, seedHistoricalCheckIn } from './local-supabase.js'
import {
  assertScanResult,
  loginSecurityGate,
  markGateEntry,
  openSecurityGate,
  scanCredential,
  ticketCredentialScanValue,
  IDENTIFIED,
  assertMarkEntryHidden,
} from './security-gate-helpers.js'
import { navigateToTickets } from './ticket-purchase-helpers.js'

/**
 * Pase de 1 día a elección (`first_entry_day`).
 *
 * Es el caso de Pitbull 2026: "PÚBLICO GENERAL 1 DÍA (sea día 1 o día 2)".
 * Vale cualquiera de las jornadas marcadas y el primer ingreso lo traba a ese
 * día. Lo que se cubre de punta a punta, con la compra por la misma RPC del
 * sitio, la pantalla del comprador y la puerta de verdad:
 *
 * 1. Sin usar, entra en cualquier jornada y el primer ingreso traba ese día.
 * 2. Comprado "para el día 1", sin usar, el día 2 el comprador VE su QR y la
 *    puerta lo deja pasar (el bug: la billetera lo escondía como vencido).
 * 3. Trabado ayer, hoy no entra y el comprador ve "Credencial vencida".
 *
 * La puerta usa el reloj real: las jornadas se arman alrededor de hoy.
 */

let fixture
let admin
let organizationId

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  const supabase = resolveLocalSupabase()
  admin = createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await admin
    .from('events')
    .select('organization_id')
    .eq('id', fixture.ticketEventId)
    .single()
  if (error) throw new Error(error.message)
  organizationId = data.organization_id
})

// El evento del fixture lo comparten otros specs (la vidriera lista sus tipos
// activos y las compras leen sus jornadas). Lo que se crea acá se apaga o se
// borra al terminar, para que el spec siguiente encuentre el evento como estaba.
const createdTypeIds = []
const createdDayIds = []
test.afterAll(async () => {
  if (createdTypeIds.length) {
    await admin.from('ticket_types').update({ active: false }).in('id', createdTypeIds)
    // El vínculo tipo↔jornada se va con el tipo; la jornada, si nadie más la usa.
    await admin.from('ticket_type_days').delete().in('ticket_type_id', createdTypeIds)
  }
  for (const dayId of createdDayIds) {
    // Una jornada que ya tiene credenciales emitidas no se puede borrar: queda.
    await admin.from('event_days').delete().eq('id', dayId)
  }
})

function argentinaDate(offsetDays = 0) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(new Date())
  const [year, month, day] = today.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + offsetDays)).toISOString().slice(0, 10)
}

/** Medianoche de Argentina (UTC−3 todo el año) como instante. */
function argentinaMidnight(isoDate) {
  return new Date(`${isoDate}T03:00:00.000Z`).getTime()
}

/**
 * La jornada del evento del fixture para esa fecha. Si ya hay una, se reusa:
 * otros specs buscan "la jornada de hoy" y esperan una sola. Si no, se crea
 * con un índice propio de este spec.
 */
async function ensureDay(dayIndex, date, label) {
  const sameDate = await admin
    .from('event_days')
    .select('id')
    .eq('event_id', fixture.ticketEventId)
    .eq('date', date)
    .order('day_index')
    .limit(1)
    .maybeSingle()
  if (sameDate.error) throw new Error(sameDate.error.message)
  if (sameDate.data) return sameDate.data.id

  const existing = await admin
    .from('event_days')
    .select('id')
    .eq('event_id', fixture.ticketEventId)
    .eq('day_index', dayIndex)
    .maybeSingle()
  if (existing.error) throw new Error(existing.error.message)
  const query = existing.data
    ? admin.from('event_days').update({ date, label }).eq('id', existing.data.id)
    : admin.from('event_days').insert({ event_id: fixture.ticketEventId, day_index: dayIndex, label, date })
  const { data, error } = await query.select('id').single()
  if (error) throw new Error(error.message)
  // Solo se borran al final las que creó este spec, no las que ya existían.
  if (!existing.data) createdDayIds.push(data.id)
  return data.id
}

async function createFirstEntryType(name, dayIds) {
  const { data: type, error } = await admin
    .from('ticket_types')
    .insert({
      event_id: fixture.ticketEventId,
      name,
      price: 17000,
      manual_price: 15000,
      quota: 20,
      sort_order: 95,
      active: true,
      qr_validity_mode: 'first_entry_day',
      access_usage_mode: 'once_total',
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  createdTypeIds.push(type.id)

  const linked = await admin
    .from('ticket_type_days')
    .insert(dayIds.map((eventDayId) => ({ ticket_type_id: type.id, event_day_id: eventDayId })))
  if (linked.error) throw new Error(linked.error.message)

  const credentials = await admin.rpc('staff_merge_ticket_type_credentials', {
    p_event_slug: fixture.ticketEventSlug,
    p_credentials: [
      { ticketTypeId: type.id, credentials: [{ label: 'Pase 1 día', zoneScopes: ['gate_tickets'] }] },
    ],
  })
  if (credentials.error) throw new Error(credentials.error.message)
  return type.id
}

async function buyPaidTicket({ fullName, dni, ticketTypeId }) {
  const idempotencyKey = `e2e-first-entry-${randomUUID()}`
  const email = `${dni}@e2e.test`
  const { data, error } = await admin.rpc('create_ticket_order_v2', {
    p_event_slug: fixture.ticketEventSlug,
    p_attendees: [{ fullName, dni, ticketTypeId }],
    p_buyer: { name: fullName, email, provider: 'mercado_pago' },
    p_idempotency_key: idempotencyKey,
    p_access_token_hash: createHash('sha256').update(idempotencyKey).digest('hex'),
  })
  if (error) throw new Error(error.message)

  const orderId = data.order.id
  const paidOrder = await admin.from('ticket_orders').update({ status: 'aprobado' }).eq('id', orderId)
  if (paidOrder.error) throw new Error(paidOrder.error.message)
  const paidTickets = await admin.from('tickets').update({ status: 'pagada' }).eq('order_id', orderId)
  if (paidTickets.error) throw new Error(paidTickets.error.message)

  const { data: pass, error: readError } = await admin
    .from('tickets')
    .select('id, qr_token, gate_code, qr_validity_mode, valid_from, valid_until, access_activated_at')
    .eq('order_id', orderId)
    .single()
  if (readError) throw new Error(readError.message)
  return { reference: data.order.reference, email, pass }
}

async function readPass(ticketId) {
  const { data, error } = await admin
    .from('tickets')
    .select('qr_validity_mode, valid_from, valid_until, access_activated_at')
    .eq('id', ticketId)
    .single()
  if (error) throw new Error(error.message)
  return data
}

/** La pantalla pública "Ya compraste" con el código y el mail de la compra. */
async function openBuyerPass(page, { reference, email }) {
  await navigateToTickets(page, fixture.ticketEventSlug, { title: fixture.ticketEventTitle })
  await page.getByRole('button', { name: /ya compraste/i }).click()
  await page.getByLabel(/código de la compra/i).fill(reference)
  await page.getByLabel(/mail con el que compraste/i).fill(email)
  await page.getByRole('button', { name: /buscar mi entrada/i }).click()
  const confirmation = page.locator('.ticket-purchase--confirmation')
  await expect(confirmation).toBeVisible({ timeout: 15_000 })
  return confirmation
}

async function enterGate(page) {
  await openSecurityGate(page, fixture.ticketEventSlug)
  await loginSecurityGate(page, { email: fixture.gateEmail, password: fixture.gatePassword })
}

test.describe('Pase de 1 día a elección', () => {
  test.describe.configure({ timeout: 90_000, retries: 1 })

  test('sin usar entra cualquier jornada y el primer ingreso traba ese día', async ({ page }) => {
    const today = argentinaDate(0)
    const tomorrow = argentinaDate(1)
    const typeId = await createFirstEntryType('Pase 1 día a elección E2E', [
      await ensureDay(95, today, 'Día A E2E'),
      await ensureDay(96, tomorrow, 'Día B E2E'),
    ])
    const { reference, email, pass } = await buyPaidTicket({
      fullName: 'Elige Día',
      dni: '43222001',
      ticketTypeId: typeId,
    })

    // La foto de la entrada cubre las dos jornadas: así la billetera no la
    // da por vencida antes de tiempo.
    expect(pass.qr_validity_mode).toBe('first_entry_day')
    expect(new Date(pass.valid_until).getTime()).toBe(argentinaMidnight(argentinaDate(2)))

    const confirmation = await openBuyerPass(page, { reference, email })
    await expect(confirmation.locator('.ticket-pass-preview__gate-code')).toHaveText(pass.gate_code)
    await expect(confirmation).toContainText(/el primer ingreso lo deja válido sólo hasta el final de ese día/i)

    await enterGate(page)
    await scanCredential(page, ticketCredentialScanValue(pass.qr_token, fixture.ticketEventSlug))
    await assertScanResult(page, { outcome: IDENTIFIED, name: 'Elige Día' })
    await markGateEntry(page)

    // El ingreso trabó HOY: vence a la medianoche, no cuando terminaba el pase.
    const locked = await readPass(pass.id)
    expect(locked.access_activated_at).toBeTruthy()
    expect(new Date(locked.valid_from).getTime()).toBe(argentinaMidnight(today))
    expect(new Date(locked.valid_until).getTime()).toBe(argentinaMidnight(tomorrow))

    await scanCredential(page, pass.gate_code)
    await assertScanResult(page, { outcome: /ya ingresó/i, name: 'Elige Día' })
  })

  test('comprado para el día 1 y sin usar, el día 2 se ve el QR y entra', async ({ page }) => {
    const typeId = await createFirstEntryType('Pase 1 día (día 1 o 2) E2E', [
      await ensureDay(97, argentinaDate(-1), 'Día 1 E2E'),
      await ensureDay(98, argentinaDate(0), 'Día 2 E2E'),
    ])
    const { reference, email, pass } = await buyPaidTicket({
      fullName: 'Viene Domingo',
      dni: '43222002',
      ticketTypeId: typeId,
    })

    const confirmation = await openBuyerPass(page, { reference, email })
    await expect(confirmation.locator('.ticket-pass-preview--live')).toBeVisible()
    await expect(confirmation.locator('.ticket-pass-preview__gate-code')).toHaveText(pass.gate_code)
    await expect(confirmation).not.toContainText(/credencial vencida/i)

    await enterGate(page)
    await scanCredential(page, pass.gate_code)
    await assertScanResult(page, { outcome: IDENTIFIED, name: 'Viene Domingo' })
    await markGateEntry(page)
  })

  test('trabado ayer, hoy no entra y el comprador lo ve vencido', async ({ page }) => {
    const yesterday = argentinaDate(-1)
    const today = argentinaDate(0)
    const typeId = await createFirstEntryType('Pase 1 día usado E2E', [
      await ensureDay(99, yesterday, 'Ayer E2E'),
      await ensureDay(100, today, 'Hoy E2E'),
    ])
    const { reference, email, pass } = await buyPaidTicket({
      fullName: 'Entró Ayer',
      dni: '43222003',
      ticketTypeId: typeId,
    })

    // Lo mismo que deja la puerta cuando entra: el día trabado y su ingreso.
    const activatedAt = new Date(`${yesterday}T18:00:00.000Z`).toISOString()
    const lockedYesterday = await admin
      .from('tickets')
      .update({
        access_activated_at: activatedAt,
        valid_from: new Date(argentinaMidnight(yesterday)).toISOString(),
        valid_until: new Date(argentinaMidnight(today)).toISOString(),
      })
      .eq('id', pass.id)
    if (lockedYesterday.error) throw new Error(lockedYesterday.error.message)
    await seedHistoricalCheckIn({
      eventId: fixture.ticketEventId,
      organizationId,
      ticketId: pass.id,
      gate: 'Puerta',
      accessWindowKey: `event_day:${yesterday}`,
      scannedAt: activatedAt,
    })

    const confirmation = await openBuyerPass(page, { reference, email })
    await expect(confirmation).toContainText(/credencial vencida/i)
    await expect(confirmation.locator('.ticket-pass-preview--live')).toHaveCount(0)

    await enterGate(page)
    await scanCredential(page, ticketCredentialScanValue(pass.qr_token, fixture.ticketEventSlug))
    // La ficha se abre (la vista previa no juzga la vigencia: la decide el
    // ingreso), pero al confirmar el servidor lo rechaza y no queda registrado.
    await assertScanResult(page, { outcome: IDENTIFIED, name: 'Entró Ayer' })
    await page.locator('.station-confirm').getByRole('button', { name: /confirmar ingreso/i }).click()
    // Dice cuándo se usó (12/12): «Ya se usó el <día>» y por qué puerta entró.
    await expect(page.locator('.station-result')).toContainText(/ya se usó el/i, { timeout: 10_000 })
    await expect(page.locator('.station-result')).toContainText(/ingresó el .+ por puerta/i)
    await assertMarkEntryHidden(page)
    const { count } = await admin
      .from('check_ins')
      .select('id', { count: 'exact', head: true })
      .eq('ticket_id', pass.id)
      .eq('access_window_key', `event_day:${argentinaDate(0)}`)
    expect(count).toBe(0)
  })
})
