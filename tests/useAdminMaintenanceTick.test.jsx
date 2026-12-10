import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/services/adminMaintenanceService.js', () => ({
  runPendingMaintenance: vi.fn(),
}))

const { runPendingMaintenance } = await import('../src/services/adminMaintenanceService.js')
const { useAdminMaintenanceTick, ADMIN_MAINTENANCE_FIRST_TICK_MS, ADMIN_MAINTENANCE_TICK_MS } =
  await import('../src/hooks/useAdminMaintenanceTick.js')

describe('useAdminMaintenanceTick', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    runPendingMaintenance.mockReset().mockResolvedValue({ status: 'completed', jobs: [] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('sin permiso no pide nada', () => {
    renderHook(() => useAdminMaintenanceTick(false))
    vi.advanceTimersByTime(ADMIN_MAINTENANCE_TICK_MS * 3)
    expect(runPendingMaintenance).not.toHaveBeenCalled()
  })

  it('pide al rato de abrir el panel y después cada 5 minutos, y para al salir', async () => {
    const { unmount } = renderHook(() => useAdminMaintenanceTick(true))
    expect(runPendingMaintenance).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(ADMIN_MAINTENANCE_FIRST_TICK_MS)
    expect(runPendingMaintenance).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(ADMIN_MAINTENANCE_TICK_MS)
    expect(runPendingMaintenance).toHaveBeenCalledTimes(2)

    unmount()
    await vi.advanceTimersByTimeAsync(ADMIN_MAINTENANCE_TICK_MS * 2)
    expect(runPendingMaintenance).toHaveBeenCalledTimes(2)
  })

  it('una falla no rompe el panel y el pulso siguiente reintenta', async () => {
    runPendingMaintenance.mockRejectedValueOnce(new Error('sin señal'))
    renderHook(() => useAdminMaintenanceTick(true))
    await vi.advanceTimersByTimeAsync(ADMIN_MAINTENANCE_FIRST_TICK_MS)
    await vi.advanceTimersByTimeAsync(ADMIN_MAINTENANCE_TICK_MS)
    expect(runPendingMaintenance).toHaveBeenCalledTimes(2)
  })

  it('no encima pedidos si el anterior sigue en curso', async () => {
    runPendingMaintenance.mockReturnValueOnce(new Promise(() => {}))
    renderHook(() => useAdminMaintenanceTick(true))
    await vi.advanceTimersByTimeAsync(ADMIN_MAINTENANCE_FIRST_TICK_MS + ADMIN_MAINTENANCE_TICK_MS)
    expect(runPendingMaintenance).toHaveBeenCalledTimes(1)
  })
})
