import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { FIXTURE_PATH } from './global-setup.js'
import { resolveLocalSupabase } from './local-supabase.js'
import {
  assertScanResult,
  loginSecurityGate,
  openSecurityGate,
  scanCredential,
  ticketCredentialScanValue,
  IDENTIFIED,
} from './security-gate-helpers.js'

/**
 * La cola sin señal del puesto, en un navegador de verdad: IndexedDB, los
 * eventos online/offline y el servidor con su Postgres. Lo que los tests de
 * unidad no ven es justamente la unión de esas piezas.
 */
let fixture
let admin

const SYNC_ROUTE = '**/api/tickets/checkin/station/sync'
const STATUS = '.checkin-app__station-sync'

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  const supabase = resolveLocalSupabase()
  admin = createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
})

/**
 * DNI de 8 dígitos único por corrida. Con el resto de Date.now() sin
 * rellenar, durante 10 s de cada 1000 salían 6 dígitos y la base lo rechazaba
 * ("Datos de asistente invalidos"): la prueba fallaba sin tocar el puesto.
 */
function uniqueDni(prefix) {
  return `${prefix}${String(Date.now() % 1_000_000).padStart(6, '0')}`
}

async function buyPaidTicket({ fullName, dni }) {
  const idempotencyKey = `e2e-gate-offline-${randomUUID()}`
  const { data, error } = await admin.rpc('create_ticket_order_v2', {
    p_event_slug: fixture.ticketEventSlug,
    p_attendees: [{ fullName, dni, ticketTypeId: fixture.generalTypeId }],
    p_buyer: { name: fullName, email: `${dni}@e2e.test`, provider: 'mercado_pago' },
    p_idempotency_key: idempotencyKey,
    p_access_token_hash: createHash('sha256').update(idempotencyKey).digest('hex'),
  })
  if (error) throw new Error(error.message)
  const { error: payError } = await admin.from('tickets').update({ status: 'pagada' }).eq('order_id', data.order.id)
  if (payError) throw new Error(payError.message)
  const { data: tickets, error: readError } = await admin
    .from('tickets')
    .select('id, qr_token')
    .eq('order_id', data.order.id)
  if (readError) throw new Error(readError.message)
  return tickets[0]
}

async function checkInCount(ticketId) {
  const { count, error } = await admin
    .from('check_ins')
    .select('id', { count: 'exact', head: true })
    .eq('ticket_id', ticketId)
  if (error) throw new Error(error.message)
  return count
}

/** Entra al puesto y espera a que la lista del evento quede en el teléfono. */
async function openStationWithList(page) {
  const listed = page.waitForResponse(
    (response) => response.url().includes('/allowlist') && response.status() === 200,
    { timeout: 30_000 },
  )
  await openSecurityGate(page, fixture.ticketEventSlug)
  await loginSecurityGate(page, {
    email: fixture.gateEmail,
    password: fixture.gatePassword,
    eventTitle: fixture.ticketEventTitle,
  })
  await listed
}

/** Corta la red y espera a que el puesto diga que valida con su lista. */
async function goOffline(page, context) {
  await expect(async () => {
    // La respuesta de la lista llega un instante antes de que quede guardada:
    // si el corte cae en ese hueco, se reconecta y se vuelve a cortar.
    await context.setOffline(false)
    await context.setOffline(true)
    await expect(page.locator(STATUS)).toContainText(/sin señal · validando con la lista/i, { timeout: 3_000 })
  }).toPass({ timeout: 20_000 })
}

/** Identifica y confirma a la persona con la lista del teléfono. */
async function admitOffline(page, ticket, name) {
  await scanCredential(page, ticketCredentialScanValue(ticket.qr_token, fixture.ticketEventSlug))
  await assertScanResult(page, { outcome: IDENTIFIED, name })
  await page.locator('.station-confirm').getByRole('button', { name: /confirmar ingreso/i }).click()
  await expect(page.locator('.station-result')).toContainText(/guardado sin señal/i)
  // Cerca del cierre del puesto el aviso dice «sin enviar y el puesto cierra».
  await expect(page.locator(STATUS)).toContainText(/1 ingreso (por|sin) enviar/i)
}

test.describe('Puesto de seguridad — cola sin señal', () => {
  test.describe.configure({ timeout: 120_000, retries: 1 })

  test('un ingreso hecho sin señal queda en el teléfono y se registra una sola vez al volver la señal', async ({
    page,
    context,
  }) => {
    const ticket = await buyPaidTicket({ fullName: 'Olga Sinseñal', dni: uniqueDni('42') })
    await openStationWithList(page)

    await goOffline(page, context)
    await admitOffline(page, ticket, 'Olga Sinseñal')
    // Guardado en el teléfono no es ingreso registrado: el servidor no lo vio.
    expect(await checkInCount(ticket.id)).toBe(0)

    // El mismo QR otra vez, todavía sin señal: este teléfono ya lo hizo pasar.
    await scanCredential(page, ticketCredentialScanValue(ticket.qr_token, fixture.ticketEventSlug))
    await assertScanResult(page, { outcome: /ya ingresó/i })
    await expect(page.locator('.station-confirm')).toHaveCount(0)

    const synced = page.waitForResponse((response) => response.url().includes('/checkin/station/sync'), {
      timeout: 30_000,
    })
    await context.setOffline(false)
    const response = await synced
    expect(response.status()).toBe(200)
    // Lo que el puesto recibe confirma el ingreso y no trae datos de la persona.
    const body = await response.json()
    expect(body.checkIn?.id).toBeTruthy()
    expect(Object.keys(body).sort()).toEqual(['checkIn', 'serverNow'])

    await expect(page.locator(STATUS)).toHaveCount(0)
    expect(await checkInCount(ticket.id)).toBe(1)

    // Con señal, el servidor ya lo tiene: no pasa dos veces.
    await scanCredential(page, ticketCredentialScanValue(ticket.qr_token, fixture.ticketEventSlug))
    await assertScanResult(page, { outcome: /ya ingresó/i })
    expect(await checkInCount(ticket.id)).toBe(1)
  })

  test('si al volver la señal contesta algo que no confirma el ingreso, no se pierde de la cola', async ({
    page,
    context,
  }) => {
    const ticket = await buyPaidTicket({ fullName: 'Nora Proxy', dni: uniqueDni('43') })
    await openStationWithList(page)

    await goOffline(page, context)
    await admitOffline(page, ticket, 'Nora Proxy')

    // Un intermediario que responde 200 sin que el servidor haya guardado nada.
    let intercepted = 0
    await page.route(SYNC_ROUTE, async (route) => {
      intercepted += 1
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    await context.setOffline(false)
    await expect.poll(() => intercepted, { timeout: 30_000 }).toBeGreaterThan(0)

    // El ingreso sigue contado como pendiente y el servidor no tiene la fila.
    await expect(page.locator(STATUS)).toContainText(/1 ingreso guardado sin señal/i)
    expect(await checkInCount(ticket.id)).toBe(0)

    // Cuando el servidor contesta de verdad, el mismo ingreso se registra.
    await page.unroute(SYNC_ROUTE)
    await expect.poll(() => checkInCount(ticket.id), { timeout: 60_000, intervals: [1_000] }).toBe(1)
    await expect(page.locator(STATUS)).toHaveCount(0)
  })
})
