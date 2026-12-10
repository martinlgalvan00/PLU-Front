import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { buildSecurityGatePath } from '../src/lib/securityGateRoute.js'
import { loginAsAdmin, openAdminEventSecurity } from './admin-helpers.js'
import { FIXTURE_PATH } from './global-setup.js'
import { resolveLocalSupabase } from './local-supabase.js'
import { acceptCookies } from './ticket-purchase-helpers.js'

/**
 * Contingencia en papel, de punta a punta (modo D del operativo).
 *
 * 1. La mesa baja la "Lista completa en PDF": el servidor la registra con un
 *    número de listado antes de imprimir.
 * 2. La puerta marca filas a mano (Ref. hora iniciales).
 * 3. Un admin las digitaliza en Zonas y seguridad → Papel. Cada fila pasa por
 *    la misma regla que el QR: la primera vez entra; la misma planilla de
 *    nuevo no duplica; una fila que ya entró por otra planilla sale como
 *    conflicto; una ref que no existe o mal escrita se rechaza; lo de otra
 *    jornada queda a revisión.
 *
 * Corre contra el Supabase LOCAL (Docker), nunca contra la base real.
 */

let fixture
let admin

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  const supabase = resolveLocalSupabase()
  admin = createClient(supabase.url, supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
})

async function buyPaidTicket({ fullName, dni }) {
  const idempotencyKey = `e2e-paper-${randomUUID()}`
  const { data, error } = await admin.rpc('create_ticket_order_v2', {
    p_event_slug: fixture.ticketEventSlug,
    p_attendees: [{ fullName, dni, ticketTypeId: fixture.generalTypeId }],
    p_buyer: { name: fullName, email: `${dni}@e2e.test`, provider: 'mercado_pago' },
    p_idempotency_key: idempotencyKey,
    p_access_token_hash: createHash('sha256').update(idempotencyKey).digest('hex'),
  })
  if (error) throw new Error(error.message)
  const orderId = data.order.id
  const order = await admin.from('ticket_orders').update({ status: 'aprobado' }).eq('id', orderId)
  if (order.error) throw new Error(order.error.message)
  const tickets = await admin.from('tickets').update({ status: 'pagada' }).eq('order_id', orderId)
  if (tickets.error) throw new Error(tickets.error.message)
  const { data: rows, error: readError } = await admin
    .from('tickets')
    .select('id, ticket_code')
    .eq('order_id', orderId)
    .order('is_primary_credential', { ascending: false })
  if (readError) throw new Error(readError.message)
  return rows[0]
}

/** "HH:MM" de hace unos minutos en Argentina: la planilla no acepta horas futuras. */
function paperTime(minutesAgo = 3) {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(Date.now() - minutesAgo * 60_000))
}

/** DNI de 8 dígitos, distinto por corrida: el prefijo separa a las tres personas. */
function testDni(prefix) {
  return `${prefix}${String(Date.now() % 1_000_000).padStart(6, '0')}`
}

function paperChapter(page) {
  return page.locator('.admin-paper-digitization')
}

async function openPaperChapter(page) {
  await openAdminEventSecurity(page, fixture.ticketEventSlug)
  await page.getByRole('tab', { name: /papel/i }).click()
  await expect(paperChapter(page)).toBeVisible({ timeout: 15_000 })
}

async function submitSheet(page, { listReference, lines }) {
  const panel = paperChapter(page)
  await panel.getByLabel(/número de listado/i).fill(listReference)
  await panel.getByLabel(/filas marcadas/i).fill(lines.join('\n'))
  await panel.getByRole('button', { name: new RegExp(`registrar filas \\(${lines.length}\\)`, 'i') }).click()
  const result = panel.locator('.admin-paper-digitization__result')
  await expect(result).toBeVisible({ timeout: 15_000 })
  return result
}

function row(result, ref) {
  return result.locator('li', { has: result.page().locator('code', { hasText: ref }) })
}

