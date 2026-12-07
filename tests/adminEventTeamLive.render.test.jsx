import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventTeamLive from '../src/components/admin/AdminEventTeamLive.jsx'

afterEach(cleanup)

const zones = [
  { id: 'z-gate', name: 'Puerta', scope: 'gate_tickets' },
  { id: 'z-warm', name: 'Entrada en calor', scope: 'athletes_coaches' },
]
const users = [
  { id: 'u1', name: 'Santi Gómez', email: 'santi@plu.test', status: 'active', securityZoneId: 'z-gate' },
  { id: 'u2', name: 'Lucía Paz', email: 'lucia@plu.test', status: 'active', securityZoneId: 'z-warm' },
]
const snapshot = () => ({
  serverNow: new Date().toISOString(),
  stations: [
    {
      station: 'a',
      label: 'Santi Gómez · santi@plu.test',
      lastScanAt: new Date().toISOString(),
      scansToday: 12,
      scansLast15: 4,
      admittedToday: 10,
      offlineToday: 0,
    },
  ],
})

function mount(props = {}) {
  return render(
    <I18nProvider>
      <AdminEventTeamLive
        canManageUsers
        eventId="evt"
        eventSlug="pitbull-test"
        onLoad={async () => snapshot()}
        onListSecurityUsers={async () => users}
        onListZones={async () => zones}
        onAssignMember={async () => {}}
        {...props}
      />
    </I18nProvider>,
  )
}

describe('AdminEventTeamLive', () => {
  it('muestra a cada persona con su puesto y el estado según su último escaneo', async () => {
    mount()
    expect(await screen.findByText('santi@plu.test')).toBeTruthy()
    expect(screen.getByText('lucia@plu.test')).toBeTruthy()
    expect(await screen.findByText(/^Escaneando ·/)).toBeTruthy()
    expect(screen.getByText('Sin actividad hoy')).toBeTruthy()
    expect(screen.getByText(/los egresos todavía no se registran/)).toBeTruthy()
  })

  it('cambia el puesto con la misma acción que la lista de Preparar y lo avisa', async () => {
    const onAssignMember = vi.fn(async () => {})
    mount({ onAssignMember })
    const select = await screen.findByLabelText('Asignar zona a Lucía Paz')
    fireEvent.change(select, { target: { value: 'z-gate' } })

    await waitFor(() => expect(onAssignMember).toHaveBeenCalledWith('u2', 'z-gate'))
    expect(await screen.findByText('Lucía Paz pasó a Puerta.')).toBeTruthy()
  })

  it('avisa si no se pudo cambiar el puesto', async () => {
    mount({
      onAssignMember: async () => {
        throw new Error('boom')
      },
    })
    fireEvent.change(await screen.findByLabelText('Asignar zona a Santi Gómez'), {
      target: { value: 'z-warm' },
    })
    expect(await screen.findByText('No se pudo guardar el cambio.')).toBeTruthy()
  })

  it('sin permiso de gestión no ofrece cambiar el puesto', async () => {
    mount({ canManageUsers: false })
    expect(await screen.findByText('santi@plu.test')).toBeTruthy()
    expect(screen.queryByLabelText('Asignar zona a Lucía Paz')).toBeNull()
  })

  it('sin equipo cargado explica cómo empezar', async () => {
    mount({ onListSecurityUsers: async () => [] })
    expect(await screen.findByText('Todavía no hay equipo')).toBeTruthy()
  })
})
