import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const buildTicketImage = vi.fn(async () => new Blob(['img'], { type: 'image/png' }))
const buildTicketsPdf = vi.fn(async () => new Blob(['pdf'], { type: 'application/pdf' }))
const saveTicketsPdf = vi.fn()
const shareTicketsPdf = vi.fn()

vi.mock('../src/services/ticketPdfService.js', () => ({
  buildTicketImage: (...args) => buildTicketImage(...args),
  buildTicketsPdf: (...args) => buildTicketsPdf(...args),
  prepareTicketPdfHero: async () => null,
  saveTicketPdfFiles: vi.fn(),
  saveTicketsPdf: (...args) => saveTicketsPdf(...args),
  shareTicketPdfFiles: vi.fn(),
  shareTicketsPdf: (...args) => shareTicketsPdf(...args),
  sheetEntries: (_stage, items) => items.map((item) => ({ node: {}, qrText: item.qrText })),
  waitForSheetsReady: async () => {},
}))

const { useTicketPdfExport } = await import('../src/hooks/useTicketPdfExport.js')

const items = [
  { ticket: { id: 't1' }, qrText: 'qr-1', filename: 'entrada-ana.pdf', props: {} },
  { ticket: { id: 't2' }, qrText: 'qr-2', filename: 'entrada-beto.pdf', props: {} },
]

async function prepare(format) {
  const { result } = renderHook(() => useTicketPdfExport())
  result.current.stageRef.current = document.createElement('div')
  let pending
  await act(async () => {
    pending = result.current.run({ items, filename: 'x.pdf', format, prepare: true })
  })
  const files = await pending
  await waitFor(() => expect(result.current.busy).toBe(false))
  return { files, result }
}

describe('useTicketPdfExport con prepare (12/12)', () => {
  it('arma una imagen por entrada y la devuelve sin descargar ni compartir', async () => {
    const { files, result } = await prepare('png')
    expect(files.map((file) => [file.filename, file.blob.type])).toEqual([
      ['entrada-ana.png', 'image/png'],
      ['entrada-beto.png', 'image/png'],
    ])
    expect(saveTicketsPdf).not.toHaveBeenCalled()
    expect(shareTicketsPdf).not.toHaveBeenCalled()
    expect(result.current.busy).toBe(false)
    expect(result.current.job).toBeNull()
  })

  it('en PDF, un archivo por entrada', async () => {
    const { files } = await prepare('pdf')
    expect(files.map((file) => file.filename)).toEqual(['entrada-ana.pdf', 'entrada-beto.pdf'])
    expect(buildTicketsPdf).toHaveBeenCalledTimes(2)
  })

  it('si el armado falla, la promesa se rechaza y no marca el error general', async () => {
    buildTicketImage.mockRejectedValueOnce(new Error('canvas'))
    const { result } = renderHook(() => useTicketPdfExport())
    result.current.stageRef.current = document.createElement('div')
    let pending
    await act(async () => {
      pending = result.current.run({ items, filename: 'x.pdf', format: 'png', prepare: true })
      // Se espera abajo; el catch evita el aviso de rechazo sin manejar.
      pending.catch(() => {})
    })
    await expect(pending).rejects.toThrow('canvas')
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.failed).toBe(false)
  })
})
