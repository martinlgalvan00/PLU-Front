import { cleanup, render, screen } from '@testing-library/react'
import { CheckCircle2, XCircle } from 'lucide-react'
import { afterEach, describe, expect, it } from 'vitest'
import CheckInScanResult from '../src/components/admin/CheckInScanResult.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import TicketBundleSummary from '../src/components/ui/TicketBundleSummary.jsx'
import {
  bundleSiblings,
  describeBuyerBundle,
  formatBundleDay,
  normalizeTicketBundle,
} from '../src/lib/ticketBundle.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

afterEach(cleanup)

// Lo que devuelve get_ticket_by_qr_token escaneando el QR de ENTRENADOR al
// día siguiente de que entró el de espectador.
const usedYesterday = {
  size: 2,
  lockedDay: '2026-12-12',
  firstEntry: { label: 'Espectador', gate: 'Tribuna', at: '2026-12-12T18:02:00.000Z' },
  credentials: [
    { label: 'Espectador', current: false, lastEntryAt: '2026-12-12T18:02:00.000Z', lastEntryGate: 'Tribuna' },
    { label: 'ENTRENADOR', current: true, lastEntryAt: null, lastEntryGate: null },
  ],
}

describe('normalizeTicketBundle', () => {
  it('conserva el juego, el día fijado y el primer ingreso', () => {
    const bundle = normalizeTicketBundle(usedYesterday)
    expect(bundle.size).toBe(2)
    expect(bundle.lockedDay).toBe('2026-12-12')
    expect(bundle.firstEntry).toEqual({ label: 'Espectador', gate: 'Tribuna', at: '2026-12-12T18:02:00.000Z' })
    expect(bundleSiblings(bundle).map((item) => item.label)).toEqual(['Espectador'])
  })

  it('una entrada de un solo QR o un payload viejo no es un juego', () => {
    expect(normalizeTicketBundle(null)).toBeNull()
    expect(normalizeTicketBundle({ credentials: [{ label: 'General', current: true }] })).toBeNull()
  })

  it('descarta un día fijado con formato inválido y un primer ingreso sin hora', () => {
    const bundle = normalizeTicketBundle({ ...usedYesterday, lockedDay: '12/12', firstEntry: { label: 'X' } })
    expect(bundle.lockedDay).toBeNull()
    expect(bundle.firstEntry).toBeNull()
  })

  it('el día se lee en Argentina, sin correrse por zona horaria', () => {
    expect(formatBundleDay('2026-12-12', 'es-AR')).toMatch(/12\/12/)
    expect(formatBundleDay('nope')).toBe('')
  })
})

function renderCard({ bundle, outcome = 'expired', validityMode = 'first_entry_day' }) {
  return render(
    <I18nProvider>
      <CheckInScanResult
        canCheckIn
        locale="es-AR"
        onDismiss={() => {}}
        onScanCheckIn={() => {}}
        scanBusy={false}
        scanPersonDoc="30111101"
        scanPersonName="Eva"
        scanTicketPaid
        scanVerdict={{ Icon: outcome === 'ready' ? CheckCircle2 : XCircle, tone: outcome === 'ready' ? 'success' : 'danger' }}
        scanResult={{
          kind: 'ticket',
          outcome,
          canCheckIn: outcome === 'ready',
          status: 'pagada',
          row: {
            id: 'tkt-coach',
            type: 'espectador',
            name: 'Eva',
            document: '30111101',
            ticketTypeName: 'Entrenador 1 día',
            credentialLabel: 'ENTRENADOR',
            credentialScopes: ['athletes_coaches'],
            status: 'pagada',
            validityMode,
            bundle: normalizeTicketBundle(bundle),
          },
        }}
      />
    </I18nProvider>,
  )
}

