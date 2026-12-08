import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import ManualMembershipDialog from '../src/components/admin/ManualMembershipDialog.jsx'
import ManualRegistrationDialog from '../src/components/admin/ManualRegistrationDialog.jsx'
import {
  createManualMembership,
  createManualRegistration,
  lookupAdminAthletes,
} from '../src/services/athleteApi.js'
import { listMembershipPlans } from '../src/services/paymentService.js'

/**
 * Altas manuales del panel: el diálogo arma el pedido correcto (canal,
 * "cobrado", motivo, selección de competencia) y respeta el permiso de
 * acreditar. Las reglas de negocio las vuelve a aplicar el backend
 * (tests/api.staffManualEntries.test.js).
 */

const ATHLETE = {
  id: '11111111-1111-4111-8111-111111111111',
  fullName: 'Persona de Ejemplo',
  documentId: '30111222',
  email: 'persona@example.com',
  gym: 'Gimnasio de ejemplo',
  sex: 'Femenino',
  // 30 años: Open (24–34) en la fecha del torneo, sin importar cuándo corra el test.
  birthDate: `${new Date().getFullYear() - 30}-01-15`,
  status: 'active',
}

vi.mock('../src/services/athleteApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  lookupAdminAthletes: vi.fn(async () => [ATHLETE]),
  createManualMembership: vi.fn(async () => ({
    approved: true,
    order: { id: 'ord-1', amount: 40000 },
    membership: null,
  })),
  createManualRegistration: vi.fn(async () => ({
    approved: false,
    order: { id: 'ord-2', amount: 54000 },
    registration: null,
  })),
}))

vi.mock('../src/services/paymentService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  listMembershipPlans: vi.fn(async () => ({
    plans: [
      { code: 'anual', name: 'Afiliación anual', price: 45000, manualPrice: 40000, currency: 'ARS', collectionMode: 'one_time' },
      { code: 'mensual', name: 'Afiliación mensual', price: 6000, currency: 'ARS', collectionMode: 'recurring' },
    ],
  })),
}))

const EVENTS = [
  {
    slug: 'torneo-de-ejemplo',
    title: 'Torneo de ejemplo',
    startsAt: new Date(Date.now() + 60 * 86_400_000).toISOString(),
    endsAt: new Date(Date.now() + 61 * 86_400_000).toISOString(),
    status: 'publicado',
    price: 60000,
    manualPrice: 54000,
  },
]

