import { fn } from 'storybook/test'
import AccountHomeSection from './AccountHomeSection.jsx'
import '../../styles/pages/design-phase2.css'
import '../../styles/pages/account.css'

/** Inicio de la cuenta con datos ficticios (sin API). */

const ATHLETE = {
  id: 'ath-story-home',
  fullName: 'Martina Rivas',
  credentialToken: 'PLU-ARG-2026-001',
  documentId: '30111222',
  birthDate: '1996-04-18',
  email: 'martina.rivas@example.com',
  phone: '+54 9 221 300-1188',
}

const MEMBERSHIP = {
  id: 'mem-story-home',
  status: 'activa',
  memberCode: 'PLU-ARG-2026-001',
  startDate: '2026-01-15',
  expirationDate: '2027-01-31',
}

const REGISTRATIONS = [
  {
    id: 'reg-story-home',
    status: 'confirmada',
    event: 'Pitbull Classic',
    eventSlug: 'pitbull-classic-2026',
    requiresMembership: false,
  },
]

const RESULT = {
  eventSlug: 'nacional-2026',
  eventTitle: 'Campeonato Nacional 2026',
  startsAt: '2026-11-14',
  place: 2,
  division: 'Open',
  category: '63 kg',
  bestSquatKg: 140,
  bestBenchKg: 77.5,
  bestDeadliftKg: 165,
  totalKg: 382.5,
}

export default {
  title: 'Pages/Account/AccountHomeSection',
  component: AccountHomeSection,
  args: {
    athlete: ATHLETE,
    membership: MEMBERSHIP,
    registrations: REGISTRATIONS,
    payments: [],
    onNavigateSection: fn(),
  },
}

export const ConCredencial = {}

export const ConRemeraPorElegir = {
  args: { shirtPending: true, onChooseShirt: fn(), attentionIds: ['account-membership'] },
}

export const ConResultadoYPendiente = {
  args: {
    previewResult: RESULT,
    payments: [{ id: 'p1', status: 'rechazado', progress: { action: 'retry' } }],
    attentionIds: ['account-payments', 'account-personal-data'],
  },
}

export const SinCredencial = {
  args: { membership: null, registrations: [] },
}
