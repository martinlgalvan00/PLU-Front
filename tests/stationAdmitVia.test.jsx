import { cleanup, render, screen } from '@testing-library/react'
import { CheckCircle2 } from 'lucide-react'
import { afterEach, describe, expect, it } from 'vitest'
import SecurityStationResult from '../src/components/admin/SecurityStationResult.jsx'
import CheckInScanResult from '../src/components/admin/CheckInScanResult.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { normalizeStationScan } from '../src/services/securityStation.js'

// 12/12 (20280130): el ENTRENADOR que muestra su QR en la puerta general entra
// con el Espectador de su juego. La ficha lo dice arriba del nombre.

globalThis.IS_REACT_ACT_ENVIRONMENT = true
afterEach(cleanup)

const admitVia = { credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' }

describe('normalizeStationScan conserva con qué credencial entra', () => {
  it('pasa las dos etiquetas como texto', () => {
    expect(normalizeStationScan({ outcome: 'identified', admitVia }).admitVia).toEqual(admitVia)
  })
  it('descarta lo que no es texto', () => {
    expect(normalizeStationScan({ outcome: 'identified', admitVia: { credentialLabel: 4 } }).admitVia).toBeUndefined()
    expect(normalizeStationScan({ outcome: 'identified' }).admitVia).toBeUndefined()
  })
})

describe('la ficha del puesto', () => {
  it('muestra la franja con la credencial con la que entra y la que mostró', () => {
    render(
      <I18nProvider>
        <SecurityStationResult
          status="identified"
          label="Cotejá y confirmá"
          Icon={CheckCircle2}
          person={{ kind: 'ticket', name: 'Ana Torres', credential: 'ENTRENADOR' }}
          admitVia={admitVia}
          scanId={1}
        />
      </I18nProvider>,
    )
    expect(screen.getByText('Entra con su credencial Espectador')).toBeTruthy()
    expect(screen.getByText('Mostró: ENTRENADOR')).toBeTruthy()
  })

  it('sin redirección no aparece', () => {
    const { container } = render(
      <I18nProvider>
        <SecurityStationResult status="identified" label="Cotejá y confirmá" Icon={CheckCircle2} scanId={1} />
      </I18nProvider>,
    )
    expect(container.querySelector('.station-result__via')).toBeNull()
  })
})

describe('la ficha del panel', () => {
  it('muestra la misma franja', () => {
    render(
      <I18nProvider>
        <CheckInScanResult
          canCheckIn
          locale="es-AR"
          onDismiss={() => {}}
          onScanCheckIn={() => {}}
          scanBusy={false}
          scanPersonName="Ana Torres"
          scanTicketPaid
          scanVerdict={{ Icon: CheckCircle2, tone: 'success' }}
          scanResult={{
            kind: 'ticket',
            outcome: 'ready',
            canCheckIn: true,
            status: 'pagada',
            admitVia,
            row: {
              id: 'coach',
              type: 'espectador',
              name: 'Ana Torres',
              credentialLabel: 'ENTRENADOR',
              credentialScopes: ['athletes_coaches'],
              status: 'pagada',
            },
          }}
        />
      </I18nProvider>,
    )
    expect(screen.getByText('Entra con su credencial Espectador')).toBeTruthy()
  })
})

describe('la lista del panel', () => {
  it('el motivo "ya ingresó con su otra credencial" tiene texto en los dos idiomas', async () => {
    const es = (await import('../src/i18n/locales/admin.es.js')).default
    const en = (await import('../src/i18n/locales/admin.en.js')).default
    const find = (tree) => JSON.stringify(tree).includes('"used":')
    expect(find(es)).toBe(true)
    expect(find(en)).toBe(true)
  })
})
