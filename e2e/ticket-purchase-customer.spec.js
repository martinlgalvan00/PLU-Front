import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { FIXTURE_PATH } from './global-setup.js'
import { TICKETS_PATH } from '../src/lib/ticketsRoute.js'
import {
  navigateToTickets,
  navigateFromEventToTickets,
  purchaseTickets,
  assertOrderCreated,
  assertPassesOnConfirmation,
  assertTransferPanelVisible,
  assertCheckoutVisible,
  assertLiveTotal,
  assertCheckoutStep,
  continueCheckout,
  setTicketQuantity,
  toggleTicketAddon,
  assertCustomerConfirmation,
  chooseTicketProofFile,
  rejectTicketProofFile,
  submitTicketProof,
  openTicketCredential,
  assertCredentialPage,
  acceptCookies,
  MINIMAL_JPEG,
} from './ticket-purchase-helpers.js'

let fixture

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
})

/**
 * Lo que hace un cliente de tribuna, de punta a punta: llega sin cuenta,
 * compra, ve cómo pagar, mira su pase y entiende que el QR todavía no entra.
 */
// Un PDF apenas por encima del tope de 2 MB: el tope del PDF es sobre el archivo tal cual.
const OVERSIZED_PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2 * 1024 * 1024 + 1024, 0x20)])

test.describe('Cliente — flujo de compra de entradas', () => {
  test.describe.configure({ timeout: 90_000, retries: 1 })

  test('compra desde el calendario, ve el pase y la credencial queda pendiente', async ({
    page,
    browser,
  }) => {
    await page.goto('/')
    await acceptCookies(page)
    await expect(page.getByRole('banner').getByRole('button', { name: /^Acceder$/i })).toBeVisible()

    await navigateFromEventToTickets(page, fixture.ticketEventSlug, {
      title: fixture.ticketEventTitle,
    })
    await purchaseTickets(page, {
      attendees: [{ fullName: 'Camila Cliente', dni: '42111222', type: 'Público general' }],
    })

    await assertOrderCreated(page, { expectedAmount: '20.000', expectedQuantity: 1 })
    // Con el pago pendiente la billetera muestra el nombre y que el QR se
    // habilita al acreditar. El nombre también se verifica en la credencial.
    await assertCustomerConfirmation(page, {
      eventTitle: fixture.ticketEventTitle,
      name: 'Camila Cliente',
      dni: '42111222',
      amount: '20.000',
    })
    await assertTransferPanelVisible(page)
    const tokens = await assertPassesOnConfirmation(page, { labels: ['Público general'] })
    expect(tokens).toHaveLength(1)

    await expect(page.getByRole('button', { name: /ver mi entrada/i })).toHaveCount(0)
    const heldRow = page.locator('.ticket-purchase--confirmation .buyer-tickets-wallet__row')

    await page.goto('/')
    await page.goto(`${TICKETS_PATH}?evento=${encodeURIComponent(fixture.ticketEventSlug)}`)
    await expect(page.locator('.ticket-purchase--confirmation')).toBeVisible({ timeout: 15_000 })
    await expect(heldRow).toContainText('Camila Cliente')
    await expect(
      page.locator('.ticket-purchase--confirmation .buyer-tickets-wallet__order-status'),
    ).toContainText(/se habilita cuando se acredite el pago/i)

    await openTicketCredential(page, {
      qrToken: tokens[0],
      eventSlug: fixture.ticketEventSlug,
    })
    await assertCredentialPage(page, {
      name: 'Camila Cliente',
      verdict: 'Revisar antes de ingresar',
      status: 'Pendiente de pago',
    })
    await expect(page.getByRole('button', { name: /marcar ingreso/i })).toHaveCount(0)

    const stranger = await browser.newContext()
    const strangerPage = await stranger.newPage()
    try {
      await navigateToTickets(strangerPage, fixture.ticketEventSlug, {
        title: fixture.ticketEventTitle,
      })
      await expect(strangerPage.locator('.ticket-purchase--confirmation')).toHaveCount(0)
      await assertCheckoutVisible(strangerPage)
    } finally {
      await stranger.close()
    }
  })

  test('la compra arranca a la vista, se puede volver, y el adicional se puede sacar', async ({
    page,
  }) => {
    await navigateToTickets(page, fixture.ticketEventSlug, { title: fixture.ticketEventTitle })

    // El selector de entradas está en la página y se puede usar. La portada
    // ocupa la primera pantalla (más con un título largo), así que no se exige
    // que ya esté en el viewport: se lleva a la vista como lo haría quien compra.
    await assertCheckoutVisible(page)
    const picker = page.locator('#checkout .ticket-type-options--picker')
    await picker.scrollIntoViewIfNeeded()
    await expect(picker).toBeInViewport()

    await expect(page.getByRole('button', { name: /^restar público general/i })).toBeDisabled()
    await expect(page.getByRole('button', { name: /^sumar público general/i })).toBeEnabled()

    await setTicketQuantity(page, 1, 'Público general')
    await assertLiveTotal(page, '20.000')
    await continueCheckout(page)
    await assertCheckoutStep(page, 'buyer')
    await toggleTicketAddon(page, fixture.ticketAddonLabel, { selected: true })
    await assertLiveTotal(page, '28.000')
    await toggleTicketAddon(page, fixture.ticketAddonLabel, { selected: false })
    await assertLiveTotal(page, '20.000')

    await page.getByRole('button', { name: /volver al evento/i }).click()
    await expect(page.locator('.tickets-page__hero')).toHaveCount(0)
  })

  test('adjunta un comprobante JPG y rechaza un PDF que pesa de más', async ({ page }) => {
    await navigateToTickets(page, fixture.ticketEventSlug, { title: fixture.ticketEventTitle })
    await purchaseTickets(page, {
      attendees: [{ fullName: 'Bruno Comprobante', dni: '42222333', type: 'Público general' }],
    })
    await assertOrderCreated(page, { expectedAmount: '20.000', expectedQuantity: 1 })
    await assertTransferPanelVisible(page)

    // El peso se controla al elegir el archivo, antes de subir nada. Una foto
    // pesada ya no se rechaza (se comprime antes de subir); un PDF no se
    // comprime, así que para él el tope de 2 MB sigue al elegirlo.
    await rejectTicketProofFile(page, {
      name: 'pesado.pdf',
      mimeType: 'application/pdf',
      buffer: OVERSIZED_PDF,
      message: /2\s*MB/i,
    })

    await chooseTicketProofFile(page, {
      name: 'transferencia.jpg',
      mimeType: 'image/jpeg',
      buffer: MINIMAL_JPEG,
    })
    await submitTicketProof(page)
    await expect(page.locator('.ticket-purchase__proof-success')).toContainText(
      /comprobante enviado/i,
      { timeout: 20_000 },
    )
    await expect(page.locator('.ticket-purchase__proof-upload')).toHaveCount(0)
  })
})