describe('CheckInScanResult: juego de QRs', () => {
  it('el QR nunca escaneado muestra con cuál entró su par y qué día quedó fijado', () => {
    renderCard({ bundle: usedYesterday })
    expect(screen.getByText('Misma entrada · 2 QRs')).toBeTruthy()
    expect(screen.getByText(/Espectador · ingresó .*Tribuna/)).toBeTruthy()
    expect(screen.getByText(/Día fijado: .*12\/12.*\(con Espectador\)/)).toBeTruthy()
  })

  it('sin ingresos, avisa que este escaneo fija el día de los dos QRs', () => {
    renderCard({
      outcome: 'ready',
      bundle: {
        size: 2,
        lockedDay: null,
        firstEntry: null,
        credentials: [
          { label: 'Espectador', current: true, lastEntryAt: null },
          { label: 'ENTRENADOR', current: false, lastEntryAt: null },
        ],
      },
    })
    expect(screen.getByText('ENTRENADOR · sin ingresar')).toBeTruthy()
    expect(screen.getByText('Este ingreso fija el día de los 2 QRs')).toBeTruthy()
  })

  it('una entrada de un solo QR no muestra el bloque', () => {
    renderCard({ bundle: null, outcome: 'ready' })
    expect(screen.queryByText(/Misma entrada/)).toBeNull()
  })
})

// Lo que la billetera tiene de un juego Espectador + ENTRENADOR (mapApiTicket).
const pass = (overrides = {}) => [
  { id: 's', credentialLabel: 'Espectador', validityMode: 'first_entry_day', ...overrides.shared, ...overrides.spectator },
  { id: 'c', credentialLabel: 'ENTRENADOR', validityMode: 'first_entry_day', ...overrides.shared, ...overrides.coach },
]
// Sábado 12/12 15:00 en Argentina.
const SATURDAY = new Date('2026-12-12T18:00:00.000Z')
const SATURDAY_ENTRY = '2026-12-12T13:00:00.000Z'

describe('describeBuyerBundle (Mis entradas)', () => {
  it('un QR solo no es un juego', () => {
    expect(describeBuyerBundle([pass()[0]], SATURDAY)).toBeNull()
  })

  it('sin elegir ni usar: un solo día a fijar', () => {
    expect(describeBuyerBundle(pass(), SATURDAY)).toMatchObject({ state: 'pick', size: 2, day: null })
  })

  it('con el día elegido en el juego', () => {
    const chosen = pass({
      shared: { chosenDayId: 'd2', accessDays: [{ id: 'd2', date: '2026-12-13' }] },
    })
    expect(describeBuyerBundle(chosen, SATURDAY)).toMatchObject({ state: 'chosen', day: '2026-12-13' })
  })

  it('entró el espectador: hoy queda el de entrenador por usar', () => {
    const today = describeBuyerBundle(
      pass({ shared: { accessActivatedAt: SATURDAY_ENTRY }, spectator: { checkedInAt: SATURDAY_ENTRY } }),
      SATURDAY,
    )
    expect(today.state).toBe('today')
    expect(today.day).toBe('2026-12-12')
    expect(today.entered.map((item) => item.id)).toEqual(['s'])
    expect(today.pending.map((item) => item.id)).toEqual(['c'])
  })

  it('entraron los dos el mismo día', () => {
    const done = pass({ shared: { accessActivatedAt: SATURDAY_ENTRY, checkedInAt: SATURDAY_ENTRY } })
    expect(describeBuyerBundle(done, SATURDAY).state).toBe('done')
  })

  it('al día siguiente el juego ya pasó, aunque un QR nunca entró', () => {
    const sundayEarly = new Date('2026-12-13T03:01:00.000Z')
    const past = describeBuyerBundle(
      pass({ shared: { accessActivatedAt: SATURDAY_ENTRY }, spectator: { checkedInAt: SATURDAY_ENTRY } }),
      sundayEarly,
    )
    expect(past.state).toBe('past')
    expect(past.day).toBe('2026-12-12')
  })

  it('el resumen lo dice en una oración, con el rótulo en minúscula', () => {
    const bundle = describeBuyerBundle(
      pass({ shared: { accessActivatedAt: SATURDAY_ENTRY }, spectator: { checkedInAt: SATURDAY_ENTRY } }),
      SATURDAY,
    )
    render(
      <I18nProvider>
        <TicketBundleSummary bundle={bundle} />
      </I18nProvider>,
    )
    expect(screen.getByText('Una entrada · 2 QRs')).toBeTruthy()
    expect(
      screen.getByText(
        /Ya entraste con el QR de Espectador; el de Entrenador sigue válido hasta el final del día\./,
      ),
    ).toBeTruthy()
  })
})
