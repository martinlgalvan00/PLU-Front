import { expect, userEvent, within } from 'storybook/test'
import AdminEventSecuritySection from './AdminEventSecuritySection.jsx'

const MOCK_USERS = [
  {
    id: 'usr-1',
    name: 'Lucía Fernández',
    email: 'lucia.fernandez@pluarg.com.ar',
    role: 'seguridad_plu_arg',
    status: 'active',
    securityZoneId: 'zone-gate',
    securityZone: { id: 'zone-gate', name: 'Puerta principal', scope: 'gate_tickets' },
  },
  {
    id: 'usr-2',
    name: 'Martín Sosa',
    email: 'martin.sosa@pluarg.com.ar',
    role: 'seguridad_plu_arg',
    status: 'disabled',
    securityZoneId: null,
    securityZone: null,
  },
]

async function mockList() {
  return MOCK_USERS
}

async function mockCreate({ name, email }) {
  return {
    user: { id: `usr-${Date.now()}`, name, email, role: 'seguridad_plu_arg', status: 'active' },
    tempPassword: 'Tmp-1234abcd',
  }
}

async function mockUpdateStatus(userId, status) {
  const found = MOCK_USERS.find((user) => user.id === userId) ?? MOCK_USERS[0]
  return { ...found, status }
}

async function mockCreateBulk({ users }) {
  return {
    created: users.map((entry, index) => ({
      user: {
        id: `usr-bulk-${index}`,
        name: entry.name,
        email: entry.email,
        role: 'seguridad_plu_arg',
        status: 'active',
      },
      tempPassword: `Tmp-${index}abcd`,
      emailed: false,
    })),
    skipped: [],
  }
}

async function mockDeactivateAll() {
  return MOCK_USERS.filter((user) => user.status === 'active').length
}

async function mockCreateAccessLink(userId, options = {}) {
  const sendEmail = typeof options === 'boolean' ? options : options.sendEmail
  return {
    url: 'https://plu-arg.com/evento/pitbull-classic-2026/seguridad#c=AB2-K4M',
    code: 'AB2-K4M',
    token: `demo-token-${userId}`,
    expiresAt: '2026-12-20T00:00:00.000Z',
    emailed: Boolean(sendEmail),
  }
}

export default {
  title: 'Admin/AdminEventSecuritySection',
  component: AdminEventSecuritySection,
  tags: ['autodocs'],
  args: {
    canManageUsers: true,
    eventId: 'evt-1',
    eventSlug: 'pitbull-classic-2026',
    onCreateSecurityUser: mockCreate,
    onCreateSecurityUsersBulk: mockCreateBulk,
    onCreateSecurityAccessLink: mockCreateAccessLink,
    onDeactivateAllSecurityUsers: mockDeactivateAll,
    onListSecurityUsers: mockList,
    // Sin datos de ingreso: el listado muestra el estado de la cuenta, como antes.
    onLoadAccess: async () => {
      throw new Error('sin datos de ingreso en la story')
    },
    onUpdateSecurityUserStatus: mockUpdateStatus,
  },
}

export const Default = {}

export const ReadOnly = {
  args: { canManageUsers: false },
}

export const Empty = {
  args: { onListSecurityUsers: async () => [] },
}

export const ApiUnavailable = {
  args: {
    onListSecurityUsers: async () => {
      const error = new Error('El servicio no está disponible en este momento.')
      error.status = 0
      throw error
    },
  },
}

/**
 * Lote con mails que no salieron: el panel de entrega ofrece reintentarlos de
 * una, sin reenviar fila por fila. Datos ficticios.
 */
const flakyMail = new Set(['tomas.rey@pluarg.test', 'sofia.paz@pluarg.test'])

