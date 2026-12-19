import { expect, test } from '@playwright/test'
import {
  STATION_RESULT,
  STATION_ROUTE,
  adminClient,
  argentinaDate,
  buyPaidTicket,
  checkInCounts,
  cleanupCompetitionDay,
  confirmButton,
  identify,
  openStation,
  revokeSessions,
  scanEvents,
  scanValue,
  seedCompetitionDay,
} from './competition-day-helpers.js'
import {
  IDENTIFIED,
  dismissScanResult,
  assertScanResult,
  loginSecurityGate,
  markGateEntry,
  scanCredential,
} from './security-gate-helpers.js'

/**
 * Ensayo del día de la competencia — varios puestos a la vez, en navegadores
 * de verdad contra el Supabase local. Lo que la integración prueba por la API
 * (doorAdversarial, concurrencyGuards) acá se prueba por la pantalla del
 * puesto: dos teléfonos con la ficha "Cotejá y confirmá" abierta para la misma
 * persona y los dos tocan "Confirmar ingreso" en el mismo instante.
 */
let admin
let day

test.beforeAll(async () => {
  admin = adminClient()
  day = await seedCompetitionDay(admin, { label: 'puestos' })
})

test.afterAll(async () => {
  await cleanupCompetitionDay(admin, day)
})

/**
 * Retiene los ingresos confirmados (no las vistas previas) de cada puesto
 * hasta que lleguen todos, y los suelta juntos: la carrera llega al servidor
 * de verdad simultánea, no "uno apenas antes que el otro".
 */
async function holdCommits(pages) {
  const held = []
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  for (const page of pages) {
    await page.route(STATION_ROUTE, async (route) => {
      const request = route.request()
      const body = request.method() === 'POST' ? request.postDataJSON() : null
      if (!body || body.mode === 'preview' || body.mode === 'deny') {
        await route.continue()
        return
      }
      held.push(route)
      await gate
      await route.continue()
    })
  }
  return { held, release }
}

/** El veredicto final de un puesto tras confirmar: registrado o ya ingresó. */
async function finalVerdict(page) {
  const result = page.locator(STATION_RESULT)
  await expect(result).toContainText(/ingreso registrado|ya ingresó/i, { timeout: 15_000 })
  return /ingreso registrado/i.test((await result.textContent()) ?? '') ? 'admitted' : 'already_used'
}

async function twoStations(browser) {
  const contextA = await browser.newContext()
  const contextB = await browser.newContext()
  const pageA = await contextA.newPage()
  const pageB = await contextB.newPage()
  await Promise.all([openStation(pageA, day, day.gateAEmail), openStation(pageB, day, day.gateBEmail)])
  return {
    pageA,
    pageB,
    close: async () => {
      await contextA.close()
      await contextB.close()
    },
  }
}

