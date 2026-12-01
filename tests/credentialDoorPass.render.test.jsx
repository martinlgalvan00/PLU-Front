import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import CredentialDoorPass from '../src/components/ui/CredentialDoorPass.jsx'

afterEach(cleanup)

const athlete = { fullName: 'Camila Cambio', photoUrl: null }

const registration = {
  id: 'reg-1',
  event: 'Pitbull Classic 2026',
  eventSlug: 'pitbull-classic-2026',
  eventStartsAt: '2026-12-12T13:00:00.000Z',
  division: 'Open',
  secondaryDivision: '',
  category: 'Raw',
  categories: ['Raw'],
  declaredWeightClass: '60',
  officialWeightClass: '',
  modalities: ['full_power'],
  schedule: {
    dayId: 'd1',
    dayLabel: 'Día 1',
    dayDate: '2026-12-12',
    sessionId: 's1',
    sessionName: 'Tanda 1',
    weighInAt: '2026-12-12T11:30:00.000Z',
    startsAt: '2026-12-12T14:00:00.000Z',
    platform: 'Plataforma 1',
  },
}

const readyPass = { state: 'ready', registration }

function renderDoor(props = {}) {
  const onClose = vi.fn()
  render(
    <I18nProvider>
      <CredentialDoorPass
        open
        onClose={onClose}
        athlete={athlete}
        memberCode="PLU-ARG-2026-0042"
        membershipCurrent
        passes={[readyPass]}
        qrFailed={false}
        qrSrc="data:image/png;base64,AAAA"
        spokenCode={{ display: '26 42', utterance: 'dos seis, cuatro dos' }}
        validUntil="31 de ene de 2027"
        {...props}
      />
    </I18nProvider>,
  )
  return { onClose }
}

describe('CredentialDoorPass (modo puerta)', () => {
  beforeEach(() => {
    delete navigator.wakeLock
  })

  it('dice que compite y que está habilitado, con quién es', () => {
    renderDoor()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Competidor')).toBeTruthy()
    expect(screen.getByText('Habilitado para ingresar')).toBeTruthy()
    expect(screen.getByText('Camila Cambio')).toBeTruthy()
    expect(screen.getAllByText('PLU-ARG-2026-0042').length).toBeGreaterThan(0)
  })

  it('muestra los datos de competencia sin escanear', () => {
    renderDoor()
    // Resumen a la vista + lista completa.
    expect(screen.getByText(/Open · Raw · .*60 kg/)).toBeTruthy()
    expect(screen.getByText('División')).toBeTruthy()
    expect(screen.getByText('Categoría')).toBeTruthy()
    expect(screen.getByText('Full Power')).toBeTruthy()
    expect(screen.getByText(/Día 1 · .* · Tanda 1/)).toBeTruthy()
    expect(screen.getByText(/Pesaje 08:30/)).toBeTruthy()
    expect(screen.getByText('Pitbull Classic 2026')).toBeTruthy()
  })

  it('el QR es la imagen de la credencial y trae el código para decirlo', () => {
    renderDoor()
    expect(screen.getByAltText('Código QR de tu credencial').getAttribute('src')).toBe(
      'data:image/png;base64,AAAA',
    )
    expect(screen.getByText('26 42')).toBeTruthy()
  })

  it('con el pago pendiente no dice "Competidor": es una inscripción sin habilitar', () => {
    renderDoor({ passes: [{ state: 'payment_pending', registration }] })
    expect(screen.queryByText('Competidor')).toBeNull()
    expect(screen.getByText('Inscripción')).toBeTruthy()
    expect(screen.getByText('Pago pendiente')).toBeTruthy()
  })

  it('un atleta sin inscripción se muestra como afiliado', () => {
    renderDoor({ passes: [] })
    expect(screen.getByText('Atleta afiliado')).toBeTruthy()
    expect(screen.getByText('Afiliación vigente')).toBeTruthy()
    expect(screen.queryByText('División')).toBeNull()
  })

  it('con varios eventos, un selector cambia el que se muestra', () => {
    const other = {
      state: 'ready',
      registration: {
        ...registration,
        id: 'reg-2',
        event: 'Spring Classic 2027',
        eventSlug: 'spring-classic-2027',
        division: 'Junior',
      },
    }
    renderDoor({ passes: [readyPass, other] })
    const group = screen.getByRole('group', { name: 'Eventos en los que competís' })
    expect(group).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Pitbull Classic 2026' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Spring Classic 2027' }))
    expect(screen.getByRole('button', { name: 'Spring Classic 2027' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText(/Junior · Raw/)).toBeTruthy()
  })

  it('sin QR todavía lo dice en lugar de quedar en blanco', () => {
    renderDoor({ qrSrc: null })
    expect(screen.getByText('Preparando tu QR…')).toBeTruthy()
    cleanup()
    renderDoor({ qrSrc: null, qrFailed: true })
    expect(screen.getByText(/No pudimos dibujar el QR/)).toBeTruthy()
  })

  it('se cierra con el botón y con Escape', () => {
    const { onClose } = renderDoor()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('pide mantener la pantalla encendida y la suelta al cerrar', async () => {
    const release = vi.fn().mockResolvedValue(undefined)
    const request = vi.fn().mockResolvedValue({ release, released: false })
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })

    renderDoor()
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith('screen'))
    cleanup()
    await vi.waitFor(() => expect(release).toHaveBeenCalled())
  })
})
