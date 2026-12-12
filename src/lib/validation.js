import { z } from 'zod'
import { isDivisionAllowedForAge } from '../../shared/ageDivision.js'
import { isValidDeclaredTotalKg } from '../../shared/declaredMeetTotal.js'
import { isDeclaredWeightClassForSex } from '../../shared/pluWeightClasses.js'
import { validateDivisionSelection, validateModalities } from '../../shared/registrationSelection.js'
import { validateSelectionAgainstOffering } from '../../shared/eventOffering.js'
import { TICKET_QR_VALIDITY_MODE } from './ticketValidityPolicy.js'
import { credentialZoneScopes } from './ticketCredentials.js'

function todayInBuenosAires() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function buildAthleteProfileSchema(t, country) {
  const msg = (key) => (t ? t(`validation.${key}`) : undefined)
  const isoDate = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, msg('dateFormat') ?? 'Seleccioná una fecha válida.')
    .refine(
      (value) => {
        const date = new Date(`${value}T12:00:00`)
        if (Number.isNaN(date.getTime())) return false
        const [year, month, day] = value.split('-').map(Number)
        return (
          date.getFullYear() === year && date.getMonth() + 1 === month && date.getDate() === day
        )
      },
      msg('dateFormat') ?? 'Seleccioná una fecha válida.',
    )
    .refine(
      (value) => {
        return value <= todayInBuenosAires()
      },
      msg('dateFuture') ?? 'La fecha de nacimiento no puede ser futura.',
    )

  return z.object({
    fullName: z
      .string()
      .trim()
      .min(3, msg('fullName') ?? 'Ingresá tu nombre y apellido.'),
    // El alta de la API exige 7 u 8 dígitos (registerSchema en
    // server/routes/athletes.js). Antes acá también pasaban documentos
    // alfanuméricos de 6 a 20 caracteres: el wizard los daba por buenos y el
    // rechazo aparecía recién al enviar los dos pasos completos. Los
    // separadores sí se aceptan -- todo DNI físico se lee con puntos -- y el
    // servidor los limpia con el mismo criterio antes de validar.
    documentId: z
      .string()
      .trim()
      .min(1, msg('documentId') ?? 'Ingresá un documento válido.')
      .superRefine((value, ctx) => {
        const isArgentina = country === 'Argentina' || !country
        const clean = value.replace(/[.\-\s]/g, '')
        if (isArgentina) {
          if (!/^\d{7,8}$/.test(clean)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: msg('documentIdFormat') ?? 'Documento inválido. DNI: 7 u 8 dígitos.',
            })
          }
        } else {
          if (clean.length < 5 || clean.length > 20) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message:
                msg('documentIdFormatPassport') ??
                'El pasaporte o ID debe tener entre 5 y 20 caracteres.',
            })
          }
        }
      }),
    birthDate: isoDate,
    email: z
      .string()
      .trim()
      .email(msg('email') ?? 'Ingresá un correo electrónico válido.'),
    password: z.string().min(12, msg('password') ?? 'Usá al menos 12 caracteres.'),
    phone: z.string().refine(
      (value) => {
        const digits = value.replace(/\D/g, '')
        return digits.length >= 8 && digits.length <= 15
      },
      msg('phone') ?? 'Ingresá un teléfono válido con código de área.',
    ),
    country: z
      .string()
      .trim()
      .min(2, msg('country') ?? 'Ingresá tu país.'),
    province: z
      .string()
      .trim()
      .min(2, msg('province') ?? 'Ingresá tu provincia.'),
    city: z
      .string()
      .trim()
      .min(2, msg('city') ?? 'Ingresá tu ciudad.'),
    gym: z
      .string()
      .trim()
      .min(2, msg('gym') ?? 'Ingresá tu gimnasio o equipo.'),
    sex: z
      .string()
      .refine(
        (value) => ['Masculino', 'Femenino'].includes(value),
        msg('sex') ?? 'Seleccioná tu sexo competitivo.',
      ),
  })
}

function optionalDeclaredTotalField(message) {
  return z
    .string()
    .optional()
    .default('')
    .superRefine((value, ctx) => {
      if (!String(value ?? '').trim()) return
      if (!isValidDeclaredTotalKg(value)) {
        ctx.addIssue({ code: 'custom', message })
      }
    })
}

