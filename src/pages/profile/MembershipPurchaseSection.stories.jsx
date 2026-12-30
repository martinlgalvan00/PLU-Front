// `account.css` está acotado a la ruta del perfil (lo importa
// AthleteProfilePage, no el entry global), igual que las stories hermanas.
import '../../styles/pages/account.css'
import { expect, userEvent, within } from 'storybook/test'
import MembershipPurchaseSection from './MembershipPurchaseSection.jsx'

/**
 * El recorrido de afiliación en Mi cuenta: ficha → documentos → pago →
 * credencial. Cada story deja a la persona en un paso distinto; el indicador
 * de pasos de la portada tiene que coincidir con la compuerta que se ve abajo.
 */

const ATHLETE = {
  id: 'ath-story',
  fullName: 'Agustín Di Santo',
  documentId: '30111222',
  sex: 'Masculino',
  birthDate: '1994-04-12',
  phone: '1112345678',
  country: 'Argentina',
  province: 'Buenos Aires',
  city: 'Banfield',
  photoUrl: null,
  credentialToken: 'a4f1c0de-0000-4000-8000-000000000001',
  documents: [],
}

const DNI_UPLOADED = [
  { kind: 'dni_front', uploadedAt: '2026-12-01T12:00:00Z', contentType: 'image/jpeg' },
  { kind: 'dni_back', uploadedAt: '2026-12-01T12:01:00Z', contentType: 'image/jpeg' },
]

/** Sin backend: planes y requisitos del checkout responden fijos. */
function mockMembershipApis(shirts = []) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input)
    const json = (body) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    if (url.includes('/api/payments/plans')) {
      return json({
        plans: [
          {
            code: 'plu-annual',
            name: 'Afiliación anual',
            price: 75000,
            currency: 'ARS',
            billingFrequency: 'annual',
            collectionMode: 'one_time',
          },
        ],
      })
    }
    if (url.includes('/api/athletes/me/registration-access-requirements')) {
      return json({
        membership: false,
        registration: false,
        membershipEnabled: true,
        registrationEnabled: true,
      })
    }
    if (url.includes('/api/athletes/me/membership-shirts')) {
      if (options.method === 'PUT') {
        return json({ shirt: { ...JSON.parse(options.body), scheduled: false, deliveredAt: null } })
      }
      return json({ available: true, shirts })
    }
    if (url.includes('/api/')) return json({})
    return originalFetch(input, options)
  }
  return () => {
    globalThis.fetch = originalFetch
  }
}

export default {
  title: 'Pages/Account/MembershipPurchaseSection',
  component: MembershipPurchaseSection,
  parameters: { layout: 'fullscreen' },
  beforeEach: () => mockMembershipApis(),
  args: {
    athlete: ATHLETE,
    membership: null,
    onUploadDocument: async () => ({}),
    onSaveMembershipFile: async () => ({}),
  },
  decorators: [
    (Story) => (
      <div className="account-page--design" style={{ maxWidth: 960, margin: '0 auto' }}>
        <div className="account-main">
          <Story />
        </div>
      </div>
    ),
  ],
}

/** Falta la ficha (sin teléfono): paso 1. */
export const FichaPendiente = {
  args: { athlete: { ...ATHLETE, phone: '' } },
  play: async ({ canvasElement }) => {
    const steps = within(canvasElement).getByRole('list', { name: /pasos para afiliarte/i })
    await expect(within(steps).getByText('Ficha').closest('li')).toHaveAttribute(
      'aria-current',
      'step',
    )
  },
}

/** Ficha completa, sin DNI: paso 2, con el legajo para subir. */
export const DniPendiente = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const steps = canvas.getByRole('list', { name: /pasos para afiliarte/i })
    await expect(within(steps).getByText('Legajo').closest('li')).toHaveAttribute(
      'aria-current',
      'step',
    )
    await expect(canvas.getByRole('heading', { name: 'Subí el DNI para pagar' })).toBeVisible()
  },
}

/** DNI subido: paso 3, el pago. */
export const ListoParaPagar = {
  args: { athlete: { ...ATHLETE, documents: DNI_UPLOADED } },
  play: async ({ canvasElement }) => {
    const steps = within(canvasElement).getByRole('list', { name: /pasos para afiliarte/i })
    await expect(within(steps).getByText('Pago').closest('li')).toHaveAttribute(
      'aria-current',
      'step',
    )
  },
}

const SEASON = String(new Date().getFullYear())
const ACTIVE_MEMBERSHIP = {
  id: 'mem-story',
  athleteId: ATHLETE.id,
  memberCode: `PLU-ARG-${SEASON}-00000014`,
  year: SEASON,
  status: 'activa',
  startDate: `${SEASON}-01-01`,
  expirationDate: `${Number(SEASON) + 1}-12-31`,
}

function memberStory(shirts, play) {
  return {
    beforeEach: () => mockMembershipApis(shirts),
    args: { athlete: { ...ATHLETE, documents: DNI_UPLOADED }, membership: ACTIVE_MEMBERSHIP },
    decorators: [
      (Story) => (
        <div className="account-sections">
          <div className="account-tab-panel">
            <Story />
          </div>
        </div>
      ),
    ],
    play,
  }
}

const SHIRT = { season: SEASON, scheduled: false, size: null, deliveredAt: null }

/** Afiliado vigente: elige y guarda el talle de la remera sin cargo. */
export const RemeraSinTalle = memberStory([SHIRT])

export const RemeraElegirTalle = memberStory([SHIRT], async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const save = await canvas.findByRole('button', { name: 'Guardar talle' })
  await expect(save).toBeDisabled()
  await userEvent.click(canvas.getByText('XL'))
  await userEvent.click(save)
  await expect(await canvas.findByText('Talle XL guardado')).toBeVisible()
  await expect(canvas.getByRole('button', { name: 'Cambiar talle' })).toHaveFocus()
})

export const RemeraEntregada = memberStory([
  { ...SHIRT, size: 'L', deliveredAt: `${SEASON}-01-10T15:00:00Z` },
  { ...SHIRT, season: String(Number(SEASON) + 1), scheduled: true, size: 'L' },
])
