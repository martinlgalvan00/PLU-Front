import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventSecuritySection from '../src/components/admin/AdminEventSecuritySection.jsx'
import {
  coordinatorReadiness,
  countDoorReadiness,
  doorAccountReadiness,
} from '../src/services/securityAccessActivity.js'

/**
 * «Equipo de puerta: ¿listo?» (12/12: dos personas no podían entrar y nadie lo
 * supo hasta que llegaron a la puerta). Datos inventados.
 */

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString()
const NOW = Date.parse('2026-12-13T12:00:00.000Z')

function activity(userId, extra = {}) {
  return {
    userId,
    firstLoginAt: null,
    lastLoginAt: null,
    activeSessions: 0,
    activeDevices: 0,
    sessions: [],
    status: 'active',
    accessIssued: true,
    accessExpiresAt: inDays(2),
    lastLogin: { method: null, deployment: null, at: null },
    invite: { status: 'delivered', at: '2026-12-11T12:05:00.000Z', count: 1 },
    ...extra,
  }
}

const entered = (deployment, method = 'security_gate') => ({
  firstLoginAt: '2026-12-12T08:40:00.000Z',
  lastLoginAt: '2026-12-12T08:40:00.000Z',
  lastLogin: { method, deployment, at: '2026-12-12T08:40:00.000Z' },
})

describe('estado resumido de cada persona del equipo de puerta', () => {
  const active = { status: 'active' }

  it('lista solo si entró en el sitio oficial; la preview de dev no cuenta', () => {
    expect(doorAccountReadiness(active, activity('a', entered('production')), NOW)).toBe('ready')
    expect(doorAccountReadiness(active, activity('a', entered('preview')), NOW)).toBe('waiting')
    // Sin dato del registro (auditoría caída): el ingreso igual cuenta.
    expect(doorAccountReadiness(active, activity('a', { ...entered(null), lastLogin: undefined }), NOW)).toBe(
      'ready',
    )
  })

  it('mail rebotado mientras no entró; sin acceso si venció, no se emitió o está desactivada', () => {
    const bounced = { invite: { status: 'failed', at: null, count: 1 } }
    expect(doorAccountReadiness(active, activity('a', bounced), NOW)).toBe('bounced')
    expect(doorAccountReadiness(active, activity('a', { ...bounced, ...entered('production') }), NOW)).toBe('ready')
    expect(doorAccountReadiness(active, activity('a', { accessExpiresAt: '2026-12-13T11:00:00.000Z' }), NOW)).toBe(
      'no_access',
    )
    expect(doorAccountReadiness(active, activity('a', { accessIssued: false }), NOW)).toBe('no_access')
    expect(doorAccountReadiness({ status: 'disabled' }, undefined, NOW)).toBe('no_access')
    expect(doorAccountReadiness(active, undefined, NOW)).toBeNull()
  })

  it('responsables: listos si ya entraron, sin acceso si la cuenta no está activa', () => {
    expect(coordinatorReadiness({ status: 'active', lastLoginAt: '2026-12-12T08:00:00.000Z' })).toBe('ready')
    expect(coordinatorReadiness({ status: 'active', lastLoginAt: null })).toBe('waiting')
    expect(coordinatorReadiness({ status: 'suspended', lastLoginAt: '2026-12-12T08:00:00.000Z' })).toBe(
      'no_access',
    )
    expect(countDoorReadiness(['ready', 'waiting', 'ready', null, 'bounced'])).toEqual({
      ready: 2,
      waiting: 1,
      bounced: 1,
      no_access: 0,
    })
  })
})

const TEAM = [
  { id: 'u-1', name: 'Ana Prueba', email: 'ana.prueba@pluarg.test', status: 'active' },
  { id: 'u-2', name: 'Bruno Ensayo', email: 'bruno.ensayo@pluarg.test', status: 'active' },
  { id: 'u-3', name: 'Carla Demo', email: 'carla.demo@pluarg.test', status: 'active' },
  { id: 'u-4', name: 'Diego Ficticio', email: 'diego.ficticio@pluarg.test', status: 'disabled' },
].map((user) => ({ ...user, role: 'seguridad_plu_arg', securityZoneId: null, securityZone: null }))