function buildCompetitionObjectSchema(t, { sex = null } = {}) {
  const msg = (key) => (t ? t(`validation.${key}`) : undefined)
  const weightClassMessage =
    msg('weightClass') ?? 'Seleccioná la categoría de peso en la que vas a competir.'

  return z.object({
    division: z.enum(['Open', 'Youth', 'Junior', 'Sub-Masters', 'Masters'], {
      message: msg('division') ?? 'Seleccioná una división válida.',
    }),
    category: z.enum(['Raw', 'Raw With Wraps', 'Single-Ply', 'Multi-Ply', 'Unlimited'], {
      message: msg('category') ?? 'Seleccioná una categoría válida.',
    }),
    declaredWeightClass: z.string().trim().refine(
      (value) => isDeclaredWeightClassForSex(sex, value),
      weightClassMessage,
    ),
    // Vacío pide el dato; con algo escrito, el rango. Un único mensaje de
    // rango para el campo vacío se leía como un error de lo que se escribió.
    estimatedWeight: z.string().superRefine((value, ctx) => {
      if (!value.trim()) {
        ctx.addIssue({
          code: 'custom',
          message: msg('weightRequired') ?? 'Ingresá tu peso corporal.',
        })
        return
      }
      const weight = Number(value.replace(',', '.').replace(/\s*kg$/i, ''))
      if (!(Number.isFinite(weight) && weight >= 10 && weight <= 250)) {
        ctx.addIssue({
          code: 'custom',
          message: msg('weight') ?? 'Ingresá un peso entre 10 y 250 kg.',
        })
      }
    }),
    paymentMethod: z.enum(['mercado_pago', 'manual_link', 'cash_pitbull', 'wise_transfer']),
    firstMeet: z.boolean().optional().default(false),
    competitionBestTotalKg: optionalDeclaredTotalField(
      msg('declaredTotal') ?? 'Ingresá un total entre 10 y 2.000 kg.',
    ),
    trainingBestTotalKg: optionalDeclaredTotalField(
      msg('declaredTotal') ?? 'Ingresá un total entre 10 y 2.000 kg.',
    ),
    // Opcionales: el formulario viejo no los manda y compite Full Power en una división.
    secondaryDivision: z.string().optional(),
    modalities: z.array(z.string()).optional(),
  })
}

/**
 * Reglas cruzadas de la selección competitiva: la segunda división tiene que
 * corresponder a la edad y distinta de la primera, las modalidades tienen que
 * ser una combinación válida (al menos una, sin Push-Pull + banco/peso muerto)
 * y, si se conoce, todo tiene que estar en lo que ofrece el evento (la misma
 * regla que aplica el servidor, para no llegar al cobro y recibir un 422).
 */
function competitionSelectionIssues(data, { birthDate, eventDate, offering = null }, msg) {
  const issues = []
  const secondary = String(data.secondaryDivision ?? '').trim()
  if (secondary) {
    const check = validateDivisionSelection({
      division: data.division,
      secondaryDivision: secondary,
      birthDate,
      referenceDate: eventDate || undefined,
    })
    const sameAsFirst = secondary === data.division
    if (!check.ok || !check.secondary || sameAsFirst) {
      issues.push({
        path: 'secondaryDivision',
        message:
          msg('divisionSecond') ?? 'Esa segunda división no está disponible para tu edad.',
      })
    }
  }
  if (Array.isArray(data.modalities)) {
    const lifts = validateModalities(data.modalities)
    if (!lifts.ok) {
      const key = {
        MODALITY_REQUIRED: ['modalityRequired', 'Elegí al menos una modalidad.'],
        MODALITY_INVALID: ['modality', 'Elegí una modalidad válida.'],
        MODALITY_COMBINATION_INVALID: [
          'modalityCombination',
          'Push-Pull ya incluye banco y peso muerto: no se combina con ellos.',
        ],
      }[lifts.code]
      issues.push({ path: 'modalities', message: msg(key[0]) ?? key[1] })
    }
  }
  if (offering) {
    const offered = validateSelectionAgainstOffering(
      {
        category: data.category,
        division: data.division,
        secondaryDivision: secondary,
        modalities: Array.isArray(data.modalities) ? data.modalities : [],
      },
      offering,
    )
    if (!offered.ok) {
      const [path, key, fallback] = {
        OFFERING_CATEGORY_UNAVAILABLE: [
          'category',
          'offeringCategory',
          'Este evento no ofrece esa categoría de competencia.',
        ],
        OFFERING_DIVISION_UNAVAILABLE: [
          offered.value === secondary && secondary !== data.division ? 'secondaryDivision' : 'division',
          'offeringDivision',
          'Este evento no ofrece esa división.',
        ],
        OFFERING_MODALITY_UNAVAILABLE: [
          'modalities',
          'offeringModality',
          'Este evento no ofrece esa modalidad.',
        ],
      }[offered.code]
      if (!issues.some((issue) => issue.path === path)) {
        issues.push({ path, message: msg(key) ?? fallback })
      }
    }
  }
  return issues
}

