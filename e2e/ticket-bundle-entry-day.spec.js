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
 * Pase de 1 día con DOS QRs (Espectador + ENTRENADOR), de punta a punta.
 *
 * Una compra, dos credenciales, UNA entrada (20271203100000): el primer
 * ingreso de cualquiera de los dos QRs fija el día de los dos. Lo que se
 * cubre, con la compra por la misma RPC del sitio, la puerta de verdad y la
 * pantalla del comprador:
 *
 * 1. Se escanea sólo el de espectador: el de entrenador queda con ese día
 *    fijado, la puerta lo explica al escanearlo y ese mismo día entra una vez
 *    en la entrada en calor.
 * 2. El espectador entró ayer y el de entrenador nunca se escaneó: hoy no
 *    entra, la puerta dice con cuál QR se fijó el día y el comprador ve los
 *    dos vencidos.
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

// El evento del fixture lo comparten otros specs: lo que se crea acá se apaga
// o se borra al terminar.
const createdTypeIds = []
const createdDayIds = []
test.afterAll(async () => {
  if (createdTypeIds.length) {
    await admin.from('ticket_types').update({ active: false }).in('id', createdTypeIds)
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

/** Reusa la jornada de esa fecha si existe (otros specs esperan una sola). */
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
  if (!existing.data) createdDayIds.push(data.id)
  return data.id
}

/** "Entrenador 1 día": una jornada a elección, dos credenciales. */
async function createCoachDayPassType(name, dayIds) {
  const { data: type, error } = await admin
    .from('ticket_types')
    .insert({
      event_id: fixture.ticketEventId,
      name,
      price: 25000,
      manual_price: 25000,
      quota: 20,
      sort_order: 96,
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
      {
        ticketTypeId: type.id,
        credentials: [
          { label: 'Espectador', zoneScopes: ['gate_tickets'] },
          { label: 'ENTRENADOR', zoneScopes: ['athletes_coaches'] },
        ],
      },
    ],
  })
  if (credentials.error) throw new Error(credentials.error.message)
  return type.id
}

/** Compra pagada; devuelve las dos credenciales del juego. */
async function buyCoachPass({ fullName, dni, ticketTypeId }) {
  const idempotencyKey = `e2e-bundle-day-${randomUUID()}`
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

  const { data: rows, error: readError } = await admin
    .from('tickets')
    .select('id, qr_token, gate_code, credential_label, bundle_id')
    .eq('order_id', orderId)
  if (readError) throw new Error(readError.message)
  const spectator = rows.find((row) => row.credential_label === 'Espectador')
  const coach = rows.find((row) => row.credential_label === 'ENTRENADOR')
  return { reference: data.order.reference, email, spectator, coach }
}

async function readPass(ticketId) {
  const { data, error } = await admin
    .from('tickets')
    .select('valid_from, valid_until, access_activated_at')
    .eq('id', ticketId)
    .single()
  if (error) throw new Error(error.message)
  return data
}

async function enterGate(page) {
  await openSecurityGate(page, fixture.ticketEventSlug)
  await loginSecurityGate(page, { email: fixture.gateEmail, password: fixture.gatePassword })
}

test.describe('Pase de 1 día con dos QRs', () => {
  test.describe.configure({ timeout: 120_000, retries: 1 })

  test('escanear sólo el de espectador fija el día de los dos', async ({ page }) => {
    const today = argentinaDate(0)
    const tomorrow = argentinaDate(1)
    const typeId = await createCoachDayPassType('Entrenador 1 día E2E', [
      await ensureDay(101, today, 'Día A juego E2E'),
      await ensureDay(102, tomorrow, 'Día B juego E2E'),
    ])
    const { spectator, coach, reference, email } = await buyCoachPass({
      fullName: 'Coach Juego',
      dni: '43333001',
      ticketTypeId: typeId,
    })
    expect(spectator.bundle_id).toBeTruthy()
    expect(coach.bundle_id).toBe(spectator.bundle_id)

    // Antes del primer ingreso, la puerta avisa que este escaneo fija el día.
    await enterGate(page)
    await scanCredential(page, ticketCredentialScanValue(spectator.qr_token, fixture.ticketEventSlug))
    await assertScanResult(page, { outcome: IDENTIFIED, name: 'Coach Juego' })
    // El puesto de Seguridad no dibuja el bloque "Misma entrada · 2 QRs" de la
    // mesa: lo que importa del juego —que este ingreso fija el día de los dos—
    // se verifica en la base.
    await markGateEntry(page)

    // El QR de entrenador —que nadie escaneó— quedó fijado HOY, foto incluida.
    const coachPass = await readPass(coach.id)
    expect(coachPass.access_activated_at).toBeTruthy()
    expect(new Date(coachPass.valid_from).getTime()).toBe(argentinaMidnight(today))
    expect(new Date(coachPass.valid_until).getTime()).toBe(argentinaMidnight(tomorrow))

    // En la puerta del público el ENTRENADOR entra con el Espectador de su
    // juego (#292): como ese ya entró hoy, es la misma persona y no pasa de
    // nuevo. Que entra hoy con el día fijado por el par se prueba al final, en
    // su zona.
    await scanCredential(page, coach.gate_code)
    await assertScanResult(page, { outcome: /ya ingresó/i, name: 'Coach Juego' })
    await assertMarkEntryHidden(page)

    // El comprador, con sólo el espectador escaneado: el QR de ENTRENADOR
    // sigue a la vista (todavía tiene que mostrarlo) y el juego dice el día.
    await navigateToTickets(page, fixture.ticketEventSlug, { title: fixture.ticketEventTitle })
    await page.getByRole('button', { name: /ya compraste/i }).click()
    await page.getByLabel(/código de la compra/i).fill(reference)
    await page.getByLabel(/mail con el que compraste/i).fill(email)
    await page.getByRole('button', { name: /buscar mi entrada/i }).click()
    const confirmation = page.locator('.ticket-purchase--confirmation')
    await expect(confirmation).toBeVisible({ timeout: 15_000 })
    const summary = confirmation.locator('.ticket-bundle-summary')
    await expect(summary).toContainText('Una entrada · 2 QRs')
    await expect(summary).toContainText(/Día fijado: hoy/)
    await expect(summary).toContainText(/Ya entraste con el QR de Espectador/)
    await confirmation.getByRole('button', { name: /entrenador/i }).first().click()
    await expect(confirmation.locator('.ticket-pass-preview--live')).toHaveCount(1)
    await expect(confirmation).not.toContainText(/credencial vencida/i)

    // Y ese mismo día entra una vez en su puesto (la entrada en calor).
    const warmUp = await admin.rpc('staff_check_in_ticket', {
      p_qr_token: coach.qr_token,
      p_gate: 'Entrada en calor',
      p_actor: 'e2e',
      p_zone_scope: 'athletes_coaches',
    })
    expect(warmUp.error).toBeNull()
    expect(warmUp.data.checkIn.access_window_key).toBe(`event_day:${today}`)
  })

  test('el espectador entró ayer: el QR de entrenador nunca escaneado no entra hoy', async ({ page }) => {
    const yesterday = argentinaDate(-1)
    const today = argentinaDate(0)
    const typeId = await createCoachDayPassType('Entrenador 1 día usado E2E', [
      await ensureDay(103, yesterday, 'Ayer juego E2E'),
      await ensureDay(104, today, 'Hoy juego E2E'),
    ])
    const { reference, email, spectator, coach } = await buyCoachPass({
      fullName: 'Coach Ayer',
      dni: '43333002',
      ticketTypeId: typeId,
    })

    // Lo que deja la puerta cuando entra el espectador ayer. Se escribe SÓLO
    // en su fila, a propósito: la red de seguridad de la tabla tiene que
    // arrastrar al QR de entrenador.
    const activatedAt = new Date(`${yesterday}T18:00:00.000Z`).toISOString()
    const locked = await admin
      .from('tickets')
      .update({
        access_activated_at: activatedAt,
        valid_from: new Date(argentinaMidnight(yesterday)).toISOString(),
        valid_until: new Date(argentinaMidnight(today)).toISOString(),
      })
      .eq('id', spectator.id)
    if (locked.error) throw new Error(locked.error.message)
    await seedHistoricalCheckIn({
      eventId: fixture.ticketEventId,
      organizationId,
      ticketId: spectator.id,
      gate: 'Tribuna',
      accessWindowKey: `event_day:${yesterday}`,
      scannedAt: activatedAt,
    })

    const coachPass = await readPass(coach.id)
    expect(coachPass.access_activated_at).toBeTruthy()
    expect(new Date(coachPass.valid_until).getTime()).toBe(argentinaMidnight(today))

    // El comprador ve el juego entero vencido: ningún QR vivo para mostrar.
    await navigateToTickets(page, fixture.ticketEventSlug, { title: fixture.ticketEventTitle })
    await page.getByRole('button', { name: /ya compraste/i }).click()
    await page.getByLabel(/código de la compra/i).fill(reference)
    await page.getByLabel(/mail con el que compraste/i).fill(email)
    await page.getByRole('button', { name: /buscar mi entrada/i }).click()
    const confirmation = page.locator('.ticket-purchase--confirmation')
    await expect(confirmation).toBeVisible({ timeout: 15_000 })
    await expect(confirmation).toContainText(/credencial vencida/i)
    await expect(confirmation.locator('.ticket-pass-preview--live')).toHaveCount(0)

    // En la puerta del público el ENTRENADOR va por el Espectador de su juego
    // (#292). La ficha sale (la vigencia la decide la confirmación) y al
    // confirmar no pasa: el día del juego fue ayer.
    await enterGate(page)
    await scanCredential(page, ticketCredentialScanValue(coach.qr_token, fixture.ticketEventSlug))
    await assertScanResult(page, { outcome: IDENTIFIED, name: 'Coach Ayer' })
    await expect(page.locator('.station-result__via')).toContainText(/entra con su credencial espectador/i)
    await page.locator('.station-confirm').getByRole('button', { name: /confirmar ingreso/i }).click()
    // El veredicto es el estado (`expired`); el texto dice «Este QR ya venció».
    await expect(page.locator('.station-result')).toHaveAttribute('data-outcome', 'expired', {
      timeout: 10_000,
    })
    await expect(page.locator('.station-result')).toContainText(/venci[óo]/i)
    await expect(page.locator('.station-result')).not.toContainText(/ingreso registrado/i)

    // Y la RPC, aunque alguien la llame directo, tampoco lo deja pasar.
    const warmUp = await admin.rpc('staff_check_in_ticket', {
      p_qr_token: coach.qr_token,
      p_gate: 'Entrada en calor',
      p_actor: 'e2e',
      p_zone_scope: 'athletes_coaches',
    })
    expect(warmUp.error?.message).toMatch(/venció/i)
  })
})
