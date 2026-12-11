import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQrDecoder } from '../src/lib/qrDecodeClient.js'

/** Worker falso: guarda lo que recibe y contesta cuando el test lo pide. */
function fakeWorker() {
  const worker = {
    posted: [],
    transfers: [],
    terminated: false,
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message, transfer) {
      this.posted.push(message)
      this.transfers.push(transfer)
    },
    terminate() {
      this.terminated = true
    },
    answer(index, data) {
      this.onmessage?.({ data: { id: this.posted[index].id, data } })
    },
  }
  return worker
}

const image = () => ({ data: new Uint8ClampedArray(16), width: 2, height: 2 })

describe('createQrDecoder', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('decodifica en el worker y transfiere el cuadro', async () => {
    const worker = fakeWorker()
    const inline = vi.fn()
    const decoder = createQrDecoder({ createWorker: () => worker, decodeInline: inline })
    const frame = image()
    const pending = decoder.decode(frame, 'onlyInvert')
    expect(worker.posted[0]).toMatchObject({ width: 2, height: 2, inversion: 'onlyInvert' })
    expect(worker.transfers[0]).toEqual([frame.data.buffer])
    worker.answer(0, 'PT1:ABC')
    await expect(pending).resolves.toBe('PT1:ABC')
    expect(inline).not.toHaveBeenCalled()
    expect(decoder.mode).toBe('worker')
  })

  it('sin worker disponible, decodifica en el hilo principal', async () => {
    const inline = vi.fn(() => 'PT1:XYZ')
    const decoder = createQrDecoder({ createWorker: () => null, decodeInline: inline })
    await expect(decoder.decode(image())).resolves.toBe('PT1:XYZ')
    expect(decoder.mode).toBe('inline')
  })

  it('si el worker no se puede crear, sigue en el hilo principal', async () => {
    const inline = vi.fn(() => null)
    const decoder = createQrDecoder({
      createWorker: () => {
        throw new Error('CSP')
      },
      decodeInline: inline,
    })
    await expect(decoder.decode(image())).resolves.toBeNull()
    expect(inline).toHaveBeenCalledTimes(1)
  })

  it('si el worker se cae, suelta lo pendiente y pasa al hilo principal', async () => {
    const worker = fakeWorker()
    const inline = vi.fn(() => 'PT1:FALLBACK')
    const decoder = createQrDecoder({ createWorker: () => worker, decodeInline: inline })
    const pending = decoder.decode(image())
    worker.onerror?.(new Event('error'))
    await expect(pending).resolves.toBeNull()
    expect(worker.terminated).toBe(true)
    await expect(decoder.decode(image())).resolves.toBe('PT1:FALLBACK')
    expect(decoder.mode).toBe('inline')
  })

  it('un worker que nunca contesta (no cargó) se abandona', async () => {
    const worker = fakeWorker()
    const inline = vi.fn(() => null)
    const decoder = createQrDecoder({ createWorker: () => worker, decodeInline: inline, firstAnswerTimeoutMs: 100 })
    const pending = decoder.decode(image())
    vi.advanceTimersByTime(100)
    await expect(pending).resolves.toBeNull()
    expect(decoder.mode).toBe('inline')
  })

  it('una pasada lenta de un worker que ya contestó se descarta sin abandonarlo', async () => {
    const worker = fakeWorker()
    const decoder = createQrDecoder({ createWorker: () => worker, answerTimeoutMs: 100 })
    const first = decoder.decode(image())
    worker.answer(0, null)
    await expect(first).resolves.toBeNull()
    const slow = decoder.decode(image())
    vi.advanceTimersByTime(100)
    await expect(slow).resolves.toBeNull()
    expect(decoder.mode).toBe('worker')
    // La respuesta tardía ya no se entrega a nadie.
    worker.answer(1, 'PT1:LATE')
    const next = decoder.decode(image())
    worker.answer(2, 'PT1:NEXT')
    await expect(next).resolves.toBe('PT1:NEXT')
  })

  it('al cerrar la cámara termina el worker y no decodifica más', async () => {
    const worker = fakeWorker()
    const decoder = createQrDecoder({ createWorker: () => worker })
    const pending = decoder.decode(image())
    decoder.dispose()
    await expect(pending).resolves.toBeNull()
    expect(worker.terminated).toBe(true)
    await expect(decoder.decode(image())).resolves.toBeNull()
  })
})
