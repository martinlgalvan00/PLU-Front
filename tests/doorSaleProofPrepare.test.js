import { beforeEach, describe, expect, it, vi } from 'vitest'

const compress = vi.fn()
vi.mock('../src/lib/compressImageFile.js', () => ({
  compressPaymentProofFile: (...args) => compress(...args),
}))
vi.mock('../src/lib/supabaseClient.js', () => ({
  getSupabaseClient: vi.fn(),
  isSupabaseConfigured: false,
}))

const { prepareDoorSaleProof } = await import('../src/services/ticketProofService.js')

function photo(name = 'foto.jpg', size = 900_000) {
  return new File([new Uint8Array(size)], name, { type: 'image/jpeg' })
}

beforeEach(() => {
  compress.mockReset()
  compress.mockImplementation(
    async (file) => new File([new Uint8Array(120_000)], file.name, { type: 'image/jpeg' }),
  )
})

describe('prepareDoorSaleProof', () => {
  it('comprime una sola vez el mismo archivo: elegir la foto ya deja listo el envío', async () => {
    const file = photo()
    const early = prepareDoorSaleProof(file)
    const atSubmit = prepareDoorSaleProof(file)
    expect(await atSubmit).toBe(await early)
    expect(compress).toHaveBeenCalledTimes(1)
  })

  it('otro archivo se comprime aparte', async () => {
    await prepareDoorSaleProof(photo('a.jpg'))
    await prepareDoorSaleProof(photo('b.jpg'))
    expect(compress).toHaveBeenCalledTimes(2)
  })

  it('si la compresión falla, el próximo intento vuelve a probar', async () => {
    const file = photo()
    compress.mockRejectedValueOnce(new Error('Sin memoria'))
    await expect(prepareDoorSaleProof(file)).rejects.toThrow('Sin memoria')
    await expect(prepareDoorSaleProof(file)).resolves.toBeInstanceOf(File)
    expect(compress).toHaveBeenCalledTimes(2)
  })

  it('un formato no admitido falla sin comprimir', async () => {
    const pdfLike = new File(['x'], 'nota.txt', { type: 'text/plain' })
    await expect(prepareDoorSaleProof(pdfLike)).rejects.toThrow(/Formato no admitido/)
    expect(compress).not.toHaveBeenCalled()
  })
})
