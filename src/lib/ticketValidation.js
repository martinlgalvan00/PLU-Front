/**
 * Validación de la compra de entradas, sin zod.
 *
 * Vive aparte de `validation.js` porque ese módulo arma esquemas de zod al
 * cargarse: importarlo desde el checkout de entradas sumaba ~40 KB gz de zod
 * a la página para dos funciones de JS plano. `validation.js` las re-exporta.
 */
import { TICKET_QR_VALIDITY_MODE } from './ticketValidityPolicy.js'
import { credentialZoneScopes } from './ticketCredentials.js'

/**
 * Entradas con el mismo DNI en una compra (11/12, decisión del usuario:
 * «frenar solo lo doble»). Tipos distintos valen: Público 2 Días + Entrenador
 * 1 Día es tribuna los dos días y calor uno. Del mismo tipo, hasta una por
 * día del torneo. Y no más de 4 (2 roles × 2 días). Igual que en
 * server/routes/tickets.js (assertDniLimits).
 */
export const MAX_SAME_TYPE_PER_DNI = 2
export const MAX_TICKETS_PER_DNI = 4

/**
 * Valida la lista de asistentes de una compra de entradas.
 * @param {{fullName: string, dni: string, ticketTypeId: string}[]} attendees
 * @param {string[]} validTicketTypeIds ids de ticket_types activos del evento
 */
export function validateTicketAttendees(
  attendees,
  t,
  validTicketTypeIds = [],
  { ticketTypes = [] } = {},
) {
  const errors = {}
  const msg = (key, fallback, params) => (t ? t(`validation.${key}`, params) : fallback)
  /**
   * Mismo DNI: se frena solo lo que se pagaría dos veces. Una entrada sobra
   * si otra del mismo DNI vale los dos días y abre al menos sus mismas zonas
   * (Entrenador 2 Días ya trae el QR de público; una de 2 días repetida no
   * suma nada). Las de "1 día" no tienen día fijo (valen el primer día en que
   * se usan), así que dos del mismo tipo son una por día. El error va en la
   * fila que se cargó después y el mensaje dice cuál sacar.
   */
  const typeOf = (ticketTypeId) => ticketTypes.find((type) => type?.id === ticketTypeId)
  const coversEveryDay = (ticketTypeId) =>
    typeOf(ticketTypeId)?.validityMode === TICKET_QR_VALIDITY_MODE.EVENT_DAYS
  /**
   * La de entrenador emite dos QR: el de público y el de la entrada en calor.
   * Sumarle una de público con el mismo DNI es pagar dos veces la tribuna, y
   * «alcanza con una sola de 2 días» no decía cuál sacar: el comprador borraba
   * la de entrenador y se quedaba sin calor.
   */
  const opensWarmup = (ticketTypeId) => {
    const type = typeOf(ticketTypeId)
    const scopes = Array.isArray(type?.zoneScopes)
      ? type.zoneScopes
      : credentialZoneScopes(type?.credentials)
    return scopes.includes('athletes_coaches')
  }
  const scopesOf = (ticketTypeId) => {
    const type = typeOf(ticketTypeId)
    if (!type) return null
    return Array.isArray(type.zoneScopes) ? type.zoneScopes : credentialZoneScopes(type.credentials)
  }
  // `cover` ya da todo lo que da `other`: vale los dos días y abre sus zonas.
  const includesAll = (cover, other) => {
    if (!coversEveryDay(cover)) return false
    if (cover === other) return true
    const coverScopes = scopesOf(cover)
    const otherScopes = scopesOf(other)
    if (!coverScopes || !otherScopes) return false
    return otherScopes.every((scope) => coverScopes.includes(scope))
  }
  const dniRows = new Map()

  attendees.forEach((attendee, index) => {
    if (!attendee.fullName || attendee.fullName.trim().length < 3) {
      errors[`attendee-${index}-fullName`] = msg('attendeeName', 'Ingresá nombre y apellido.')
    }
    const dni = String(attendee.dni ?? '').trim()
    if (!/^\d{7,8}$/.test(dni)) {
      errors[`attendee-${index}-dni`] = msg(
        'attendeeDni',
        'DNI inválido (7 u 8 dígitos, sin puntos).',
      )
    } else {
      const previous = dniRows.get(dni) ?? []
      const typeId = attendee.ticketTypeId
      // Otra del mismo DNI que ya da todo lo de esta, o al revés.
      const coverRow = previous.find((row) => includesAll(attendees[row]?.ticketTypeId, typeId))
      const coveredRow =
        coverRow === undefined
          ? previous.find((row) => includesAll(typeId, attendees[row]?.ticketTypeId))
          : undefined
      const sameType = previous.filter((row) => attendees[row]?.ticketTypeId === typeId)
      if (coverRow !== undefined || coveredRow !== undefined) {
        const [cover, extra] = coverRow !== undefined ? [coverRow, index] : [index, coveredRow]
        const coverType = attendees[cover]?.ticketTypeId
        const extraType = attendees[extra]?.ticketTypeId
        if (opensWarmup(coverType) && !opensWarmup(extraType)) {
          errors[`attendee-${index}-dni`] = msg(
            'attendeeDniCoachIncludes',
            `La de Entrenador ya trae el ingreso de público (2 QR). Sacá la entrada ${extra + 1}.`,
            { remove: extra + 1 },
          )
        } else {
          const other = (coverRow ?? coveredRow) + 1
          errors[`attendee-${index}-dni`] = msg(
            'attendeeDniAllDays',
            `Mismo DNI que la entrada ${other}. Si va los dos días, alcanza con una sola entrada de 2 días.`,
            { index: other },
          )
        }
      } else if (sameType.length >= MAX_SAME_TYPE_PER_DNI) {
        errors[`attendee-${index}-dni`] = msg(
          'attendeeDniEveryDay',
          `Este DNI ya tiene una entrada para cada día (entradas ${sameType[0] + 1} y ${sameType[1] + 1}).`,
          { index: sameType[0] + 1, second: sameType[1] + 1 },
        )
      } else if (previous.length >= MAX_TICKETS_PER_DNI) {
        errors[`attendee-${index}-dni`] = msg(
          'attendeeDniTooMany',
          `Este DNI ya tiene ${MAX_TICKETS_PER_DNI} entradas en esta compra.`,
          { max: MAX_TICKETS_PER_DNI },
        )
      } else {
        dniRows.set(dni, [...previous, index])
      }
    }
    if (!attendee.ticketTypeId || !validTicketTypeIds.includes(attendee.ticketTypeId)) {
      errors[`attendee-${index}-ticketTypeId`] = msg(
        'attendeeDay',
        'Seleccioná un tipo de entrada válido.',
      )
    }
  })

  return { success: Object.keys(errors).length === 0, errors }
}