test.describe('Día de competencia — dos puestos a la vez', () => {
  test.describe.configure({ mode: 'serial', timeout: 150_000 })

  test('dos puestos confirman la misma entrada en el mismo instante: entra una sola vez', async ({ browser }) => {
    const { pageA, pageB, close } = await twoStations(browser)
    try {
      const buyer = await buyPaidTicket(admin, day, { fullName: 'Dalma Simultánea' })
      await Promise.all([
        identify(pageA, day, buyer.primary, 'Dalma Simultánea'),
        identify(pageB, day, buyer.primary, 'Dalma Simultánea'),
      ])

      const { held, release } = await holdCommits([pageA, pageB])
      await Promise.all([confirmButton(pageA).click(), confirmButton(pageB).click()])
      await expect.poll(() => held.length, { timeout: 15_000 }).toBe(2)
      release()

      const verdicts = await Promise.all([finalVerdict(pageA), finalVerdict(pageB)])
      expect(verdicts.sort()).toEqual(['admitted', 'already_used'])
      expect(await checkInCounts(admin, [buyer.primary.id])).toEqual({ [buyer.primary.id]: 1 })

      // El rastro: un ingreso y un rechazo "ya usada", cada uno con su puesto.
      const events = (await scanEvents(admin, day.eventId)).filter((row) => row.ticket_id === buyer.primary.id)
      expect(events.map((row) => row.outcome).sort()).toEqual(['already_used', 'checked_in'])

      // Re-escaneo en cualquiera de los dos: ya ingresó, sin ficha para confirmar.
      for (const page of [pageA, pageB]) {
        await page.unroute(STATION_ROUTE)
        await scanCredential(page, scanValue(day, buyer.primary))
        await assertScanResult(page, { outcome: /ya ingresó/i })
        await expect(page.locator('.station-confirm')).toHaveCount(0)
      }
      expect(await checkInCounts(admin, [buyer.primary.id])).toEqual({ [buyer.primary.id]: 1 })
    } finally {
      await close()
    }
  })

  test('QR en un puesto y código dictado en el otro, a la vez: una sola persona pasa', async ({ browser }) => {
    const { pageA, pageB, close } = await twoStations(browser)
    try {
      const buyer = await buyPaidTicket(admin, day, { fullName: 'Ciro Dictado' })
      expect(buyer.primary.gate_code).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/)

      await identify(pageA, day, buyer.primary, 'Ciro Dictado')
      // Tipeado a mano, en minúsculas y sin guion, como lo dicta alguien en la fila.
      await scanCredential(pageB, buyer.primary.gate_code.replace('-', '').toLowerCase())
      await assertScanResult(pageB, { outcome: IDENTIFIED, name: 'Ciro Dictado' })

      const { held, release } = await holdCommits([pageA, pageB])
      await Promise.all([confirmButton(pageA).click(), confirmButton(pageB).click()])
      await expect.poll(() => held.length, { timeout: 15_000 }).toBe(2)
      release()

      const verdicts = await Promise.all([finalVerdict(pageA), finalVerdict(pageB)])
      expect(verdicts.sort()).toEqual(['admitted', 'already_used'])
      expect(await checkInCounts(admin, [buyer.primary.id])).toEqual({ [buyer.primary.id]: 1 })
    } finally {
      await close()
    }
  })

  test('entrenador: el Espectador pasa por la puerta, ENTRENADOR sólo abre el calor y una vez', async ({
    browser,
  }) => {
    const gateContext = await browser.newContext()
    const warmupContext = await browser.newContext()
    try {
      const gate = await gateContext.newPage()
      const warmup = await warmupContext.newPage()
      await Promise.all([openStation(gate, day, day.gateAEmail), openStation(warmup, day, day.warmupEmail)])

      const coach = await buyPaidTicket(admin, day, { fullName: 'Rita Entrenadora', ticketTypeId: day.coachTypeId })
      const spectator = coach.credentials.find((row) => row.credential_label === 'Espectador')
      const trainer = coach.credentials.find((row) => row.credential_label === 'ENTRENADOR')
      expect(spectator && trainer).toBeTruthy()

      // ENTRENADOR en la puerta general: abre la ficha del Espectador de su
      // juego (#292). Sin confirmar, no se gasta nada.
      await scanCredential(gate, scanValue(day, trainer))
      await assertScanResult(gate, { label: 'ENTRENADOR', outcome: IDENTIFIED })
      await expect(gate.locator('.station-result__via')).toContainText(
        /entra con su credencial espectador/i,
      )
      await dismissScanResult(gate)

      // Las dos credenciales, cada una en su puesto, a la vez.
      await Promise.all([
        identify(gate, day, spectator, 'Rita Entrenadora'),
        (async () => {
          await scanCredential(warmup, scanValue(day, trainer))
          await assertScanResult(warmup, { outcome: IDENTIFIED, label: 'ENTRENADOR' })
        })(),
      ])
      // Desde 20280123 el ingreso del ENTRENADOR (sólo calor) no frena al
      // Espectador en la puerta general: confirmar los dos a la vez entra
      // una vez cada uno, en cualquier orden.
      await Promise.all([markGateEntry(gate), markGateEntry(warmup)])

      // El calor no deja pasar dos veces la misma credencial.
      await scanCredential(warmup, scanValue(day, trainer))
      await assertScanResult(warmup, { outcome: /ya ingresó/i })
      const counts = await checkInCounts(admin, [spectator.id, trainer.id])
      expect(counts).toEqual({ [spectator.id]: 1, [trainer.id]: 1 })
    } finally {
      await gateContext.close()
      await warmupContext.close()
    }
  })

  test('entrenador que abrió el calor primero: su Espectador igual pasa por la puerta general, una vez', async ({
    browser,
  }) => {
    const gateContext = await browser.newContext()
    const warmupContext = await browser.newContext()
    try {
      const gate = await gateContext.newPage()
      const warmup = await warmupContext.newPage()
      await Promise.all([openStation(gate, day, day.gateAEmail), openStation(warmup, day, day.warmupEmail)])

      const coach = await buyPaidTicket(admin, day, { fullName: 'Rosa Primero Calor', ticketTypeId: day.coachTypeId })
      const spectator = coach.credentials.find((row) => row.credential_label === 'Espectador')
      const trainer = coach.credentials.find((row) => row.credential_label === 'ENTRENADOR')

      await scanCredential(warmup, scanValue(day, trainer))
      await assertScanResult(warmup, { outcome: IDENTIFIED, label: 'ENTRENADOR' })
      await markGateEntry(warmup)

      // Decisión del usuario (10/12): el ENTRENADOR sólo abre el calor, así que
      // su ingreso no gasta la puerta general. El Espectador abre la ficha
      // normal y entra; un segundo escaneo del mismo QR ya rebota.
      await identify(gate, day, spectator, 'Rosa Primero Calor')
      await markGateEntry(gate)
      await scanCredential(gate, scanValue(day, spectator))
      await expect(gate.locator(STATION_RESULT)).toContainText(/ya ingresó/i, { timeout: 15_000 })
      await expect(confirmButton(gate)).toHaveCount(0)
      expect(await checkInCounts(admin, [spectator.id, trainer.id])).toEqual({ [spectator.id]: 1, [trainer.id]: 1 })
    } finally {
      await gateContext.close()
      await warmupContext.close()
    }
  })

  test('si el coordinador da de baja la sesión en pleno turno, el puesto pide entrar de nuevo y no registra nada', async ({
    page,
  }) => {
    await openStation(page, day, day.gateBEmail)
    const buyer = await buyPaidTicket(admin, day, { fullName: 'Bruno Revocado' })

    await revokeSessions(day.gateBUserId)
    await scanCredential(page, scanValue(day, buyer.primary)).catch(() => {})
    const relogin = page.getByRole('button', { name: /entrar a seguridad/i })
    await expect(relogin.first()).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('.station-confirm')).toHaveCount(0)
    expect(await checkInCounts(admin, [buyer.primary.id])).toEqual({ [buyer.primary.id]: 0 })

    // Vuelve a entrar con su cuenta y el mismo QR pasa una vez.
    await relogin.first().click()
    await loginSecurityGate(page, { email: day.gateBEmail, password: day.password })
    await identify(page, day, buyer.primary, 'Bruno Revocado')
    await markGateEntry(page)
    expect(await checkInCounts(admin, [buyer.primary.id])).toEqual({ [buyer.primary.id]: 1 })
  })

  test('al cerrar el evento (pasó la última jornada) el puesto queda cerrado y no admite', async ({ page }) => {
    await openStation(page, day, day.gateAEmail)
    const buyer = await buyPaidTicket(admin, day, { fullName: 'Lía Tardía' })
    const { error } = await admin.from('event_days').update({ date: argentinaDate(-1) }).eq('id', day.dayId)
    expect(error).toBeNull()
    try {
      const input = page.locator('#admin-checkin-manual')
      await input.fill(scanValue(day, buyer.primary))
      await page.getByRole('button', { name: /^verificar$/i }).click()
      await expect(page.locator('.checkin-app')).toContainText(/el evento terminó y el puesto está cerrado/i, {
        timeout: 15_000,
      })
      await expect(page.locator('#admin-checkin-manual')).toHaveCount(0)
      expect(await checkInCounts(admin, [buyer.primary.id])).toEqual({ [buyer.primary.id]: 0 })
    } finally {
      await admin.from('event_days').update({ date: argentinaDate(0) }).eq('id', day.dayId)
    }
  })
})
