import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import {
  STATION_RESULT,
  STATION_SYNC,
  adminClient,
  buyPaidTicket,
  checkInCounts,
  cleanupCompetitionDay,
  confirmButton,
  goOffline,
  identify,
  openStation,
  readCommandCenter,
  scanEvents,
  scanValue,
  seedCompetitionDay,
} from './competition-day-helpers.js'
import { FIXTURE_PATH } from './global-setup.js'
import { assertScanResult, markGateEntry, scanCredential } from './security-gate-helpers.js'

/**
 * Ensayo del día de la competencia — corte de señal en un puesto mientras el
 * otro sigue con red. El puesto A deja pasar una ráfaga de personas con la
 * lista del teléfono; dos de esas mismas entradas (capturas compartidas, o la
 * persona que probó por la otra fila) entran mientras tanto por el puesto B.
 * Al volver la señal, A sincroniza la cola: nadie queda con dos ingresos, lo
 * que chocó sale como conflicto en el rastro y en el tablero del operativo, y
 * la cola queda vacía (un reenvío no vuelve a sumar).
 */
let fixture
let admin
let day

const BURST = 4
const SYNC_PATH = '/checkin/station/sync'

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
  admin = adminClient()
  day = await seedCompetitionDay(admin, { label: 'sin-senal' })
})

test.afterAll(async () => {
  await cleanupCompetitionDay(admin, day)
})

/** Identifica y confirma con la lista del teléfono, sin red. */
async function admitOffline(page, ticket, name, pendingAfter) {
  await identify(page, day, ticket, name)
  await confirmButton(page).click()
  await expect(page.locator(STATION_RESULT)).toContainText(/guardado sin señal/i)
  // «por enviar» o, en la última hora antes de que cierre el puesto (el CI que
  // corre entre las 23 y las 00 de Argentina), «sin enviar y el puesto cierra»:
  // lo que se prueba es cuántos quedan, no qué variante del aviso sale.
  const pending =
    pendingAfter === 1 ? /1 ingreso (por|sin) enviar/i : new RegExp(`${pendingAfter} ingresos (por|sin) enviar`, 'i')
  await expect(page.locator(STATION_SYNC)).toContainText(pending)
}

