import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

// La nube del puesto: siempre en la esquina, con su estado, y una lista como
// la de descargas (en espera, enviando, enviado a las…).
const listPendingPeople = vi.fn(async () => [])
const countHeldCheckins = vi.fn(async () => 0)
vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  listPendingPeople: (...args) => listPendingPeople(...args),
  countHeldCheckins: (...args) => countHeldCheckins(...args),
  listPending: async () => [],
}))

const { default: DoorPendingSync } = await import('../src/components/admin/DoorPendingSync.jsx')

const LUCIA = { localId: 'q1', name: 'Lucía Ferraro', kind: 'ticket', documentLast4: '4321', at: '2026-12-12T13:05:00Z' }

afterEach(cleanup)
beforeEach(() => {
  listPendingPeople.mockReset().mockResolvedValue([])
  countHeldCheckins.mockReset().mockResolvedValue(0)
})

function renderCloud(props = {}) {
  const view = (next) => (
    <I18nProvider>
      <DoorPendingSync eventSlug="pitbull" isOnline pendingCount={0} alwaysVisible {...next} />
    </I18nProvider>
  )
  const result = render(view(props))
  return { ...result, update: (next) => result.rerender(view({ ...props, ...next })) }
}

describe('DoorPendingSync como nube del puesto', () => {
  it('con señal y todo enviado, la nube sigue a la vista y dice que está todo sincronizado', async () => {
    renderCloud()
    const chip = await screen.findByRole('button', { name: /todo sincronizado/i })
    fireEvent.click(chip)
    expect(await screen.findByText(/ya están en el sistema/i)).toBeTruthy()
    // Sin el "no hay ingresos esperando": el estado ya lo dice.
    expect(screen.queryByText(/no hay ingresos esperando/i)).toBeNull()
  })

  it('sin la prop, con señal y nada pendiente, no aparece (la app de staff no cambia)', async () => {
    renderCloud({ alwaysVisible: false })
    await act(async () => {})
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('sin señal, cada persona en espera; al volver la señal y vaciarse la cola, pasa a "Enviados recién"', async () => {
    listPendingPeople.mockResolvedValue([LUCIA])
    const { update } = renderCloud({ isOnline: false, pendingCount: 1 })
    fireEvent.click(await screen.findByRole('button', { name: /sin conexión · 1 por sincronizar/i }))
    const waiting = await screen.findByText('Lucía Ferraro')
    expect(within(waiting.closest('li')).getByText('En espera')).toBeTruthy()

    // Vuelve la señal: primero sigue en la cola…
    update({ isOnline: true, pendingCount: 1, revision: 1 })
    await act(async () => {})
    // …y después se envió.
    listPendingPeople.mockResolvedValue([])
    update({ isOnline: true, pendingCount: 0, revision: 2 })
    expect(await screen.findByText('Enviados recién')).toBeTruthy()
    const sent = screen.getByText('Lucía Ferraro').closest('li')
    expect(sent.dataset.status).toBe('sent')
    expect(within(sent).getByText(/^Enviado \d{2}:\d{2}$/)).toBeTruthy()
  })

  it('una baja de la cola sin señal no se anota como enviada', async () => {
    listPendingPeople.mockResolvedValue([LUCIA])
    const { update } = renderCloud({ isOnline: false, pendingCount: 1 })
    fireEvent.click(await screen.findByRole('button', { name: /por sincronizar/i }))
    await screen.findByText('Lucía Ferraro')
    listPendingPeople.mockResolvedValue([])
    update({ isOnline: false, pendingCount: 0, revision: 1 })
    await act(async () => {})
    expect(screen.queryByText('Enviados recién')).toBeNull()
  })
})
