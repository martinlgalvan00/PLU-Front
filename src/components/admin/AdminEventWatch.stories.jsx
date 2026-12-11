import { useEffect } from 'react'
import { expect, fn, within } from 'storybook/test'
import { AppConfigProvider } from '../../providers/AppConfigProvider.jsx'
import '../../styles/layout/admin-shell.css'
import '../../styles/pages/admin.css'
import '../../styles/pages/admin-institutional.css'
import '../../styles/pages/admin-minimal.css'
import '../../styles/pages/admin-dashboard-bento.css'
import '../../styles/pages/admin-audit.css'
import '../../styles/pages/admin-analytics.css'
import '../../styles/pages/admin-pricing.css'
import '../../styles/pages/admin-event-console.css'
import '../../styles/pages/admin-modals.css'
import '../../styles/pages/admin-account.css'
import '../../styles/pages/admin-staff-applications.css'
import AdminEventSecurityChapters from './AdminEventSecurityChapters.jsx'
import AdminEventWatch from './AdminEventWatch.jsx'

/** El panel real marca `<html data-surface="admin">`: sin eso el monocromo no aplica. */
function AdminSurface({ children }) {
  useEffect(() => {
    const root = document.documentElement
    const previous = root.dataset.surface
    root.dataset.surface = 'admin'
    return () => {
      if (previous) root.dataset.surface = previous
      else delete root.dataset.surface
    }
  }, [])
  return children
}

/**
 * Seguimiento del evento: el primer capítulo de Seguridad. Datos de ejemplo
 * con la forma real de cada fuente (Command Center, escaneos de la última
 * hora, resumen de ventas, transferencias por validar y partes): Pitbull
 * Classic, día 1 de 2, unas 250 personas, 6 puestos con uno quieto, 3
 * transferencias esperando y rechazos en la puerta.
 */
export default {
  title: 'Admin/AdminEventWatch',
  component: AdminEventWatch,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <AppConfigProvider>
        <AdminSurface>
          <div className="admin-shell" style={{ display: 'block', minHeight: '100vh' }}>
            <div className="admin-event-form" style={{ maxWidth: 1080, padding: 20 }}>
              <Story />
            </div>
          </div>
        </AdminSurface>
      </AppConfigProvider>
    ),
  ],
  args: {
    eventSlug: 'pitbull-classic-2026',
    canViewDoor: true,
    canViewSales: true,
    canViewIncidents: true,
    availableSections: ['payments', 'cupo'],
    onOpenChapter: fn(),
    onOpenSection: fn(),
  },
}

const MIN = 60_000
const ago = (minutes) => new Date(Date.now() - minutes * MIN).toISOString()

const STATIONS = [
  ['Santiago Gómez', 'santi', 'Puerta principal', 0.4, 11, 96],
  ['Lucía Paz', 'lucia', 'Puerta principal', 1.2, 9, 81],
  ['Marcos Rey', 'marcos', 'Puerta principal', 2.5, 6, 54],
  ['Carla Benítez', 'carla', 'Entrada en calor', 3.1, 4, 31],
  ['Diego Ferreyra', 'diego', 'Entrada en calor', 0.8, 5, 27],
  // Este dejó de escanear hace 18 min mientras los otros siguen.
  ['Paula Ruiz', 'paula', 'Puerta lateral', 18, 0, 22],
].map(([name, user, gate, minutesAgo, last15, admitted]) => ({
  station: `${name} · ${user}@pitbull.test`,
  label: `${name} · ${user}@pitbull.test`,
  gate,
  lastScanAt: ago(minutesAgo),
  lastRecordedAt: ago(minutesAgo),
  scansToday: admitted + 6,
  scansLast15: last15,
  admittedToday: admitted,
  offlineToday: user === 'paula' ? 5 : 0,
}))

