import { ArrowRight } from 'lucide-react'
import GateGuide from './GateGuide.jsx'
import { useGateGuideCopy } from './useGateGuideCopy.js'

/**
 * "Cómo usar tu entrada": videos para quien ya tiene su QR de espectador o de
 * entrenador. Los graba `scripts/record-ticket-tutorial.mjs`. El capítulo del
 * entrenador (dos QR: puerta general y entrada en calor) solo aparece si la
 * cuenta tiene una entrada que abre la entrada en calor.
 */
export const TICKET_GUIDE_CHAPTERS = Object.freeze([
  { id: 'comoFunciona', file: 'como-funciona' },
  { id: 'entrar', file: 'entrar' },
  { id: 'puerta', file: 'puerta' },
  { id: 'entrenador', file: 'entrenador', coachOnly: true },
  { id: 'cronograma', file: 'cronograma' },
  { id: 'sinSenal', file: 'sin-senal' },
])
const PLAIN_CHAPTERS = TICKET_GUIDE_CHAPTERS.filter((chapter) => !chapter.coachOnly)

/**
 * - `events`: los torneos de las entradas de la cuenta, para ir a su cronograma.
 * - `coach`: la cuenta tiene una entrada de entrenador.
 */
export default function TicketHolderGuide({ events = [], onNavigate = null, coach = false }) {
  const { t } = useGateGuideCopy()
  const scheduleEvents = onNavigate ? events.filter((event) => event?.slug) : []

  return (
    <GateGuide
      chapters={coach ? TICKET_GUIDE_CHAPTERS : PLAIN_CHAPTERS}
      videoBase="/tutorials/entradas"
      copyKey="ticketGuide"
      watchedKey="plu:ticket-guide:watched"
      renderExtra={(id) =>
        id === 'cronograma' && scheduleEvents.length ? (
          <div className="ticket-guide__links">
            {scheduleEvents.map((event) => (
              <button
                key={event.slug}
                type="button"
                className="ticket-guide__link"
                onClick={() => onNavigate('events', { eventSlug: event.slug })}
              >
                {t('ticketGuide.viewEvent', { event: event.title })}
                <ArrowRight size={16} aria-hidden />
              </button>
            ))}
          </div>
        ) : null
      }
    />
  )
}
