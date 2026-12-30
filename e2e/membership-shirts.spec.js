import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import readXlsxFile from 'read-excel-file/node'
import { loginAsAdmin, openAdminNav } from './admin-helpers.js'
import { FIXTURE_PATH } from './global-setup.js'
import { ORG_ID, resolveLocalSupabase } from './local-supabase.js'
import {
  deleteTestAthletes,
  insertIncompleteAthlete,
  watchPageErrors,
  writeAthleteAuthState,
} from './profile-notices-helpers.js'
import { acceptCookies } from './redeem-code.js'

const AUTH_PATH = join(dirname(fileURLToPath(import.meta.url)), '.auth', 'shirt-member.json')
const ACCOUNT_URL = '/mi-cuenta?section=membership'
const run = randomUUID()
  .replace(/[^a-f]/g, '')
  .padEnd(6, 'x')
  .slice(0, 6)
const NAME = `Remera Prueba ${run[0].toUpperCase()}${run.slice(1)}`
// Temporada propia para no mezclarse con afiliados de otros specs.
const SEASON = `e2e-${run}`
const OTHER_SEASON = `e2e-${run}-b`

let fixture
let admin
let member
let guest

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

test.describe.configure({ mode: 'serial', timeout: 120_000 })

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  const supabase = resolveLocalSupabase()
  process.env.SUPABASE_URL = supabase.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = supabase.serviceRoleKey
  process.env.AUTH_SECRET = 'e2e-checkout-coupon-secret'
  admin = createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  member = await insertIncompleteAthlete(admin, { run, suffix: 'Uno' })
  guest = await insertIncompleteAthlete(admin, { run, suffix: 'Dos' })
  const renamed = await admin
    .from('athletes')
    .update({ full_name: NAME, status: 'afiliado_activo' })
    .eq('id', member.id)
  if (renamed.error) throw new Error(renamed.error.message)
  const { error } = await admin.from('memberships').insert(
    [
      [member, SEASON],
      [guest, SEASON],
      [guest, OTHER_SEASON],
    ].map(([athlete, year], index) => ({
      organization_id: ORG_ID,
      athlete_id: athlete.id,
      year,
      status: 'activa',
      start_date: day(-10),
      expiration_date: day(300),
      member_code: `PLU-ARG-E2E-${run}${index}`,
    })),
  )
  if (error) throw new Error(error.message)
  await writeAthleteAuthState(admin, member.id, AUTH_PATH)
})

test.afterAll(async () => {
  if (admin) await deleteTestAthletes(admin, [member?.id, guest?.id])
})

async function storedShirt() {
  const { data } = await admin
    .from('membership_shirts')
    .select('shirt_size, delivered_at')
    .eq('athlete_id', member.id)
    .maybeSingle()
  return data
}

async function openAccount(browser, baseURL) {
  const context = await browser.newContext({ storageState: AUTH_PATH, baseURL })
  const page = await context.newPage()
  await page.goto(ACCOUNT_URL)
  await acceptCookies(page)
  await expect(page.locator('.membership-shirt')).toBeVisible({ timeout: 20_000 })
  return { context, page }
}

test('el afiliado recibe el aviso, elige desde ahí y el aviso se va', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ storageState: AUTH_PATH, baseURL })
  const page = await context.newPage()
  await page.goto('/')
  await acceptCookies(page)
  const errors = watchPageErrors(page)
  const unread = page.getByRole('button', { name: /^Avisos\. / })
  await expect(unread).toBeVisible({ timeout: 20_000 })
  await unread.click()
  const menu = page.locator('#plu-notice-menu')
  await expect(
    menu.getByText(`Tu afiliación ${SEASON} incluye una remera sin cargo.`),
  ).toBeVisible()
  await menu.getByRole('button', { name: 'Elegir talle' }).click()
  const block = page.locator('.membership-shirt')
  await expect(block).toBeInViewport({ timeout: 20_000 })

  // En el teléfono el aviso está en el menú "Más".
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: /^Más\s*,\s*tenés un aviso sin leer$/ }).click()
  await page.locator('#plu-mobile-drawer').getByRole('button', { name: 'Elegir talle' }).click()
  await expect(page.locator('#plu-mobile-drawer')).toBeHidden()
  await expect(block).toBeInViewport({ timeout: 20_000 })
  await page.setViewportSize({ width: 1280, height: 720 })

  // El inicio de la cuenta ofrece lo mismo.
  await page.goto('/mi-cuenta')
  await page.getByRole('button', { name: 'Elegí el talle de tu remera sin cargo' }).click()
  await expect(block).toBeInViewport({ timeout: 20_000 })

  // El enlace del mail cae en el bloque.
  await page.goto('/mi-cuenta?section=remera')
  await expect(block).toBeInViewport({ timeout: 20_000 })
  await block.getByText('M', { exact: true }).click()
  await block.getByRole('button', { name: 'Guardar talle' }).click()
  await expect(block.getByText('Talle M guardado')).toBeVisible()
  await expect(unread).toHaveCount(0)
  await page.reload()
  await expect(block.getByText('Talle M guardado')).toBeVisible({ timeout: 20_000 })
  await expect(unread).toHaveCount(0)
  await errors.assertClean()

  const cleared = await admin.rpc('list_membership_shirt_reminders', { p_organization_id: ORG_ID })
  expect(cleared.error).toBeNull()
  expect(cleared.data.map((row) => row.athleteId)).not.toContain(member.id)
  expect(cleared.data.map((row) => row.athleteId)).toContain(guest.id)
  await context.close()
})

