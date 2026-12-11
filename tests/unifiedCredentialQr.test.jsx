import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import EventShareCard from '../src/components/ui/EventShareCard.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import QrCredentialSection from '../src/pages/profile/QrCredentialSection.jsx'

vi.mock('../src/lib/credentialQr.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    generateCredentialQr: vi.fn(async () => 'data:image/png;base64,qr-unificado'),
  }
})

vi.mock('../src/lib/credentialMerge.js', () => ({
  hasPlayedCredentialMerge: vi.fn(() => true),
}))

vi.mock('../src/components/ui/CredentialCard.jsx', () => ({
  default: ({ status }) => <div data-testid="credential-status">{status}</div>,
}))

vi.mock('../src/components/ui/ShareStoryModal.jsx', () => ({
  default: ({ designs }) => (
    <div data-testid="share-story-designs">{designs.map((design) => design.id).join(',')}</div>
  ),
}))

const { buildAthleteCredentialUrl, generateCredentialQr } = await import(
  '../src/lib/credentialQr.js'
)

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('QR único por atleta', () => {
  it('inscripto a un torneo de dentro de tres meses: todavía no ofrece «Compito en»', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-11T15:00:00-03:00'))
    try {
      render(
        <I18nProvider>
          <QrCredentialSection
            athlete={{ id: 'athlete-2', fullName: 'Leo Paz', credentialToken: 'credential-token-2' }}
            membership={{
              id: 'membership-2',
              status: 'activa',
              memberCode: 'PLU-ARG-2026-015',
              startDate: '2026-01-01',
              expirationDate: '2099-12-31',
            }}
            registrations={[{
              id: 'registration-2',
              status: 'confirmada',
              event: 'Barbell Submission',
              eventSlug: 'barbell-submission-2027',
              requiresMembership: true,
            }]}
            events={[{
              id: 'event-barbell',
              slug: 'barbell-submission-2027',
              title: 'Barbell Submission',
              startsAt: '2027-03-06T14:41:00-03:00',
              endsAt: '2027-03-07T14:41:00-03:00',
            }]}
            onNavigateSection={vi.fn()}
          />
        </I18nProvider>,
      )
      await screen.findByTestId('credential-status')
      // Se habilita el 06/02/2027; mientras tanto, solo la pieza de PLU.
      expect(screen.getByTestId('share-story-designs').textContent).toBe('plu')
    } finally {
      vi.useRealTimers()
    }
  })

  it('genera una URL canónica sin afiliación ni evento embebidos', () => {
    const url = new URL(buildAthleteCredentialUrl('credential-token-1'))

    expect(url.searchParams.get('credencial')).toBe('credential-token-1')
    expect(url.searchParams.has('evento')).toBe(false)
    expect(url.searchParams.has('tipo')).toBe(false)
  })

  it('muestra afiliación e inscripción confirmada sobre una sola credencial', async () => {
    render(
      <I18nProvider>
        <QrCredentialSection
          athlete={{
            id: 'athlete-1',
            fullName: 'Ana Torres',
            credentialToken: 'credential-token-1',
          }}
          membership={{
            id: 'membership-1',
            status: 'activa',
            memberCode: 'PLU-ARG-2026-014',
            startDate: '2026-01-01',
            expirationDate: '2099-12-31',
          }}
          registrations={[{
            id: 'registration-1',
            status: 'confirmada',
            event: 'Pitbull Classic 2026',
            eventSlug: 'pitbull-classic-2026',
            requiresMembership: true,
          }]}
          onNavigateSection={vi.fn()}
        />
      </I18nProvider>,
    )

    expect((await screen.findByTestId('credential-status')).textContent).toBe(
      'Afiliación + inscripción activas',
    )
    // Afiliación vigente + inscripción: la pieza del evento y la de PLU.
    expect(screen.getByTestId('share-story-designs').textContent).toBe('event,plu')
    expect(screen.getByText('Afiliación activa')).toBeTruthy()
    // La inscripción ya no es una línea suelta: es el bloque con lo que ve seguridad
    // (evento, división, categoría, peso, día y tanda) y la acción para mostrarlo.
    expect(screen.getByText('Lo que ve seguridad')).toBeTruthy()
    expect(screen.getAllByText('Pitbull Classic 2026').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Mostrar en la puerta' })).toBeTruthy()

    await waitFor(() => expect(generateCredentialQr).toHaveBeenCalledTimes(1))
    const scannedUrl = new URL(generateCredentialQr.mock.calls[0][0])
    expect(scannedUrl.searchParams.get('credencial')).toBe('credential-token-1')
    expect(scannedUrl.searchParams.has('evento')).toBe(false)
  })

  it('destaca el torneo que se pidió ver y reusa el mismo QR', async () => {
    render(
      <I18nProvider>
        <QrCredentialSection
          athlete={{
            id: 'athlete-1',
            fullName: 'Ana Torres',
            credentialToken: 'credential-token-1',
          }}
          membership={null}
          latestMembership={{
            status: 'vencida',
            memberCode: 'PLU-1',
            expirationDate: '2020-01-01',
          }}
          registrations={[
            {
              id: 'registration-a',
              status: 'confirmada',
              event: 'Meet A',
              eventSlug: 'meet-a',
              requiresMembership: false,
            },
            {
              id: 'registration-b',
              status: 'confirmada',
              event: 'Meet B',
              eventSlug: 'meet-b',
              requiresMembership: true,
            },
          ]}
          focusEventSlug="meet-b"
          onNavigateSection={vi.fn()}
        />
      </I18nProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Meet B' })).toBeTruthy()
    expect(screen.getByTestId('credential-status').textContent).toBe('Cupo reservado')
    await waitFor(() => expect(generateCredentialQr).toHaveBeenCalledTimes(1))
  })

  it('con financiamiento pendiente, la credencial suma el cartel del plazo', async () => {
    // La credencial ya sale habilitada (afiliación 'activa', inscripción
    // 'confirmada' — 20260909100000): el cartel es lo único que dice que ese
    // derecho sigue provisorio mientras Finanzas no acredite.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      vi.setSystemTime(new Date('2026-08-20T12:00:00.000Z'))
      render(
        <I18nProvider>
          <QrCredentialSection
            athlete={{
              id: 'athlete-1',
              fullName: 'Ana Torres',
              credentialToken: 'credential-token-1',
            }}
            membership={{
              id: 'membership-1',
              status: 'activa',
              memberCode: 'PLU-ARG-2026-014',
              startDate: '2026-01-01',
              expirationDate: '2099-12-31',
            }}
            registrations={[{
              id: 'registration-1',
              status: 'confirmada',
              event: 'Pitbull Classic 2026',
              eventSlug: 'pitbull-classic-2026',
              requiresMembership: true,
            }]}
            pendingFinancedPayment={{ financedPaymentDueAt: '2026-08-27T12:00:00.000Z' }}
            onNavigateSection={vi.fn()}
          />
        </I18nProvider>,
      )

      expect(await screen.findByText(/Te quedan 7 días/i)).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('sin financiamiento pendiente, no hay cartel de plazo', async () => {
    render(
      <I18nProvider>
        <QrCredentialSection
          athlete={{
            id: 'athlete-1',
            fullName: 'Ana Torres',
            credentialToken: 'credential-token-1',
          }}
          membership={null}
          registrations={[
            { id: 'reg-1', status: 'confirmada', eventSlug: 'meet-a', event: 'Meet A', requiresMembership: false },
          ]}
          onNavigateSection={vi.fn()}
        />
      </I18nProvider>,
    )

    expect(await screen.findByTestId('credential-status')).toBeTruthy()
    expect(screen.queryByText(/Te quedan/i)).toBeNull()
  })

  it('con la afiliación activa pero sin torneo no hay QR: el paso que falta es inscribirse', () => {
    const onNavigate = vi.fn()
    render(
      <I18nProvider>
        <QrCredentialSection
          athlete={{ id: 'athlete-1', fullName: 'Ana Torres', credentialToken: 'credential-token-1' }}
          membership={{
            id: 'membership-1',
            status: 'activa',
            memberCode: 'PLU-ARG-2026-014',
            startDate: '2026-01-01',
            expirationDate: '2099-12-31',
          }}
          registrations={[]}
          onNavigateSection={vi.fn()}
          onNavigate={onNavigate}
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('heading', { name: 'Tu QR llega con tu torneo' })).toBeTruthy()
    expect(screen.queryByTestId('credential-status')).toBeNull()
    expect(screen.queryByRole('img', { name: 'Código QR de tu credencial' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Afiliarme a PLU ARG' })).toBeNull()
    screen.getByRole('button', { name: 'Ver calendario de meets' }).click()
    expect(onNavigate).toHaveBeenCalledWith('events')
  })

  it('la tarjeta para redes del atleta no lleva su QR; la de una entrada sí, con el evento', async () => {
    // La pieza se publica en historias: el token del atleta abre su credencial
    // y la puerta de todos sus torneos, así que no puede ir impreso ahí.
    const athleteCard = render(
      <I18nProvider>
        <EventShareCard
          athleteName="Ana Torres"
          athleteCode="PLU-ARG-2026-014"
          qrCode="credential-token-1"
          eventTitle="Pitbull Classic 2026"
          eventSlug="pitbull-classic-2026"
          variant="event"
        />
      </I18nProvider>,
    )

    await waitFor(() =>
      expect(athleteCard.container.querySelector('[data-capture-ready="1"]')).not.toBeNull(),
    )
    expect(generateCredentialQr).not.toHaveBeenCalled()
    expect(athleteCard.container.querySelector('.share-card__qr-img')).toBeNull()

    athleteCard.unmount()
    vi.clearAllMocks()

    render(
      <I18nProvider>
        <EventShareCard
          athleteName="Público General"
          athleteCode="TICKET-1"
          qrCode="opaque-ticket-token"
          eventTitle="Pitbull Classic 2026"
          eventSlug="pitbull-classic-2026"
          variant="ticket"
        />
      </I18nProvider>,
    )

    await waitFor(() => expect(generateCredentialQr).toHaveBeenCalledTimes(1))
    const ticketUrl = new URL(generateCredentialQr.mock.calls[0][0])
    expect(ticketUrl.searchParams.get('evento')).toBe('pitbull-classic-2026')
    expect(ticketUrl.searchParams.get('tipo')).toBe('ticket')
  })

  it('muestra la placa sin emitir y una sola acción de afiliación', () => {
    render(
      <I18nProvider>
        <QrCredentialSection
          athlete={{ id: 'athlete-1', fullName: 'Ana Torres' }}
          membership={null}
          registrations={[]}
          onNavigateSection={vi.fn()}
          onNavigate={vi.fn()}
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('heading', { name: 'Mi QR' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Tu ficha ya está' })).toBeTruthy()
    expect(
      screen.getByText(
        'Tu QR aparece cuando tengas una inscripción confirmada en un torneo. Muchos torneos piden la afiliación vigente.',
      ),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Afiliarme a PLU ARG' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ver calendario de meets' })).toBeTruthy()
    expect(screen.queryByTestId('credential-status')).toBeNull()
  })

  it('con un pago pendiente mantiene el aviso de credencial en camino', () => {
    render(
      <I18nProvider>
        <QrCredentialSection
          athlete={{ id: 'athlete-1', fullName: 'Ana Torres' }}
          membership={null}
          registrations={[
            { id: 'reg-1', status: 'pendiente_pago', event: 'Meet', eventSlug: 'meet' },
          ]}
          onNavigateSection={vi.fn()}
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('heading', { name: 'Tu credencial está en camino' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Tu ficha ya está' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Ver mis pagos' })).toBeTruthy()
  })

  it('en dual muestra una credencial y la banda de conversión, no dos QR', async () => {
    render(
      <I18nProvider>
        <QrCredentialSection
          athlete={{
            id: 'athlete-1',
            fullName: 'Ana Torres',
            credentialToken: 'credential-token-1',
          }}
          membership={null}
          latestMembership={{
            id: 'membership-pending',
            status: 'pendiente_pago',
            memberCode: 'PLU-ARG-2026-014',
          }}
          registrations={[{
            id: 'registration-1',
            status: 'confirmada',
            event: 'Pitbull Classic 2026',
            eventSlug: 'pitbull-classic-2026',
            requiresMembership: true,
          }]}
          onNavigateSection={vi.fn()}
        />
      </I18nProvider>,
    )

    expect(await screen.findByTestId('credential-status')).toBeTruthy()
    expect(
      screen.getByText(
        'Tu cupo está reservado. Para entrar el día del torneo falta que se acredite el pago de la afiliación.',
      ),
    ).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Pitbull Classic 2026' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Pagar afiliación' })).toBeTruthy()
    expect(screen.queryByTestId('share-card-variant')).toBeNull()
  })
})
