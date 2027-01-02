import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { FIXTURE_PATH } from './global-setup.js'
import { loginAsAdmin, openAdminEventSecurity } from './admin-helpers.js'
import { openSecurityGate, loginSecurityGate } from './security-gate-helpers.js'

/**
 * El pulso de punta a punta, con dos navegadores (el teléfono de la puerta y
 * el panel de un admin) contra la base local:
 * pedir chequeo → la pregunta aparece en la puerta → la puerta avisa un
 * problema → el tablero lo muestra en rojo → el admin lo resuelve → se va.
 */
let fixture

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
})

test.describe('Pulso «¿Todo OK?»', () => {
  test.describe.configure({ timeout: 120_000, retries: 1 })

  test('pedir chequeo, la puerta avisa un problema y el admin lo resuelve', async ({ browser }) => {
    const gateContext = await browser.newContext()
    const adminContext = await browser.newContext()
    try {
      const gate = await gateContext.newPage()
      const gateErrors = []
      gate.on('pageerror', (error) => gateErrors.push(String(error)))
      await openSecurityGate(gate, fixture.ticketEventSlug)
      await loginSecurityGate(gate, {
        email: fixture.gateEmail,
        password: fixture.gatePassword,
        eventTitle: fixture.ticketEventTitle,
      })

      const panel = await adminContext.newPage()
      const panelErrors = []
      panel.on('pageerror', (error) => panelErrors.push(String(error)))
      await loginAsAdmin(panel, { email: fixture.adminEmail, password: fixture.adminPassword })
      await openAdminEventSecurity(panel, fixture.ticketEventSlug)
      await panel.getByRole('tab', { name: /^en vivo/i }).click()

      const board = panel.locator('.security-pulse').first()
      await expect(board).toBeVisible({ timeout: 20_000 })

      // 1) Pedir chequeo desde el panel.
      await board.getByRole('button', { name: 'Pedir chequeo ahora' }).click()
      await expect(
        board
          .getByRole('status')
          .filter({ hasText: /la pregunta les aparece ahora|menos de 2 minutos/i }),
      ).toBeVisible()

      // 2) La pregunta aparece en la puerta sin esperar los 3 min (aviso en vivo
      //    o relectura del pedido al volver a la pestaña).
      const problem = gate.getByRole('button', { name: 'Problema' })
      await expect
        .poll(
          async () => {
            if (await problem.isVisible()) return true
            await gate.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
            return false
          },
          { timeout: 45_000, intervals: [1_000, 2_000, 3_000] },
        )
        .toBe(true)

      // 3) La puerta avisa un problema con un tema.
      await problem.click()
      await gate.getByRole('button', { name: 'Fila larga' }).click()
      await gate.getByRole('button', { name: 'Avisar' }).click()
      await expect(gate.getByText('Avisado. La organización ya lo ve.')).toBeVisible()

      // 4) El tablero lo muestra para resolver (aviso en vivo o su sondeo).
      const issue = board.locator('.security-pulse__issue').filter({ hasText: 'Fila larga' })
      await expect(issue).toBeVisible({ timeout: 45_000 })
      // Un problema abierto manda: el veredicto se pone en rojo.
      await expect(board.locator('.security-pulse__verdict')).toHaveAttribute('data-tone', 'danger')

      // 5) El admin lo resuelve y desaparece de «Para resolver».
      await issue.getByRole('button', { name: 'Marcar resuelto' }).click()
      await issue.getByRole('button', { name: 'Guardar resolución' }).click()
      await expect(issue).toHaveCount(0, { timeout: 20_000 })
      await expect(board.locator('.security-pulse__verdict')).not.toHaveAttribute(
        'data-tone',
        'danger',
      )

      expect(gateErrors, gateErrors.join('\n')).toEqual([])
      expect(panelErrors, panelErrors.join('\n')).toEqual([])
    } finally {
      await gateContext.close()
      await adminContext.close()
    }
  })
})
