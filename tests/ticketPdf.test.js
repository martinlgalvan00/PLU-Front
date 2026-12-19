import { describe, expect, it } from 'vitest'
import {
  isPdfExportable,
  maskDocument,
  pdfTitleSize,
  ticketPdfFilename,
  ticketQrText,
} from '../src/lib/ticketPdf.js'

describe('isPdfExportable', () => {
  it('acepta una entrada con QR vivo', () => {
    expect(isPdfExportable({ qrToken: 'abc' })).toBe(true)
  })

  it('rechaza la que no tiene token (sellada o bloqueada)', () => {
    expect(isPdfExportable({ qrToken: '' })).toBe(false)
    expect(isPdfExportable({})).toBe(false)
  })

  it('rechaza la ya usada o vencida: el PDF llevaría un código que no abre', () => {
    expect(isPdfExportable({ qrToken: 'abc', credentialState: 'used' })).toBe(false)
    expect(isPdfExportable({ qrToken: 'abc', credentialState: 'expired' })).toBe(false)
  })

  it('rechaza una entrada de un día que ya pasó', () => {
    const ticket = { qrToken: 'abc', validFrom: '2026-01-01T00:00:00Z', validUntil: '2026-01-02T00:00:00Z' }
    expect(isPdfExportable(ticket, new Date('2026-06-01T00:00:00Z'))).toBe(false)
  })
})

describe('ticketQrText', () => {
  it('la credencial firmada va tal cual, sin URL', () => {
    const text = ticketQrText({ signedCredential: 'PT1:abc', qrToken: 'abc' })
    expect(text.startsWith('PT1:')).toBe(true)
    expect(text).not.toContain('http')
  })

  it('el token va dentro de la URL de verificación, como en el pase de pantalla', () => {
    const url = new URL(ticketQrText({ qrToken: 'abc', eventSlug: 'nacional' }))
    expect(url.searchParams.get('credencial')).toBe('abc')
    expect(url.searchParams.get('evento')).toBe('nacional')
    expect(url.searchParams.get('tipo')).toBe('ticket')
  })

  it('usa el evento de respaldo si la entrada no lo trae, y no inventa QR sin token', () => {
    expect(new URL(ticketQrText({ qrToken: 'abc' }, 'pitbull')).searchParams.get('evento')).toBe('pitbull')
    expect(ticketQrText({})).toBe('')
  })
})

describe('ticketPdfFilename', () => {
  it('una entrada lleva evento y titular, sin tildes ni símbolos', () => {
    expect(
      ticketPdfFilename({ eventSlug: 'pitbull-classic-2026', holders: ['Martina Ríos Ñandú'] }),
    ).toBe('entrada-pitbull-classic-2026-martina-rios-nandu.pdf')
  })

  it('varias entradas van en un solo archivo por evento', () => {
    expect(ticketPdfFilename({ eventSlug: 'nacional', holders: ['A', 'B'] })).toBe('entradas-nacional.pdf')
    expect(ticketPdfFilename({ eventSlug: 'nacional', holders: ['Ana Gómez'], code: 'TCK-00012' })).toBe(
      'entrada-nacional-ana-gomez-tck-00012.pdf',
    )
  })

  it('sin datos usa un nombre neutro, nunca vacío', () => {
    expect(ticketPdfFilename()).toBe('entradas-evento.pdf')
    expect(ticketPdfFilename({ holders: ['???'] })).toBe('entrada-evento.pdf')
  })
})

describe('pdfTitleSize', () => {
  it('achica el título a medida que se alarga', () => {
    expect(pdfTitleSize('Nacional')).toBeGreaterThan(pdfTitleSize('Pitbull Classic 2026'))
    expect(pdfTitleSize('Pitbull Classic 2026')).toBeGreaterThan(
      pdfTitleSize('Campeonato Argentino de Powerlifting Equipado 2026 Mayores'),
    )
  })
})

describe('pdfTitleSize con nombres largos', () => {
  it('un nombre de más de 46 caracteres baja otro escalón y no se corta', () => {
    const long = 'Campeonato Nacional de Powerlifting Equipado 2027'
    expect(long.length).toBeGreaterThan(46)
    expect(pdfTitleSize(long)).toBeLessThan(pdfTitleSize('Campeonato Nacional Equipado 2027'))
  })
})

describe('maskDocument', () => {
  it('deja solo los últimos cuatro dígitos', () => {
    expect(maskDocument('44545980')).toBe('••••5980')
    expect(maskDocument('30.111.222')).toBe('••••1222')
  })

  it('sin un documento que enmascarar no imprime nada', () => {
    expect(maskDocument('')).toBe('')
    expect(maskDocument(null)).toBe('')
    expect(maskDocument('1234')).toBe('')
  })

  it('un documento que ya llega enmascarado se imprime tal cual', () => {
    expect(maskDocument('••••1222')).toBe('••••1222')
    expect(maskDocument('•••222')).toBe('•••222')
  })
})
