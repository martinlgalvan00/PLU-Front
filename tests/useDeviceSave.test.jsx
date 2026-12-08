// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

vi.mock('../src/services/saveToDeviceService.js', () => ({ saveToDevice: vi.fn() }))

const { saveToDevice } = await import('../src/services/saveToDeviceService.js')
const { useDeviceSave } = await import('../src/hooks/useDeviceSave.js')

const file = { blob: new Blob(['x'], { type: 'image/png' }), filename: 'credencial.png' }

afterEach(() => vi.mocked(saveToDevice).mockReset())

describe('useDeviceSave', () => {
  it('prepara una sola vez por clave y guarda con lo ya armado', async () => {
    vi.mocked(saveToDevice).mockResolvedValue({ target: 'download', outcome: 'saved' })
    const build = vi.fn().mockResolvedValue(file)
    const { result } = renderHook(() => useDeviceSave())
    await act(() => result.current.prime('a', build))
    await act(() => result.current.prime('a', build))
    await act(() => result.current.save('a', build))
    await act(() => result.current.save('a', build))
    expect(build).toHaveBeenCalledTimes(1)
    expect(saveToDevice).toHaveBeenCalledWith(file, { retryOnGesture: true })
    expect(result.current.state).toBe('idle')
  })

  it('con el archivo listo, la hoja se pide en el mismo toque (sin esperar nada antes)', async () => {
    vi.mocked(saveToDevice).mockResolvedValue({ target: 'photos', outcome: 'opened' })
    const { result } = renderHook(() => useDeviceSave())
    await act(() => result.current.prime('a', () => file))
    act(() => {
      result.current.save('a', () => file)
      // Sincrónico: dentro del mismo toque ya se llamó.
      expect(saveToDevice).toHaveBeenCalledTimes(1)
    })
  })

  it('si iOS pide otro toque, queda en ready y el segundo toque no vuelve a armar', async () => {
    vi.mocked(saveToDevice)
      .mockResolvedValueOnce({ target: 'photos', outcome: 'needs-gesture' })
      .mockResolvedValueOnce({ target: 'photos', outcome: 'opened' })
    const build = vi.fn().mockResolvedValue(file)
    const { result } = renderHook(() => useDeviceSave())
    await act(() => result.current.save('a', build))
    expect(result.current.state).toBe('ready')
    await act(() => result.current.save('a', build))
    expect(result.current.state).toBe('idle')
    expect(build).toHaveBeenCalledTimes(1)
  })

  it('otra clave (otros datos) arma de nuevo; un error deja reintentar', async () => {
    vi.mocked(saveToDevice).mockResolvedValue({ target: 'download', outcome: 'saved' })
    const build = vi.fn().mockRejectedValueOnce(new Error('canvas')).mockResolvedValue(file)
    const { result } = renderHook(() => useDeviceSave())
    await act(async () => {
      await expect(result.current.save('a', build)).rejects.toThrow('canvas')
    })
    expect(result.current.state).toBe('error')
    await act(() => result.current.save('a', build))
    await act(() => result.current.save('b', build))
    expect(build).toHaveBeenCalledTimes(3)
  })
})
