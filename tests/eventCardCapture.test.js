// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * La imagen de la entrada es una captura con html2canvas, que pinta una COPIA
 * del documento: en la copia las animaciones vuelven a empezar y la placa del
 * QR salía a medio imprimir (módulos grises). La captura la deja quieta.
 */
const html2canvas = vi.fn()
vi.mock('html2canvas', () => ({ default: (...args) => html2canvas(...args) }))

const { generateEventCard } = await import('../src/services/eventCardService.js')

afterEach(() => {
  html2canvas.mockReset()
  document.body.innerHTML = ''
})

describe('generateEventCard', () => {
  it('captura la placa del QR en su estado final, sin la animación de impresión', async () => {
    html2canvas.mockResolvedValue({
      toBlob: (done) => done(new Blob(['png'], { type: 'image/png' })),
    })
    const card = document.createElement('div')
    card.innerHTML = '<div class="credential-qr" data-state="ready"></div>'
    document.body.append(card)

    await generateEventCard(card)

    const { onclone } = html2canvas.mock.calls[0][1]
    const copy = document.implementation.createHTMLDocument('copia')
    copy.body.innerHTML = card.innerHTML
    onclone(copy)
    expect(copy.querySelector('.credential-qr').hasAttribute('data-instant')).toBe(true)
    // El documento real no se toca: en pantalla la placa sigue igual.
    expect(card.querySelector('.credential-qr').hasAttribute('data-instant')).toBe(false)
  })
})
