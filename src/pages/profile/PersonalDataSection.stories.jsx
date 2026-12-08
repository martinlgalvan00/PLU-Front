import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import '../../styles/pages/account.css'
import PersonalDataSection from './PersonalDataSection.jsx'

const athlete = {
  id: 'storybook-athlete',
  fullName: 'Agustín Di Santo',
  documentId: '44545980',
  birthDate: '2002-11-03',
  country: 'Argentina',
  email: 'agus@example.com',
  phone: '1155551234',
  city: 'Banfield',
  province: 'Buenos Aires',
  gym: 'Maximal Strength Club',
  sex: 'Masculino',
  division: 'Open',
  category: 'Raw',
  estimatedWeight: 90,
  instagramHandle: 'agus.power',
  bestTotalKg: 625.5,
  emergencyContactName: '',
  emergencyContactPhone: '',
}

export default {
  title: 'Pages/Account/PersonalDataSection',
  component: PersonalDataSection,
  parameters: { layout: 'fullscreen' },
  args: {
    athlete,
    onUpdateProfile: fn(async () => ({})),
    onUpdatePhoto: fn(async () => ({})),
    onRemovePhoto: fn(async () => ({})),
  },
  decorators: [
    (Story) => (
      <div className="page page--design account-page--design">
        <div className="account-sections">
          <div className="account-tab-panel">
            <Story />
          </div>
        </div>
      </div>
    ),
  ],
}

export const Default = {}

export const LongDocumentId = {
  args: {
    athlete: {
      ...athlete,
      documentId: 'STAFF-660583de-002b-4408-aa10-94fc4f521f0b',
    },
  },
}

export const MissingOfficial = {
  args: {
    athlete: {
      ...athlete,
      country: '',
      birthDate: '',
      phone: '',
      city: '',
      province: '',
      gym: '',
      sex: '',
      division: '',
      category: '',
      estimatedWeight: '',
    },
  },
}

export const MobileProgressiveDisclosure = {
  parameters: {
    viewport: { defaultViewport: 'mobile2' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: /Open · Raw · 90 kg/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    const sportsSummary = canvas.getByRole('button', { name: /Equipo/ })

    await expect(sportsSummary).toBeTruthy()
    await expect(sportsSummary).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(sportsSummary)
    await expect(sportsSummary).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(canvas.getByLabelText(/Gimnasio o equipo/)).toBeVisible())
  },
}

export const LegajoAfiliado = {
  args: {
    showMemberDocuments: true,
    onUploadDocument: fn(async () => ({})),
    athlete: {
      ...athlete,
      documents: [
        {
          kind: 'dni_front',
          contentType: 'image/jpeg',
          originalName: 'frente.jpg',
          uploadedAt: '2026-08-20T18:04:00.000Z',
        },
        {
          kind: 'dni_back',
          contentType: 'application/pdf',
          originalName: 'dorso.pdf',
          uploadedAt: '2026-08-20T18:05:00.000Z',
        },
      ],
    },
  },
}

export const ExclusiveAccordion = {
  args: {
    athlete: {
      ...athlete,
      phone: '',
      city: '',
      province: '',
      gym: '',
      division: '',
      category: '',
      estimatedWeight: '',
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const contact = canvas.getByRole('button', { name: /Contacto Email, teléfono y ubicación/ })
    const competition = canvas.getByRole('button', { name: /^Competencia/ })
    const sports = canvas.getByRole('button', { name: /^Equipo/ })

    await expect(contact).toHaveAttribute('aria-expanded', 'true')
    await expect(competition).toHaveAttribute('aria-expanded', 'false')

    await userEvent.click(competition)
    await expect(competition).toHaveAttribute('aria-expanded', 'true')
    await expect(contact).toHaveAttribute('aria-expanded', 'false')

    await userEvent.click(canvas.getByRole('button', { name: 'Gimnasio o equipo' }))
    await expect(sports).toHaveAttribute('aria-expanded', 'true')
    await expect(competition).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(canvas.getByLabelText(/Gimnasio o equipo/)).toBeVisible())
  },
}

/**
 * Con la pregunta del entrenador habilitada (20271204100000) y sin responder:
 * el campo es obligatorio, con "Me entreno solo/a" y la nota de validación.
 */
export const EntrenadorSinResponder = {
  args: {
    athlete: { ...athlete, coachQuestionEnabled: true, coachAnsweredAt: null, coachName: '' },
  },
}

/** Respondido con una persona de la base: queda vinculado. */
export const EntrenadorVinculado = {
  args: {
    athlete: {
      ...athlete,
      coachQuestionEnabled: true,
      coachAnsweredAt: '2026-12-03T12:00:00.000Z',
      coachAthleteId: 'coach-1',
      coachName: 'Emanuel Castelli',
    },
  },
}

/** Grupo Deportivo abierto: "Entrenador/a" y, debajo, el switch "Soy entrenador/a". */
export const SoyEntrenador = {
  args: {
    athlete: {
      ...athlete,
      coachQuestionEnabled: true,
      coachAvailabilityEnabled: true,
      isCoach: true,
    },
  },
  play: async ({ canvasElement }) => {
    const sports = canvasElement.querySelector('[aria-controls="account-sports-fields"]')
    await userEvent.click(sports)
    const canvas = within(canvasElement)
    await waitFor(() =>
      expect(canvas.getByRole('switch', { name: 'Soy entrenador/a' })).toBeVisible(),
    )
  },
}
