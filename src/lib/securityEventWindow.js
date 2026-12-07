import {
  addCalendarDay,
  argentinaMidnight,
  competitorAccessWindowKey,
} from './ticketValidityPolicy.js'

export function securityEventClosesAt(event) {
  let lastDay = null
  for (const { date } of event?.eventDays ?? []) {
    if (date && (!lastDay || date > lastDay)) lastDay = date
  }
  if (!lastDay) {
    // Sin jornadas ni fin no hay cierre conocido. Caer a `startsAt` cerraba la
    // puerta de un evento de varios días a la medianoche del primero (y el job
    // desactivaba y purgaba al equipo). El acceso de cada cuenta vence igual.
    const endpoint = event?.endsAt
    const time = endpoint ? new Date(endpoint) : null
    if (!time || !Number.isFinite(time.getTime())) return null
    lastDay = competitorAccessWindowKey(time).slice('event_day:'.length)
  }
  return argentinaMidnight(addCalendarDay(lastDay))
}
