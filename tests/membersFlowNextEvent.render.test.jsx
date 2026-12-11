import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

vi.mock('../src/services/paymentService.js', () => ({
  listMembershipPlans: () => Promise.resolve({ plans: [] }),
}))

const MembersPage = (await import('../src/pages/MembersPage.jsx')).default

beforeAll(() => {
  window.matchMedia = (query) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
})

afterEach(cleanup)

const pitbullClosed = {
  slug: 'pitbull-classic-2026',
  title: 'Pitbull Classic',
  featured: true,
  status: 'cerrado',
  dateISO: '2026-12-12',
}
const nextOpen = {
  slug: 'barbell-submission-2027',
  title: 'Barbell Submission',
  status: 'inscripcion_abierta',
  dateISO: '2027-03-06',
}

function flowTitle(events) {
  const { container } = render(
    <I18nProvider>
      <MembersPage
        events={events}
        memberships={[]}
        onNavigate={vi.fn()}
        onSelectEvent={vi.fn()}
        session={null}
      />
    </I18nProvider>,
  )
  return container.querySelector('.members-flow .members-flow__title')?.textContent
}

describe('Afiliación · Qué sigue', () => {
  it('con la inscripción del destacado cerrada invita al próximo meet abierto', () => {
    expect(flowTitle([pitbullClosed, nextOpen])).toBe('Barbell Submission')
  })

  it('elige el abierto más cercano por fecha aunque la lista llegue desordenada', () => {
    const laterOpen = {
      slug: 'meet-agosto-2027',
      title: 'Meet de Agosto',
      status: 'inscripcion_abierta',
      dateISO: '2027-08-14',
    }
    expect(flowTitle([pitbullClosed, laterOpen, nextOpen])).toBe('Barbell Submission')
  })

  it('no invita a un meet que ya pasó aunque haya quedado abierto', () => {
    const staleOpen = {
      slug: 'meet-viejo-2026',
      title: 'Meet Viejo',
      status: 'inscripcion_abierta',
      dateISO: '2026-06-01',
    }
    expect(flowTitle([pitbullClosed, staleOpen])).toBe('Calendario oficial')
    expect(flowTitle([pitbullClosed, staleOpen, nextOpen])).toBe('Barbell Submission')
  })

  it('sin ningún meet abierto manda al calendario, no a un torneo cerrado', () => {
    expect(flowTitle([pitbullClosed])).toBe('Calendario oficial')
  })

  it('con el destacado abierto sigue siendo el destacado', () => {
    expect(flowTitle([{ ...pitbullClosed, status: 'inscripcion_abierta' }, nextOpen])).toBe(
      'Pitbull Classic',
    )
  })
})
