import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

// "Para revisar": ingresos hechos sin señal que el servidor no registró al
// volver la conexión. El puesto tiene que verlos con nombre y motivo, porque
// esa persona ya está adentro. Personas ficticias.
const listPendingPeople = vi.fn(async () => [])
const countHeldCheckins = vi.fn(async () => 0)
const listResolvedConflicts = vi.fn(async () => [])
const getAllowlist = vi.fn(async () => null)
const listPending = vi.fn(async () => [])
vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  listPendingPeople: (...args) => listPendingPeople(...args),
  countHeldCheckins: (...args) => countHeldCheckins(...args),
  listResolvedConflicts: (...args) => listResolvedConflicts(...args),
  getAllowlist: (...args) => getAllowlist(...args),
  listPending: (...args) => listPending(...args),
}))

const { default: DoorPendingSync } = await import('../src/components/admin/DoorPendingSync.jsx')

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
  listPendingPeople.mockReset().mockResolvedValue([])
  countHeldCheckins.mockReset().mockResolvedValue(0)
  listPending.mockReset().mockResolvedValue([])
  getAllowlist.mockReset().mockResolvedValue({
    tickets: [{ ticketId: 't-1', ticketCode: 'TCK-AAA111', attendeeName: 'Lucía Ferraro' }],
    registrations: [{ registrationId: 'r-1', athleteName: 'Tomás Ibarra' }],
  })
  listResolvedConflicts.mockReset().mockResolvedValue([
    {
      localId: 'c-1',
      eventSlug: 'pitbull',
      kind: 'ticket',
      label: 'TCK-AAA111',
      gate: 'Puerta 1',
      queuedAt: minutesAgo(30),
      resolvedAt: minutesAgo(5),
      reason: 'PLU06',
    },
    {
      localId: 'c-2',
      eventSlug: 'pitbull',
      kind: 'registration',
      registrationId: 'r-1',
      label: '…abc123',
      queuedAt: minutesAgo(20),
      resolvedAt: minutesAgo(4),
      reason: 'PLU14',
    },
    {
      // De ayer: ya se resolvió en la puerta, no vuelve a aparecer.
      localId: 'c-viejo',
      eventSlug: 'pitbull',
      kind: 'ticket',
      label: 'TCK-OLD000',
      resolvedAt: minutesAgo(26 * 60),
      reason: 'PLU06',
    },
  ])
})

function renderChip(props = {}) {
  return render(
    <I18nProvider>
      <DoorPendingSync eventSlug="pitbull" isOnline pendingCount={0} {...props} />
    </I18nProvider>,
  )
}

