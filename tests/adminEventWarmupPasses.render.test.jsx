import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventWarmupPasses from '../src/components/admin/AdminEventWarmupPasses.jsx'
import * as service from '../src/services/warmupPassService.js'

vi.mock('../src/services/warmupPassService.js', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    listWarmupPasses: vi.fn(),
    searchWarmupPassCandidates: vi.fn(),
    grantWarmupPass: vi.fn(),
    revokeWarmupPass: vi.fn(),
  }
})

const AGUS = { athleteId: 'a1', name: 'Agustín Di Santo', competesDay: '2026-12-13', confirmed: true, note: null }
const MARTI = { athleteId: 'a2', name: 'Martina Gómez', competesDay: '2026-12-12' }

function renderPasses() {
  return render(
    <I18nProvider>
      <AdminEventWarmupPasses eventSlug="pitbull" />
    </I18nProvider>,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('AdminEventWarmupPasses', () => {
  it('lista a los habilitados con su día y deja quitarlos', async () => {
    service.listWarmupPasses.mockResolvedValue([AGUS])
    service.revokeWarmupPass.mockResolvedValue([])
    renderPasses()
    expect(await screen.findByText('Agustín Di Santo')).toBeTruthy()
    expect(screen.getByText(/Compite el/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Quitar la habilitación de Agustín Di Santo' }))
    await waitFor(() => expect(service.revokeWarmupPass).toHaveBeenCalledWith('pitbull', 'a1'))
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Agustín Di Santo vuelve a la regla normal.')
    expect(screen.getByText(/Nadie habilitado/)).toBeTruthy()
  })

  it('busca, oculta a quien ya está y habilita con el motivo', async () => {
    service.listWarmupPasses.mockResolvedValue([AGUS])
    service.searchWarmupPassCandidates.mockResolvedValue([
      { athleteId: 'a1', name: 'Agustín Di Santo', competesDay: '2026-12-13' },
      MARTI,
    ])
    service.grantWarmupPass.mockResolvedValue([AGUS, { ...MARTI, confirmed: true }])
    renderPasses()
    await screen.findByText('Agustín Di Santo')

    fireEvent.change(screen.getByLabelText('Motivo (opcional)'), { target: { value: 'entrenadora' } })
    fireEvent.change(screen.getByLabelText('Competidor confirmado'), { target: { value: 'ma' } })
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    await waitFor(() => expect(service.searchWarmupPassCandidates).toHaveBeenCalledTimes(1))
    // Agustín ya está habilitado: no se ofrece de nuevo.
    expect(screen.queryByRole('button', { name: 'Habilitar a Agustín Di Santo en la entrada en calor' })).toBeNull()

    fireEvent.click(await screen.findByRole('button', { name: 'Habilitar a Martina Gómez en la entrada en calor' }))
    await waitFor(() => expect(service.grantWarmupPass).toHaveBeenCalledWith('pitbull', 'a2', 'entrenadora'))
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      'Martina Gómez ya entra a la entrada en calor todos los días.',
    )
    expect(screen.getByLabelText('Competidor confirmado')).toHaveProperty('value', '')
  })

  it('con menos de 2 letras no busca', async () => {
    service.listWarmupPasses.mockResolvedValue([])
    renderPasses()
    await screen.findByText(/Nadie habilitado/)
    fireEvent.change(screen.getByLabelText('Competidor confirmado'), { target: { value: 'm' } })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(service.searchWarmupPassCandidates).not.toHaveBeenCalled()
  })

  it('avisa si la inscripción ya no está confirmada y muestra el error del servidor', async () => {
    service.listWarmupPasses.mockResolvedValue([{ ...AGUS, confirmed: false }])
    service.revokeWarmupPass.mockRejectedValue(new Error('Sin conexión'))
    renderPasses()
    expect(await screen.findByText('La inscripción ya no está confirmada: no abre nada.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Quitar la habilitación de Agustín Di Santo' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Sin conexión')
    expect(screen.getByText('Agustín Di Santo')).toBeTruthy()
  })
})

describe('warmupPassService', () => {
  it('ordena por nombre sin importar tildes y filtra a los ya habilitados', async () => {
    const real = await vi.importActual('../src/services/warmupPassService.js')
    expect(real.sortPasses([{ name: 'Zoe' }, { name: 'álvaro' }, { name: 'Bruno' }]).map((p) => p.name)).toEqual([
      'álvaro',
      'Bruno',
      'Zoe',
    ])
    expect(real.pendingCandidates([{ athleteId: 'a1' }, { athleteId: 'a2' }], [{ athleteId: 'a1' }])).toEqual([
      { athleteId: 'a2' },
    ])
  })
})