beforeAll(() => {
  if (typeof window.requestAnimationFrame !== 'function') {
    window.requestAnimationFrame = (cb) => setTimeout(cb, 0)
    window.cancelAnimationFrame = (id) => clearTimeout(id)
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function chooseAthlete() {
  fireEvent.change(screen.getByRole('combobox', { name: 'Atleta' }), { target: { value: 'Ejemplo' } })
  fireEvent.click(await screen.findByRole('option', { name: /Persona de Ejemplo/ }))
  await screen.findByRole('button', { name: 'Cambiar' })
}

describe('afiliación manual', () => {
  it('ofrece solo planes de pago único y acredita el efectivo con el motivo', async () => {
    const onCreated = vi.fn()
    render(
      <I18nProvider>
        <ManualMembershipDialog canSettle onClose={() => {}} onCreated={onCreated} />
      </I18nProvider>,
    )
    expect((await screen.findByRole('radio', { name: /Afiliación anual/ })).checked).toBe(true)
    expect(screen.queryByRole('radio', { name: /Afiliación mensual/ })).toBeNull()
    expect(listMembershipPlans).toHaveBeenCalled()

    await chooseAthlete()
    expect(lookupAdminAthletes).toHaveBeenCalledWith('Ejemplo', expect.objectContaining({ signal: expect.anything() }))
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Pagó en la mesa' } })
    fireEvent.click(screen.getByRole('button', { name: 'Dar de alta' }))

    expect(await screen.findByRole('heading', { name: 'Afiliación activa' })).toBeTruthy()
    expect(createManualMembership).toHaveBeenCalledWith(
      expect.objectContaining({
        athleteId: ATHLETE.id,
        planCode: 'anual',
        channel: 'cash_pitbull',
        collected: true,
        reason: 'Pagó en la mesa',
        idempotencyKey: expect.any(String),
      }),
    )
    expect(onCreated).toHaveBeenCalledTimes(1)
  })

  it('sin permiso para acreditar solo deja registrar para validar', async () => {
    render(
      <I18nProvider>
        <ManualMembershipDialog onClose={() => {}} />
      </I18nProvider>,
    )
    expect((await screen.findByRole('radio', { name: /Transferencia a validar/ })).checked).toBe(true)
    expect((screen.getByRole('radio', { name: /Efectivo, cobrado/ })).disabled).toBe(true)
    expect((screen.getByRole('radio', { name: /Transferencia recibida/ })).disabled).toBe(true)

    await chooseAthlete()
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Mandó el comprobante' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar para validar' }))
    await waitFor(() =>
      expect(createManualMembership).toHaveBeenCalledWith(
        expect.objectContaining({ channel: 'bank_transfer', collected: false }),
      ),
    )
  })

  it('no manda nada sin atleta ni motivo y lleva el foco al buscador', async () => {
    render(
      <I18nProvider>
        <ManualMembershipDialog canSettle onClose={() => {}} />
      </I18nProvider>,
    )
    await screen.findByRole('radio', { name: /Afiliación anual/ })
    fireEvent.click(screen.getByRole('button', { name: 'Dar de alta' }))
    expect(await screen.findByText('Elegí un atleta.')).toBeTruthy()
    expect(screen.getByText('Contá en pocas palabras por qué se carga a mano.')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Atleta' }))
    expect(createManualMembership).not.toHaveBeenCalled()
  })
})

describe('inscripción manual', () => {
  it('arma la selección de competencia y deja la orden para validar', async () => {
    render(
      <I18nProvider>
        <ManualRegistrationDialog events={EVENTS} canSettle onClose={() => {}} />
      </I18nProvider>,
    )
    await chooseAthlete()
    // Un solo torneo elegible: queda elegido. División por edad: Open.
    expect((screen.getByLabelText('Torneo')).value).toBe('torneo-de-ejemplo')
    await waitFor(() => expect((screen.getByLabelText('División')).value).toBe('Open'))
    fireEvent.change(screen.getByLabelText('Peso corporal (kg)'), { target: { value: '61,4' } })
    expect((screen.getByLabelText('Clase de peso')).value).toBe('67,5')
    fireEvent.change(screen.getByLabelText('Mejor total en competencia (kg)'), { target: { value: '310' } })
    fireEvent.click(screen.getByRole('radio', { name: /Transferencia a validar/ }))
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Se anotó en la sede' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar para validar' }))

    expect(await screen.findByRole('heading', { name: 'Quedó para validar' })).toBeTruthy()
    expect(createManualRegistration).toHaveBeenCalledWith(
      expect.objectContaining({
        athleteId: ATHLETE.id,
        eventSlug: 'torneo-de-ejemplo',
        division: 'Open',
        category: 'Raw',
        categories: ['Raw'],
        modalities: ['full_power'],
        bodyweightKg: 61.4,
        declaredWeightClass: '67,5',
        firstMeet: false,
        competitionBestTotalKg: 310,
        channel: 'bank_transfer',
        collected: false,
      }),
    )
  })

  it('sin torneos abiertos lo dice y no deja enviar', () => {
    render(
      <I18nProvider>
        <ManualRegistrationDialog events={[]} canSettle onClose={() => {}} />
      </I18nProvider>,
    )
    expect(screen.getByText('No hay torneos con la lista abierta para anotar.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Inscribir' })).disabled).toBe(true)
  })
})
