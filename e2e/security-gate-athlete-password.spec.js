import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { hashPassword } from '../server/services/passwordService.js'
import { FIXTURE_PATH } from './global-setup.js'
import { LOCAL_API_URL, LOCAL_WEB_URL } from './local-env.js'
import { resolveLocalSupabase } from './local-supabase.js'
import { createPrisma } from './staff-fixture.js'
import { accountLoginSubmit, chooseAccountLogin, openSecurityGate } from './security-gate-helpers.js'

/**
 * La persona de puerta que ya es atleta entra al puesto con SU contraseña de
 * atleta (35e44f8a + c1e3ac3d). Las reglas que se prueban acá, en el puesto
 * real contra el stack local:
 *  - vale solo en el link de SU evento;
 *  - solo si el atleta probó la casilla (mail verificado o un link de
 *    recuperación usado);
 *  - desde /acceder (login de staff sin evento) esa clave no abre la cuenta.
 * La clave propia de la cuenta de puerta sigue funcionando como siempre.
 */

// Como el navegador: el API exige el header de mutación confiable y un Origin
// permitido. Sin esto todo POST da 403 "Solicitud no confiable" y los casos de
// rechazo pasaban por el motivo equivocado.
const BROWSER_HEADERS = { Origin: LOCAL_WEB_URL, 'x-plu-request': 'browser' }

const GATE_OWN_PASSWORD = 'E2eGate-Own-2026!'
const ATHLETE_PASSWORD = 'Atleta-Pitbull-2026!'

let fixture
let admin
let prisma
let eventId
const created = { emails: [], athletes: [] }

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
  if (created.athletes.length) {
    await admin.from('athlete_password_reset_tokens').delete().in('athlete_id', created.athletes)
    await admin.from('athlete_credentials').delete().in('athlete_id', created.athletes)
    await admin.from('athletes').delete().in('id', created.athletes)
  }
  if (created.emails.length) {
    await prisma.user.deleteMany({ where: { email: { in: created.emails } } })
  }
  await prisma?.$disconnect()
})

/**
 * Cuenta de puerta del evento del fixture + atleta con el MISMO mail. Cada
 * caso usa su propio mail: el limitador de login cuenta fallos por cuenta y un
 * caso de rechazo no tiene que frenar al siguiente.
 */