/**
 * Datos de quien compra, que no son los de quien entra.
 *
 * Hasta acá no se pedían: la orden viajaba sin `buyer`, así que
 * `ticket_orders.buyer_email` quedaba en null y no había a quién mandarle la
 * entrada ni a quién avisarle cuando Finanzas la acreditaba. El comprador
 * dependía de no cerrar la pestaña -- la orden vive en `sessionStorage` -- y de
 * volver a mirarla él mismo.
 *
 * El email es el único obligatorio: es la dirección a la que va el QR. El
 * teléfono queda opcional porque sólo sirve para que Administración pueda
 * llamar si el comprobante no cierra.
 */
/** Misma regla que la regex de email de zod 4 (`z.regexes.email`), la del servidor. */
export const TICKET_BUYER_EMAIL_RE =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/

export function validateTicketBuyer(buyer, t) {
  const errors = {}
  const msg = (key, fallback) => (t ? t(`validation.${key}`) : fallback)

  const name = String(buyer?.name ?? '').trim()
  if (name.length < 3) {
    errors['buyer-name'] = msg('buyerName', 'Ingresá tu nombre y apellido.')
  }

  const email = String(buyer?.email ?? '').trim()
  // Mismo criterio que el servidor (`z.string().email()` de zod en
  // POST /api/tickets/orders). Con la regla floja de antes pasaban
  // `juan@gmail.com.`, `josé@…` o `juan@gmail.c`, y el servidor respondía
  // «Invalid email address» en el paso de pago, sin marcar el campo.
  if (!TICKET_BUYER_EMAIL_RE.test(email)) {
    errors['buyer-email'] = msg('buyerEmail', 'Ingresá un email válido: ahí te llega la entrada.')
  }

  const phone = String(buyer?.phone ?? '').trim()
  if (phone && phone.replace(/\D/g, '').length < 8) {
    errors['buyer-phone'] = msg('buyerPhone', 'Revisá el teléfono o dejalo vacío.')
  }

  return { success: Object.keys(errors).length === 0, errors }
}
