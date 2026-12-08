import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import CredentialPdfSheet from '../src/components/ui/CredentialPdfSheet.jsx'
import QrCredentialSection from '../src/pages/profile/QrCredentialSection.jsx'
import {
  credentialImageFilename,
  credentialPdfFilename,
} from '../src/services/credentialImageService.js'

/**
 * La credencial de atleta se baja en dos formatos con el mismo QR: PDF (hoja A4
 * con anatomía de entrada) e imagen PNG. El rasterizado real se prueba en el
 * navegador; acá se fija el cableado.
 */

vi.mock('../src/lib/credentialQr.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    generateCredentialQr: vi.fn(async () => 'data:image/png;base64,qr'),
  }
})

vi.mock('../src/lib/credentialMerge.js', () => ({
  hasPlayedCredentialMerge: vi.fn(() => true),
}))

vi.mock('../src/components/ui/CredentialCard.jsx', () => ({
  default: () => <div data-testid="credential-card" />,
}))

vi.mock('../src/components/ui/ShareStoryModal.jsx', () => ({ default: () => null }))

// El XXX-XXX del atleta (20280112100000): lo que se le dicta a Seguridad.
const fetchMyDoorCode = vi.fn(async () => 'KPR-7XM')
vi.mock('../src/services/athleteApi.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, fetchMyDoorCode: (...args) => fetchMyDoorCode(...args) }
})

const buildTicketsPdf = vi.fn()
const saveTicketsPdf = vi.fn()

vi.mock('../src/services/ticketPdfService.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    prepareTicketPdfHero: vi.fn(async () => null),
    waitForSheetsReady: vi.fn(async () => {}),
    buildTicketsPdf: (...args) => buildTicketsPdf(...args),
    saveTicketsPdf: (...args) => saveTicketsPdf(...args),
  }
})

const renderCredentialImage = vi.fn()
vi.mock('../src/services/credentialImageService.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, renderCredentialImage: (...args) => renderCredentialImage(...args) }
})

vi.mock('../src/services/eventCardService.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, downloadCard: vi.fn() }
})

const { buildAthleteCredentialUrl } = await import('../src/lib/credentialQr.js')
const { downloadCard } = await import('../src/services/eventCardService.js')

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderSection({ withMembership = true } = {}) {
  return render(
    <I18nProvider>
      <QrCredentialSection
        athlete={{ id: 'athlete-1', fullName: 'Ana Torres', credentialToken: 'credential-token-1' }}
        membership={
          withMembership
            ? {
                id: 'membership-1',
                status: 'activa',
                memberCode: 'PLU-ARG-2026-014',
                startDate: '2026-01-01',
                expirationDate: '2099-12-31',
              }
            : null
        }
        registrations={[{
          id: 'registration-1',
          status: 'confirmada',
          event: 'Pitbull Classic 2026',
          eventSlug: 'pitbull-classic-2026',
          requiresMembership: withMembership,
        }]}
        onNavigateSection={vi.fn()}
      />
    </I18nProvider>,
  )
}

