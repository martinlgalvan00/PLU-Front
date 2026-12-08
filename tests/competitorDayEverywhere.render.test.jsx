import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CheckCircle2 } from 'lucide-react'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

// El día en que compite, donde se lo busca: en el puesto de Seguridad al
// escanear y en Mis tickets con las descargas de la credencial. Persona
// ficticia.

vi.mock('../src/hooks/useAthleteCredentialQr.js', () => ({
  useAthleteCredentialQr: (code) => ({
    qrSrc: code ? 'data:image/png;base64,QR' : null,
    qrFailed: false,
    qrBusy: false,
  }),
}))
vi.mock('../src/hooks/useAthleteDoorCode.js', () => ({
  useAthleteDoorCode: () => 'ABC-234',
}))

const SecurityStationResult = (await import('../src/components/admin/SecurityStationResult.jsx'))
  .default
const CompetitorCredentialTicket = (
  await import('../src/pages/profile/CompetitorCredentialTicket.jsx')
).default

afterEach(cleanup)

const todayInArgentina = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(
    new Date(),
  )

function station(schedule, coaching = []) {
  return render(
    <I18nProvider>
      <SecurityStationResult
        status="checked_in"
        label="Pasa"
        Icon={CheckCircle2}
        scanId={1}
        person={{ kind: 'athlete', name: 'Lucía Ferraro', detail: 'Raw · Open', schedule, coaching }}
      />
    </I18nProvider>,
  )
}

describe('puesto de Seguridad: cuándo compite', () => {
  it('muestra día, tanda e inicio, y marca que no es hoy', () => {
    const { container } = station({
      day: 'Día 1',
      date: '2099-12-12',
      session: 'Ronda 4.A',
      platform: 'Plataforma 1',
      startsAt: '2099-12-12T14:00:00-03:00',
      weighInAt: null,
    })
    const row = container.querySelector('.station-result__schedule')
    expect(row.textContent).toContain('Compite')
    expect(row.textContent).toContain('Día 1 · Ronda 4.A')
    expect(row.querySelector('.station-result__schedule-detail').textContent).toBe(
      'Inicio 14:00 · Plataforma 1',
    )
    expect(row.getAttribute('data-today')).toBe('false')
    expect(row.textContent).toContain('Otro día')
  })

  it('el que compite hoy sale marcado como hoy', () => {
    const { container } = station({ day: 'Día 2', date: todayInArgentina(), session: 'Ronda 1.B' })
    const row = container.querySelector('.station-result__schedule')
    expect(row.getAttribute('data-today')).toBe('true')
    expect(row.textContent).toContain('Hoy')
  })

  it('sin día no dice nada', () => {
    const { container } = station(null)
    expect(container.querySelector('.station-result__schedule')).toBeNull()
  })
})

describe('puesto de Seguridad: a quién entrena', () => {
  it('rotula competidor y entrenador, y lista tanda y hora de cada atleta', () => {
    const { container } = station(null, [
      {
        name: 'Tomás Ibarra',
        today: true,
        schedule: {
          day: 'Día 1',
          date: todayInArgentina(),
          session: 'Ronda 2.A',
          platform: 'Plataforma 2',
          startsAt: `${todayInArgentina()}T10:30:00-03:00`,
          weighInAt: null,
        },
      },
      {
        name: 'Paula Medina',
        today: false,
        schedule: { day: 'Día 2', date: '2099-12-13', session: 'Ronda 5.B' },
      },
    ])
    expect(screen.getByText('Competidor · Entrenador/a')).toBeTruthy()
    const items = container.querySelectorAll('.station-result__coaching-list li')
    expect(items).toHaveLength(2)
    expect(items[0].getAttribute('data-today')).toBe('true')
    expect(within(items[0]).getByText('Compite hoy')).toBeTruthy()
    expect(items[0].textContent).toContain('Día 1 · Ronda 2.A · 10:30 · Plataforma 2')
    expect(items[1].getAttribute('data-today')).toBeNull()
    expect(items[1].textContent).toContain('Ronda 5.B')
  })

  it('si entrena a más de los que entran, dice cuántos quedaron afuera', () => {
    render(
      <I18nProvider>
        <SecurityStationResult
          status="checked_in"
          label="Pasa"
          Icon={CheckCircle2}
          scanId={1}
          person={{
            kind: 'athlete',
            name: 'Lucía Ferraro',
            coaching: [{ name: 'Tomás Ibarra', today: true, schedule: null }],
            coachingMore: 3,
          }}
        />
      </I18nProvider>,
    )
    expect(screen.getByText('y 3 más de otro día')).toBeTruthy()
  })

  it('sin atletas a cargo queda el rótulo de competidor y no hay lista', () => {
    const { container } = station(null)
    expect(screen.getByText('Competidor')).toBeTruthy()
    expect(container.querySelector('.station-result__coaching')).toBeNull()
  })
})

const confirmed = {
  id: 'reg-1',
  status: 'confirmada',
  event: 'Pitbull Classic',
  eventSlug: 'pitbull-classic-2026',
  eventStartsAt: '2099-12-12T09:00:00-03:00',
  eventEndsAt: '2099-12-13T20:00:00-03:00',
  division: 'Junior',
  category: 'Raw With Wraps',
  schedule: {
    dayId: 'dia-1',
    dayIndex: 0,
    dayLabel: 'Día 1',
    dayDate: '2099-12-12',
    sessionId: 'tanda-1',
    sessionName: 'Ronda 4.A',
    platform: 'Plataforma 1',
    weighInAt: null,
    startsAt: '2099-12-12T14:00:00-03:00',
  },
}

function ticket(registrations) {
  return render(
    <I18nProvider>
      <CompetitorCredentialTicket
        athlete={{ id: 'atleta-1', fullName: 'Lucía Ferraro', credentialToken: 'token-ficticio' }}
        registrations={registrations}
        onOpenCredential={() => {}}
      />
    </I18nProvider>,
  )
}

describe('Mis tickets: la credencial de competidor', () => {
  it('con torneo confirmado muestra el QR, cuándo compite y las dos descargas', () => {
    ticket([confirmed])
    const card = screen.getByRole('article', { name: 'Pitbull Classic' })
    expect(within(card).getByRole('img', { name: /Lucía Ferraro/ })).toBeTruthy()
    const slots = [...card.querySelectorAll('.account-competitor-pass__slot')].map((slot) =>
      slot.textContent.replace(/\s+/g, ' '),
    )
    expect(slots[0]).toContain('Día')
    expect(slots.join(' | ')).toContain('4.A')
    expect(slots.join(' | ')).toContain('14:00')
    expect(slots.join(' | ')).toContain('Plataforma')
    const downloads = within(card).getByRole('group')
    expect(within(downloads).getAllByRole('button')).toHaveLength(2)
    expect(
      within(downloads)
        .getAllByRole('button')
        .every((button) => !button.disabled),
    ).toBe(true)
  })

  it('sin inscripción confirmada no hay credencial que mostrar', () => {
    const { container } = ticket([{ ...confirmed, status: 'observada' }])
    expect(container.querySelector('.account-competitor-pass')).toBeNull()
  })

  it('un torneo terminado tampoco', () => {
    const { container } = ticket([
      {
        ...confirmed,
        eventStartsAt: '2020-01-01T09:00:00-03:00',
        eventEndsAt: '2020-01-01T20:00:00-03:00',
      },
    ])
    expect(container.querySelector('.account-competitor-pass')).toBeNull()
  })
})
