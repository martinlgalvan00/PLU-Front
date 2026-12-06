import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { FIXTURE_PATH } from './global-setup.js'
import { resolveLocalSupabase } from './local-supabase.js'
import {
  chooseAccountLogin,
  openSecurityGate,
  loginSecurityGate,
  assertGateZone,
  scanCredential,
  assertScanResult,
  assertMarkEntryHidden,
  assertScanHistory,
  markGateEntry,
  openScanTab,
  assertAllowlistPerson,
  ticketCredentialScanValue,
} from './security-gate-helpers.js'

let fixture
let admin

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  const supabase = resolveLocalSupabase()
  admin = createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
})

async function buyTicket({ fullName, dni, ticketTypeId, key, paid = true }) {
  const idempotencyKey = key ?? `e2e-gate-${randomUUID()}`
  const { data, error } = await admin.rpc('create_ticket_order_v2', {
    p_event_slug: fixture.ticketEventSlug,
    p_attendees: [{ fullName, dni, ticketTypeId }],
    p_buyer: { name: fullName, email: `${dni}@e2e.test`, provider: 'mercado_pago' },
    p_idempotency_key: idempotencyKey,
    p_access_token_hash: createHash('sha256').update(idempotencyKey).digest('hex'),
  })
  if (error) throw new Error(error.message)
  // Se filtra por la orden y no por DNI: con `retries: 1` el reintento compra
  // de nuevo con el mismo DNI y la consulta por DNI traía también las
  // credenciales del primer intento.
  const orderId = data.order.id

  if (paid) {
    const { error: payError } = await admin
      .from('tickets')
      .update({ status: 'pagada' })
      .eq('order_id', orderId)
    if (payError) throw new Error(payError.message)
  }

  const { data: credentials, error: readError } = await admin
    .from('tickets')
    .select('qr_token, credential_label, ticket_type_id, attendee_name, status')
    .eq('order_id', orderId)
    .order('is_primary_credential', { ascending: false })
  if (readError) throw new Error(readError.message)
  return { order: data, credentials }
}

function scanValue(qrToken) {
  return ticketCredentialScanValue(qrToken, fixture.ticketEventSlug)
}

