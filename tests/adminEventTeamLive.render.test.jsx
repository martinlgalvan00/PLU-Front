import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
        onLoadAccess={async () => ({ activity: [] })}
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

  it('"Ingresos sin señal" es el número confirmado del tablero, no la suma de lecturas sin señal de los puestos', async () => {
    mount({
      onLoad: async () => ({
        ...snapshot(),
        // El puesto tiene 5 lecturas sin señal (3 ingresos + 2 rechazados al sincronizar).
        stations: [{ ...snapshot().stations[0], offlineToday: 5 }],
        attempts: { offline: 3, rejectedOffline: 2 },
      }),
    })
    const tile = (await screen.findByText('Ingresos sin señal')).closest('article')
    expect(tile.textContent).toContain('3')
    expect(tile.textContent).not.toContain('5')
    expect(tile.textContent).toContain('2 rechazados al sincronizar')
    expect(await screen.findByText('5 lecturas sin señal')).toBeTruthy()
  })

  it('sin la cifra del tablero muestra "—", no un cero inventado', async () => {
    mount()
    const tile = (await screen.findByText('Ingresos sin señal')).closest('article')
    await waitFor(() => expect(tile.textContent).toContain('—'))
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

// El modal dibuja el QR con un import dinámico: en frío tarda más que el 1 s por defecto.
const SLOW = { timeout: 6000 }

describe('AdminEventTeamLive: acceso', () => {
  const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString()
  const chromeAndroid = 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36'
  const safariIos = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1'
  const activity = [
    {
      userId: 'u1',
      firstLoginAt: hoursAgo(30),
      lastLoginAt: hoursAgo(1),
      activeSessions: 6,
      activeDevices: 3,
      sessions: [
        { startedAt: hoursAgo(1), expiresAt: hoursAgo(-20), active: true, userAgent: chromeAndroid },
        { startedAt: hoursAgo(2), expiresAt: hoursAgo(-20), active: true, userAgent: safariIos },
        { startedAt: hoursAgo(30), expiresAt: hoursAgo(5), active: false, userAgent: 'curl/8' },
      ],
    },
    {
      userId: 'u2',
      firstLoginAt: null,
      lastLoginAt: null,
      activeSessions: 0,
      activeDevices: 0,
      sessions: [],
    },
  ]

  it('muestra sesiones, dispositivos y último ingreso, y marca para revisar al que se pasa', async () => {
    mount({ onLoadAccess: async () => ({ activity }) })
    expect(await screen.findByText('6 sesiones abiertas')).toBeTruthy()
    expect(screen.getByText('3 dispositivos')).toBeTruthy()
    expect(screen.getByText('Revisar')).toBeTruthy()
    expect(screen.getByText('Todavía no entró')).toBeTruthy()
  })

  it('detalla las últimas sesiones con el dispositivo reconocido y avisa que el conteo es una cota', async () => {
    mount({ onLoadAccess: async () => ({ activity }) })
    await screen.findByText('6 sesiones abiertas')
    expect(screen.getByText('Chrome · Android')).toBeTruthy()
    expect(screen.getByText('Safari · iOS')).toBeTruthy()
    expect(screen.getByText('Dispositivo desconocido')).toBeTruthy()
    expect(screen.getByText(/dos teléfonos iguales cuentan como uno/)).toBeTruthy()
  })

  it('sin lectura no inventa ceros: muestra un guion', async () => {
    mount({
      onLoadAccess: async () => {
        throw new Error('sin red')
      },
    })
    await screen.findByText('santi@plu.test')
    expect(screen.queryByText('Revisar')).toBeNull()
    expect(screen.queryByText('Todavía no entró')).toBeNull()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })

  it('sin permiso de gestión no pide ni muestra el acceso', async () => {
    const onLoadAccess = vi.fn(async () => ({ activity }))
    mount({ canManageUsers: false, onLoadAccess })
    await screen.findByText('santi@plu.test')
    expect(onLoadAccess).not.toHaveBeenCalled()
    expect(screen.queryByText('Acceso')).toBeNull()
  })

  it('abre la credencial de la persona y pide confirmar antes de reemplazarla', async () => {
    const credential = {
      url: 'https://pluarg.test/evento/pitbull-test/seguridad#c=AB2-K4M',
      code: 'AB2-K4M',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    }
    const onCreateSecurityAccessLink = vi.fn(async () => credential)
    mount({ onLoadAccess: async () => ({ activity }), onCreateSecurityAccessLink })

    fireEvent.click(await screen.findByRole('button', { name: 'Credencial de Santi Gómez' }))
    await waitFor(() =>
      expect(onCreateSecurityAccessLink).toHaveBeenCalledWith('u1', { read: true }),
    )

    const replace = await screen.findByRole('button', { name: 'Reemplazar código y contraseña' }, SLOW)
    fireEvent.click(replace)

    // Un toque no alcanza: avisa qué se corta y no reemplazó nada todavía.
    expect(await screen.findByText(/Se cierran las sesiones abiertas de Santi Gómez/)).toBeTruthy()
    expect(onCreateSecurityAccessLink).not.toHaveBeenCalledWith('u1', expect.objectContaining({ rotate: true }))

    fireEvent.click(screen.getByRole('button', { name: 'Sí, reemplazar y cerrar sesiones' }))
    await waitFor(() =>
      expect(onCreateSecurityAccessLink).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ rotate: true }),
      ),
    )
  })

  it('cancelar la confirmación no reemplaza nada', async () => {
    const credential = {
      url: 'https://pluarg.test/evento/pitbull-test/seguridad#c=AB2-K4M',
      code: 'AB2-K4M',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    }
    const onCreateSecurityAccessLink = vi.fn(async () => credential)
    mount({ onLoadAccess: async () => ({ activity }), onCreateSecurityAccessLink })

    fireEvent.click(await screen.findByRole('button', { name: 'Credencial de Santi Gómez' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reemplazar código y contraseña' }, SLOW))
    const confirmation = await screen.findByRole('group', { name: 'Reemplazar código y contraseña' })
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Cancelar' }))

    expect(screen.queryByText(/Se cierran las sesiones abiertas/)).toBeNull()
    expect(onCreateSecurityAccessLink).toHaveBeenCalledTimes(1)
  })
})

describe('AdminEventTeamLive: habilitación del equipo', () => {
  const dev = { host: 'plu-git-dev.vercel.app', target: 'preview' }

  it('arma el embudo y marca el enlace que lleva a producción mientras se prueba en desarrollo', async () => {
    mount({
      onLoadAccess: async () => ({
        invitesAvailable: true,
        deployment: dev,
        activity: [
          {
            userId: 'u1',
            firstLoginAt: '2026-12-10T16:43:00.000Z',
            lastLoginAt: '2026-12-10T16:45:00.000Z',
            activeSessions: 1,
            activeDevices: 1,
            sessions: [],
            invite: { status: 'delivered', at: '2026-12-10T16:22:00.000Z', linkTarget: 'preview', count: 1 },
          },
          {
            userId: 'u2',
            firstLoginAt: null,
            lastLoginAt: null,
            activeSessions: 0,
            activeDevices: 0,
            sessions: [],
            invite: { status: 'sent', at: '2026-12-10T16:22:00.000Z', linkTarget: 'production', count: 2 },
          },
        ],
      }),
    })

    expect(await screen.findByRole('heading', { name: 'Habilitación del equipo' })).toBeTruthy()
    expect(screen.getByText(/Este panel está en desarrollo\./)).toBeTruthy()
    expect(screen.getByText('1 de 2')).toBeTruthy()
    expect(screen.getByText('1 enviado sin confirmar entrega')).toBeTruthy()
    expect(screen.getAllByText('Lucía Paz').length).toBeGreaterThan(1)
    expect(screen.getByRole('alert').textContent).toMatch(/1 persona tiene un enlace que lleva a otro sitio/)
    expect(screen.getByText('Enlace a producción')).toBeTruthy()
    expect(screen.getByText('Enlace a desarrollo')).toBeTruthy()
    expect(screen.getByText('2 envíos')).toBeTruthy()
  })

  it('sin registro de mails muestra el ingreso igual y el mail como sin dato', async () => {
    mount({
      onLoadAccess: async () => ({
        invitesAvailable: false,
        deployment: dev,
        activity: [{ userId: 'u1', firstLoginAt: null, activeSessions: 0, activeDevices: 0, sessions: [] }],
      }),
    })
    expect(await screen.findByText('Sin datos del registro de mails')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('Sin mail de acceso')).toBeNull()
  })
})
