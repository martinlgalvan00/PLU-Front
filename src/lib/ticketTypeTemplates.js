/**
 * Plantillas de tipo de entrada — PLU ARG
 *
 * Armar un tipo desde cero obliga a decidir días, modo de acceso y credenciales
 * antes de poner un precio, y hay combinaciones que se repiten en cada evento:
 * público o entrenador, un día a elección, todos los días o uno solo. Una
 * plantilla precarga esa parte estructural; el nombre y el precio los pone la
 * persona.
 *
 * Vive en `lib/` (no en el editor) porque decide qué abre cada entrada, que es
 * regla de negocio: la misma combinación de días + modo + credenciales tiene que
 * salir igual desde cualquier pantalla.
 */

import { coachTicketCredentials, defaultTicketCredential } from './ticketCredentials.js'
import {
  TICKET_ACCESS_POLICY_MODE,
  TICKET_ACCESS_USAGE_MODE,
  ticketTypeDaysUsagePatch,
} from './ticketValidityPolicy.js'

export const TICKET_TEMPLATE_AUDIENCE = Object.freeze({
  GENERAL: 'general',
  COACH: 'coach',
})

export const TICKET_TEMPLATE_SCOPE = Object.freeze({
  /** Un día a elección (el comprador o la puerta lo fijan). */
  CHOICE: 'choice',
  /** Todas las jornadas del evento. */
  ALL: 'all',
  /** Una jornada fija. */
  DAY: 'day',
})

/** Tipo en blanco: lo que se crea al agregar sin plantilla. */
export function emptyTicketType(index) {
  return {
    name: '',
    description: '',
    price: 0,
    // Vacío: sin precio manual propio, transferencia y efectivo cobran igual
    // que Mercado Pago (comportamiento de siempre). Poner 0 sería inválido.
    manualPrice: '',
    // Vacío: sin USD propio el checkout convierte el precio en pesos, que es
    // el comportamiento de siempre. Poner 0 sería un precio inválido.
    wisePrice: '',
    // Vacías: hereda la ventana del evento.
    salesOpensAt: '',
    salesClosesAt: '',
    validityMode: TICKET_ACCESS_POLICY_MODE.EVENT_DAYS,
    validityDurationMinutes: null,
    accessUsageMode: TICKET_ACCESS_USAGE_MODE.ONCE_TOTAL,
    quota: null,
    sortOrder: index,
    active: true,
    dayIndexes: [],
    includedAddonIds: [],
    // Null: hereda los medios de cobro del evento, que es lo que hacían todas
    // las entradas antes de que el tipo pudiera tener los suyos.
    paymentChannels: null,
    // Un tipo nuevo arranca emitiendo la credencial de siempre: sin ninguna
    // vendería una entrada que no abre nada.
    credentials: [defaultTicketCredential()],
  }
}

function sortedDayIndexes(eventDays) {
  return (Array.isArray(eventDays) ? eventDays : [])
    .map((day) => day?.dayIndex)
    .filter((value) => Number.isInteger(value))
    .sort((a, b) => a - b)
}

/**
 * Plantillas que tienen sentido para este evento. Con una sola jornada "un día a
 * elección" y "solo Día 1" no se distinguen de "todo el evento": queda una.
 * Sin jornadas no hay nada que precargar y el editor ofrece sólo el tipo en blanco.
 */
export function availableTicketTemplates(eventDays) {
  const days = (Array.isArray(eventDays) ? eventDays : []).filter((day) =>
    Number.isInteger(day?.dayIndex),
  )
  if (days.length === 0) return []
  const scopes =
    days.length === 1
      ? [{ scope: TICKET_TEMPLATE_SCOPE.ALL }]
      : [
          { scope: TICKET_TEMPLATE_SCOPE.CHOICE },
          { scope: TICKET_TEMPLATE_SCOPE.ALL },
          ...days.map((day) => ({
            scope: TICKET_TEMPLATE_SCOPE.DAY,
            dayIndex: day.dayIndex,
            dayLabel: String(day.label ?? '').trim() || `#${day.dayIndex + 1}`,
          })),
        ]
  return [TICKET_TEMPLATE_AUDIENCE.GENERAL, TICKET_TEMPLATE_AUDIENCE.COACH].flatMap((audience) =>
    scopes.map((scope) => ({ audience, dayCount: days.length, ...scope })),
  )
}

/**
 * Parte estructural del tipo (todo menos nombre, descripción y precio, que
 * dependen del idioma y de la persona). Devuelve `null` si la plantilla no
 * aplica a este evento.
 */
export function ticketTemplatePatch(template, eventDays) {
  const dayIndexes = sortedDayIndexes(eventDays)
  if (!template || dayIndexes.length === 0) return null

  const credentials =
    template.audience === TICKET_TEMPLATE_AUDIENCE.COACH
      ? coachTicketCredentials()
      : [defaultTicketCredential()]

  if (template.scope === TICKET_TEMPLATE_SCOPE.CHOICE) {
    if (dayIndexes.length < 2) return null
    return {
      validityMode: TICKET_ACCESS_POLICY_MODE.FIRST_ENTRY_DAY,
      validityDurationMinutes: null,
      dayIndexes,
      accessUsageMode: TICKET_ACCESS_USAGE_MODE.ONCE_TOTAL,
      credentials,
    }
  }

  if (template.scope === TICKET_TEMPLATE_SCOPE.DAY) {
    if (!dayIndexes.includes(template.dayIndex)) return null
    return {
      validityMode: TICKET_ACCESS_POLICY_MODE.EVENT_DAYS,
      validityDurationMinutes: null,
      ...ticketTypeDaysUsagePatch(
        { validityMode: TICKET_ACCESS_POLICY_MODE.EVENT_DAYS },
        [template.dayIndex],
      ),
      credentials,
    }
  }

  return {
    validityMode: TICKET_ACCESS_POLICY_MODE.EVENT_DAYS,
    validityDurationMinutes: null,
    ...ticketTypeDaysUsagePatch(
      { validityMode: TICKET_ACCESS_POLICY_MODE.EVENT_DAYS },
      dayIndexes,
    ),
    credentials,
  }
}

/** Tipo completo desde una plantilla; `copy` aporta nombre y descripción ya traducidos. */
export function buildTicketTypeFromTemplate(template, { eventDays, index, copy = {} }) {
  const patch = ticketTemplatePatch(template, eventDays)
  if (!patch) return null
  return {
    ...emptyTicketType(index),
    ...patch,
    name: String(copy.name ?? ''),
    description: String(copy.description ?? ''),
  }
}
