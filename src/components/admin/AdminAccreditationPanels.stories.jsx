import AdminEventCommandCenter from './AdminEventCommandCenter.jsx'
import AdminPaperDigitization from './AdminPaperDigitization.jsx'
import DoorSheetWorkbook from './DoorSheetWorkbook.jsx'
import { DOOR_SHEET_MARKER } from '../../lib/doorSheetMarks.js'
import '../../styles/pages/admin.css'
import '../../styles/pages/admin-minimal.css'
import '../../styles/pages/admin-analytics.css'

const now = Date.now()
const minute = (offset) => new Date(now - offset * 60_000).toISOString()

const SNAPSHOT = {
  event: { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' },
  serverNow: new Date(now).toISOString(),
  people: {
    ticketsIssued: 1840,
    ticketsPending: 12,
    ticketsCancelled: 9,
    competitorsConfirmed: 212,
    competitorsExpectedToday: 108,
    competitorsPending: 6,
    spectatorsInToday: 1263,
    spectatorsInTotal: 1263,
    competitorsInToday: 188,
    competitorsInTotal: 188,
  },
  rate: {
    minutes: 30,
    series: Array.from({ length: 30 }, (_, index) => ({
      minute: minute(29 - index),
      count: [4, 9, 14, 22, 31, 27, 18, 12, 0, 6][index % 10],
    })),
  },
  byGate: [
    { gate: 'Puerta Norte', count: 702 },
    { gate: 'Puerta Sur', count: 561 },
    { gate: 'Atletas', count: 188 },
  ],
  attempts: { admitted: 1451, alreadyUsed: 14, invalid: 5, notEligible: 3, deniedByStaff: 4, offline: 37, rejectedOffline: 2 },
  stations: [
    { station: 'dev-1', label: 'Lucía Paz · lucia@pluarg.com.ar', gate: 'Puerta Norte', lastScanAt: minute(0.3), scansLast15: 64, admittedLast15: 58, admittedToday: 402, offlineToday: 0 },
    { station: 'dev-2', label: 'Martín Ríos · martin@pluarg.com.ar', gate: 'Puerta Sur', lastScanAt: minute(11), scansLast15: 3, admittedLast15: 2, admittedToday: 311, offlineToday: 37 },
    { station: 'dev-3', label: 'Puesto Atletas', gate: 'Atletas', lastScanAt: minute(48), scansLast15: 0, admittedLast15: 0, admittedToday: 188, offlineToday: 0 },
  ],
}

export default {
  title: 'Admin/Acreditación',
  parameters: { layout: 'padded' },
  decorators: [
    (Story) => {
      document.documentElement.dataset.surface = 'admin'
      return (
        <div className="admin-shell" style={{ display: 'grid', gap: 24, maxWidth: 1100 }}>
          <Story />
        </div>
      )
    },
  ],
}

export const CommandCenter = {
  render: () => <AdminEventCommandCenter eventSlug="pitbull-classic-2026" onLoad={async () => SNAPSHOT} />,
}

export const PaperDigitization = {
  render: () => (
    <AdminPaperDigitization
      eventSlug="pitbull-classic-2026"
      onSubmit={async ({ entries }) => ({
        listReference: 'LST-PITBULL-CLASSIC-AM-v2',
        listStatus: 'current',
        results: entries.map((entry, index) =>
          index === 1
            ? {
                ref: entry.ref,
                outcome: 'already_used',
                previous: { at: minute(40), gate: 'Puerta Norte', sameList: false },
              }
            : { ref: entry.ref, outcome: index === 2 ? 'not_found' : 'checked_in' },
        ),
      })}
    />
  ),
}

/** Excel marcado de ejemplo: lo que devolvería read-excel-file al subirlo. */
const MARKED_SHEET = [
  {
    sheet: 'Planilla de puerta',
    data: [
      ['Nombre', 'Código de entrada (Ref.)', 'Ya ingresó (sistema)', 'Ingresó (X)', 'Hora', 'Iniciales', 'Nota'],
      ['Ana Ruiz', 'TCK-00012', '', 'X', '00:05', 'JP', ''],
      ['Bruno Sosa', 'TCK-00013', '', 'X', '00:06', 'JP', 'sin pulsera'],
      ['Carla Díaz', 'INS-1A2B3C4D', '', 'x', '00:07', 'MG', ''],
      ['Dante Paz', 'TCK-00014', '', 'X', '', 'MG', ''],
      ['Eva Luna', '', '', 'X', '00:09', 'MG', ''],
      ['Federico Gómez', 'TCK-00016', '', '', '', '', ''],
    ],
  },
  {
    sheet: 'Datos',
    data: [
      [DOOR_SHEET_MARKER, 'v1'],
      ['event', 'pitbull-classic-2026'],
      ['reference', 'PADRON-PITBULL-CLASSIC-2026-202612121400'],
    ],
  },
]

/** Capítulo "Papel" del panel: planilla completa arriba, carga por líneas abajo. */
export const DoorSheet = {
  render: () => (
    <div style={{ display: 'grid', gap: 40 }}>
      <DoorSheetWorkbook
        eventSlug="pitbull-classic-2026"
        onDownload={async () => 412}
        onReadFile={async () => ({ ok: true, sheets: MARKED_SHEET })}
        onSubmit={async ({ entries }) => ({
          listStatus: 'unregistered',
          results: entries.map((entry, index) =>
            index === 1
              ? {
                  ref: entry.ref,
                  outcome: 'already_used',
                  previous: { at: minute(40), gate: 'Puerta Norte', sameList: false },
                }
              : { ref: entry.ref, outcome: 'checked_in' },
          ),
        })}
      />
      <AdminPaperDigitization eventSlug="pitbull-classic-2026" onSubmit={async () => ({ results: [] })} />
    </div>
  ),
}