function buildCompetitionSchema(
  t,
  { birthDate = null, eventDate = null, sex = null, offering = null } = {},
) {
  const msg = (key) => (t ? t(`validation.${key}`) : undefined)
  return buildCompetitionObjectSchema(t, { sex }).superRefine((data, ctx) => {
    const firstMeet = data.firstMeet === true
    const totalField = firstMeet ? 'trainingBestTotalKg' : 'competitionBestTotalKg'
    if (!isValidDeclaredTotalKg(data[totalField])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [totalField],
        message: firstMeet
          ? (msg('trainingBestTotal') ?? 'Ingresá tu máximo total entrenando (entre 10 y 2.000 kg).')
          : (msg('competitionBestTotal') ??
            'Ingresá tu máximo total en competencia (entre 10 y 2.000 kg).'),
      })
    }
    for (const issue of competitionSelectionIssues(data, { birthDate, eventDate, offering }, msg)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [issue.path], message: issue.message })
    }
    if (!birthDate) return
    if (!isDivisionAllowedForAge(data.division, birthDate, eventDate || undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['division'],
        message:
          msg('divisionAge') ??
          'Esa división no corresponde a tu edad en la fecha del evento.',
      })
    }
  })
}

function divisionAgeError(t) {
  return t
    ? t('validation.divisionAge')
    : 'Esa división no corresponde a tu edad en la fecha del evento.'
}

function buildMembershipSchema() {
  return z.object({
    paymentMethod: z.enum(['mercado_pago', 'manual_link', 'cash_pitbull', 'wise_transfer']),
  })
}

/** @deprecated use buildAthleteProfileSchema(t) */
export const athleteProfileSchema = buildAthleteProfileSchema()

/** @deprecated use buildCompetitionSchema(t) */
export const competitionSchema = buildCompetitionSchema()

/** @deprecated use buildMembershipSchema() */
export const membershipSchema = buildMembershipSchema()

function formatResult(result, t) {
  if (result.success) return { success: true, data: result.data, errors: {} }
  const errors = Object.fromEntries(
    Object.entries(result.error.flatten().fieldErrors).map(([field, messages]) => [
      field,
      messages[0],
    ]),
  )
  const fallback = t ? t('validation.invalid') : 'Datos inválidos'
  return { success: false, error: Object.values(errors)[0] || fallback, errors }
}

export function validateAthleteForm(form, t) {
  return formatResult(buildAthleteProfileSchema(t, form.country).safeParse(form), t)
}

export function validateAthleteFields(form, fields, t) {
  const schema = buildAthleteProfileSchema(t, form.country)
  const shape = Object.fromEntries(
    fields.filter((field) => schema.shape[field]).map((field) => [field, schema.shape[field]]),
  )
  return formatResult(z.object(shape).safeParse(form), t)
}

export function validateCompetitionFields(form, fields, t, ageContext = {}) {
  const objectSchema = buildCompetitionObjectSchema(t, ageContext)
  const shape = Object.fromEntries(
    fields.filter((field) => objectSchema.shape[field]).map((field) => [field, objectSchema.shape[field]]),
  )
  const result = formatResult(z.object(shape).safeParse(form), t)
  if (
    result.success &&
    fields.includes('division') &&
    ageContext.birthDate &&
    !isDivisionAllowedForAge(form.division, ageContext.birthDate, ageContext.eventDate || undefined)
  ) {
    const message = divisionAgeError(t)
    return { success: false, error: message, errors: { division: message } }
  }
  if (result.success) {
    const msg = (key) => (t ? t(`validation.${key}`) : undefined)
    const issue = competitionSelectionIssues(form, ageContext, msg).find((item) =>
      fields.includes(item.path),
    )
    if (issue) {
      return { success: false, error: issue.message, errors: { [issue.path]: issue.message } }
    }
  }
  return result
}

export function validateCompetitionForm(form, t, ageContext = {}) {
  return formatResult(buildCompetitionSchema(t, ageContext).safeParse(form), t)
}

export function validateMembershipForm(form, t) {
  return formatResult(buildMembershipSchema().safeParse(form), t)
}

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
