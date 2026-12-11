/**
 * Datos de la toma con el nombre del usuario (Agustín Di Santo, a su pedido
 * 11/12): división, categoría y día/tanda leídos de su inscripción real al
 * Pitbull Classic (sin categoría de peso declarada: la app no la muestra).
 * QR, código de socio y contacto siguen siendo ficticios: el video es público.
 */
export const NAME = 'Agustín Di Santo'
const ID = 'ath-story-profile'
export const ATHLETE = {
  id: ID, fullName: NAME, documentId: '30111222', birthDate: '1999-01-01', country: 'Argentina',
  email: 'agustin@ejemplo.com', phone: '', city: '', province: 'Buenos Aires', gym: '',
  sex: 'Masculino', division: 'Open', category: 'Raw', photoUrl: null, emailVerified: true,
  credentialToken: 'd4444444-4444-4444-8444-444444444444',
}
export const MEMBERSHIP = {
  id: 'mem-story-profile', athleteId: ID, memberCode: 'PLU-00421', status: 'activa', year: 2026,
  startDate: '2026-01-15', expirationDate: '2027-01-31', qrToken: 'd4444444-4444-4444-8444-444444444444',
}
export const EVENTS = [{
  id: 'ev-pitbull', slug: 'pitbull-classic-2026', title: 'Pitbull Classic', status: 'inscripcion_cerrada',
  startsAt: '2026-12-12T09:00:00-03:00', endsAt: '2026-12-13T20:00:00-03:00', dateISO: '2026-12-12',
  date: '12 DIC', venue: 'La Troupé multieventos', location: 'Banfield, Buenos Aires', requiresMembership: true,
}]
export const REGISTRATION = {
  id: 'reg-story-profile', athleteId: ID, event: 'Pitbull Classic 2026', eventTitle: 'Pitbull Classic',
  eventSlug: 'pitbull-classic-2026', eventStartsAt: '2026-12-12T09:00:00-03:00', status: 'confirmada',
  requiresMembership: true, division: 'Open', category: 'Raw', categories: ['Raw'], modalities: ['full_power'],
  schedule: {
    dayId: 'day-2', dayLabel: 'Día 2', dayDate: '2026-12-13', sessionId: 'session-2b', sessionName: 'Ronda 2.B',
    weighInAt: null, startsAt: '2026-12-13T09:00:00-03:00', platform: 'Plataforma 1',
  },
}
export const PAYMENTS = [{ id: 'pay-1', athleteId: ID, conceptType: 'registration', concept: 'Inscripción Pitbull Classic', amount: 75000, status: 'aprobado', createdAt: '2026-11-20T12:00:00.000Z' }]
export const ARGS = {
  athlete: ATHLETE, memberships: [MEMBERSHIP], registrations: [REGISTRATION], payments: PAYMENTS, events: EVENTS,
  session: { role: 'athlete_plu', athleteId: ID, name: NAME },
}
