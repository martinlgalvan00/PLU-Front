import { expect, fn, waitFor, within } from 'storybook/test'
import RegisterPage from './RegisterPage.jsx'

const athlete = {
  id: 'storybook-athlete',
  fullName: 'Ana Torres',
  documentId: '30111222',
  email: 'ana.torres@plu.test',
  emailVerifiedAt: '2026-01-01T00:00:00.000Z',
  birthDate: '1999-11-03',
  sex: 'Femenino',
  gym: 'Maximal Strength Club',
  phone: '+54 9 11 2500 7894',
  country: 'Argentina',
  province: 'Buenos Aires',
  city: 'Quilmes',
  credentialToken: 'a4f1c0de-0000-4000-8000-000000000001',
}

const comboEvent = {
  slug: 'pitbull-classic-2026',
  title: 'Pitbull Classic 2026',
  price: 75000,
  currency: 'ARS',
  requiresMembership: true,
  comboOffer: {
    id: 'combo-story',
    active: true,
    price: 120000,
    currency: 'ARS',
    startsAt: '2020-01-01T00:00:00-03:00',
    endsAt: '2099-12-31T23:59:59-03:00',
  },
}

export default {
  title: 'Pages/Registro/Combo afiliacion e inscripcion',
  component: RegisterPage,
  parameters: { layout: 'fullscreen' },
  args: {
    athlete,
    createdOrder: null,
    event: comboEvent,
    flow: 'competition',
    form: {
      division: 'Open',
      category: 'Raw',
      estimatedWeight: '83',
      paymentMethod: 'mercado_pago',
    },
    memberships: [],
    registrations: [],
    total: 75000,
    onNavigate: fn(),
    onSubmit: fn(async () => ({})),
    onUpdateForm: fn(),
  },
}

export const OfertaVigente = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('radio', { name: /afiliaci/i })).toBeChecked()
    // El CTA arranca deshabilitado hasta que resuelve el chequeo de tanda
    // privada (`fetchRegistrationAccessRequirements`, sin backend en Storybook).
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: /continuar al pago/i })).toBeEnabled(),
    )
  },
}

/**
 * Torneo que pide "¿Quién es tu entrenador/a?" (p. ej. Virtus): sin backend,
 * se simulan los requisitos del checkout y el buscador de la base.
 */
function mockCoachRequirementApis() {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input)
    const json = (body) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    if (url.includes('/api/athletes/me/registration-access-requirements')) {
      return json({
        membership: false,
        registration: false,
        asksCoach: true,
        membershipEnabled: true,
        registrationEnabled: true,
      })
    }
    if (url.includes('/api/athletes/me/coach-search')) {
      return json({
        results: [
          { id: 'coach-1', full_name: 'Emanuel Castelli', gym: 'Fuerza Sur', city: 'CABA', coached_count: 12 },
          { id: 'coach-2', full_name: 'Emilia Zarzuela', gym: null, city: 'Rosario', coached_count: 0 },
        ],
      })
    }
    return originalFetch(input, options)
  }
  return () => {
    globalThis.fetch = originalFetch
  }
}

export const TorneoPideEntrenador = {
  args: {
    event: { ...comboEvent, slug: 'virtus-open-2027', title: 'Virtus Open 2027', comboOffer: null },
  },
  beforeEach: () => mockCoachRequirementApis(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const coach = await canvas.findByRole('combobox', { name: /tu entrenador/i })
    await expect(coach).toBeEnabled()
    // La sección entra con una animación de opacidad: se espera a que termine.
    await waitFor(() => expect(canvas.getByText(/lo validamos con vos en el pesaje/i)).toBeVisible())
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: /continuar al pago/i })).toBeEnabled(),
    )
    canvas.getByRole('button', { name: /continuar al pago/i }).click()
    // Sin respuesta no se crea la orden: el error queda en el campo.
    await waitFor(() =>
      expect(canvas.getAllByText(/contanos quién te entrena/i).length).toBeGreaterThan(0),
    )
  },
}

export const TorneoPideEntrenadorRespondido = {
  args: {
    event: { ...comboEvent, slug: 'virtus-open-2027', title: 'Virtus Open 2027', comboOffer: null },
    athlete: {
      ...athlete,
      coachAthleteId: 'coach-1',
      coachName: 'Emanuel Castelli',
      coachAnsweredAt: '2026-11-20T10:00:00.000Z',
      coachQuestionEnabled: true,
    },
  },
  beforeEach: () => mockCoachRequirementApis(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Vinculado a alguien de la base: su tarjeta (con "Cambiar"), no el input.
    const coach = await canvas.findByRole('group', { name: /tu entrenador/i })
    await expect(coach).toHaveTextContent('Emanuel Castelli')
    await expect(within(coach).getByRole('button', { name: /Cambiar/ })).toBeInTheDocument()
  },
}
