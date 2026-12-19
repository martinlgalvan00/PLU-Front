import { afterEach, describe, expect, it, vi } from 'vitest'
import { canShareFiles, shareFiles } from '../src/services/ticketPdfService.js'

const png = { blob: new Blob(['x'], { type: 'image/png' }), filename: 'entrada-ana.png' }
const pdf = { blob: new Blob(['x'], { type: 'application/pdf' }), filename: 'entrada-ana.pdf' }

function stubNavigator({ canShare = () => true, share = vi.fn(async () => {}) } = {}) {
  vi.stubGlobal('navigator', { share, canShare })
  return share
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('compartir la entrada armada (12/12)', () => {
  it('comparte imagen o PDF con el tipo de cada archivo', async () => {
    const share = stubNavigator()
    expect(canShareFiles([png])).toBe(true)
    await expect(shareFiles([png, pdf], { title: 'Pitbull' })).resolves.toBe(true)
    const [{ files, title }] = share.mock.calls[0]
    expect(title).toBe('Pitbull')
    expect(files.map((file) => [file.name, file.type])).toEqual([
      ['entrada-ana.png', 'image/png'],
      ['entrada-ana.pdf', 'application/pdf'],
    ])
  })

  it('sin hoja de compartir (computadora) no promete nada', async () => {
    vi.stubGlobal('navigator', {})
    expect(canShareFiles([png])).toBe(false)
    await expect(shareFiles([png])).resolves.toBe(false)
  })

  it('el navegador que no acepta esos archivos devuelve false para descargar', async () => {
    const share = stubNavigator({ canShare: () => false })
    expect(canShareFiles([png])).toBe(false)
    await expect(shareFiles([png])).resolves.toBe(false)
    expect(share).not.toHaveBeenCalled()
  })

  it('cerrar la hoja de compartir no es un error; un rechazo sí', async () => {
    stubNavigator({
      share: vi.fn(async () => {
        throw Object.assign(new Error('cancel'), { name: 'AbortError' })
      }),
    })
    await expect(shareFiles([png])).resolves.toBe(true)
    stubNavigator({
      share: vi.fn(async () => {
        throw Object.assign(new Error('sin gesto'), { name: 'NotAllowedError' })
      }),
    })
    await expect(shareFiles([png])).resolves.toBe(false)
  })

  it('sin archivos no hay nada que compartir', () => {
    stubNavigator()
    expect(canShareFiles([])).toBe(false)
  })
})
