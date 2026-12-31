import ShopSection from './ShopSection.jsx'
import '../../styles/layout/admin-shell.css'
import '../../styles/pages/admin.css'
import '../../styles/pages/admin-minimal.css'
import '../../styles/pages/admin-shop-orders.css'

const SAMPLE_ORDERS = [
  {
    id: 'o1',
    reference: 'TND-AAA111',
    status: 'pendiente',
    paymentMethod: 'bank_transfer',
    amount: 48000,
    buyerName: 'Lucía Pérez',
    buyerEmail: 'lucia@example.com',
    buyerPhone: '+54 9 11 5555-0101',
    buyerNote: 'Retiro el sábado en el pesaje',
    createdAt: '2026-10-11T12:00:00.000Z',
    fulfilledAt: null,
    needsRefund: false,
    paymentPending: false,
    hasProof: true,
    items: [
      { productId: 'p1', title: 'Buzo Pitbull Classic', sizeLabel: 'M', unitPrice: 48000, quantity: 1 },
    ],
  },
  {
    id: 'o2',
    reference: 'TND-BBB222',
    status: 'aprobado',
    paymentMethod: 'mercado_pago',
    amount: 32000,
    buyerName: 'Martín Gómez',
    buyerEmail: 'martin@example.com',
    buyerPhone: null,
    buyerNote: null,
    createdAt: '2026-10-10T18:30:00.000Z',
    fulfilledAt: null,
    needsRefund: false,
    paymentPending: false,
    hasProof: false,
    items: [
      { productId: 'p2', title: 'Remera Oficial PLU', sizeLabel: 'L', unitPrice: 32000, quantity: 1 },
    ],
  },
  {
    id: 'o3',
    reference: 'TND-CCC333',
    status: 'aprobado',
    paymentMethod: 'cash_on_site',
    amount: 64000,
    buyerName: 'Sofía Morales',
    buyerEmail: 'sofia@example.com',
    buyerPhone: '+54 9 351 555-0199',
    buyerNote: null,
    createdAt: '2026-10-09T14:15:00.000Z',
    fulfilledAt: '2026-10-10T11:00:00.000Z',
    needsRefund: false,
    paymentPending: false,
    hasProof: false,
    items: [
      { productId: 'p2', title: 'Remera Oficial PLU', sizeLabel: 'S', unitPrice: 32000, quantity: 2 },
    ],
  },
]

function mockOrdersFetch(orders) {
  return (Story) => {
    const originalFetch = window.fetch
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input?.url || ''
      if (url.includes('/api/shop/admin/orders')) {
        return new Response(JSON.stringify({ orders }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return originalFetch(input, init)
    }
    return (
      <div className="admin-shell" style={{ display: 'block', minHeight: 'calc(100dvh - 4rem)' }}>
        <div className="admin-shell__content ant-layout-content">
          <div className="admin-page admin-section-enter">
            <Story />
          </div>
        </div>
      </div>
    )
  }
}

export default {
  title: 'Admin/ShopOrdersPanel',
  component: ShopSection,
  parameters: { layout: 'fullscreen' },
  args: {
    activeTab: 'orders',
    canEdit: true,
    events: [],
  },
}

export const ConPedidos = {
  decorators: [mockOrdersFetch(SAMPLE_ORDERS)],
}

export const SinPedidos = {
  decorators: [mockOrdersFetch([])],
}
