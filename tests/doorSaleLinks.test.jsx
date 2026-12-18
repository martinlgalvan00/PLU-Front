import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { ThemeProvider } from '../src/providers/ThemeProvider.jsx'
import {
  buildDoorSaleLink,
  clearDoorSaleIntentFromUrl,
  wantsDoorSale,
} from '../src/lib/securityGateRoute.js'
import DoorSaleButton from '../src/components/admin/DoorSaleButton.jsx'

// El puesto real (antd, cámara, lista) es pesado y con la suite entera en
// paralelo no llegaba a montar a tiempo. Lo que se prueba acá es que
// SecurityGatePage lea `?venta=1` antes del login y se lo pase al puesto: el
// stub hace lo mismo que el puesto con esas props (montar el botón).
// "Escaneo simulado" desmonta y vuelve a montar el botón, como el puesto
// compartido mientras confirma un ingreso.
vi.mock('../src/pages/CheckInAppPage.jsx', async () => {
  const { useState } = await import('react')
  const { default: Button } = await import('../src/components/admin/DoorSaleButton.jsx')
  function StationStub(props) {
    const [scanning, setScanning] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setScanning((value) => !value)}>
          Escaneo simulado
        </button>
        {scanning ? null : (
          <Button
            eventSlug={props.eventSlug}
            ticketTypes={props.ticketTypes}
            onSell={props.onSellAtDoor}
            getDraft={props.getDoorSaleDraft}
            defaultOpen={props.openDoorSale}
            onAutoOpen={props.onDoorSaleAutoOpen}
          />
        )}
      </>
    )
  }
  return { default: StationStub }
})
vi.mock('../src/providers/AppConfigProvider.jsx', () => ({
  AppConfigProvider: ({ children }) => children,
}))

const EVENT = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic', ticketTypes: [] }

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

describe('link de seguridad para el grupo', () => {
  it('arma la URL del puesto con la venta abierta', () => {
    expect(buildDoorSaleLink('https://www.pluarg.com', 'pitbull-classic-2026')).toBe(
      'https://www.pluarg.com/evento/pitbull-classic-2026/seguridad?venta=1',
    )
  })

  it('reconoce ?venta=1 y ?venta, y nada más', () => {
    expect(wantsDoorSale('?venta=1')).toBe(true)
    expect(wantsDoorSale('?venta')).toBe(true)
    expect(wantsDoorSale('?puesto=molinete&venta=1')).toBe(true)
    expect(wantsDoorSale('?venta=0')).toBe(false)
    expect(wantsDoorSale('')).toBe(false)
    expect(wantsDoorSale('?puesto=molinete')).toBe(false)
  })

  it('al abrir la hoja saca ?venta de la URL y deja el resto', () => {
    window.history.replaceState(
      null,
      '',
      '/evento/pitbull-classic-2026/seguridad?puesto=molinete&venta=1#x=1',
    )
    clearDoorSaleIntentFromUrl()
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
      '/evento/pitbull-classic-2026/seguridad?puesto=molinete#x=1',
    )
  })
})

function renderButton(props) {
  return render(
    <ThemeProvider>
      <I18nProvider>
        <DoorSaleButton
          eventSlug="pitbull-classic-2026"
          eventTitle="Pitbull Classic"
          ticketTypes={[{ id: 'tt-1', name: 'PÚBLICO GENERAL', manualPrice: 20000, active: true }]}
          onSell={vi.fn()}
          getDraft={() => null}
          {...props}
        />
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe('DoorSaleButton abierto desde el link', () => {
  it('con defaultOpen arranca con la hoja abierta y avisa una sola vez', async () => {
    const onAutoOpen = vi.fn()
    renderButton({ defaultOpen: true, onAutoOpen })
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(onAutoOpen).toHaveBeenCalledTimes(1)
  })

  it('sin defaultOpen la hoja espera el toque', () => {
    renderButton()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /entrada en puerta/i }))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})

describe('SecurityGatePage con el link del grupo', () => {
  it('el ?venta=1 sobrevive al login y abre la hoja apenas entra', async () => {
    const { default: SecurityGatePage } = await import('../src/pages/SecurityGatePage.jsx')
    window.history.replaceState(null, '', '/evento/pitbull-classic-2026/seguridad?venta=1')
    const props = {
      adminEvents: [EVENT],
      catalogEvents: [
        {
          ...EVENT,
          ticketTypes: [{ id: 'tt-1', name: 'PÚBLICO GENERAL', manualPrice: 20000, active: true }],
        },
      ],
      eventSlug: EVENT.slug,
      onLogin: vi.fn(),
      onExit: vi.fn(),
      onSellAtDoor: vi.fn(),
      getDoorSaleDraft: () => null,
      registrations: [],
      tickets: [],
      athletes: [],
    }
    const view = render(
      <ThemeProvider>
        <I18nProvider>
          <SecurityGatePage {...props} session={null} />
        </I18nProvider>
      </ThemeProvider>,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.search).toBe('?venta=1')

    view.rerender(
      <ThemeProvider>
        <I18nProvider>
          <SecurityGatePage
            {...props}
            session={{
              id: 'u-1',
              role: 'admin_plu_arg',
              email: 'a@plu.test',
              permissions: ['admin.checkin.execute', 'admin.tickets.enable'],
            }}
          />
        </I18nProvider>
      </ThemeProvider>,
    )
    expect(await screen.findByRole('dialog', {}, { timeout: 10_000 })).toBeTruthy()
    // La URL se limpia en el efecto que sigue a la apertura.
    await waitFor(() => expect(window.location.search).toBe(''))
  }, 30_000)

  it('cerrada la hoja, un escaneo no la vuelve a abrir', async () => {
    window.history.replaceState(null, '', `/evento/${EVENT.slug}/seguridad?venta=1`)
    const { default: SecurityGatePage } = await import('../src/pages/SecurityGatePage.jsx')
    render(
      <ThemeProvider>
        <I18nProvider>
          <SecurityGatePage
            adminEvents={[EVENT]}
            catalogEvents={[
              {
                ...EVENT,
                ticketTypes: [
                  { id: 'tt-1', name: 'PÚBLICO GENERAL', manualPrice: 20000, active: true },
                ],
              },
            ]}
            eventSlug={EVENT.slug}
            onLogin={vi.fn()}
            onExit={vi.fn()}
            onSellAtDoor={vi.fn()}
            getDoorSaleDraft={() => null}
            registrations={[]}
            tickets={[]}
            athletes={[]}
            session={{
              id: 'u-1',
              role: 'admin_plu_arg',
              email: 'a@plu.test',
              permissions: ['admin.checkin.execute', 'admin.tickets.enable'],
            }}
          />
        </I18nProvider>
      </ThemeProvider>,
    )
    const dialog = await screen.findByRole('dialog', {}, { timeout: 10_000 })
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const scan = screen.getByRole('button', { name: 'Escaneo simulado' })
    fireEvent.click(scan)
    fireEvent.click(scan)
    expect(await screen.findByRole('button', { name: /entrada en puerta/i })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  }, 30_000)
})
