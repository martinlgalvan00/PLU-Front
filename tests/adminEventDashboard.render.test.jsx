import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import AdminEventDashboard from '../src/components/admin/AdminEventDashboard.jsx'

const EVENT = {
  slug: 'torneo-a-2026',
  registered: 10,
  slots: 20,
  pricing: { ticketsEnabled: true },
}
const TICKETS = [
  { id: 't1', status: 'pagado', amountPaid: 45000, checkedInAt: '2026-12-12T10:00:00.000Z' },
  { id: 't2', status: 'pagado', amountPaid: 45000, checkedInAt: null },
  { id: 't3', status: 'pendiente', amountPaid: 0, checkedInAt: null },
]

function renderDashboard(props) {
  return render(
    <I18nProvider>
      <AdminEventDashboard event={EVENT} tickets={TICKETS} {...props} />
    </I18nProvider>,
  )
}

afterEach(cleanup)

describe('Resumen del evento: la recaudación solo con permiso de cobros', () => {
  it('sin permiso (Administrador de Seguridad) muestra cuántas entradas hay, no plata', () => {
    const { container } = renderDashboard()
    expect(container.textContent).not.toMatch(/\$\s?90[.,]?000/)
    expect(container.textContent).not.toContain('$')
    expect(screen.getAllByText('3').length).toBeGreaterThan(0)
  })

  it('con permiso de cobros sigue mostrando la recaudación', () => {
    const { container } = renderDashboard({ showRevenue: true })
    expect(container.textContent).toMatch(/90[.,]000/)
  })
})