test.describe('Puerta de seguridad — entradas', () => {
  test.describe.configure({ timeout: 90_000, retries: 1 })

  test('una cuenta de otro evento no entra a esta puerta', async ({ page }) => {
    await openSecurityGate(page, fixture.pausedEventSlug)
    await chooseAccountLogin(page)
    await page.locator('input[name="email"]').fill(fixture.gateEmail)
    await page.locator('input[name="password"]').fill(fixture.gatePassword)
    await page.getByRole('button', { name: /entrar a seguridad/i }).click()
    // Con la clave correcta, la puerta dice de qué evento es la cuenta y lleva
    // a esa puerta, en vez del genérico "email, contraseña o evento".
    const alert = page.getByRole('alert')
    await expect(alert).toContainText(/cuenta es de la puerta de otro evento/i)
    await expect(alert.getByRole('link', { name: /ir a la puerta/i })).toHaveAttribute(
      'href',
      `/evento/${fixture.ticketEventSlug}/seguridad`,
    )
    await expect(page.locator('.checkin-app')).toHaveCount(0)
  })

  test('en la puerta se ve el puesto, el tipo de entrada y se registra el ingreso una sola vez', async ({
    page,
  }) => {
    const dni = '41111222'
    const { credentials } = await buyTicket({
      fullName: 'Mora General',
      dni,
      ticketTypeId: fixture.generalTypeId,
    })
    expect(credentials).toHaveLength(1)
    const [pass] = credentials

    await openSecurityGate(page, fixture.ticketEventSlug)
    await loginSecurityGate(page, {
      email: fixture.gateEmail,
      password: fixture.gatePassword,
      eventTitle: fixture.ticketEventTitle,
    })
    await assertGateZone(page, fixture.gateZoneName)

    await scanCredential(page, scanValue(pass.qr_token))
    await assertScanResult(page, {
      outcome: /habilitado para ingresar/i,
      name: 'Mora General',
      label: 'Entrada general',
    })

    await markGateEntry(page)
    await assertMarkEntryHidden(page)

    // Misma forma que el primer escaneo: el token crudo a veces lo toma el
    // intérprete de códigos cantados y sale "No se entendió el código de puerta".
    await scanCredential(page, scanValue(pass.qr_token))
    await assertScanResult(page, { outcome: /ya ingresó/i, label: 'Entrada general' })
    await assertMarkEntryHidden(page)
    await assertScanHistory(page, { name: 'Mora General', label: 'Entrada general' })

    await assertAllowlistPerson(page, { name: 'Mora General', label: /entrada general/i })
  })

  test('una entrada sin pagar no habilita el ingreso', async ({ page }) => {
    const { credentials } = await buyTicket({
      fullName: 'Leo Impago',
      dni: '41444555',
      ticketTypeId: fixture.generalTypeId,
      paid: false,
    })
    const [pass] = credentials

    await openSecurityGate(page, fixture.ticketEventSlug)
    await loginSecurityGate(page, {
      email: fixture.gateEmail,
      password: fixture.gatePassword,
    })

    await scanCredential(page, scanValue(pass.qr_token))
    await assertScanResult(page, {
      outcome: /no habilitado/i,
      name: 'Leo Impago',
      label: 'Entrada general',
    })
    await assertMarkEntryHidden(page)
    await assertScanHistory(page, { name: 'Leo Impago', label: 'Entrada general' })

    await assertAllowlistPerson(page, { name: 'Leo Impago', label: /entrada general/i })
    await expect(
      page.locator('.checkin-app__list').getByRole('button', { name: /registrar ingreso/i }),
    ).toBeDisabled()
  })

  test('VIP y entrenador se leen con su propia etiqueta, y el calentamiento rechaza al público', async ({
    page,
  }) => {
    const vip = await buyTicket({
      fullName: 'Iván VIP',
      dni: '41222333',
      ticketTypeId: fixture.vipTypeId,
    })
    const coach = await buyTicket({
      fullName: 'Nora Coach',
      dni: '41333444',
      ticketTypeId: fixture.coachTypeId,
    })
    const vipToken = vip.credentials[0].qr_token
    const spectator = coach.credentials.find((row) => row.credential_label === 'Espectador')
    const trainer = coach.credentials.find((row) => row.credential_label === 'ENTRENADOR')
    expect(spectator && trainer).toBeTruthy()

    await openSecurityGate(page, fixture.ticketEventSlug)
    await loginSecurityGate(page, {
      email: fixture.gateEmail,
      password: fixture.gatePassword,
    })
    await assertGateZone(page, fixture.gateZoneName)

    await scanCredential(page, scanValue(vipToken))
    await assertScanResult(page, { label: 'VIP', name: 'Iván VIP', outcome: /habilitado/i })
    await markGateEntry(page)

    await scanCredential(page, scanValue(spectator.qr_token))
    await assertScanResult(page, { label: 'Espectador', name: 'Nora Coach', outcome: /habilitado/i })

    await scanCredential(page, scanValue(trainer.qr_token))
    await assertScanResult(page, { label: 'ENTRENADOR', outcome: /no abre esta zona/i })
    await assertMarkEntryHidden(page)

    await assertAllowlistPerson(page, { name: 'Iván VIP', label: 'VIP' })
    await assertAllowlistPerson(page, { name: 'Nora Coach', label: 'Espectador' })
    await expect(page.locator('.checkin-app__list')).toContainText('ENTRENADOR')
    await openScanTab(page)

    // Salir cierra la sesión del puesto: hay que esperar el logout antes de
    // volver a abrir la puerta, o la sesión vieja todavía está viva y no hay
    // formulario para entrar con la cuenta del calentamiento.
    const loggedOut = page.waitForResponse(
      (response) =>
        response.url().includes('/api/auth/logout') && response.request().method() === 'POST',
    )
    await page.locator('.checkin-app__exit').click()
    await loggedOut
    await openSecurityGate(page, fixture.ticketEventSlug)
    await loginSecurityGate(page, {
      email: fixture.warmupEmail,
      password: fixture.gatePassword,
    })
    await assertGateZone(page, fixture.warmupZoneName)

    await scanCredential(page, scanValue(trainer.qr_token))
    await assertScanResult(page, { label: 'ENTRENADOR', outcome: /habilitado/i })

    await scanCredential(page, scanValue(spectator.qr_token))
    await assertScanResult(page, { label: 'Espectador', outcome: /no abre esta zona/i })
    await assertMarkEntryHidden(page)
  })

  test('un código que no existe se lee como credencial no encontrada', async ({ page }) => {
    await openSecurityGate(page, fixture.ticketEventSlug)
    await loginSecurityGate(page, {
      email: fixture.gateEmail,
      password: fixture.gatePassword,
    })

    await scanCredential(
      page,
      ticketCredentialScanValue('00000000-0000-4000-8000-000000000099', fixture.ticketEventSlug),
    )
    await assertScanResult(page, { outcome: /no encontrada/i })
    await assertMarkEntryHidden(page)
  })
})