function commandCenter() {
  const series = Array.from({ length: 60 }, (_, index) => ({
    minute: new Date(Math.floor((Date.now() - (59 - index) * MIN) / MIN) * MIN).toISOString(),
    count: Math.max(0, Math.round(4 + 3 * Math.sin(index / 6) + (index % 7 === 0 ? 2 : 0))),
  }))
  return {
    event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' },
    serverNow: new Date().toISOString(),
    people: {
      ticketsIssued: 252,
      ticketsPending: 6,
      competitorsConfirmed: 64,
      spectatorsInToday: 188,
      spectatorsInTotal: 188,
      competitorsInToday: 58,
      competitorsInTotal: 58,
    },
    rate: { minutes: 60, series },
    attempts: {
      total: 312,
      admitted: 246,
      alreadyUsed: 14,
      invalid: 5,
      notEligible: 9,
      deniedByStaff: 1,
      offline: 5,
      rejectedOffline: 2,
      paperAdmitted: 0,
      paperRejected: 0,
    },
    stations: STATIONS,
  }
}

const RECENT_REJECTIONS = [
  ['already_used', 1.5, 'Puerta principal', 'Entrada general · Sábado', 'TCK-PB-0412'],
  ['wrong_zone', 4, 'Entrada en calor', 'Entrada general · Sábado', 'TCK-PB-0188'],
  ['not_yet_valid', 7, 'Puerta principal', 'Entrada general · Domingo', 'TCK-PB-0233'],
  ['already_used', 11, 'Puerta principal', 'Entrada general · 2 días', 'TCK-PB-0091'],
  ['not_found', 16, 'Puerta principal', null, null],
  ['expired', 24, 'Puerta lateral', 'Entrada general · Sábado', 'TCK-PB-0377'],
]

function scanReport() {
  const recent = [
    ...RECENT_REJECTIONS.map(([outcome, minutesAgo, gate, credentialLabel, ticketCode], index) => ({
      id: `rej-${index}`,
      outcome,
      scannedAt: ago(minutesAgo),
      gate,
      credentialLabel,
      ticketCode,
      offline: false,
      evidence: 'server',
    })),
    {
      id: 'sync-1',
      outcome: 'already_used',
      scannedAt: ago(19),
      gate: 'Puerta lateral',
      credentialLabel: 'Entrada general · 2 días',
      ticketCode: 'TCK-PB-0150',
      offline: true,
      evidence: 'server',
    },
    ...Array.from({ length: 40 }, (_, index) => ({
      id: `ok-${index}`,
      outcome: 'checked_in',
      scannedAt: ago(index * 0.4),
      gate: 'Puerta principal',
    })),
  ]
  return {
    event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026', from: ago(60), until: ago(-1) },
    summary: {
      total: 131,
      admitted: 118,
      previewed: 0,
      rejected: 13,
      byOutcome: [
        { outcome: 'checked_in', count: 118 },
        { outcome: 'already_used', count: 7 },
        { outcome: 'wrong_zone', count: 3 },
        { outcome: 'not_yet_valid', count: 2 },
        { outcome: 'not_found', count: 1 },
      ],
    },
    byGate: [],
    byHour: [],
    repeated: [],
    recent,
  }
}

function sales() {
  return {
    event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' },
    capacity: {
      byType: [
        { ticketTypeId: 'tt-sab', name: 'Sábado', quota: 120, sold: 104, reserved: 108, pending: 4 },
        { ticketTypeId: 'tt-dom', name: 'Domingo', quota: 120, sold: 92, reserved: 94, pending: 2 },
        { ticketTypeId: 'tt-2d', name: '2 días', quota: 60, sold: 56, reserved: 56, pending: 0 },
      ],
      totals: { sold: 252, reserved: 258, pending: 6, eventLimit: 300, remaining: 42 },
    },
    revenue: {
      byCurrency: [{ currency: 'ARS', amount: 5_040_000, orders: 198 }],
      byChannel: [],
    },
    daily: [{ date: new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10), count: 17 }],
    rangeDays: 90,
  }
}

function pending() {
  return {
    orders: [
      { id: 'o1', eventSlug: 'pitbull-classic-2026', ticketCount: 2, createdAt: ago(74), reference: 'PB-7F2K' },
      { id: 'o2', eventSlug: 'pitbull-classic-2026', ticketCount: 1, createdAt: ago(31), reference: 'PB-9Q4M' },
      { id: 'o3', eventSlug: 'pitbull-classic-2026', ticketCount: 3, createdAt: ago(6), reference: 'PB-2H8C' },
    ],
  }
}

