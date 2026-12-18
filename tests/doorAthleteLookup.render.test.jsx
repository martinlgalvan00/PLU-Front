import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import DoorSaleSheet from '../src/components/admin/DoorSaleSheet.jsx'
import {
  doorAthleteView,
  isDoorAthleteQueryReady,
  typesForAudience,
} from '../src/services/doorAthleteService.js'

vi.mock('../src/lib/doorActivity.js', async (importOriginal) => ({
  ...(await importOriginal()),
  acquireDoorBusy: vi.fn(() => () => {}),
}))

/**
 * «¿Quién entra?» en la hoja Entrada (12/12): Público y Entrenador ven sólo
 * sus entradas; Atleta busca al competidor y le reenvía o habilita el QR de
 * su inscripción.
 */

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const PUBLIC_2D = { id: 'pg-2d', name: 'PÚBLICO GENERAL 2 DÍAS', manualPrice: 20000, active: true }
const COACH_2D = { id: 'co-2d', name: 'ENTRENADOR 2 DÍAS', manualPrice: 35000, active: true }
const COACH_1D = { id: 'co-1d', name: 'ENTRENADOR 1 DÍA', manualPrice: 25000, active: true }

function athlete(overrides = {}) {
  return {
    registrationId: 'reg-1',
    fullName: 'Valeria Núñez',
    dniTail: '222',
    division: 'Open',
    category: '-63 kg',
    status: 'confirmada',
    membershipOk: true,
    hasEmail: true,
    emailHint: 'va•••@example.com',
    ...overrides,
  }
}

function renderSheet(props = {}) {
  const handlers = {
    onSell: vi.fn(),
    onClose: vi.fn(),
    getDraft: vi.fn(() => null),
    findAthletes: vi.fn(async () => [athlete()]),
    enableAthlete: vi.fn(async () => ({ athlete: athlete(), mail: 'sent' })),
  }
  render(
    <I18nProvider>
      <DoorSaleSheet
        eventSlug="pitbull-classic-2026"
        eventTitle="Pitbull Classic"
        ticketTypes={[PUBLIC_2D, COACH_2D, COACH_1D]}
        {...handlers}
        {...props}
      />
    </I18nProvider>,
  )
  return { ...handlers, ...props }
}

const audience = (name) => screen.getByRole('radio', { name: new RegExp(`^${name}`) })

async function searchAthlete(text) {
  fireEvent.click(audience('Atleta'))
  fireEvent.change(screen.getByRole('searchbox', { name: 'DNI o nombre' }), {
    target: { value: text },
  })
}

describe('¿Quién entra?', () => {
  it('arranca en Público y muestra sólo sus entradas', () => {
    renderSheet()
    expect(audience('Público').checked).toBe(true)
    expect(screen.getByRole('radio', { name: /PÚBLICO GENERAL 2 DÍAS/ }).checked).toBe(true)
    expect(screen.queryByRole('radio', { name: /ENTRENADOR/ })).toBeNull()
  })

  it('Entrenador muestra sólo las de entrenador y pide elegir entre las dos', () => {
    renderSheet()
    fireEvent.click(audience('Entrenador'))
    expect(screen.getByRole('radio', { name: /ENTRENADOR 2 DÍAS/ }).checked).toBe(false)
    expect(screen.getByRole('radio', { name: /ENTRENADOR 1 DÍA/ })).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /PÚBLICO GENERAL/ })).toBeNull()
  })

  it('Atleta cambia el formulario por el buscador y el pie queda sólo con Cerrar', () => {
    renderSheet()
    fireEvent.click(audience('Atleta'))
    expect(screen.getByRole('searchbox', { name: 'DNI o nombre' })).toBeTruthy()
    expect(screen.queryByLabelText('Nombre y apellido')).toBeNull()
    expect(screen.queryByRole('button', { name: /Habilitar entrada/ })).toBeNull()
    // La X de la cabecera y el «Cerrar» del pie.
    expect(screen.getAllByRole('button', { name: 'Cerrar' })).toHaveLength(2)
  })

  it('sin entradas de entrenador no ofrece Entrenador', () => {
    renderSheet({ ticketTypes: [PUBLIC_2D] })
    expect(screen.queryByRole('radio', { name: /^Entrenador/ })).toBeNull()
    expect(audience('Atleta')).toBeTruthy()
  })
})

