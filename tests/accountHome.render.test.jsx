import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import {
  ACCOUNT_CREDENTIAL_TAB,
  DEFAULT_ACCOUNT_TAB,
  accountTabFromSectionParam,
} from '../src/lib/navigation.js'
import AccountHomeSection from '../src/pages/profile/AccountHomeSection.jsx'

vi.mock('../src/services/resultStoryService.js', () => ({
  getMyMeetResults: vi.fn(async () => [
    {
      eventSlug: 'nacional-2026',
      eventTitle: 'Nacional 2026',
      startsAt: '2026-11-14',
      place: 2,
      division: 'Open',
      category: '63',
      bestSquatKg: 140,
      bestBenchKg: 77.5,
      bestDeadliftKg: 165,
      totalKg: 382.5,
    },
  ]),
}))

afterEach(cleanup)

const ATHLETE = {
  id: 'athlete-1',
  fullName: 'Ana Torres',
  credentialToken: 'credential-token-1',
}
const MEMBERSHIP = {
  id: 'membership-1',
  status: 'activa',
  memberCode: 'PLU-ARG-2026-014',
  startDate: '2026-01-01',
  expirationDate: '2099-12-31',
}
const REGISTRATIONS = [
  {
    id: 'registration-1',
    status: 'confirmada',
    event: 'Pitbull Classic 2026',
    eventSlug: 'pitbull-classic-2026',
    requiresMembership: false,
  },
]

function renderHome(props = {}) {
  const onNavigateSection = vi.fn()
  render(
    <I18nProvider>
      <AccountHomeSection
        athlete={ATHLETE}
        membership={MEMBERSHIP}
        registrations={REGISTRATIONS}
        payments={[]}
        onNavigateSection={onNavigateSection}
        {...props}
      />
    </I18nProvider>,
  )
  return onNavigateSection
}

describe('Inicio de la cuenta', () => {
  it('es la ficha por defecto; los links de credencial siguen yendo a la credencial', () => {
    expect(DEFAULT_ACCOUNT_TAB).toBe('account-home')
    expect(accountTabFromSectionParam('?section=credential')).toBe(ACCOUNT_CREDENTIAL_TAB)
    expect(accountTabFromSectionParam('?section=qr')).toBe('account-qr')
    expect(accountTabFromSectionParam('?section=inicio')).toBe('account-home')
  })

  it('saluda por el nombre y lleva a la credencial en un toque', () => {
    const onNavigateSection = renderHome()
    expect(screen.getByRole('heading', { level: 2, name: 'Hola, Ana' })).toBeTruthy()
    expect(screen.getByText('Pitbull Classic 2026')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar mi credencial' }))
    expect(onNavigateSection).toHaveBeenCalledWith('account-qr')
  })

  it('sin inscripción confirmada no hay credencial y ofrece los torneos', () => {
    const onNavigateSection = renderHome({ registrations: [] })
    expect(screen.getByText('Todavía no tenés credencial')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver torneos' }))
    expect(onNavigateSection).toHaveBeenCalledWith('account-events')
  })

  it('un pago rechazado aparece como pendiente y lleva a Pagos', () => {
    const onNavigateSection = renderHome({
      payments: [{ id: 'p1', status: 'rechazado', progress: { action: 'retry' } }],
      attentionIds: ['account-payments'],
    })
    const todo = screen.getByRole('button', { name: /Tenés 1 pago por completar/ })
    fireEvent.click(todo)
    expect(onNavigateSection).toHaveBeenCalledWith('account-payments')
  })

  it('con sesión real muestra el último resultado tal cual, sin redondear', async () => {
    renderHome({ loadMyResults: true })
    expect(await screen.findByText('Nacional 2026')).toBeTruthy()
    expect(screen.getByText('382,5')).toBeTruthy()
    expect(screen.getByText('77,5')).toBeTruthy()
    expect(screen.getByText('2.º').closest('.is-podium')).toBeTruthy()
  })

  it('sin sesión real (demo) no pide resultados', async () => {
    const { getMyMeetResults } = await import('../src/services/resultStoryService.js')
    getMyMeetResults.mockClear()
    renderHome({ loadMyResults: false })
    expect(getMyMeetResults).not.toHaveBeenCalled()
    expect(screen.queryByText('Tu último resultado')).toBeNull()
  })
})