export const LoteConMailsFallidos = {
  args: {
    onCreateSecurityUsersBulk: async ({ users }) => ({
      created: users.map((entry, index) => ({
        user: {
          id: `usr-lote-${index}`,
          name: entry.name || entry.email.split('@')[0],
          email: entry.email,
          role: 'seguridad_plu_arg',
          status: 'active',
        },
        tempPassword: `Tmp-${index}abcd`,
        accessUrl: `https://plu-arg.com/evento/pitbull-classic-2026/seguridad#c=AB${index}-K4M`,
        accessCode: `AB${index}-K4M`,
        emailed: !flakyMail.has(entry.email),
        emailStatus: flakyMail.has(entry.email) ? 'failed' : 'accepted',
      })),
      skipped: [],
    }),
    onCreateSecurityAccessLink: async (userId) => ({
      url: `https://plu-arg.com/evento/pitbull-classic-2026/seguridad#c=${userId}`,
      code: 'AB2-K4M',
      emailed: true,
      emailStatus: 'accepted',
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await createFlakyBatch(canvas)
    await expect(
      await canvas.findByRole('button', { name: 'Reintentar los 2 mails que no salieron' }),
    ).toBeEnabled()
  },
}

async function createFlakyBatch(canvas) {
  await userEvent.click(await canvas.findByRole('button', { name: 'Agregar personas' }))
  await userEvent.click(canvas.getByRole('button', { name: 'Pegar lista de mails' }))
  await userEvent.type(
    canvas.getByLabelText(/Pegá emails/),
    'ana.luna@pluarg.test{enter}tomas.rey@pluarg.test{enter}sofia.paz@pluarg.test',
  )
  await userEvent.click(canvas.getByRole('button', { name: 'Agregar al equipo' }))
  await userEvent.click(canvas.getByRole('button', { name: 'Crear 3 accesos' }))
}

/** Un toque reenvía los dos que fallaron; el botón desaparece cuando salieron todos. */
export const LoteReintentado = {
  args: LoteConMailsFallidos.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await createFlakyBatch(canvas)
    const retry = await canvas.findByRole('button', {
      name: 'Reintentar los 2 mails que no salieron',
    })
    await userEvent.click(retry)
    await expect(
      canvas.queryByRole('button', { name: /mails que no salieron/ }),
    ).not.toBeInTheDocument()
    await expect(canvas.getAllByText('Correo aceptado por el proveedor.')).toHaveLength(3)
  },
}

const LARGE_TEAM = [
  ...MOCK_USERS,
  ...['Valeria Ortiz', 'Diego Funes', 'Nicolás Vera', 'Carla Moyano', 'Rocío Lanza', 'Federico Ibarra'].map(
    (name, index) => ({
      id: `usr-big-${index}`,
      name,
      email: `${name.split(' ')[0].toLowerCase()}@pluarg.com.ar`,
      role: 'seguridad_plu_arg',
      status: 'active',
      securityZoneId: index % 2 ? 'zone-gate' : null,
      securityZone: index % 2 ? { id: 'zone-gate', name: 'Puerta principal', scope: 'gate_tickets' } : null,
    }),
  ),
]

/**
 * Con más de cinco cuentas aparece el buscador; el lápiz de cada fila abre la
 * hoja para corregir nombre o mail (el acceso se reenvía al mail nuevo).
 */
export const BuscarYEditar = {
  args: {
    onListSecurityUsers: async () => LARGE_TEAM,
    onUpdateSecurityUserProfile: async (id, changes) => ({
      user: { ...LARGE_TEAM.find((user) => user.id === id), ...changes },
      emailChanged: Boolean(changes.email),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(
      await canvas.findByRole('searchbox', { name: 'Buscar por nombre, mail o zona' }),
      'valeria',
    )
    await expect(canvas.getByText('Valeria Ortiz')).toBeVisible()
    await expect(canvas.queryByText('Nicolás Vera')).toBeNull()
  },
}

/**
 * «Equipo de puerta: ¿listo?» con una persona en cada estado y los
 * responsables de Seguridad del evento. Datos ficticios.
 */
const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString()
const READY_TEAM = [
  { id: 'rdy-1', name: 'Ana Prueba', email: 'ana.prueba@pluarg.test', status: 'active' },
  { id: 'rdy-2', name: 'Bruno Ensayo', email: 'bruno.ensayo@pluarg.test', status: 'active' },
  { id: 'rdy-3', name: 'Carla Demo', email: 'carla.demo@pluarg.test', status: 'active' },
  { id: 'rdy-4', name: 'Diego Ficticio', email: 'diego.ficticio@pluarg.test', status: 'disabled' },
].map((user) => ({ ...user, role: 'seguridad_plu_arg', securityZoneId: null, securityZone: null }))

const readyActivity = (userId, extra = {}) => ({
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
})

export const EquipoDePuertaListo = {
  args: {
    onListSecurityUsers: async () => READY_TEAM,
    onLoadAccess: async () => ({
      invitesAvailable: true,
      loginsAvailable: true,
      deployment: { host: 'www.powerliftingunited.ar', target: 'production' },
      activity: [
        readyActivity('rdy-1', {
          firstLoginAt: '2026-12-12T08:40:00.000Z',
          lastLoginAt: '2026-12-12T08:40:00.000Z',
          lastLogin: { method: 'security_gate', deployment: 'production', at: '2026-12-12T08:40:00.000Z' },
        }),
        readyActivity('rdy-2', {
          firstLoginAt: '2026-12-12T09:10:00.000Z',
          lastLoginAt: '2026-12-12T09:10:00.000Z',
          lastLogin: { method: 'security_gate', deployment: 'preview', at: '2026-12-12T09:10:00.000Z' },
        }),
        readyActivity('rdy-3', { invite: { status: 'failed', at: '2026-12-11T12:06:00.000Z', count: 1 } }),
        readyActivity('rdy-4', { status: 'disabled', accessIssued: false, accessExpiresAt: null, invite: null }),
      ],
      coordinators: [
        {
          userId: 'crd-1',
          name: 'Elena Muestra',
          email: 'elena.muestra@pluarg.test',
          roleKey: 'coordinador_seguridad',
          status: 'active',
          securityTitle: 'Jefa de puerta',
          lastLoginAt: '2026-12-12T07:55:00.000Z',
          lastLogin: { method: 'athlete_password', deployment: 'production', at: '2026-12-12T07:55:00.000Z' },
          gateUrl: 'https://www.powerliftingunited.ar/evento/pitbull-classic-2026/seguridad',
        },
        {
          userId: 'crd-2',
          name: 'Fabián Simulado',
          email: 'fabian.simulado@pluarg.test',
          roleKey: 'admin_plu_arg',
          status: 'active',
          securityTitle: null,
          lastLoginAt: null,
          lastLogin: { method: null, deployment: null, at: null },
          gateUrl: 'https://www.powerliftingunited.ar/evento/pitbull-classic-2026/seguridad',
        },
      ],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: 'Equipo de puerta: ¿listo?' })).toBeVisible()
    await expect(canvas.getByText(/en la preview de dev/)).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Copiar link · Carla Demo' })).toBeVisible()
  },
}
