import { fn } from 'storybook/test'
import AthleteProfilePage from './AthleteProfilePage.jsx'
import { markCredentialMergePlayed } from '../lib/credentialMerge.js'

/**
 * La cuenta del atleta entera, en modo demo (sin pedidos a la API), con una
 * persona ficticia afiliada e inscripta. Sirve para auditar el perfil como se
 * ve en la app: cabecera, cinta de secciones y cada panel.
 */

const ATHLETE = {
  id: 'ath-story-profile',
  fullName: 'Martina Rivas',
  documentId: '30111222',
  birthDate: '1996-04-18',
  country: 'Argentina',
  email: 'martina.rivas@example.com',
  phone: '+54 9 221 300-1188',
  city: 'La Plata',
  province: 'Buenos Aires',
  gym: 'Maximal Power',
  sex: 'Femenino',
  division: 'Open',
  category: 'Raw',
  estimatedWeight: 63,
  instagramHandle: 'martina.lifts',
  bestTotalKg: 382.5,
  emergencyContactName: 'Laura Rivas',
  emergencyContactPhone: '+54 9 221 300-4455',
  credentialToken: 'PLU-ARG-2026-001',
  photoUrl: null,
  emailVerified: true,
}

const MEMBERSHIP = {
  id: 'mem-story-profile',
  athleteId: ATHLETE.id,
  memberCode: 'PLU-ARG-2026-001',
  status: 'activa',
  year: 2026,
  startDate: '2026-01-15',
  expirationDate: '2027-01-31',
  qrToken: 'PLU-ARG-2026-001',
}

// Torneo a tres semanas de hoy: la cuenta regresiva muestra un número creíble.
const NEXT_MEET = new Date(Date.now() + 21 * 24 * 60 * 60 * 1000)
const NEXT_MEET_ISO = NEXT_MEET.toISOString().slice(0, 10)

const EVENTS = [
  {
    slug: 'pitbull-classic-2026',
    title: 'Pitbull Classic',
    status: 'inscripcion_abierta',
    dateISO: NEXT_MEET_ISO,
    date: NEXT_MEET.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }).toUpperCase(),
    venue: 'Club Atlético',
    location: 'CABA',
    requiresMembership: false,
    price: 75000,
    pricing: { membership: 75000, registration: 75000 },
  },
]

const REGISTRATIONS = [
  {
    id: 'reg-story-profile',
    athleteId: ATHLETE.id,
    eventSlug: 'pitbull-classic-2026',
    eventTitle: 'Pitbull Classic',
    status: 'confirmada',
    division: 'Open',
    weightClass: '63',
  },
]

const PAYMENTS = [
  {
    id: 'pay-story-profile',
    athleteId: ATHLETE.id,
    conceptType: 'membership',
    concept: 'Afiliación 2026',
    amount: 75000,
    status: 'aprobado',
    createdAt: '2026-01-15T12:00:00.000Z',
  },
]

export default {
  title: 'Pages/Account/AthleteProfilePage',
  component: AthleteProfilePage,
  parameters: { layout: 'fullscreen' },
  // La primera vez con QR emitido la cuenta abre en la credencial (acuse de
  // emisión); acá se marca visto para que cada historia abra su pestaña.
  loaders: [async () => markCredentialMergePlayed(ATHLETE.id, MEMBERSHIP.id)],
  args: {
    athlete: ATHLETE,
    memberships: [MEMBERSHIP],
    registrations: REGISTRATIONS,
    payments: PAYMENTS,
    events: EVENTS,
    session: { role: 'athlete_plu', athleteId: ATHLETE.id, name: ATHLETE.fullName },
    demoMode: true,
    onNavigate: fn(),
    onSelectEvent: fn(),
    onUpdateProfile: fn(async () => ({})),
    onUpdatePhoto: fn(async () => ({})),
    onRemovePhoto: fn(async () => ({})),
    onUploadDocument: fn(async () => ({})),
    onSaveMembershipFile: fn(async () => ({})),
    onActivateMembership: fn(),
    onCancelMembership: fn(),
    onStartMembershipPayment: fn(async () => ({})),
    onStartOfferPayment: fn(async () => ({})),
    onReadProfileNotice: fn(),
    onDismissProfileNotice: fn(),
    onSaveCoach: fn(async () => ({})),
  },
}

export const Inicio = { args: { initialTab: 'account-home' } }
export const Credencial = { args: { initialTab: 'account-qr' } }
export const Torneos = { args: { initialTab: 'account-events' } }
export const Pagos = { args: { initialTab: 'account-payments' } }
export const Afiliacion = { args: { initialTab: 'account-membership' } }
