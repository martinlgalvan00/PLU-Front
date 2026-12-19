import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import EventCalendar from '../src/components/ui/EventCalendar.jsx'

const events = [
  {
    slug: 'barbell-submission-2027',
    title: 'Barbell Submission',
    dateISO: '2027-03-06',
    startsAt: '2027-03-06T09:00:00-03:00',
    endsAt: '2027-03-07T20:00:00-03:00',
    venue: 'Virtus fitness',
    location: 'Berazategui',
    status: 'inscripcion_abierta',
  },
]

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

function renderCalendar(onEventSelect = vi.fn()) {
  return render(
    <I18nProvider>
      <EventCalendar
        events={events}
        initialDate="2027-03-06"
        focusDateISO="2027-03-06"
        selectedEventSlug="barbell-submission-2027"
        onEventSelect={onEventSelect}
      />
    </I18nProvider>,
  )
}

describe('calendario de eventos · vistas', () => {
  it('abre en mes y pasa a semana y a hoy', () => {
    const { container, getByRole } = renderCalendar()

    expect(container.querySelector('.event-calendar--month')).toBeTruthy()
    expect(container.querySelector('.event-calendar__grid')).toBeTruthy()

    fireEvent.click(getByRole('tab', { name: 'Semana' }))
    expect(container.querySelector('.event-calendar--week')).toBeTruthy()
    expect(container.querySelectorAll('.event-calendar__week-day')).toHaveLength(7)
    expect(container.textContent).toMatch(/Barbell Submission/)

    fireEvent.click(getByRole('tab', { name: 'Hoy' }))
    expect(container.querySelector('.event-calendar--day')).toBeTruthy()
    expect(container.querySelector('.event-calendar__agenda')).toBeTruthy()
  })

  it('un día del mes abre la vista de ese día y selecciona el meet', () => {
    const onEventSelect = vi.fn()
    const { container, getByRole } = renderCalendar(onEventSelect)

    fireEvent.click(getByRole('button', { name: /6 de marzo de 2027: Barbell Submission/i }))
    expect(onEventSelect).toHaveBeenCalledWith(events[0])
    expect(container.querySelector('.event-calendar--day')).toBeTruthy()
    expect(getByRole('button', { name: /Barbell Submission/i })).toBeTruthy()
  })
})