test.describe('Día de competencia — ráfaga sin señal y reconexión', () => {
  test.describe.configure({ timeout: 180_000 })

  test('la cola sin señal se sincroniza sin doble ingreso y los choques con otro puesto quedan como conflicto', async ({
    browser,
    playwright,
  }) => {
    // Las entradas existen antes de abrir los puestos: están en la lista del teléfono.
    const people = []
    for (let index = 0; index < BURST; index += 1) {
      people.push(await buyPaidTicket(admin, day, { fullName: `Persona Ráfaga ${index + 1}` }))
    }
    const ids = people.map((person) => person.primary.id)

    const contextA = await browser.newContext()
    const contextB = await browser.newContext()
    try {
      const pageA = await contextA.newPage()
      const pageB = await contextB.newPage()
      await Promise.all([openStation(pageA, day, day.gateAEmail), openStation(pageB, day, day.gateBEmail)])

      await goOffline(pageA, contextA)
      // Sin señal el servidor no ve nada: ningún sync sale mientras dure el corte.
      const syncResponses = []
      pageA.on('response', (response) => {
        if (response.url().includes(SYNC_PATH)) syncResponses.push(response)
      })

      for (const [index, person] of people.entries()) {
        await admitOffline(pageA, person.primary, person.fullName, index + 1)
      }
      // Un QR que no está en la lista del teléfono no pasa ni se encola.
      await scanCredential(pageA, scanValue(day, { qr_token: '00000000-0000-4000-8000-0000000000aa' }))
      await expect(pageA.locator(STATION_RESULT)).toContainText(/no está en la lista|no encontrada|no válida/i)
      await expect(pageA.locator(STATION_SYNC)).toContainText(new RegExp(`${BURST} ingresos (por|sin) enviar`, 'i'))
      expect(Object.values(await checkInCounts(admin, ids))).toEqual(Array(BURST).fill(0))

      // Mientras A sigue sin señal, B (con red) deja pasar dos de esas entradas.
      const [first, second] = people
      for (const person of [first, second]) {
        await identify(pageB, day, person.primary, person.fullName)
        await markGateEntry(pageB)
      }
      expect(await checkInCounts(admin, ids)).toMatchObject({ [first.primary.id]: 1, [second.primary.id]: 1 })

      // Vuelve la señal en A: sincroniza la cola entera.
      await contextA.setOffline(false)
      await expect.poll(() => syncResponses.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(BURST)
      await expect(pageA.locator(STATION_SYNC)).toHaveCount(0, { timeout: 30_000 })

      const statuses = await Promise.all(
        syncResponses.slice(0, BURST).map(async (response) => ({
          status: response.status(),
          code: (await response.json().catch(() => null))?.code ?? null,
        })),
      )
      expect(statuses.filter((row) => row.status === 200)).toHaveLength(BURST - 2)
      expect(statuses.filter((row) => row.status === 409 && row.code === 'PLU06')).toHaveLength(2)

      // Nadie entró dos veces: una fila de ingreso por entrada.
      expect(Object.values(await checkInCounts(admin, ids))).toEqual(Array(BURST).fill(1))

      // El rastro distingue lo que entró sin señal de lo que chocó al sincronizar.
      const offlineEvents = (await scanEvents(admin, day.eventId)).filter((row) => row.offline)
      const outcomeOf = (person) =>
        offlineEvents.filter((row) => row.ticket_id === person.primary.id).map((row) => row.outcome)
      expect(outcomeOf(first)).toEqual(['already_used'])
      expect(outcomeOf(second)).toEqual(['already_used'])
      for (const person of people.slice(2)) expect(outcomeOf(person)).toEqual(['checked_in'])

      // El tablero cuenta personas, no escaneos, y muestra los choques a revisar.
      const board = await readCommandCenter(playwright, fixture, day.eventSlug)
      expect(board.people.spectatorsInTotal).toBe(BURST)
      expect(board.attempts).toMatchObject({
        admitted: BURST,
        offline: BURST - 2,
        rejectedOffline: 2,
      })

      // Con señal, cualquiera de la ráfaga ya ingresó.
      await scanCredential(pageA, scanValue(day, first.primary))
      await assertScanResult(pageA, { outcome: /ya ingresó/i })

      // Recargar el puesto no reenvía nada: la cola quedó vacía.
      const before = syncResponses.length
      await pageA.reload()
      await expect(pageA.locator('.checkin-app')).toBeVisible({ timeout: 15_000 })
      await pageA.waitForTimeout(3_000)
      expect(syncResponses.length).toBe(before)
      expect(Object.values(await checkInCounts(admin, ids))).toEqual(Array(BURST).fill(1))
    } finally {
      await contextA.close()
      await contextB.close()
    }
  })

  test('dos puestos sin señal dejan pasar a la misma persona: al sincronizar entra una vez y el otro queda en conflicto', async ({
    browser,
    playwright,
  }) => {
    const person = await buyPaidTicket(admin, day, { fullName: 'Dana Doble Corte' })
    const contextA = await browser.newContext()
    const contextB = await browser.newContext()
    try {
      const pageA = await contextA.newPage()
      const pageB = await contextB.newPage()
      await Promise.all([openStation(pageA, day, day.gateAEmail), openStation(pageB, day, day.gateBEmail)])
      await Promise.all([goOffline(pageA, contextA), goOffline(pageB, contextB)])

      await admitOffline(pageA, person.primary, person.fullName, 1)
      await admitOffline(pageB, person.primary, person.fullName, 1)

      const before = await readCommandCenter(playwright, fixture, day.eventSlug)
      // Vuelven los dos a la vez: la carrera de las dos colas llega junta al servidor.
      const synced = [pageA, pageB].map((page) =>
        page.waitForResponse((response) => response.url().includes(SYNC_PATH), { timeout: 60_000 }),
      )
      await Promise.all([contextA.setOffline(false), contextB.setOffline(false)])
      const responses = await Promise.all(synced)
      const outcomes = await Promise.all(
        responses.map(async (response) => `${response.status()}:${(await response.json().catch(() => null))?.code ?? ''}`),
      )
      expect(outcomes.sort()).toEqual(['200:', '409:PLU06'])
      await expect(pageA.locator(STATION_SYNC)).toHaveCount(0, { timeout: 30_000 })
      await expect(pageB.locator(STATION_SYNC)).toHaveCount(0, { timeout: 30_000 })

      expect(await checkInCounts(admin, [person.primary.id])).toEqual({ [person.primary.id]: 1 })
      const after = await readCommandCenter(playwright, fixture, day.eventSlug)
      expect(after.people.spectatorsInTotal - before.people.spectatorsInTotal).toBe(1)
      expect(after.attempts.offline - before.attempts.offline).toBe(1)
      expect(after.attempts.rejectedOffline - before.attempts.rejectedOffline).toBe(1)
    } finally {
      await contextA.close()
      await contextB.close()
    }
  })
})