function incidents() {
  return {
    incidents: [
      {
        id: 'i1',
        kind: 'identity_mismatch',
        status: 'open',
        note: 'El DNI no coincide con el nombre de la entrada',
        gate: 'Puerta principal',
        reportedBy: 'santi@pitbull.test',
        reportedAt: ago(9),
      },
    ],
  }
}

const LIVE_LOADERS = {
  commandCenter: async () => commandCenter(),
  scanReport: async () => scanReport(),
  sales: async () => sales(),
  pending: async () => pending(),
  incidents: async () => incidents(),
}

function offline() {
  const error = new Error('No se pudo contactar al servidor de PLU ARG.')
  error.status = 0
  return Promise.reject(error)
}

/** Día 1 en plena entrada: un puesto quieto, transferencias, rechazos y un parte. */
export const EnVivo = {
  args: { loaders: LIVE_LOADERS },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('1 puesto dejó de escanear')).toBeTruthy()
    await expect(canvas.getByText('3 transferencias por validar')).toBeTruthy()
  },
}

/** Antes de abrir la puerta: nada escaneado, nada para atender. */
export const SinNovedades = {
  args: {
    loaders: {
      commandCenter: async () => ({
        ...commandCenter(),
        people: { ticketsIssued: 252, competitorsConfirmed: 64 },
        rate: { minutes: 60, series: [] },
        attempts: {},
        stations: [],
      }),
      scanReport: async () => ({
        summary: { total: 0, admitted: 0, previewed: 0, rejected: 0, byOutcome: [] },
        recent: [],
      }),
      sales: async () => ({
        ...sales(),
        capacity: { ...sales().capacity, totals: { ...sales().capacity.totals, remaining: 120 } },
      }),
      pending: async () => ({ orders: [] }),
      incidents: async () => ({ incidents: [] }),
    },
  },
}

/** La API de la puerta cae: lo de ventas sigue y la puerta dice desde cuándo no actualiza. */
export const PuertaCaida = {
  args: {
    loaders: { ...LIVE_LOADERS, commandCenter: offline, scanReport: offline },
  },
}

/** Sin conexión con el servidor: nada respondió. */
export const SinConexion = {
  args: {
    loaders: {
      commandCenter: offline,
      scanReport: offline,
      sales: offline,
      pending: offline,
      incidents: offline,
    },
  },
}

/** Cuenta sin permiso de cobros: no ve (ni pide) ventas ni transferencias. */
export const SinPermisoDeVentas = {
  args: { loaders: LIVE_LOADERS, canViewSales: false, availableSections: [] },
}

/** Primera carga: todavía no respondió nada. */
export const Cargando = {
  args: {
    loaders: Object.fromEntries(Object.keys(LIVE_LOADERS).map((id) => [id, () => new Promise(() => {})])),
  },
}

/** En contexto: primer capítulo de Seguridad, con los botones llevando a los otros. */
export const EnLosCapitulos = {
  render: (args) => (
    <AdminEventSecurityChapters
      ariaLabel="Secciones de seguridad del evento"
      chapters={[
        {
          id: 'overview',
          label: 'Seguimiento',
          hint: 'Cómo viene y qué atender',
          content: ({ openChapter }) => <AdminEventWatch {...args} onOpenChapter={openChapter} />,
        },
        { id: 'prepare', label: 'Preparar', hint: 'Zonas y equipo', content: <p>Preparar</p> },
        { id: 'live', label: 'En vivo', hint: 'Ritmo, ocupación y puestos', content: <p>En vivo</p> },
        { id: 'team', label: 'Equipo', hint: 'Puestos y ingresos por zona', content: <p>Equipo en vivo</p> },
        { id: 'scans', label: 'Escaneos', hint: 'Resultados y rechazos', content: <p>Escaneos</p> },
        { id: 'paper', label: 'Papel', hint: 'Contingencia', content: <p>Papel</p> },
      ]}
    />
  ),
  args: { loaders: LIVE_LOADERS },
}