test('el afiliado elige su talle y el panel entrega la remera', async ({
  page,
  browser,
  baseURL,
}) => {
  const account = await openAccount(browser, baseURL)
  const accountErrors = watchPageErrors(account.page)
  const block = account.page.locator('.membership-shirt')

  await block.getByRole('button', { name: 'Cambiar talle' }).click()
  await block.getByText('L', { exact: true }).click()
  await block.getByRole('button', { name: 'Guardar talle' }).click()
  await expect(block.getByText('Talle L guardado')).toBeVisible()
  await account.page.reload()
  await block.getByRole('button', { name: 'Cambiar talle' }).click()
  await block.getByText('XL', { exact: true }).click()
  await block.getByRole('button', { name: 'Guardar talle' }).click()
  await expect(block.getByText('Talle XL guardado')).toBeVisible()
  expect((await storedShirt()).shirt_size).toBe('XL')

  const adminErrors = watchPageErrors(page)
  await loginAsAdmin(page, { email: fixture.adminEmail, password: fixture.adminPassword })
  await openAdminNav(page, 'Personas', 'Afiliaciones')
  await page.getByRole('button', { name: 'Remeras', exact: true }).click()
  const panel = page.locator('.admin-shirts')
  await panel.getByRole('combobox', { name: 'Temporada' }).selectOption(SEASON)
  const total = panel.getByRole('button', { name: 'Talle XL. Pedidas: 1. Por entregar: 1' })
  await expect(total).toBeVisible()

  // Elegir no guarda hasta confirmar.
  const sizeSelect = panel.getByRole('combobox', { name: `Talle de ${NAME}` })
  await sizeSelect.selectOption('3XL')
  expect((await storedShirt()).shirt_size).toBe('XL')
  await panel.getByRole('button', { name: `Guardar talle 3XL para ${NAME}` }).click()
  await expect(page.getByText(`Talle 3XL guardado para ${NAME}.`)).toBeVisible()

  // El afiliado cambia el talle mientras el panel sigue abierto.
  const changed = await admin.rpc('set_membership_shirt_size', {
    p_athlete_id: member.id,
    p_season: SEASON,
    p_size: '4XL',
    p_actor_type: 'athlete',
    p_actor: member.id,
    p_organization_id: ORG_ID,
  })
  expect(changed.error).toBeNull()
  const deliver = panel.getByRole('button', { name: `Entregar la remera a ${NAME}` })
  // El panel ignora toques inmediatos después de guardar.
  await page.waitForTimeout(800)
  await deliver.click()
  await expect(page.getByText('El talle cambió recién.', { exact: false })).toBeVisible()
  await expect(sizeSelect).toHaveValue('4XL')

  await deliver.click()
  const undo = panel.getByRole('button', { name: `Deshacer la entrega a ${NAME}` })
  await expect(undo).toBeVisible()
  expect((await storedShirt()).delivered_at).not.toBeNull()

  const download = page.waitForEvent('download')
  await panel.getByRole('button', { name: 'Exportar Excel' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe(`remeras-afiliados-${SEASON}.xlsx`)
  const sheets = await readXlsxFile(await file.path())
  const [headers, ...cells] = sheets.find((item) => item.sheet === 'Remeras').data
  const people = cells.map((values) =>
    Object.fromEntries(headers.map((header, index) => [String(header), values[index]])),
  )
  expect(people).toHaveLength(2)
  expect(people.find((row) => row.atleta === NAME)).toMatchObject({
    temporada: SEASON,
    talle: '4XL',
    estado: 'Entregada',
    entregada_por: fixture.adminEmail,
    email: member.email,
  })
  // Quien todavía no eligió también sale, con su contacto.
  expect(people.find((row) => row.atleta !== NAME)).toMatchObject({
    estado: 'Sin talle',
    email: guest.email,
  })

  await account.page.reload()
  await expect(block.getByText(/Talle 4XL · Entregada el/)).toBeVisible()
  await expect(block.getByRole('button', { name: 'Cambiar talle' })).toHaveCount(0)

  await page.waitForTimeout(800)
  await undo.click()
  await expect(deliver).toBeVisible()
  expect((await storedShirt()).delivered_at).toBeNull()

  // Vista conjunta: la fila lleva su temporada y se exporta todo junto.
  await panel.getByRole('combobox', { name: 'Temporada' }).selectOption('all')
  await panel.getByPlaceholder('Buscar por nombre, DNI, código o gimnasio').fill(NAME)
  await page.waitForTimeout(800)
  await panel.getByRole('button', { name: `Entregar la remera a ${NAME} (${SEASON})` }).click()
  await expect(
    panel.getByRole('button', { name: `Deshacer la entrega a ${NAME} (${SEASON})` }),
  ).toBeVisible()
  const allDownload = page.waitForEvent('download')
  await panel.getByRole('button', { name: 'Exportar Excel' }).click()
  expect((await allDownload).suggestedFilename()).toBe('remeras-afiliados-todas.xlsx')

  await panel.getByRole('button', { name: 'Volver a afiliaciones' }).click()
  await expect(page.getByRole('button', { name: 'Remeras', exact: true })).toBeFocused()

  await accountErrors.assertClean()
  await adminErrors.assertClean()
  await account.context.close()
})
