import FinanceSection from './FinanceSection.jsx'
import { AppConfigProvider } from '../../providers/AppConfigProvider.jsx'
import '../../styles/pages/admin.css'
import '../../styles/pages/admin-minimal.css'

/**
 * Libro de caja. El service está mockeado por historia interceptando
 * `fetch` — el componente ejercita el camino real (service + estado), no un
 * doble que se puede desincronizar del contrato.
 */

const ROWS = [
  {
    id: 'income-1',
    kind: 'income',
    occurredOn: '2026-08-10',
    category: 'Afiliación',
    conceptKey: 'membership',
    description: 'Afiliación — Ana Torres',
    amount: 42000,
    currency: 'ARS',
    reference: 'ORD-1042',
    party: 'Ana Torres',
  },
  {
    id: 'income-2',
    kind: 'income',
    occurredOn: '2026-08-08',
    category: 'Entrada',
    conceptKey: 'ticket',
    description: 'Entrada — Lucas Ferro',
    amount: 45000,
    currency: 'ARS',
    reference: 'TCK-2210',
    party: 'Lucas Ferro',
  },
  {
    id: 'income-3',
    kind: 'income',
    occurredOn: '2026-08-04',
    category: 'Afiliación',
    conceptKey: 'membership',
    description: 'Afiliación — Camila Ruiz',
    amount: 42000,
    currency: 'ARS',
    reference: 'ORD-1051',
    party: 'Camila Ruiz',
  },
  {
    id: 'income-4',
    kind: 'income',
    occurredOn: '2026-08-12',
    category: 'Inscripción',
    conceptKey: 'registration',
    description: 'Inscripción — Bruno Diaz',
    amount: 85000,
    currency: 'ARS',
    reference: 'ORD-1060',
    party: 'Bruno Diaz',
  },
  {
    id: 'income-5',
    kind: 'income',
    occurredOn: '2026-08-09',
    category: 'Afiliación + inscripción',
    conceptKey: 'combo',
    description: 'Afiliación + inscripción — Sofía Méndez',
    amount: 110000,
    currency: 'ARS',
    reference: 'ORD-1055',
    party: 'Sofía Méndez',
  },
  {
    // Ingreso cargado a mano (sin orden de pago): se edita desde el libro.
    id: 'manual-income-1',
    kind: 'income',
    manual: true,
    occurredOn: '2026-08-07',
    category: 'Sponsor',
    conceptKey: 'manual_income',
    description: 'Aporte anual Gym Titan',
    amount: 150000,
    currency: 'ARS',
    reference: null,
    party: null,
  },
  {
    id: 'expense-1',
    kind: 'expense',
    manual: true,
    occurredOn: '2026-08-05',
    category: 'Logística',
    conceptKey: 'expense',
    description: 'Alquiler de plataforma y discos',
    amount: 38000,
    currency: 'ARS',
    reference: null,
    party: null,
  },
  {
    id: 'expense-2',
    kind: 'expense',
    manual: true,
    occurredOn: '2026-08-02',
    category: 'Premios',
    conceptKey: 'expense',
    description: 'Medallas y trofeos categoría Open',
    amount: 21000,
    currency: 'ARS',
    reference: null,
    party: null,
  },
]

function totalsFor(rows) {
  const totals = rows.reduce((acc, row) => ({ ...acc, [row.kind]: acc[row.kind] + row.amount }), {
    income: 0,
    expense: 0,
  })
  return { ...totals, balance: totals.income - totals.expense }
}

const EVENT = { id: 'event-pitbull', title: 'Pitbull Classic 2026', slug: 'pitbull-classic-2026' }