test.describe('Contingencia en papel', () => {
  test.describe.configure({ timeout: 120_000, retries: 1 })

  test('la mesa baja la lista registrada y la planilla marcada vuelve al sistema con la regla del QR', async ({
    page,
  }) => {
    const run = randomUUID().slice(0, 6)
    const first = await buyPaidTicket({ fullName: `Papel Uno ${run}`, dni: testDni('44') })
    const second = await buyPaidTicket({ fullName: `Papel Dos ${run}`, dni: testDni('45') })
    const time = paperTime()

    await loginAsAdmin(page, { email: fixture.adminEmail, password: fixture.adminPassword })

    // 1. Lista oficial desde la mesa: se registra antes de imprimir.
    await page.goto(buildSecurityGatePath(fixture.ticketEventSlug))
    await acceptCookies(page)
    const pdfButton = page.getByRole('button', { name: /lista completa en pdf/i })
    await expect(pdfButton).toBeEnabled({ timeout: 20_000 })
    const registered = page.waitForResponse(
      (response) => /contingency-lists$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST',
    )
    const download = page.waitForEvent('download', { timeout: 30_000 })
    await pdfButton.click()
    const listResponse = await registered
    expect(listResponse.status()).toBe(201)
    const { reference } = await listResponse.json()
    expect(reference, 'la lista registrada trae número').toBeTruthy()
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/i)
    await expect(page.getByText(new RegExp(`listado ${reference} registrado`, 'i'))).toBeVisible()

    // 2 y 3. Primera carga: la fila válida entra; las malas se rechazan sin frenar al resto.
    await openPaperChapter(page)
    let result = await submitSheet(page, {
      listReference: reference,
      lines: [
        `${first.ticket_code} ${time} JP`,
        `ZZZ-NOEXISTE ${time} JP`,
        `INS-DEADBEEF ${time} JP`,
        `@@@ ${time} JP mal escrita`,
      ],
    })
    await expect(result).toContainText(/1 de 4 filas registradas como ingreso/i)
    await expect(row(result, first.ticket_code)).toContainText(/registrado/i)
    await expect(row(result, 'ZZZ-NOEXISTE')).toContainText(/no existe en este evento/i)
    await expect(row(result, 'INS-DEADBEEF')).toContainText(/no existe en este evento/i)
    await expect(row(result, '@@@')).toContainText(/ref\. inválida/i)

    // La misma planilla otra vez (reenvío): no duplica el ingreso.
    result = await submitSheet(page, { listReference: reference, lines: [`${first.ticket_code} ${time} JP`] })
    await expect(result).toContainText(/0 de 1 filas registradas/i)
    await expect(row(result, first.ticket_code)).toContainText(/ya estaba cargada desde esta planilla/i)

    // Otra planilla con alguien que ya entró: conflicto, no se pisa.
    result = await submitSheet(page, { listReference: reference, lines: [`${second.ticket_code} ${time} MR`] })
    await expect(row(result, second.ticket_code)).toContainText(/registrado/i)
    result = await submitSheet(page, {
      listReference: `${reference}-B`,
      lines: [`${second.ticket_code} ${time} MR`],
    })
    await expect(row(result, second.ticket_code)).toContainText(/conflicto: ya ingresó/i)
    await expect(row(result, second.ticket_code)).toContainText(/ya había ingresado/i)

    // Lo de otra jornada queda a revisión. El formulario siempre fecha hoy, así
    // que se manda por la misma API que usa la pantalla, con la sesión del admin.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString()
    const third = await buyPaidTicket({ fullName: `Papel Tres ${run}`, dni: testDni('46') })
    const otherDay = await page.request.post('/api/tickets/checkin/paper', {
      headers: { 'x-plu-request': 'browser' },
      data: {
        eventSlug: fixture.ticketEventSlug,
        listReference: reference,
        entries: [{ ref: third.ticket_code, markedAt: yesterday, operator: 'JP' }],
      },
    })
    expect(otherDay.status()).toBe(200)
    const otherDayBody = await otherDay.json()
    const otherDayRow = (otherDayBody.results ?? []).find((item) => item.ref === third.ticket_code)
    expect(otherDayRow?.outcome).toBe('other_day')

    // El ingreso que entró por papel queda en la base con la hora y el listado.
    const { data: checkIns } = await admin
      .from('check_ins')
      .select('ticket_id, gate')
      .in('ticket_id', [first.id, second.id, third.id])
    const gates = Object.fromEntries((checkIns ?? []).map((item) => [item.ticket_id, item.gate]))
    expect(gates[first.id]).toBe(`Planilla ${reference}`)
    expect(gates[second.id]).toBe(`Planilla ${reference}`)
    expect(gates[third.id]).toBeUndefined()
  })
})
