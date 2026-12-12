import AdminEventCommandCenter from './AdminEventCommandCenter.jsx'
import SecurityPulseBoard from './SecurityPulseBoard.jsx'
import '../../styles/components/security-pulse-board.css'

/**
 * Pestaña Métricas de la puerta, para Administradores y Administradores de
 * Seguridad: primero el pulso del equipo (lo que hay que salir a resolver) y
 * después el tablero del operativo (ingresos, ritmo, puertas y puestos).
 * Va en un chunk aparte: el teléfono del puesto nunca lo baja.
 */
export default function SecurityMetricsPanel({ eventSlug }) {
  return (
    <div className="checkin-app__metrics">
      <SecurityPulseBoard eventSlug={eventSlug} />
      <AdminEventCommandCenter eventSlug={eventSlug} />
    </div>
  )
}
