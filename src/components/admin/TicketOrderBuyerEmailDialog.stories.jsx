import TicketOrderBuyerEmailDialog from './TicketOrderBuyerEmailDialog.jsx'
import '../../styles/pages/admin.css'

const order = {
  id: 'ord-1',
  reference: 'TORD-febcf47c40963bbc',
  status: 'pendiente',
  buyerEmail: 'martin.lucas@gmail.com',
  attendees: 'Monica Soria, Hector Lucas',
  event: 'Pitbull Classic',
}

/** Cobros › Entradas › «Corregir el mail del comprador». */
export default {
  title: 'Admin/Entradas/Corregir mail del comprador',
  component: TicketOrderBuyerEmailDialog,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="admin-shell" style={{ minHeight: '100vh' }}>
        <Story />
      </div>
    ),
  ],
  args: { order, onCancel: () => {}, onConfirm: () => {} },
}

export const Pendiente = {}

export const Acreditada = { args: { order: { ...order, status: 'aprobado' } } }

export const ConError = {
  args: { error: 'La orden está cerrada: no se le cambia el mail.' },
}
