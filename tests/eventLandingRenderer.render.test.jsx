import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import EventLandingRenderer from '../src/components/events/EventLandingRenderer.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

afterEach(cleanup)

const BASE = {
  slug: 'barbell-submission-2027',
  title: 'Barbell Submission',
  description: 'Clasificatorio al nacional 2027',
  startsAt: '2027-03-06T10:00:00-03:00',
  venue: 'Virtus Fitness',
  location: 'Berazategui',
  status: 'inscripcion_abierta',
  published: true,
}

function renderRenderer(event) {
  return render(
    <I18nProvider>
      <EventLandingRenderer
        event={event}
        eventSlug={event.slug}
        events={[event]}
        onNavigate={() => {}}
        onSelectEvent={() => {}}
        preview
      />
    </I18nProvider>,
  )
}

describe('EventLandingRenderer · Submission visible', () => {
  it('en preparación muestra la landing propia, no el cartel de construcción', () => {
    renderRenderer({
      ...BASE,
      landing: {
        templateId: 'submission',
        publicVisible: true,
        phase: 'coming_soon',
        slots: {},
        layout: { motion: 'none' },
      },
    })

    expect(screen.getByRole('heading', { name: 'Barbell Submission' })).toBeTruthy()
    expect(screen.getByText('La inscripción ya está abierta.')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Inscribirme' }).length).toBeGreaterThan(0)
    expect(screen.queryByText(/preparando la página oficial/i)).toBeNull()
    expect(document.querySelector('.submission-landing')).toBeTruthy()
    expect(document.querySelector('.event-under-construction')).toBeNull()
  })

  it('con el interruptor apagado sigue mostrando el cartel de construcción', () => {
    renderRenderer({
      ...BASE,
      landing: {
        templateId: 'submission',
        publicVisible: false,
        phase: 'coming_soon',
        slots: {},
      },
    })

    expect(screen.getByText(/preparando la página oficial/i)).toBeTruthy()
    expect(document.querySelector('.event-under-construction')).toBeTruthy()
    expect(document.querySelector('.submission-landing')).toBeNull()
  })
})
