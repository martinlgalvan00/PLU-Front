import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { hashPassword } from '../server/services/passwordService.js'
import { buildSecurityGatePath } from '../src/lib/securityGateRoute.js'
import { generateGateCode } from '../src/lib/ticketGateCode.js'
import { PRACTICE_DOOR_CODES, practiceQrText } from '../src/lib/practiceQr.js'
import { FIXTURE_PATH } from './global-setup.js'
import { resolveLocalSupabase } from './local-supabase.js'
import { createPrisma } from './staff-fixture.js'
import { acceptCookies } from './ticket-purchase-helpers.js'
import { scanCredential } from './security-gate-helpers.js'

/**
 * Lo que vive una persona de Seguridad antes del torneo: le llega el mail de
 * acceso, toca el link (`/evento/<slug>/seguridad#c=XXX-XXX`), cae en su
 * puesto sin tipear nada y practica con los QR de la hoja de práctica. Los
 * QR de práctica no registran ingresos: se pueden escanear las veces que haga
 * falta. Un link vencido o reemplazado no entra y dice qué hacer.
 */

let fixture
let admin
let prisma
let eventId
const created = []

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  const supabase = resolveLocalSupabase()
  admin = createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  prisma = createPrisma()
  const { data: event, error } = await admin
    .from('events')
    .select('id')
    .eq('slug', fixture.ticketEventSlug)
    .single()
  if (error) throw new Error(error.message)
  eventId = event.id
})

test.afterAll(async () => {
  if (created.length) await prisma.user.deleteMany({ where: { email: { in: created } } })
  await prisma?.$disconnect()
})

/** Cuenta de puerta con el acceso del mail ya emitido, como lo deja el alta. */
async function seedMailAccess({ expiresInMs = 24 * 3_600_000 } = {}) {
  const run = randomUUID().slice(0, 8)
  // `e2e-gate-` lo limpia el global setup si un corrido anterior se cortó.
  const email = `e2e-gate-mail-${run}@pluarg.test`
  created.push(email)
  const accessRole = await prisma.accessRole.findUnique({ where: { key: 'seguridad_plu_arg' } })
  const zone = await prisma.eventSecurityZone.findFirst({
    where: { eventSlug: fixture.ticketEventSlug, scope: 'gate_tickets' },
  })
  const code = generateGateCode()
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(`Mail-${run}-2026!`),
      role: 'seguridad_plu_arg',
      status: 'active',
      mustChangePassword: false,
      eventId,
      eventSlug: fixture.ticketEventSlug,
      accessRoleId: accessRole.id,
      securityZoneId: zone?.id ?? null,
      securityAccessCode: code,
      securityAccessExpiresAt: new Date(Date.now() + expiresInMs),
      securityAccessVersion: 1,
      profile: { create: { firstName: 'E2E', lastName: 'Mail', displayName: 'E2E Mail' } },
    },
  })
  return { user, code }
}

/** Ingresos y escaneos del evento (los tests corren con un solo worker). */
async function countEventRows() {
  const counts = {}
  for (const table of ['check_ins', 'checkin_scan_events']) {
    const { count, error } = await admin
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
    if (error) throw new Error(`${table}: ${error.message}`)
    counts[table] = count ?? 0
  }
  return counts
}

async function openMailLink(page, code) {
  // Dos links que solo difieren en `#c=` no recargan la página: se abre cada
  // uno desde cero, como al tocarlo en el mail.
  await page.goto('about:blank')
  await page.goto(`${buildSecurityGatePath(fixture.ticketEventSlug)}#c=${encodeURIComponent(code)}`)
  await acceptCookies(page)
}

async function confirmPractice(page) {
  const confirm = page.locator('.station-confirm')
  await confirm.getByRole('button', { name: /confirmar ingreso/i }).click()
  await expect(page.locator('.station-result')).toContainText(/práctica · así se ve un ingreso confirmado/i, {
    timeout: 10_000,
  })
}

test.describe('Puerta de seguridad — link del mail y QR de práctica', () => {
  test.describe.configure({ timeout: 90_000 })

  test('el link del mail abre el puesto y los QR de práctica se escanean sin registrar ingresos', async ({
    page,
  }) => {
    const { code } = await seedMailAccess()
    await openMailLink(page, code)

    await expect(page.locator('.checkin-app')).toBeVisible({ timeout: 15_000 })
    const before = await countEventRows()
    // El código no queda en la barra ni en el historial.
    await expect(page).not.toHaveURL(/#c=|[?&]c=/)

    // QR impreso de espectador: ficha con la franja Práctica.
    await scanCredential(page, practiceQrText('spectator', 1))
    const result = page.locator('.station-result')
    await expect(result).toContainText(/espectador de práctica/i)
    await expect(result).toContainText(/práctica/i)
    await confirmPractice(page)

    // El mismo QR otra vez: no figura como "ya ingresó".
    await scanCredential(page, practiceQrText('spectator', 1))
    await expect(result).toContainText(/espectador de práctica/i)
    await expect(result).not.toContainText(/ya ingres/i)
    await confirmPractice(page)

    // El código para tipear cuando el QR no se lee.
    await scanCredential(page, PRACTICE_DOOR_CODES.athlete)
    await expect(result).toContainText(/atleta de práctica/i)
    await confirmPractice(page)

    // Ninguna práctica dejó un ingreso ni un escaneo en la base.
    expect(await countEventRows()).toEqual(before)
  })

  test('un link vencido no entra y pide que se lo reenvíen', async ({ page }) => {
    const { code } = await seedMailAccess({ expiresInMs: -60_000 })
    await openMailLink(page, code)
    await expect(page.getByRole('alert')).toContainText(/venció|reenv/i, { timeout: 15_000 })
    await expect(page.locator('.checkin-app')).toHaveCount(0)
  })

  test('al reenviar con un código nuevo, el link anterior deja de entrar', async ({ page }) => {
    const { user, code: oldCode } = await seedMailAccess()
    // Lo mismo que hace el reenvío con `rotate`: código nuevo y versión + 1.
    let newCode = generateGateCode()
    while (newCode === oldCode) newCode = generateGateCode()
    await prisma.user.update({
      where: { id: user.id },
      data: { securityAccessCode: newCode, securityAccessVersion: 2 },
    })

    await openMailLink(page, oldCode)
    await expect(page.getByRole('alert')).toContainText(/venció|reenv|no es válido/i, { timeout: 15_000 })
    await expect(page.locator('.checkin-app')).toHaveCount(0)

    await openMailLink(page, newCode)
    await expect(page.locator('.checkin-app')).toBeVisible({ timeout: 15_000 })
  })
})
