import AdminCheckinScanHistory from './AdminCheckinScanHistory.jsx'
import '../../styles/pages/admin.css'
import '../../styles/pages/checkin-app.css'

const NOW = Date.UTC(2026, 11, 10, 23, 40, 2)

const ITEMS = [
  { outcome: 'already_used', tone: 'info', name: 'Invitado Demo', type: 'spectator' },
  { outcome: 'not_yet_valid', tone: 'warning', name: 'Agustin Di Santo', document: '44545980', type: 'athlete' },
  { outcome: 'not_yet_valid', tone: 'warning', name: 'Agustin Di Santo', document: '44545980', type: 'athlete' },
  { outcome: 'ok', tone: 'success', checkedIn: true, name: 'Invitado Demo', type: 'spectator' },
  { outcome: 'ok', tone: 'success', checkedIn: true, name: 'Lucía Fernández', document: '38123456', type: 'athlete' },
  { outcome: 'not_found', tone: 'danger', name: '', type: '' },
  { outcome: 'ok', tone: 'success', checkedIn: true, name: 'Marcos Ibáñez', document: '30111222', type: 'coach' },
].map((item, index) => ({ id: `s${index}`, scannedAt: NOW - index * 9000, ...item }))

export default {
  title: 'Admin/Puerta/Historial de escaneos',
  component: AdminCheckinScanHistory,
  parameters: { layout: 'padded' },
  args: { items: ITEMS, onClear: () => {}, onSelect: () => {} },
  decorators: [
    (Story) => {
      document.documentElement.dataset.surface = 'admin'
      return (
        <div className="checkin-app" style={{ maxWidth: 420 }}>
          <Story />
        </div>
      )
    },
  ],
}

export const ConEscaneos = {}
export const ConUnoActivo = { args: { items: ITEMS.map((item, i) => ({ ...item, active: i === 1 })) } }
export const Pocos = { args: { items: ITEMS.slice(0, 3) } }
export const Vacio = { args: { items: [] } }