/** Cierre del evento que abre el desglose "Resultado por evento". */
const CLOSING = {
  event: EVENT,
  registrations: { total: 64, byStatus: { confirmada: 52, pendiente_pago: 9, cancelada: 3 } },
  tickets: { total: 180, byStatus: { pagada: 171, cancelada: 9 } },
  money: {
    ARS: {
      registrations: 4_420_000,
      tickets: 1_350_000,
      manualIncome: 150_000,
      refunds: 85_000,
      expenses: 1_120_000,
      income: 5_920_000,
      outflow: 1_205_000,
      result: 4_715_000,
    },
  },
  expensesByCategory: [
    { category: 'Sede', currency: 'ARS', amount: 800_000, count: 1 },
    { category: 'Jueces', currency: 'ARS', amount: 270_000, count: 3 },
    { category: 'Premios', currency: 'ARS', amount: 50_000, count: 2 },
  ],
  combos: 6,
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function withReport(rows) {
  const totals = totalsFor(rows)
  // Las filas de cobro de la historia son del evento: alimentan el desglose.
  const eventRows = rows.filter((row) => !row.manual)
  const byEvent = rows.length
    ? [
        { eventId: EVENT.id, title: EVENT.title, ...totalsFor(eventRows), count: eventRows.length },
        { eventId: null, title: null, ...totalsFor(rows.filter((row) => row.manual)) },
      ]
    : []
  const byMonth = rows.length
    ? [
        { month: '2026-07', income: 380_000, expense: 120_000, balance: 260_000, count: 9 },
        { month: '2026-08', ...totals, count: rows.length },
      ]
    : []
  return (Story) => {
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
      if (/\/api\/finance\/(expenses|incomes)/.test(url)) {
        // Egresos e ingresos manuales comparten interceptor: el alta/edición
        // devuelve el asiento; el borrado, 204 sin cuerpo.
        if ((init?.method ?? 'POST').toUpperCase() === 'DELETE') {
          return new Response(null, { status: 204 })
        }
        return new Response(JSON.stringify({ expense: { id: 'expense-upserted' } }), {
          status: (init?.method ?? 'POST').toUpperCase() === 'PATCH' ? 200 : 201,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/api/finance/categories')) {
        return json({
          categories: [
            { kind: 'expense', category: 'Sede', count: 4 },
            { kind: 'expense', category: 'Jueces', count: 9 },
          ],
        })
      }
      if (url.includes('/api/finance/events/')) return json(CLOSING)
      if (url.includes('/api/finance')) {
        return json({
          rows,
          totals,
          totalsByCurrency: rows.length ? { ARS: totals, USD: { income: 120, expense: 0, balance: 120 } } : {},
          baseCurrency: 'ARS',
          byMonth,
          byEvent,
          eventTitles: { [EVENT.id]: EVENT.title },
          previous: rows.length
            ? { from: '2026-07-01', to: '2026-07-31', totals: { income: 380_000, expense: 120_000, balance: 260_000 } }
            : null,
          warnings: [],
        })
      }
      if (/\/api\/events(\?|$)/.test(url)) return json({ events: [] })
      return original ? original(input, init) : new Response('{}', { status: 200 })
    }
    // Sin el shell, las reglas del panel (`.admin-shell ...`) no aplican y el
    // buscador y el selector de categoría se veían nativos en la captura.
    return (
      <AppConfigProvider>
        <div className="admin-shell" style={{ background: 'var(--admin-canvas)', padding: '24px' }}>
          <Story />
        </div>
      </AppConfigProvider>
    )
  }
}

export default {
  title: 'Admin/Finanzas',
  component: FinanceSection,
  parameters: { layout: 'padded' },
}

/** Caja con cobros, ingresos y egresos manuales, y permiso de carga. */
export const Operativa = {
  args: { canEdit: true },
  decorators: [withReport(ROWS)],
}

/** Rol sin permiso de aprobación: sin fila de carga ni acciones por asiento. */
export const SoloLectura = {
  args: { canEdit: false },
  decorators: [withReport(ROWS)],
}

/** Período sin movimientos. */
export const SinMovimientos = {
  args: { canEdit: true },
  decorators: [withReport([])],
}