describe('Descarga de la credencial', () => {
  it('ofrece PDF e imagen, y el PDF lleva el mismo QR que la pantalla', async () => {
    buildTicketsPdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }))
    renderSection()

    const pdfButton = await screen.findByRole('button', { name: /en PDF/ })
    await waitFor(() => expect(pdfButton.hasAttribute('disabled')).toBe(false))
    expect(screen.getByRole('button', { name: /imagen PNG/ })).toBeTruthy()

    fireEvent.click(pdfButton)

    await waitFor(() => expect(saveTicketsPdf).toHaveBeenCalledTimes(1))
    const [entries] = buildTicketsPdf.mock.calls[0]
    expect(entries).toHaveLength(1)
    expect(entries[0].qrText).toBe(buildAthleteCredentialUrl('credential-token-1'))
    expect(saveTicketsPdf.mock.calls[0][1]).toBe('credencial-plu-arg-2026-014.pdf')
  })

  it('la imagen sigue bajando como PNG, con el código para dictar', async () => {
    renderCredentialImage.mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
    renderSection()

    // El código llega aparte del snapshot: se espera a verlo en pantalla.
    expect((await screen.findAllByText('KPR-7XM')).length).toBeGreaterThan(0)
    const imageButton = await screen.findByRole('button', { name: /imagen PNG/ })
    await waitFor(() => expect(imageButton.hasAttribute('disabled')).toBe(false))
    fireEvent.click(imageButton)

    await waitFor(() => expect(downloadCard).toHaveBeenCalledTimes(1))
    expect(downloadCard.mock.calls[0][1]).toBe('credencial-plu-arg-2026-014.png')
    expect(renderCredentialImage.mock.calls[0][0].spoken).toMatchObject({ display: 'KPR-7XM' })
  })

  it('el PDF lleva el XXX-XXX bajo el QR y dice que se le dicta a Seguridad', async () => {
    let sheetText = ''
    buildTicketsPdf.mockImplementation(async ([entry]) => {
      sheetText = entry.node.textContent
      return new Blob(['%PDF'], { type: 'application/pdf' })
    })
    renderSection()

    await screen.findAllByText('KPR-7XM')
    const pdfButton = await screen.findByRole('button', { name: /en PDF/ })
    await waitFor(() => expect(pdfButton.hasAttribute('disabled')).toBe(false))
    fireEvent.click(pdfButton)

    await waitFor(() => expect(saveTicketsPdf).toHaveBeenCalledTimes(1))
    expect(sheetText).toContain('KPR-7XM')
    expect(sheetText).toContain('cantale este código a seguridad')
  })

  it('un inscripto SIN afiliación también tiene código para dictar', async () => {
    renderCredentialImage.mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
    renderSection({ withMembership: false })

    expect((await screen.findAllByText('KPR-7XM')).length).toBeGreaterThan(0)
    const imageButton = await screen.findByRole('button', { name: /imagen PNG/ })
    await waitFor(() => expect(imageButton.hasAttribute('disabled')).toBe(false))
    fireEvent.click(imageButton)

    await waitFor(() => expect(renderCredentialImage).toHaveBeenCalledTimes(1))
    expect(renderCredentialImage.mock.calls[0][0].spoken).toMatchObject({ display: 'KPR-7XM' })
  })

  it('sin código (base sin la migración), cae al número de socio cantado', async () => {
    fetchMyDoorCode.mockResolvedValueOnce(null)
    renderCredentialImage.mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
    renderSection()

    const imageButton = await screen.findByRole('button', { name: /imagen PNG/ })
    await waitFor(() => expect(imageButton.hasAttribute('disabled')).toBe(false))
    await waitFor(() => expect(fetchMyDoorCode).toHaveBeenCalled())
    fireEvent.click(imageButton)

    await waitFor(() => expect(renderCredentialImage).toHaveBeenCalledTimes(1))
    expect(renderCredentialImage.mock.calls[0][0].spoken).toMatchObject({ display: '26 14' })
  })

  it('si el PDF falla, lo dice y deja reintentar', async () => {
    buildTicketsPdf.mockRejectedValue(new Error('boom'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderSection()

    const pdfButton = await screen.findByRole('button', { name: /en PDF/ })
    await waitFor(() => expect(pdfButton.hasAttribute('disabled')).toBe(false))
    fireEvent.click(pdfButton)

    expect(await screen.findByText(/No se pudo armar el PDF/)).toBeTruthy()
    await waitFor(() => expect(pdfButton.hasAttribute('disabled')).toBe(false))
  })
})

describe('CredentialPdfSheet', () => {
  it('lleva titular, número, código hablado y datos, y deja el hueco del QR', () => {
    const { container } = render(
      <I18nProvider>
        <CredentialPdfSheet
          name="Ana Torres"
          season="2026"
          memberCode="PLU-ARG-2026-014"
          spokenCode="TANGO 14"
          status="Afiliación activa"
          validUntil="31 dic 2026"
          eventTitle="Pitbull Classic 2026"
          division="Open"
          categories="-63 kg"
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Ana Torres')
    expect(screen.getByText('PLU-ARG-2026-014')).toBeTruthy()
    expect(screen.getByText('TANGO 14')).toBeTruthy()
    expect(screen.getByText('Pitbull Classic 2026')).toBeTruthy()
    expect(screen.getByText('31 dic 2026')).toBeTruthy()
    expect(container.querySelector('[data-ticket-sheet]')).toBeTruthy()
    expect(container.querySelector('[data-ticket-qr]')).toBeTruthy()
  })
})

describe('nombres de archivo', () => {
  it('PDF y PNG comparten nombre', () => {
    expect(credentialPdfFilename('PLU-ARG-2026-014')).toBe('credencial-plu-arg-2026-014.pdf')
    expect(credentialImageFilename('PLU-ARG-2026-014')).toBe('credencial-plu-arg-2026-014.png')
    expect(credentialPdfFilename('')).toBe('credencial-plu-atleta.pdf')
  })
})