describe('DoorPendingSync: para revisar', () => {
  it('con señal y nada en cola, avisa en rojo cuántos hay para revisar', async () => {
    const { container } = renderChip()
    const chip = await screen.findByRole('button', { name: /2 para revisar/i })
    expect(container.querySelector('.door-pending-sync--review')).not.toBeNull()
    expect(document.querySelector('.door-pending-sync__announce').textContent).toMatch(/2 para revisar/i)

    fireEvent.click(chip)
    const panel = await screen.findByRole('region', { name: 'Todo enviado' })
    const items = within(panel).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    // El nombre sale de la lista descargada, no el código de la cola.
    expect(within(items[0]).getByText('Tomás Ibarra')).toBeTruthy()
    expect(within(items[0]).getByText('Fuera de su vigencia')).toBeTruthy()
    expect(within(items[1]).getByText('Lucía Ferraro')).toBeTruthy()
    expect(within(items[1]).getByText('Ya había entrado por otra puerta')).toBeTruthy()
    expect(items[1].textContent).toContain('Puerta 1')
    expect(panel.textContent).not.toContain('TCK-OLD000')
    // Sin "no hay ingresos esperando" cuando lo único es lo rechazado.
    expect(within(panel).queryByText(/no hay ingresos esperando/i)).toBeNull()
    // Ya visto, el chip no queda en "0 por sincronizar": sigue diciendo qué hay.
    await waitFor(() => expect(container.querySelector('.door-pending-sync--review')).toBeNull())
    expect(screen.getByRole('button', { name: 'Para revisar (2)' })).toBeTruthy()
  })

  it('vista y cerrada, la lista se puede volver a abrir y el foco vuelve al chip', async () => {
    const { container } = renderChip()
    fireEvent.click(await screen.findByRole('button', { name: /2 para revisar/i }))
    await screen.findByRole('region', { name: 'Todo enviado' })
    fireEvent.keyDown(document, { key: 'Escape' })
    // Sigue ahí, sin rojo, para volver a buscar a esas personas.
    const chip = await screen.findByRole('button', { name: 'Para revisar (2)' })
    expect(container.querySelector('.door-pending-sync--review')).toBeNull()
    expect(document.activeElement).toBe(chip)
    fireEvent.click(chip)
    expect(await screen.findByText('Lucía Ferraro')).toBeTruthy()
  })

  it('lo visto queda guardado por cuenta: al volver a montar no está en rojo', async () => {
    const first = renderChip()
    fireEvent.click(await screen.findByRole('button', { name: /2 para revisar/i }))
    await screen.findByRole('region', { name: 'Todo enviado' })
    first.unmount()

    renderChip()
    expect(await screen.findByRole('button', { name: 'Para revisar (2)' })).toBeTruthy()
    expect(document.querySelector('.door-pending-sync__announce').textContent).toBe('')
  })

  it('el aviso para lector de pantalla está montado aunque no haya chip', async () => {
    listResolvedConflicts.mockResolvedValue([])
    renderChip()
    await waitFor(() => expect(listResolvedConflicts).toHaveBeenCalled())
    expect(screen.queryByRole('button')).toBeNull()
    expect(document.querySelector('.door-pending-sync__announce').textContent).toBe('')
  })

  it('si no se sabe si quedó registrado, lo dice en vez de "rechazado"', async () => {
    listResolvedConflicts.mockResolvedValue([
      { localId: 'c-9', kind: 'ticket', label: 'TCK-AAA111', resolvedAt: minutesAgo(1), reason: 'idempotency_conflict' },
    ])
    renderChip()
    fireEvent.click(await screen.findByRole('button', { name: /1 para revisar/i }))
    expect(await screen.findByText(/No se sabe si quedó registrado/)).toBeTruthy()
  })

  it('con más de 30, la cifra cuenta todos y la lista avisa que muestra los últimos', async () => {
    listResolvedConflicts.mockResolvedValue(
      Array.from({ length: 35 }, (_, index) => ({
        localId: `c-${index}`, kind: 'ticket', label: `TCK-${index}`, resolvedAt: minutesAgo(index + 1), reason: 'PLU06',
      })),
    )
    renderChip()
    fireEvent.click(await screen.findByRole('button', { name: /35 para revisar/i }))
    const panel = await screen.findByRole('region', { name: 'Todo enviado' })
    expect(within(panel).getByText('Para revisar (35)')).toBeTruthy()
    expect(within(panel).getByText('Se muestran los 30 más recientes.')).toBeTruthy()
    expect(within(panel).getAllByRole('listitem')).toHaveLength(30)
  })

  it('con ingresos de otra cuenta y algo para revisar, el panel no dice "por sincronizar (0)"', async () => {
    countHeldCheckins.mockResolvedValue(2)
    renderChip()
    fireEvent.click(await screen.findByRole('button', { name: /2 para revisar/i }))
    const panel = await screen.findByRole('region', { name: 'Todo enviado' })
    expect(within(panel).queryByText(/por sincronizar/i)).toBeNull()
    expect(within(panel).getByText(/registró otra cuenta en este teléfono/)).toBeTruthy()
  })

  it('un rechazo nuevo vuelve a poner el chip en rojo', async () => {
    window.localStorage.setItem('plu.door.reviewSeen.pitbull.sin-cuenta', String(Date.now() - 4.5 * 60_000))
    renderChip()
    expect(await screen.findByRole('button', { name: /1 para revisar/i })).toBeTruthy()
  })

  it('con algo en cola dice cuándo se reintenta lo que ya falló', async () => {
    listResolvedConflicts.mockResolvedValue([])
    listPendingPeople.mockResolvedValue([
      { localId: 'q-1', kind: 'athlete', name: 'Paula Medina', status: 'pending', at: minutesAgo(3) },
    ])
    const retry = new Date(Date.now() + 2 * 60_000).toISOString()
    listPending.mockResolvedValue([{ localId: 'q-1', nextAttemptAt: retry }])
    renderChip({ pendingCount: 1 })
    fireEvent.click(await screen.findByRole('button', { name: /1 por sincronizar/i }))
    expect(await screen.findByText('Paula Medina')).toBeTruthy()
    expect(await screen.findByText(/Reintenta a las \d\d:\d\d/)).toBeTruthy()
  })

  it('quien el servidor rechazó al sincronizar no aparece como "Enviado" con tilde', async () => {
    listResolvedConflicts.mockResolvedValue([])
    const paula = { localId: 'q-ok', kind: 'athlete', name: 'Paula Medina', status: 'pending', at: minutesAgo(3) }
    const lucia = { localId: 'q-bad', kind: 'ticket', name: 'Lucía Ferraro', status: 'pending', at: minutesAgo(3) }
    listPendingPeople.mockResolvedValue([paula, lucia])
    const view = (next) => (
      <I18nProvider>
        <DoorPendingSync eventSlug="pitbull" isOnline alwaysVisible {...next} />
      </I18nProvider>
    )
    const { rerender } = render(view({ pendingCount: 2, revision: 0 }))
    fireEvent.click(await screen.findByRole('button', { name: /2 por sincronizar/i }))
    await screen.findByText('Paula Medina')

    // Pasada de envío: Paula entró; Lucía volvió rechazada (ya había entrado).
    listPendingPeople.mockResolvedValue([])
    listResolvedConflicts.mockResolvedValue([
      {
        localId: 'q-bad', eventSlug: 'pitbull', kind: 'ticket', ticketId: 't-1', label: 'TCK-AAA111',
        resolvedAt: new Date().toISOString(), reason: 'PLU06',
      },
    ])
    rerender(view({ pendingCount: 0, revision: 1 }))
    const sentTitle = await screen.findByText('Enviados recién')
    const sentList = within(sentTitle.closest('.door-pending-sync__sent'))
    expect(sentList.getByText('Paula Medina')).toBeTruthy()
    await waitFor(() => expect(sentList.queryByText('Lucía Ferraro')).toBeNull())
    // Lucía queda donde corresponde: para revisar, con el motivo.
    expect(await screen.findByText('Ya había entrado por otra puerta')).toBeTruthy()
  })

  it('si no se pueden leer los rechazos, el chip de siempre sigue andando', async () => {
    listResolvedConflicts.mockRejectedValue(new Error('IndexedDB trabado'))
    renderChip({ isOnline: false, pendingCount: 2 })
    expect(await screen.findByRole('button', { name: /sin conexión · 2 por sincronizar/i })).toBeTruthy()
  })
})