const ACCESS = {
  invitesAvailable: true,
  loginsAvailable: true,
  deployment: { host: 'www.powerliftingunited.ar', target: 'production' },
  activity: [
    activity('u-1', entered('production')),
    activity('u-2'),
    activity('u-3', { invite: { status: 'failed', at: '2026-12-11T12:06:00.000Z', count: 1 } }),
    activity('u-4', { status: 'disabled', accessIssued: false, accessExpiresAt: null, invite: null }),
  ],
  coordinators: [
    {
      userId: 'c-1',
      name: 'Elena Muestra',
      email: 'elena.muestra@pluarg.test',
      roleKey: 'coordinador_seguridad',
      status: 'active',
      securityTitle: 'Jefa de puerta',
      lastLoginAt: '2026-12-12T07:55:00.000Z',
      lastLogin: { method: 'athlete_password', deployment: 'production', at: '2026-12-12T07:55:00.000Z' },
      gateUrl: 'https://www.powerliftingunited.ar/evento/torneo-prueba/seguridad',
    },
  ],
}

function mount(overrides = {}) {
  const onCreateSecurityAccessLink = vi.fn(async (userId, options) =>
    options?.read
      ? { url: `https://www.powerliftingunited.ar/evento/torneo-prueba/seguridad#c=${userId}`, code: 'AAA-BBB' }
      : { url: 'x', emailed: true, emailStatus: 'sent' },
  )
  render(
    <I18nProvider>
      <AdminEventSecuritySection
        canManageUsers
        eventId="evt-1"
        eventSlug="torneo-prueba"
        eventTitle="Torneo de prueba"
        eventStartsAt={inDays(1)}
        eventEndsAt={inDays(2)}
        onListSecurityUsers={async () => TEAM}
        onListZones={async () => []}
        onLoadAccess={async () => ACCESS}
        onCreateSecurityAccessLink={onCreateSecurityAccessLink}
        {...overrides}
      />
    </I18nProvider>,
  )
  return { onCreateSecurityAccessLink }
}

describe('tablero «Equipo de puerta: ¿listo?»', () => {
  it('cuenta a cada persona en su estado, incluidos los responsables del evento', async () => {
    mount()
    const board = (await screen.findByRole('heading', { name: 'Equipo de puerta: ¿listo?' })).closest('section')
    const counts = within(board).getAllByRole('listitem').map((item) => item.textContent)
    expect(counts).toEqual(['2Listo', '1Falta que entre', '1Mail rebotado', '1Sin acceso'])

    expect(screen.getByText('Responsables con acceso a este evento')).toBeTruthy()
    expect(screen.getByText(/con su clave de atleta/)).toBeTruthy()
    expect(screen.getByText('Cuenta desactivada')).toBeTruthy()
  })

  it('copia el link vigente sin emitir otro', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const { onCreateSecurityAccessLink } = mount()

    fireEvent.click(await screen.findByRole('button', { name: 'Copiar link · Carla Demo' }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(onCreateSecurityAccessLink).toHaveBeenCalledWith('u-3', { read: true })
    expect(writeText).toHaveBeenCalledWith('https://www.powerliftingunited.ar/evento/torneo-prueba/seguridad#c=u-3')
    expect(await screen.findByText('Link de Carla Demo copiado')).toBeTruthy()
  })

  it('sin datos de ingreso el listado sigue mostrando si la cuenta entra', async () => {
    mount({
      onLoadAccess: async () => {
        throw new Error('caído')
      },
    })
    expect((await screen.findAllByText('Entra a la puerta')).length).toBe(3)
    expect(screen.queryByRole('heading', { name: 'Equipo de puerta: ¿listo?' })).toBeNull()
  })
})
