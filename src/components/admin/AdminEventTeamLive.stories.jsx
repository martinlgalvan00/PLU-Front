import { expect, within } from 'storybook/test'
import '../../styles/layout/admin-shell.css'
import '../../styles/pages/admin.css'
import '../../styles/pages/admin-minimal.css'
import AdminEventTeamLive from './AdminEventTeamLive.jsx'

/**
 * Equipo en vivo: quién escanea, en qué puesto y cómo entró cada persona
 * (sesiones abiertas, dispositivos, último ingreso). Los datos son de ejemplo:
 * el chapter no existe sin un evento con cuentas de puerta cargadas.
 */
export default {
  title: 'Admin/AdminEventTeamLive',
  component: AdminEventTeamLive,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="admin-shell" style={{ display: 'block' }}>
        <div className="admin-event-form" style={{ maxWidth: 1040, padding: 16 }}>
          <Story />
        </div>
      </div>
    ),
  ],
}

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36 Edg/120.0'

const zones = [
  { id: 'z-gate', name: 'Puerta', scope: 'gate_tickets' },
  { id: 'z-warm', name: 'Entrada en calor', scope: 'athletes_coaches' },
]
const users = [
  { id: 'u1', name: 'Santiago Gómez', email: 'santi@plu.test', status: 'active', securityZoneId: 'z-gate' },
  { id: 'u2', name: 'Lucía Paz', email: 'lucia@plu.test', status: 'active', securityZoneId: 'z-warm' },
  { id: 'u3', name: 'Marcos Rey', email: 'marcos@plu.test', status: 'active', securityZoneId: 'z-gate' },
]
const snapshot = async () => ({
  serverNow: new Date().toISOString(),
  stations: [
    { station: 'a', label: 'Santiago Gómez · santi@plu.test', lastScanAt: minutesAgo(2), scansToday: 41, scansLast15: 9, admittedLast15: 8, admittedToday: 38, offlineToday: 0 },
    { station: 'b', label: 'Lucía Paz · lucia@plu.test', lastScanAt: minutesAgo(14), scansToday: 12, scansLast15: 1, admittedLast15: 1, admittedToday: 12, offlineToday: 0 },
  ],
})

// Santiago: tres dispositivos y seis sesiones abiertas (un enlace que circuló).
// Lucía: una sola sesión. Marcos: todavía no entró.
const activity = [
  {
    userId: 'u1',
    firstLoginAt: minutesAgo(1800),
    lastLoginAt: minutesAgo(6),
    activeSessions: 6,
    activeDevices: 3,
    sessions: [
      { startedAt: minutesAgo(6), expiresAt: minutesAgo(-1500), active: true, userAgent: ANDROID },
      { startedAt: minutesAgo(45), expiresAt: minutesAgo(-1500), active: true, userAgent: IPHONE },
      { startedAt: minutesAgo(90), expiresAt: minutesAgo(-1500), active: true, userAgent: WINDOWS },
      { startedAt: minutesAgo(1800), expiresAt: minutesAgo(900), active: false, userAgent: ANDROID },
    ],
  },
  {
    userId: 'u2',
    firstLoginAt: minutesAgo(300),
    lastLoginAt: minutesAgo(300),
    activeSessions: 1,
    activeDevices: 1,
    sessions: [{ startedAt: minutesAgo(300), expiresAt: minutesAgo(-1500), active: true, userAgent: IPHONE }],
    invite: { status: 'sent', at: minutesAgo(320), linkHost: 'plu-git-dev.vercel.app', linkTarget: 'preview', count: 1 },
  },
  {
    userId: 'u3',
    firstLoginAt: null,
    lastLoginAt: null,
    activeSessions: 0,
    activeDevices: 0,
    sessions: [],
    invite: { status: 'delivered', at: minutesAgo(40), linkHost: 'www.powerliftingunited.ar', linkTarget: 'production', count: 2 },
  },
]
activity[0].invite = {
  status: 'delivered',
  at: minutesAgo(1810),
  linkHost: 'plu-git-dev.vercel.app',
  linkTarget: 'preview',
  count: 1,
}
const DEV = { host: 'plu-git-dev.vercel.app', target: 'preview' }

const credential = async () => ({
  url: 'https://pluarg.com/evento/pitbull-classic-2026/seguridad#c=AB2-K4M',
  code: 'AB2-K4M',
  expiresAt: minutesAgo(-1500),
})

export const ConAcceso = {
  args: {
    canManageUsers: true,
    eventId: 'evt',
    eventSlug: 'pitbull-classic-2026',
    onLoad: snapshot,
    onLoadAccess: async () => ({ activity, invitesAvailable: true, deployment: DEV }),
    onListSecurityUsers: async () => users,
    onListZones: async () => zones,
    onAssignMember: async () => {},
    onCreateSecurityAccessLink: credential,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // El que se pasa de dispositivos queda marcado; quien nunca entró, también se ve.
    await expect(await canvas.findByText('6 sesiones abiertas')).toBeInTheDocument()
    await expect(canvas.getByText('Revisar')).toBeInTheDocument()
    await expect(canvas.getByText('Todavía no entró')).toBeInTheDocument()
    // Embudo de habilitación y el enlace que lleva a otro despliegue.
    await expect(canvas.getByRole('heading', { name: 'Habilitación del equipo' })).toBeInTheDocument()
    await expect(canvas.getByText('Enlace a producción')).toBeInTheDocument()
  },
}

/** Sin permiso de gestión no hay columna de acceso: es información de cuentas. */
export const SinPermisoDeGestion = {
  args: { ...ConAcceso.args, canManageUsers: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('santi@plu.test')).toBeInTheDocument()
    await expect(canvas.queryByText('Acceso')).not.toBeInTheDocument()
  },
}
