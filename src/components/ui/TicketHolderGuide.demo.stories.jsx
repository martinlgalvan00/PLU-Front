import '../../styles/pages/account.css'
import BuyerTicketsWallet from './BuyerTicketsWallet.jsx'
import PublicEventSchedule from './PublicEventSchedule.jsx'
import { normalizePublicSchedule } from '../../lib/publicSchedule.js'

/**
 * Pantallas para grabar los videos de "Cómo usar tu entrada"
 * (`scripts/record-ticket-tutorial.mjs`). Personas, códigos y cronograma son
 * ficticios: el cronograma es un ejemplo con fechas que no son las de ningún
 * torneo, y el video lo dice. No corre en los tests.
 */
export default {
  title: 'Demo/TutorialEntrada',
  parameters: { layout: 'fullscreen' },
  tags: ['!test', '!autodocs'],
}

const EVENT = {
  title: 'Pitbull Classic 2026',
  slug: 'pitbull-classic-2026',
  date: '12 y 13 de diciembre',
  venue: 'La Troupé multieventos',
}

const DAYS = [
  { id: 'day-1', label: 'Día 1', date: '2026-12-12', dayIndex: 0 },
  { id: 'day-2', label: 'Día 2', date: '2026-12-13', dayIndex: 1 },
]

function demoTicket(overrides) {
  return {
    attendeeDni: '30000000',
    credentialState: 'live',
    status: 'pagada',
    eventSlug: EVENT.slug,
    eventTitle: EVENT.title,
    accessDays: DAYS,
    isPrimaryCredential: true,
    ticketTypeName: 'PÚBLICO GENERAL 2 DÍAS',
    credentialScopes: ['gate_tickets'],
    ...overrides,
  }
}

const frame = (children) => (
  <div
    style={{ width: '100%', maxWidth: 420, margin: '0 auto', padding: 16, boxSizing: 'border-box' }}
  >
    {children}
  </div>
)

/** Una compra para dos: cada persona con su QR y su código de puerta. */
export const Entrada = {
  render: () =>
    frame(
      <BuyerTicketsWallet
        orderStatus="aprobado"
        event={EVENT}
        tickets={[
          demoTicket({
            id: 'guide-1',
            attendeeName: 'Lucía Ferraro',
            ticketCode: 'TCK-00012',
            gateCode: 'R8T-2WX',
            qrToken: 'e7777777-7777-4777-8777-777777777777',
            bundleId: 'guide-1',
          }),
          demoTicket({
            id: 'guide-2',
            attendeeName: 'Martín Ferraro',
            attendeeDni: '30000001',
            ticketCode: 'TCK-00013',
            gateCode: 'H6N-4KV',
            qrToken: 'e8888888-8888-4888-8888-888888888888',
            bundleId: 'guide-2',
          }),
        ]}
      />,
    ),
}

/**
 * Entrada de entrenador: dos QR de la misma compra. Espectador abre la puerta
 * general y ENTRENADOR la entrada en calor.
 */
export const Entrenador = {
  render: () =>
    frame(
      <BuyerTicketsWallet
        orderStatus="aprobado"
        event={EVENT}
        tickets={[
          demoTicket({
            id: 'guide-coach-2',
            attendeeName: 'Tomás Gómez',
            ticketCode: 'TCK-00031',
            gateCode: 'K4M-7QP',
            qrToken: 'c6666666-6666-4666-8666-666666666666',
            bundleId: 'guide-coach',
            ticketTypeName: 'ENTRENADOR 1 DÍA',
            credentialLabel: 'ENTRENADOR',
            credentialScopes: ['athletes_coaches'],
          }),
          demoTicket({
            id: 'guide-coach-1',
            attendeeName: 'Tomás Gómez',
            ticketCode: 'TCK-00030',
            gateCode: 'P9R-3XT',
            qrToken: 'c5555555-5555-4555-8555-555555555555',
            bundleId: 'guide-coach',
            isPrimaryCredential: false,
            ticketTypeName: 'ENTRENADOR 1 DÍA',
            credentialLabel: 'Espectador',
            credentialScopes: ['gate_tickets'],
          }),
        ]}
      />,
    ),
}

/** Pase de un día a elegir, todavía sin usar: PDF y cambio de día. */
export const SinSenal = {
  render: () =>
    frame(
      <BuyerTicketsWallet
        orderStatus="aprobado"
        event={EVENT}
        onChangeDay={async () => {}}
        tickets={[
          demoTicket({
            id: 'guide-day',
            attendeeName: 'Lucía Ferraro',
            ticketCode: 'TCK-00014',
            gateCode: 'K4M-7QP',
            qrToken: 'e9999999-9999-4999-8999-999999999999',
            bundleId: 'guide-day',
            ticketTypeName: 'PÚBLICO GENERAL 1 DÍA',
            validityMode: 'first_entry_day',
            dayChange: {
              state: 'open',
              deadline: '2026-12-10',
              options: DAYS,
            },
          }),
        ]}
      />,
    ),
}

const at = (date, time) => `${date}T${time}:00.000-03:00`
const session = (name, platformId, date, weighIn, start, rest) => ({
  name,
  platformId,
  weighInAt: at(date, weighIn),
  startsAt: at(date, start),
  ...rest,
})

/** Cronograma de ejemplo (dos tablados, dos días). Composición por tanda, sin nombres. */
const EXAMPLE = normalizePublicSchedule({
  enabled: true,
  platforms: [
    { id: 'p1', name: 'Tablado 1', sortOrder: 0 },
    { id: 'p2', name: 'Tablado 2', sortOrder: 1 },
  ],
  days: [
    {
      dayIndex: 0,
      label: 'Día 1',
      date: '2030-03-09',
      sessions: [
        session('Tanda A', 'p1', '2030-03-09', '08:00', '10:00', {
          athleteCount: 12,
          sexes: ['Femenino'],
          categories: ['Raw'],
          divisions: ['Open'],
          weightMin: 52,
          weightMax: 63,
          ageMin: 19,
          ageMax: 34,
        }),
        session('Tanda B', 'p2', '2030-03-09', '08:00', '10:00', {
          athleteCount: 11,
          sexes: ['Masculino'],
          categories: ['Raw'],
          divisions: ['Junior'],
          weightMin: 66,
          weightMax: 83,
          ageMin: 18,
          ageMax: 23,
        }),
        session('Tanda C', 'p1', '2030-03-09', '11:00', '13:00', {
          athleteCount: 10,
          sexes: ['Masculino'],
          categories: ['Raw'],
          divisions: ['Open'],
          weightMin: 93,
          weightMax: 120,
          ageMin: 22,
          ageMax: 39,
        }),
      ],
    },
    {
      dayIndex: 1,
      label: 'Día 2',
      date: '2030-03-10',
      sessions: [
        session('Tanda D', 'p1', '2030-03-10', '08:00', '10:00', {
          athleteCount: 9,
          sexes: ['Femenino'],
          categories: ['Raw With Wraps'],
          divisions: ['Open'],
          weightMin: 57,
          weightMax: 72,
          ageMin: 24,
          ageMax: 38,
        }),
      ],
    },
  ],
})

export const Cronograma = {
  render: () => (
    <div
      style={{
        width: '100%',
        maxWidth: 420,
        margin: '0 auto',
        padding: '20px 16px',
        boxSizing: 'border-box',
      }}
    >
      <PublicEventSchedule schedule={EXAMPLE} />
    </div>
  ),
}
