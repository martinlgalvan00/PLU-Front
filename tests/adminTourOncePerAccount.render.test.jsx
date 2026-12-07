import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn() }))
vi.mock('../src/lib/api.js', () => api)

const { AdminTourProvider, useAdminTour } = await import('../src/providers/AdminTourProvider.jsx')
const { resetUiFlags } = await import('../src/services/uiFlagsService.js')

const STEPS = [{ target: null, title: 'Hola', body: 'Bienvenida' }]

function Harness({ onReady }) {
  const tour = useAdminTour()
  onReady(tour)
  return <span data-testid="tour">{tour.activeTour?.id ?? 'ninguno'}</span>
}

function mount() {
  let tour
  render(
    <AdminTourProvider>
      <Harness onReady={(value) => (tour = value)} />
    </AdminTourProvider>,
  )
  return () => tour
}

beforeEach(() => {
  window.localStorage.clear()
  resetUiFlags()
  api.apiGet.mockReset()
  api.apiPost.mockReset().mockResolvedValue({ ok: true })
})

afterEach(() => cleanup())

describe('Tutorial del panel: una sola vez por cuenta', () => {
  it('el primer tour automático se muestra y se guarda en la cuenta; los otros no se abren solos', async () => {
    api.apiGet.mockResolvedValue({ ok: true, account: true, flags: [] })
    const tour = mount()

    await act(async () => {
      await tour().startTour('admin-intro', STEPS)
    })
    expect(screen.getByTestId('tour').textContent).toBe('admin-intro')
    expect(api.apiPost).toHaveBeenCalledWith('/api/ui-flags/admin_tour?kind=staff', {})

    act(() => tour().closeTour())
    let opened
    await act(async () => {
      opened = await tour().startTour('admin-athletes', STEPS)
    })
    expect(opened).toBe(false)
    expect(screen.getByTestId('tour').textContent).toBe('ninguno')
  })

  it('si la cuenta ya lo vio (en otro dispositivo), no se abre ninguno', async () => {
    api.apiGet.mockResolvedValue({ ok: true, account: true, flags: ['admin_tour'] })
    const tour = mount()

    let opened
    await act(async () => {
      opened = await tour().startTour('admin-intro', STEPS)
    })
    expect(opened).toBe(false)
    expect(screen.getByTestId('tour').textContent).toBe('ninguno')
    expect(api.apiPost).not.toHaveBeenCalled()
  })

  it('si se cambia de sección mientras se consulta la cuenta, abre el de la pantalla vigente', async () => {
    let resolveFlags
    api.apiGet.mockReturnValue(new Promise((resolve) => (resolveFlags = resolve)))
    const tour = mount()

    let first
    let second
    await act(async () => {
      first = tour().startTour('admin-intro', STEPS)
      second = tour().startTour('admin-payments', STEPS)
      resolveFlags({ ok: true, account: true, flags: [] })
      await Promise.all([first, second])
    })
    expect(screen.getByTestId('tour').textContent).toBe('admin-payments')
  })

  it('verlo a mano cuenta como visto', async () => {
    api.apiGet.mockResolvedValue({ ok: true, account: true, flags: [] })
    const tour = mount()

    act(() => {
      tour().replayTour('admin-events', STEPS)
    })
    act(() => tour().closeTour())
    let opened
    await act(async () => {
      opened = await tour().startTour('admin-intro', STEPS)
    })
    expect(opened).toBe(false)
    expect(api.apiPost).toHaveBeenCalledWith('/api/ui-flags/admin_tour?kind=staff', {})
  })

  it('sin cuenta (o sin servidor) lo recuerda el navegador', async () => {
    api.apiGet.mockRejectedValue(new Error('offline'))
    const tour = mount()

    await act(async () => {
      await tour().startTour('admin-intro', STEPS)
    })
    expect(screen.getByTestId('tour').textContent).toBe('admin-intro')
    expect(window.localStorage.getItem('plu-ui-flag:staff:admin_tour')).toBe('1')
  })
})

describe('Tutorial del panel: por rol y por versión', () => {
  const ADMIN_FLAG = encodeURIComponent('tour:admin.admin_plu_arg@1')

  async function startAs(roleKey, flags) {
    api.apiGet.mockResolvedValue({ ok: true, account: true, flags })
    const tour = mount()
    act(() => tour().setTourAudience(roleKey))
    let opened
    await act(async () => {
      opened = await tour().startTour('admin-intro', STEPS)
    })
    return opened
  }

  it('con rol conocido guarda la marca de ese rol y de la versión vigente', async () => {
    expect(await startAs('admin_plu_arg', [])).toBe(true)
    expect(api.apiPost).toHaveBeenCalledWith(`/api/ui-flags/${ADMIN_FLAG}?kind=staff`, {})
  })

  it('quien ya lo vio antes de versionar (admin_tour) no lo vuelve a ver', async () => {
    expect(await startAs('admin_plu_arg', ['admin_tour'])).toBe(false)
    expect(api.apiPost).not.toHaveBeenCalled()
  })

  it('si le cambian el rol, lo ve una vez más', async () => {
    expect(await startAs('admin_plu_arg', ['tour:admin.organizador_evento@1'])).toBe(true)
  })

  it('si el servidor no guarda la marca nueva, el navegador evita que vuelva en cada visita', async () => {
    api.apiPost.mockRejectedValue(new Error('constraint'))
    expect(await startAs('admin_plu_arg', [])).toBe(true)
    await act(async () => {})
    expect(window.localStorage.getItem('plu-ui-flag:staff:tour:admin.admin_plu_arg@1')).toBe('1')

    cleanup()
    resetUiFlags()
    expect(await startAs('admin_plu_arg', [])).toBe(false)
  })
})