async function seedGateAthlete({ verified = true, usedReset = false, gateEventSlug } = {}) {
  const run = randomUUID().slice(0, 8)
  // `e2e-gate-` lo limpia el global setup si un corrido anterior se cortó.
  const email = `e2e-gate-athpw-${run}@pluarg.test`
  created.emails.push(email)

  const accessRole = await prisma.accessRole.findUnique({ where: { key: 'seguridad_plu_arg' } })
  const zone = await prisma.eventSecurityZone.findFirst({
    where: { eventSlug: fixture.ticketEventSlug, scope: 'gate_tickets' },
  })
  await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(GATE_OWN_PASSWORD),
      role: 'seguridad_plu_arg',
      status: 'active',
      mustChangePassword: false,
      eventId,
      eventSlug: gateEventSlug ?? fixture.ticketEventSlug,
      accessRoleId: accessRole.id,
      securityZoneId: zone?.id ?? null,
      profile: { create: { firstName: 'E2E', lastName: 'Atleta', displayName: 'E2E Atleta Puerta' } },
    },
  })

  const { data: athlete, error } = await admin
    .from('athletes')
    .insert({
      full_name: `Atleta Puerta ${run}`,
      document_id: `7${Date.now() % 10_000_000}`,
      email,
      status: 'registrado',
      email_verified_at: verified ? new Date().toISOString() : null,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  created.athletes.push(athlete.id)

  const { error: credError } = await admin.from('athlete_credentials').insert({
    athlete_id: athlete.id,
    password_hash: await hashPassword(ATHLETE_PASSWORD),
  })
  if (credError) throw new Error(credError.message)

  if (usedReset) {
    const { error: resetError } = await admin.from('athlete_password_reset_tokens').insert({
      athlete_id: athlete.id,
      token_hash: createHash('sha256').update(run).digest('hex'),
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      used_at: new Date().toISOString(),
    })
    if (resetError) throw new Error(resetError.message)
  }
  return { email }
}

async function loginAtGate(page, { email, password }) {
  await openSecurityGate(page, fixture.ticketEventSlug)
  await chooseAccountLogin(page)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await accountLoginSubmit(page).click()
}

test.describe('Puerta de seguridad — contraseña de atleta', () => {
  test.describe.configure({ timeout: 90_000 })

  test('con el mail verificado, la clave de atleta abre el puesto en el link del evento', async ({
    page,
  }) => {
    const { email } = await seedGateAthlete({ verified: true })
    await loginAtGate(page, { email, password: ATHLETE_PASSWORD })
    await expect(page.locator('.checkin-app')).toBeVisible({ timeout: 15_000 })
  })

  test('sin mail verificado pero con un link de recuperación usado, también entra', async ({
    page,
  }) => {
    const { email } = await seedGateAthlete({ verified: false, usedReset: true })
    await loginAtGate(page, { email, password: ATHLETE_PASSWORD })
    await expect(page.locator('.checkin-app')).toBeVisible({ timeout: 15_000 })
  })

  test('con la casilla sin probar, la clave de atleta no abre el puesto', async ({ page }) => {
    const { email } = await seedGateAthlete({ verified: false })
    const login = page.waitForResponse(
      (res) => res.url().includes('/api/auth/login') && res.request().method() === 'POST',
    )
    await loginAtGate(page, { email, password: ATHLETE_PASSWORD })
    // La puerta no acepta esa clave para la cuenta de puerta.
    expect((await login).status()).toBe(401)
    // El cliente prueba después el login de atleta: es la clave real de esa
    // persona, así que queda con su sesión de atleta, que no abre el puesto.
    await expect(page.getByText(/no tiene acceso a este evento/i)).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('.checkin-app')).toHaveCount(0)
  })

  test('la clave propia de la cuenta de puerta sigue entrando', async ({ page }) => {
    const { email } = await seedGateAthlete({ verified: true })
    await loginAtGate(page, { email, password: GATE_OWN_PASSWORD })
    await expect(page.locator('.checkin-app')).toBeVisible({ timeout: 15_000 })
  })

  test('desde /acceder (sin evento) la clave de atleta no abre la cuenta de puerta', async ({
    request,
  }) => {
    const { email } = await seedGateAthlete({ verified: true })
    const res = await request.post(`${LOCAL_API_URL}/api/auth/login`, {
      headers: BROWSER_HEADERS,
      data: { email, password: ATHLETE_PASSWORD },
    })
    expect(res.status()).toBe(401)
    expect((await res.json()).error).toMatch(/credenciales invalidas/i)
    // Con la clave propia la misma cuenta sí se reconoce: el servidor dice que
    // es de una puerta y manda al link. El rechazo de arriba es por la clave.
    const own = await request.post(`${LOCAL_API_URL}/api/auth/login`, {
      headers: BROWSER_HEADERS,
      data: { email, password: GATE_OWN_PASSWORD },
    })
    expect(own.status()).toBe(401)
    expect((await own.json()).eventSlug).toBe(fixture.ticketEventSlug)
  })

  test('en el link de OTRO evento la clave de atleta no entra', async ({ request }) => {
    const { email } = await seedGateAthlete({ verified: true })
    const res = await request.post(`${LOCAL_API_URL}/api/auth/login`, {
      headers: BROWSER_HEADERS,
      data: { email, password: ATHLETE_PASSWORD, eventSlug: fixture.pausedEventSlug },
    })
    // Ni siquiera se prueba la clave de atleta: credenciales inválidas, sin
    // decir de qué puerta es la cuenta.
    expect(res.status()).toBe(401)
    const body = await res.json()
    expect(body.error).toMatch(/credenciales invalidas/i)
    expect(body.eventSlug).toBeUndefined()
  })
})