describe('Atleta', () => {
  it('con menos de tres letras no busca', async () => {
    const { findAthletes } = renderSheet()
    await searchAthlete('va')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(findAthletes).not.toHaveBeenCalled()
  })

  it('confirmada: un toque reenvía el QR y avisa a qué mail', async () => {
    const { findAthletes, enableAthlete } = renderSheet()
    await searchAthlete('valeria')
    await waitFor(() =>
      expect(findAthletes).toHaveBeenCalledWith('pitbull-classic-2026', 'valeria', expect.anything()),
    )
    // Un solo resultado: ya abierto, con la acción a mano.
    fireEvent.click(await screen.findByRole('button', { name: /Reenviar QR/ }))
    await waitFor(() => expect(enableAthlete).toHaveBeenCalledWith('pitbull-classic-2026', 'reg-1', ''))
    expect(await screen.findByText('Listo: le mandamos el QR a va•••@example.com.')).toBeTruthy()
  })

  it('observada: sin motivo no habilita; con motivo confirma y pasa a Confirmada', async () => {
    const { enableAthlete } = renderSheet({
      findAthletes: vi.fn(async () => [athlete({ status: 'observada' })]),
    })
    await searchAthlete('30111222')
    const enable = await screen.findByRole('button', { name: /Habilitar y mandar QR/ })
    fireEvent.click(enable)
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Contá por qué la habilitás (al menos 3 letras).',
    )
    expect(enableAthlete).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Motivo'), {
      target: { value: 'Mostró el pago' },
    })
    fireEvent.click(enable)
    await waitFor(() =>
      expect(enableAthlete).toHaveBeenCalledWith('pitbull-classic-2026', 'reg-1', 'Mostró el pago'),
    )
    const row = (await screen.findByText('Valeria Núñez')).closest('li')
    await waitFor(() => expect(within(row).getByText('Confirmada')).toBeTruthy())
  })

  it('sin afiliación explica por qué y no ofrece habilitar', async () => {
    renderSheet({
      findAthletes: vi.fn(async () => [athlete({ status: 'observada', membershipOk: false })]),
    })
    await searchAthlete('valeria')
    expect(await screen.findByText(/No tiene la afiliación vigente/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Habilitar/ })).toBeNull()
  })

  it('el error del servidor queda junto a la persona', async () => {
    const failure = Object.assign(new Error('x'), {
      body: { error: 'La inscripción está cancelada: se revisa desde el panel.' },
    })
    renderSheet({ enableAthlete: vi.fn(async () => Promise.reject(failure)) })
    await searchAthlete('valeria')
    fireEvent.click(await screen.findByRole('button', { name: /Reenviar QR/ }))
    expect(await screen.findByText('La inscripción está cancelada: se revisa desde el panel.')).toBeTruthy()
  })

  it('nadie inscripto: lo dice y sugiere que entre como público', async () => {
    renderSheet({ findAthletes: vi.fn(async () => []) })
    await searchAthlete('zzz')
    expect(await screen.findByText('No hay nadie inscripto con «zzz».')).toBeTruthy()
  })
})

describe('reglas de la puerta para el atleta', () => {
  it('la afiliación y la cancelación le ganan al estado', () => {
    expect(doorAthleteView(athlete()).action).toBe('resend')
    expect(doorAthleteView(athlete({ hasEmail: false })).action).toBeNull()
    expect(doorAthleteView(athlete({ status: 'pendiente_pago' }))).toMatchObject({
      key: 'pending',
      action: 'enable',
    })
    expect(doorAthleteView(athlete({ status: 'observada', membershipOk: false })).action).toBeNull()
    expect(doorAthleteView(athlete({ status: 'cancelada' })).key).toBe('cancelled')
  })

  it('busca con DNI entero o tres letras, como el servidor', () => {
    expect(isDoorAthleteQueryReady('30.111.222')).toBe(true)
    expect(isDoorAthleteQueryReady('3011')).toBe(false)
    expect(isDoorAthleteQueryReady('Núñ')).toBe(true)
    expect(isDoorAthleteQueryReady('va')).toBe(false)
  })

  it('separa las entradas de entrenador del resto', () => {
    expect(typesForAudience([PUBLIC_2D, COACH_2D], 'coach')).toEqual([COACH_2D])
    expect(typesForAudience([PUBLIC_2D, COACH_2D], 'public')).toEqual([PUBLIC_2D])
  })
})
