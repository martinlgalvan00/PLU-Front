import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { hasPermission } from '../../src/lib/permissions.js'
import { HttpError } from '../lib/errors.js'
import {
  assertComboCheckoutAvailable,
  assertPaidCheckoutAvailable,
  assertRecurringMembershipAvailable,
  isRecurringMembershipPlan,
  resolvePaidCheckoutOverride,
} from '../lib/featureAvailability.js'
import { resolveDeploymentAppUrl } from '../lib/deploymentEnvironment.js'
import { etagMatches, PRIVATE_REVALIDATE_CACHE, weakEtagFromParts } from '../lib/http.js'
import { AUTH_PORTRAIT_CACHE_CONTROL, isSafeStoragePhotoPath } from '../lib/publicPortraitUrl.js'
import { sendPortraitBinary } from '../lib/portraitBinaryCache.js'
import { touchProofAccessed } from '../modules/payments/paymentProofRetention.js'
import { resolveEventRegistrationOpensAt } from '../lib/registrationSchedule.js'
import { promotionCodeAllowsChannel } from '../../shared/promotionPaymentChannels.js'
import {
  EQUIPMENT_TYPES,
  competitionProfileFieldsChanged,
} from '../../shared/competitionLexicon.js'
import {
  canonicalDeclaredWeightClass,
  isDeclaredWeightClassForSex,
} from '../../shared/pluWeightClasses.js'

// Solo hace falta resolver la fecha del evento cuando el gate va a mirarla:
// en produccion y sin kill switch. Evita una consulta a Supabase de mas en
// dev/tests y cuando PAID_CHECKOUT_ENABLED ya decide.
async function resolveScopedRegistrationOpensAt(env, supabase, eventSlug) {
  if (resolvePaidCheckoutOverride(env) !== null) return null
  return resolveEventRegistrationOpensAt(supabase, { eventSlug })
}
import { isSafeStorageObjectPath, validateBody } from '../lib/validate.js'
import { REGISTRATION_IMPORT_BATCH_SIZE } from '../../shared/registrationSheet.js'
import { runRegistrationSheetImport } from '../services/registrationSheetImport.js'
import { requirePermission } from '../middleware/auth.js'
import { assertEventAccess } from '../lib/eventScope.js'
import { readSessionFromRequest } from '../services/sessionService.js'
import { linkedStaffForAthlete } from '../services/staffAthleteBridge.js'
import { tidyPersonName } from '../../src/lib/format.js'
import {
  athleteAuthAccountLimiter,
  athleteAuthLimiter,
  athleteWriteLimiter,
  promotionCodeLimiter,
  publicPromoPreviewLimiter,
  publicReadLimiter,
  publicWriteLimiter,
  registrationAccessCodeLimiter,
  staffLimiter,
} from '../middleware/rateLimit.js'
import { passwordHashShedder } from '../middleware/loadShedder.js'
import {
  assertIdentityNotLocked,
  clearIdentityFailures,
  IDENTITY_SCOPES,
  inspectIdentityLock,
  registerIdentityFailure,
} from '../lib/defense/identityGuard.js'
import { createBrevoAdapter } from '../modules/notifications/brevoAdapter.js'
import {
  isManualPaymentMethod,
  manualPaymentChannel,
  paymentChannelOf,
  storagePaymentMethod,
  wisePriceFor,
} from '../modules/pricing/checkoutPricePolicy.js'
import { createEmailDispatcher } from '../modules/notifications/emailDispatcher.js'
import {
  createEventCredentialNotificationService,
  createEventCredentialRepository,
} from '../modules/notifications/eventCredentialNotificationService.js'
import {
  buildPaymentConfirmationParams,
  displayPaymentConcept,
} from '../modules/notifications/paymentNotificationService.js'
import { createSupabaseNotificationRepository } from '../modules/notifications/supabaseNotificationRepository.js'
import { getEmailDefinition, resolveTemplateId } from '../modules/notifications/emailCatalog.js'
import { renderEmail } from '../modules/notifications/emailTemplates.js'
import {
  anonymousIdentityId,
  recordOperationalAuditEvent,
  requestAuditMetadata,
} from '../modules/audit/operationalAuditWriter.js'
import {
  PAYMENT_TRAIL_ACTIONS,
  createPaymentAuditTrail,
} from '../modules/payments/paymentAuditTrail.js'
import { diagnosePaymentFailure } from '../modules/payments/paymentFailureCatalog.js'
import { logger } from '../lib/logger.js'
import { getCoreName, isSimilarCore, mergeGymVariants, preferGymName } from '../lib/gymNormalize.js'
import { hashPassword, verifyPassword } from '../services/passwordService.js'
import {
  createPasswordResetToken,
  hashPasswordResetToken,
  verifyPasswordResetToken,
} from '../services/passwordResetToken.js'
import { buildPasswordResetUrl } from '../../src/lib/passwordResetRoute.js'
import { buildEmailVerificationUrl } from '../../src/lib/emailVerificationRoute.js'
import {
  createEmailVerificationToken,
  verifyEmailVerificationToken,
  EMAIL_VERIFICATION_TTL_MS,
} from '../services/emailVerificationToken.js'
import {
  createEmailVerificationOtp,
  hashEmailVerificationOtp,
  normalizeEmailVerificationOtp,
  EMAIL_OTP_MAX_ATTEMPTS,
  EMAIL_OTP_TTL_MS,
} from '../services/emailVerificationOtp.js'
import {
  createLoginCode,
  hashLoginCode,
  LOGIN_CODE_MAX_ATTEMPTS,
  LOGIN_CODE_TTL_MINUTES,
  LOGIN_CODE_TTL_MS,
} from '../services/athleteLoginCode.js'
import {
  assertAthleteOwnsDocumentPath,
  assertAthleteOwnsPath,
  createSupabaseAthleteRepository,
} from '../modules/athletes/supabaseAthleteRepository.js'
import {
  buildMembershipCertificate,
  MEMBERSHIP_CERTIFICATE_NOT_CURRENT,
  membershipCertificateNow,
} from '../modules/athletes/membershipCertificate.js'
import { registerMembershipShirtRoutes } from './membershipShirts.js'
import { assertAthleteOrderInScope } from '../modules/events/orderEventScope.js'
import {
  PROFILE_NOTICE_BULK_MAX,
  PROFILE_NOTICE_MESSAGE_MAX,
  resolveProfileNoticesIfComplete,
  sendProfileNotice,
  sendProfileNoticesBulk,
} from '../modules/athletes/profileNoticeService.js'
import { athleteProfileFromRow } from '../../shared/athleteProfile.js'
import {
  ATHLETE_DOCUMENT_KIND_LABELS,
  ATHLETE_DOCUMENT_PDF_MAX_BYTES,
  ATHLETE_DOCUMENT_PDF_TOO_LARGE_MESSAGE,
  ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES,
  documentPackGate,
  isSafeAthleteDocumentPath,
} from '../../shared/athleteDocuments.js'
import { membershipFileStatus } from '../../shared/membershipFile.js'
import { COMPETITION_DIVISIONS } from '../../shared/ageDivision.js'
import { offeringFromRules, validateSelectionAgainstOffering } from '../../shared/eventOffering.js'
import { isAnnounceOnly } from '../../shared/registrationSaleState.js'
import { EVENT_MODULE_DISABLED, isStoredEventModuleOn } from '../../shared/eventModules.js'
import { resolveRegistrationDeclaredTotals } from '../../shared/declaredMeetTotal.js'
import {
  BODYWEIGHT_KG_RANGE,
  REGISTRATION_REQUIRED_MESSAGES,
} from '../../shared/registrationRequirements.js'
import {
  normalizeModalities,
  normalizeRegistrationCategories,
  priceRegistrationSelection,
  registrationCategoryCount,
  validateDivisionSelection,
  validateModalities,
} from '../../shared/registrationSelection.js'
import {
  buildAdminExportRows,
  buildPluUsaExportRows,
  serializeCsv,
  serializeSpreadsheet,
} from '../../shared/exportRows.js'
import {
  buildLiftersExportRows,
  buildLiftersReadiness,
  filterLiftersRowsByCompleteness,
  liftersRowsForSpreadsheet,
  liftersImportColumnsMissing,
  normalizeLiftersExportOptions,
  resolveLiftersColumnKeys,
  serializeLiftersSpreadsheet,
  summarizeLifterMeet,
  validateLifterExport,
} from '../../shared/liftersExport.js'
import { createSupabaseRegistrationAccessRepository } from '../modules/registrationAccess/supabaseRegistrationAccessRepository.js'
import {
  assertComboAccessCode,
  assertComboAccessCodeOrDiscountCode,
  assertRegistrationAccessCode,
  resolveRegistrationAccessRequirements,
} from '../services/registrationAccessService.js'
import {
  assertDiscountCodeEventScope,
  assertPreviewEventScope,
  concealInactiveReason,
} from '../services/offerCodeService.js'
import { createSupabasePlatformSettingsRepository } from '../modules/settings/supabasePlatformSettingsRepository.js'
import {
  assertCheckoutEnabled,
  assertConceptValidationEnabled,
  assertMembershipCheckoutEnabled,
  assertPaymentChannelEnabled,
  assertRegistrationCheckoutEnabled,
  assertValidationEnabled,
  resolvePublicCheckoutAvailability,
} from '../services/platformFeatureToggleService.js'
import {
  applyEventPaymentChannelOverrides,
  assertEventPaymentChannelEnabled,
  resolveBankTransferDetails,
  resolveCashPaymentDetails,
} from '../modules/payments/eventPaymentProfile.js'
import { applyEventChannelOpens } from '../../src/lib/eventPaymentChannels.js'
import { createSupabasePaymentProfileRepository } from '../modules/payments/supabasePaymentProfileRepository.js'
import { resolveMercadoPagoPublicKeyForProfileId } from '../modules/payments/mercadoPagoProfileRuntime.js'
import {
  ATHLETE_SESSION_COOKIE_NAME,
  createAthleteSession,
  getAthleteSessionCookieOptions,
  getClearAthleteSessionCookieOptions,
  readAthleteSession,
  requireAthleteSession,
  revokeAthleteSession,
} from '../services/athleteSessionService.js'
import { listAthleteMeetResults } from '../services/athleteMeetResults.js'

const COMPETITION_CATEGORIES = EQUIPMENT_TYPES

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

const birthDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha de nacimiento no es válida.')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number)
    const parsed = new Date(Date.UTC(year, month - 1, day))
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() + 1 !== month ||
      parsed.getUTCDate() !== day
    )
      return false

    return value <= todayInBuenosAires()
  }, 'La fecha de nacimiento no puede ser futura ni inexistente.')

// El email se guarda SIEMPRE en minúsculas. `findLogin` busca por
// `email.toLowerCase()`, así que una cuenta dada de alta con cualquier
// mayúscula (el autocompletado del teléfono las mete solo) quedaba
// inalcanzable: no podía loguearse ni recuperar la contraseña, y el índice
// único sobre lower(email) tampoco la dejaba registrarse de nuevo.
const registerSchema = z
  .object({
    fullName: z.string().trim().min(3),
    // Los separadores se limpian antes de validar: el documento se muestra con
    // puntos en cualquier DNI físico y rechazarlo por eso obligaba a rehacer los
    // dos pasos del alta sin explicar qué estaba mal.
    documentId: z
      .string()
      .trim()
      .transform((value) => value.replace(/[.\-\s]/g, '')),
    email: z.string().trim().toLowerCase().email(),
    birthDate: birthDateSchema,
    phone: z
      .string()
      .trim()
      .refine((value) => {
        const digits = value.replace(/\D/g, '')
        return digits.length >= 8 && digits.length <= 15
      }, 'El teléfono debe tener entre 8 y 15 dígitos.'),
    country: z.string().trim().min(2),
    province: z.string().trim().min(2),
    city: z.string().trim().min(2),
    gym: z.string().trim().min(2),
    sex: z.enum(['Masculino', 'Femenino']),
    division: z.enum(COMPETITION_DIVISIONS),
    category: z.enum(COMPETITION_CATEGORIES),
    estimatedWeight: z
      .union([z.string(), z.number()])
      .optional()
      .nullable()
      .refine((value) => {
        if (value === undefined || value === null || String(value).trim() === '') return true
        const parsed = Number(
          String(value)
            .replace(',', '.')
            .replace(/\s*kg$/i, ''),
        )
        return Number.isFinite(parsed) && parsed >= 10 && parsed <= 250
      }, 'El peso estimado debe estar entre 10 y 250 kg.'),
    password: z.string().min(12).max(72),
  })
  .superRefine((data, ctx) => {
    const isArgentina = data.country === 'Argentina' || !data.country
    if (isArgentina) {
      if (!/^\d{7,8}$/.test(data.documentId)) {
        ctx.addIssue({
          path: ['documentId'],
          code: z.ZodIssueCode.custom,
          message: 'El documento debe tener 7 u 8 dígitos.',
        })
      }
    } else {
      if (data.documentId.length < 5 || data.documentId.length > 20) {
        ctx.addIssue({
          path: ['documentId'],
          code: z.ZodIssueCode.custom,
          message: 'El pasaporte o ID debe tener entre 5 y 20 caracteres.',
        })
      }
    }
  })
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(72),
  remember: z.boolean().optional().default(false),
})
const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email('Ingresá un correo válido.'),
})
const loginCodeRequestSchema = forgotPasswordSchema
const loginCodeVerifySchema = z.object({
  email: z.string().trim().toLowerCase().email('Ingresá un correo válido.'),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Ingresá el código de 6 dígitos del correo.'),
  remember: z.boolean().optional().default(false),
})
const resetPasswordSchema = z.object({
  token: z.string().trim().min(20, 'El enlace de recuperación no es válido.'),
  password: z
    .string()
    .min(12, 'La contraseña debe tener al menos 12 caracteres.')
    .max(72, 'La contraseña es demasiado larga.'),
})
const optionalPhone = z
  .string()
  .trim()
  .max(40)
  .default('')
  .refine((value) => {
    const digits = value.replace(/\D/g, '')
    return !value || (digits.length >= 8 && digits.length <= 15)
  }, 'Ingresá un teléfono válido con código de área.')
const optionalDeclaredBestTotal = z.preprocess((value) => {
  if (value === undefined || value === null || String(value).trim() === '') return null
  return Number(
    String(value)
      .replace(',', '.')
      .replace(/\s*kg$/i, ''),
  )
}, z.number().finite().min(10).max(2000).nullable())

// "Entrenador/a": una persona de la base (athleteId), texto libre (name) o
// "me entreno solo/a" (selfCoached). Lo usan el perfil, el aviso de Mi cuenta
// y la inscripción a un torneo que lo pide.
const coachAnswerSchema = z
  .object({
    athleteId: z.string().uuid().nullable().optional(),
    name: z.string().trim().max(120).nullable().optional(),
    selfCoached: z.boolean().optional(),
  })
  .refine((coach) => !coach.selfCoached || (!coach.athleteId && !coach.name), {
    message: 'Elegí un entrenador o "Me entreno solo/a", no las dos.',
  })

/** Respuesta completa: alguien de la base, un nombre de 2+ letras o "me entreno solo/a". */
function isCoachAnswerGiven(coach) {
  if (!coach) return false
  if (coach.selfCoached === true || coach.coach_self_coached === true) return true
  if (coach.athleteId || coach.coach_athlete_id) return true
  return String(coach.name ?? coach.coach_name ?? '').trim().length >= 2
}

const updateSchema = z.object({
  // Misma normalización que el alta: editar el perfil con una mayúscula dejaba
  // sin login a una cuenta que venía funcionando.
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().min(6),
  city: z.string().trim().min(2),
  province: z.string().trim().min(2),
  gym: z.string().trim().optional().default(''),
  emergencyContactName: z.string().trim().max(120).default(''),
  emergencyContactPhone: optionalPhone,
  instagramHandle: z
    .string()
    .trim()
    .max(31)
    .default('')
    .transform((value) => value.replace(/^@/, ''))
    .refine(
      (value) => !value || /^[A-Za-z0-9._]{1,30}$/.test(value),
      'Ingresá sólo tu usuario de Instagram, sin espacios ni enlace.',
    ),
  bestTotalKg: optionalDeclaredBestTotal,
  firstMeet: z.boolean().optional().default(false),
  trainingBestTotalKg: optionalDeclaredBestTotal,
  division: z.enum(COMPETITION_DIVISIONS),
  category: z.enum(COMPETITION_CATEGORIES),
  estimatedWeight: z.preprocess((value) => {
    if (value === undefined || value === null || String(value).trim() === '') return null
    const parsed = Number(
      String(value)
        .replace(',', '.')
        .replace(/\s*kg$/i, ''),
    )
    return Number.isFinite(parsed) ? parsed : null
  }, z.number().min(10).max(250)),
  fullName: z.string().trim().min(3).max(160).optional(),
  birthDate: birthDateSchema.optional(),
  country: z.string().trim().min(2).max(80).optional(),
  streetAddress: z.string().trim().max(200).optional().default(''),
  postalCode: z.string().trim().max(20).optional().default(''),
  // Puede faltar en cuentas creadas antes de que existiera el perfil
  // competitivo. Es editable sólo para completar ese requisito de inscripción.
  sex: z.enum(['Masculino', 'Femenino']).optional(),
  // "Entrenador/a": una persona de la base (athleteId), texto libre (name) o
  // "me entreno solo/a" (selfCoached). Opcional: un cliente viejo que no lo
  // manda no lo borra.
  coach: coachAnswerSchema.optional(),
  // "Soy entrenador/a": aparece en el buscador de entrenador de otros atletas
  // (20280112120000). Opcional por lo mismo.
  isCoach: z.boolean().optional(),
})
// Candidato a entrenador tal como lo ve el buscador: nombre, equipo, ciudad y
// a cuántos atletas entrena (declarado o validado). Nunca DNI ni mail.
function toCoachCandidate(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    gym: row.gym ?? null,
    city: row.city ?? null,
    coachedCount: Number(row.coached_count ?? 0),
  }
}

const discountCodeField = z.string().trim().toUpperCase().max(32).optional()
const registrationAccessCodeField = z.string().trim().max(72).optional()

const orderSchema = z.object({
  paymentMethod: z.enum(['mercado_pago', 'manual_link', 'cash_pitbull', 'wise_transfer']),
  planCode: z.string().trim().min(2).default('plu-annual'),
  idempotencyKey: z
    .string()
    .uuid()
    .default(() => randomUUID()),
  discountCode: discountCodeField,
  accessCode: registrationAccessCodeField,
})
const registrationSchema = z.object({
  eventSlug: z.string().trim().min(1),
  division: z.enum(COMPETITION_DIVISIONS),
  // Segunda división (Open al 50%). Se normaliza y valida contra la edad en la ruta.
  secondaryDivision: z.enum(COMPETITION_DIVISIONS).optional(),
  // Obligatoria, aunque el esquema la deje pasar: sin el campo antes se daba
  // por Full Power sin que nadie la eligiera. Faltante, vacía, desconocida o
  // redundante la rechaza `validateModalities` con un código claro (422).
  modalities: z.array(z.string().trim().max(24)).max(5).optional(),
  category: z.enum(COMPETITION_CATEGORIES),
  // Submission permite competir en varias categorías. `category` se conserva
  // como la primera por compatibilidad con el padrón histórico.
  categories: z.array(z.enum(COMPETITION_CATEGORIES)).min(1).max(5).optional(),
  // El peso corporal es obligatorio: sin él no se puede ubicar al atleta ni validar el pesaje.
  bodyweightKg: z
    .number({
      error: REGISTRATION_REQUIRED_MESSAGES.bodyweightKg,
    })
    .min(BODYWEIGHT_KG_RANGE.min, REGISTRATION_REQUIRED_MESSAGES.bodyweightKg)
    .max(BODYWEIGHT_KG_RANGE.max, REGISTRATION_REQUIRED_MESSAGES.bodyweightKg),
  declaredWeightClass: z
    .string({
      error: 'Seleccioná la categoría de peso en la que vas a competir.',
    })
    .trim()
    .min(1, 'Seleccioná la categoría de peso en la que vas a competir.'),
  firstMeet: z.boolean().optional().default(false),
  competitionBestTotalKg: z.union([z.number(), z.string(), z.null()]).optional(),
  trainingBestTotalKg: z.union([z.number(), z.string(), z.null()]).optional(),
  paymentMethod: z.enum(['mercado_pago', 'manual_link', 'cash_pitbull', 'wise_transfer']),
  idempotencyKey: z
    .string()
    .uuid()
    .default(() => randomUUID()),
  discountCode: discountCodeField,
  accessCode: registrationAccessCodeField,
  // Torneos que piden el entrenador (p. ej. Virtus): la respuesta viaja con la
  // inscripción y se guarda en el perfil antes de crear la orden.
  coach: coachAnswerSchema.optional(),
})
// comboRegistrationSchema hereda discountCode de registrationSchema y sí se
// reenvia al RPC de combo: redime cupones con applies_to = 'combo' (promos del
// paquete) o 'both' (ver create_membership_registration_combo_order /
// apply_discount_code_to_order).
const comboRegistrationSchema = registrationSchema.extend({
  membershipAccessCode: registrationAccessCodeField,
  registrationAccessCode: registrationAccessCodeField,
  // Código que destraba un combo restringido (`event_combo_offers.audience =
  // 'code'`). No es un cupón: no cambia el precio, habilita el paquete.
  comboAccessCode: z.string().trim().toUpperCase().max(32).optional(),
})

/**
 * Chequeo previo del código de tanda, para que el modal pueda decir "código
 * incorrecto" antes de que el atleta cargue todo el checkout. No habilita nada
 * por sí solo: el alta de orden vuelve a validar el mismo código contra el
 * hash, así que saltearse este endpoint no abre ninguna puerta.
 */
const registrationAccessVerifySchema = z.object({
  scope: z.enum(['membership', 'registration']),
  eventSlug: z.string().trim().min(1).max(120).optional(),
  code: z.string().trim().min(1).max(72),
})

function assertRegistrationDeclaredTotals(body) {
  const resolved = resolveRegistrationDeclaredTotals(body)
  if (!resolved.ok) {
    throw new HttpError(422, resolved.message, {
      code: 'DECLARED_TOTAL_REQUIRED',
      fields: { [resolved.field]: 'invalid' },
    })
  }
  return resolved
}

const comboAccessVerifySchema = z.object({
  eventSlug: z.string().trim().min(1).max(120),
  code: z.string().trim().toUpperCase().min(1).max(32),
})

const discountPreviewSchema = z.object({
  // Opcional a proposito: sin codigo el preview responde con la promocion
  // publica que se va a aplicar sola (`source: 'public_promo'`), que es lo
  // mismo que hara `apply_discount_code_to_order` al crear la orden. El
  // checkout necesita poder mostrar ese precio antes de confirmar.
  code: z.string().trim().toUpperCase().max(32).optional().default(''),
  appliesTo: z.enum(['membership', 'registration', 'combo']),
  planCode: z.string().trim().min(1).optional(),
  eventSlug: z.string().trim().min(1).optional(),
  // El precio vigente depende del canal (transferencia y efectivo pagan menos
  // que Mercado Pago). Sin este dato el preview calculaba el ahorro sobre el
  // precio de catálogo y le mostraba al atleta un número que no era el que
  // terminaba pagando.
  paymentMethod: z
    .enum(['mercado_pago', 'manual_link', 'cash_pitbull', 'wise_transfer'])
    .optional(),
  // La segunda división suma el 50% a la base sobre la que se cotiza el cupón.
  secondaryDivision: z.enum(COMPETITION_DIVISIONS).optional(),
  categories: z.array(z.enum(COMPETITION_CATEGORIES)).min(1).max(5).optional(),
  // Cada modalidad extra suma el 50% a la base sobre la que se cotiza el cupón.
  modalities: z.array(z.string().trim().max(24)).max(5).optional(),
})
/**
 * Canje de un código secreto de oferta exclusiva. A diferencia del preview, no
 * necesita saber contra qué se está comprando: la oferta trae su propia
 * inscripción y su propio precio. Es el único endpoint que el atleta puede
 * llamar desde la pantalla de afiliación, donde todavía no eligió ningún evento.
 */
const offerUnlockSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(32),
})
const promotionCodeRedeemSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(32),
  context: z
    .object({
      surface: z
        .enum(['global', 'direct', 'membership', 'registration', 'event', 'tickets'])
        .optional(),
      eventSlug: z.string().trim().min(1).max(120).optional(),
    })
    .optional()
    .default({}),
})
const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(120),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  size: z
    .number()
    .int()
    .positive()
    .max(1 * 1024 * 1024),
})
const proofUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(120),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  size: z
    .number()
    .int()
    .positive()
    .max(2 * 1024 * 1024),
})
const proofSchema = z.object({
  proofPath: z
    .string()
    .trim()
    .min(3)
    .max(300)
    .refine(isSafeStorageObjectPath, 'Ruta de comprobante inválida.'),
  notes: z.string().trim().max(300).optional(),
})
const staffApplicationUploadSchema = z.object({
  purpose: z.enum(['photo', 'certificate']),
  fileName: z.string().trim().min(1).max(120),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  size: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024),
})
const documentKindSchema = z.enum([
  'dni_front',
  'dni_back',
  'medical_certificate',
  'minor_authorization',
])
const documentUploadSchema = z.object({
  kind: documentKindSchema,
  fileName: z.string().trim().min(1).max(120),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  size: z.number().int().positive().max(ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES),
})
const registerDocumentSchema = z.object({
  kind: documentKindSchema,
  storagePath: z
    .string()
    .trim()
    .min(8)
    .max(300)
    .refine(isSafeStorageObjectPath, 'Ruta de documento inválida.'),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  sizeBytes: z.number().int().positive().max(ATHLETE_DOCUMENT_UPLOAD_MAX_BYTES),
  originalName: z.string().trim().max(120).optional(),
})
// `technicalTrainingStatus` se exige en el `.refine` (no en el campo) porque
// solo aplica al cuerpo técnico — la RPC vuelve a validar esto mismo, pero
// el error acá es el que ve el formulario antes de gastar una llamada.
const submitStaffApplicationSchema = z
  .object({
    firstName: z.string().trim().min(2).max(80),
    lastName: z.string().trim().min(2).max(80),
    documentId: z.string().trim().min(6).max(20),
    birthDate: birthDateSchema,
    streetAddress: z.string().trim().min(5).max(160),
    city: z.string().trim().min(2).max(80),
    province: z.string().trim().min(2).max(80),
    postalCode: z.string().trim().min(3).max(12),
    email: z.string().trim().toLowerCase().email(),
    phone: z.string().trim().min(6).max(30),
    staffBody: z.enum(['operativo', 'tecnico']),
    technicalTrainingStatus: z.enum(['aprobada', 'en_curso', 'no_realizada']).optional(),
    shirtSize: z.enum(['XS', 'S', 'M', 'L', 'XL', 'XXL']),
    photoPath: z.string().trim().min(3).max(300),
    backgroundCheckPath: z.string().trim().min(3).max(300),
    backgroundCheckIssuedAt: birthDateSchema,
    dataAccuracyDeclared: z.literal(true),
    dataProcessingConsent: z.literal(true),
  })
  .refine((value) => value.staffBody !== 'tecnico' || Boolean(value.technicalTrainingStatus), {
    message: 'Falta el estado de capacitación técnica.',
    path: ['technicalTrainingStatus'],
  })
const reviewStaffApplicationSchema = z.object({
  status: z.enum(['aprobada', 'rechazada']),
  notes: z.string().trim().max(500).optional(),
})
const rejectPaymentSchema = z.object({ reason: z.string().trim().min(3).max(500) })
// El motivo es obligatorio: acreditar a mano una orden que el proveedor dio por
// perdida es la única operación del panel que crea dinero en el reporte
// financiero sin que ningún proveedor lo haya confirmado.
const forceSettlePaymentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  reference: z.string().trim().max(120).optional(),
})
// Override sin comprobante: más estricto que force-settle (3) porque acredita
// transferencia/Wise sin evidencia de archivo. La RPC vuelve a exigir ≥ 8.
const approvePaymentSchema = z.object({
  overrideReason: z.string().trim().min(8).max(500).optional(),
  // Lo que la persona tildó antes de aprobar (monto, destinatario, fecha). Es
  // opcional en la API —el efectivo y el override no lo usan— y queda en la
  // bitácora con quién aprobó; solo se aceptan tildes en true.
  checklist: z
    .object({
      amount: z.literal(true),
      recipient: z.literal(true),
      date: z.literal(true),
    })
    .strict()
    .optional(),
})
// Revisión de transferencias (20271212100000). Cancelar y marcar falso usan el
// mismo motivo que un rechazo; anular suma la opción de marcar el comprobante.
const staffOrderReasonSchema = z.object({ reason: z.string().trim().min(3).max(500) })
const revokeApprovalSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  flagProof: z.boolean().optional(),
})
const registrationStatusSchema = z.object({
  status: z.enum(['confirmada', 'observada', 'cancelada']),
  reason: z.string().trim().min(3).max(500),
})
// Envío manual, nunca automático: el admin elige a quién y cuándo avisar.
// Tope de 50 para que un click no dispare una campaña masiva por error.
const registrationNotifySchema = z.object({
  registrationIds: z.array(z.string().uuid()).min(1).max(50),
  type: z.enum(['registration_cancelled', 'registration_reminder']),
  message: z.string().trim().max(600).optional(),
})
// Corrección masiva: el mismo motivo se aplica a todas las filas
// seleccionadas. Tope de 50 por la misma razón que el aviso por mail — un
// click no puede tocar de más por error.
const eventCredentialSendSchema = z.object({
  dryRun: z.boolean().default(false),
  resend: z.boolean().default(false),
})
const registrationBulkStatusSchema = z.object({
  registrationIds: z.array(z.string().uuid()).min(1).max(50),
  status: z.enum(['confirmada', 'observada', 'cancelada']),
  reason: z.string().trim().min(3).max(500),
})
const registrationNotifyPreviewSchema = z.object({
  registrationId: z.string().uuid(),
  type: z.enum(['registration_cancelled', 'registration_reminder']),
  message: z.string().trim().max(600).optional(),
})
// Sin motivo guardado y sin que el operador escriba uno, el aviso de
// cancelación no puede quedar bloqueado: es lo mínimo que el atleta necesita
// saber, y siempre es cierto.
const DEFAULT_CANCELLED_REASON = 'Tu inscripción fue cancelada.'
// Una observación suelta no cambia nada de dominio: sólo deja algo escrito. Por
// eso no pide estado ni canal, y por eso el largo es más generoso que el motivo
// de un cambio de estado -- acá es donde se cuenta el caso completo.
const observationSchema = z.object({
  entityType: z.enum(['registration', 'membership']),
  entityId: z.string().uuid(),
  body: z.string().trim().min(3).max(1000),
})
const observationsQuerySchema = z.object({
  entityType: z.enum(['registration', 'membership']),
  entityIds: z.array(z.string().uuid()).min(1).max(200),
})
const proofUrlsSchema = z.object({
  orderIds: z.array(z.string().uuid()).min(1).max(60),
})
const photoUrlsSchema = z.object({
  paths: z.array(z.string().trim().min(3).max(300)).min(1).max(60),
})
const paymentOrderStatusEnum = z.enum([
  'pendiente',
  'validacion_manual',
  'aprobado',
  'rechazado',
  'cancelado',
  'reembolsado',
])
const paymentOrdersQuerySchema = z.object({
  status: paymentOrderStatusEnum.optional(),
  // Un estado del filtro de la bandeja puede ser más de un estado de la base
  // ("pendientes" son dos): se filtra en la base en vez de traer todo y
  // descartar en el navegador. Llega como lista o como CSV en la query string,
  // y en los dos casos termina validado contra el mismo enum.
  statuses: z
    .union([
      z.array(paymentOrderStatusEnum),
      z
        .string()
        .transform((value) =>
          value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
        )
        .pipe(z.array(paymentOrderStatusEnum).min(1).max(6)),
    ])
    .optional(),
  method: z.enum(['mercado_pago', 'manual_link']).optional(),
  concept: z.enum(['membership', 'registration', 'combo']).optional(),
  // Canal manual (efectivo vs transferencia): quiénes validan cada canal son
  // decisiones operativas distintas — el efectivo se cobra en la puerta, la
  // transferencia se acredita contra comprobante.
  channel: z.enum(['bank_transfer', 'cash_pitbull', 'wise_transfer']).optional(),
  // Orden de la cola: `recent` (default) es cronología; `aging` prioriza lo
  // declarado más viejo; `financing_due` ordena la deuda por vencimiento.
  sort: z.enum(['recent', 'aging', 'financing_due']).optional().default('recent'),
  // Sólo las que ya habilitaron derechos sin cobrar (combo financiado).
  financed: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(100),
  withCounts: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
    .optional()
    .default(false),
  // Recuento: días (hora argentina) sobre la creación de la orden y evento de
  // la inscripción. `withTotals` suma el filtro completo; `all` lo exporta.
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  eventId: z.string().uuid().optional(),
  athleteId: z.string().uuid().optional(),
  withTotals: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
    .optional()
    .default(false),
  all: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
    .optional()
    .default(false),
})
/**
 * Filtros/paginación opcionales del snapshot admin. Sin query params el
 * snapshot viene acotado por `ADMIN_SNAPSHOT_DEFAULT_LIMIT` con `totals` y
 * `summary`: el dashboard y los badges leen los agregados de la base y las
 * tablas operan sobre la ventana — exportaciones o auditorías piden un
 * `limit` explícito más alto.
 */
const adminDataQuerySchema = z.object({
  athleteStatus: z
    .enum(['pre_registrado', 'registrado', 'afiliado_activo', 'afiliado_vencido', 'bloqueado'])
    .optional(),
  membershipStatus: z
    .enum(['pendiente_pago', 'activa', 'vencida', 'cancelada', 'reembolsada'])
    .optional(),
  registrationStatus: z
    .enum(['borrador', 'pendiente_pago', 'pagada', 'confirmada', 'observada', 'cancelada'])
    .optional(),
  // Búsqueda del padrón por nombre, documento o email. Va al servidor: con el
  // snapshot acotado, el filtro del navegador sólo encontraba a quien ya
  // hubiera entrado en la ventana.
  q: z.string().trim().min(1).max(80).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  // `0` salta la firma de fotos: el poll de 120 s no necesita un token nuevo
  // (cambia el `src` y el browser re-descarga el original desde Storage).
  photos: z.enum(['0', '1']).optional(),
})

const adminExportQuerySchema = z.object({
  type: z.enum(['admin', 'plu_usa', 'lifters']).default('admin'),
  // `json` = preview de completitud (sin archivo). Lifters default xls.
  format: z.enum(['csv', 'xls', 'json']).default('csv'),
  eventSlug: z.string().trim().min(1).max(120).optional(),
  // Studio Lifters (opcionales; ignorados en admin/plu_usa).
  preset: z.enum(['audit', 'official', 'minimal', 'contact']).optional(),
  columns: z.string().trim().max(500).optional(),
  rowFilter: z.enum(['all', 'complete', 'incomplete']).optional(),
  highlightEmpty: z.enum(['0', '1']).optional(),
  freezeHeader: z.enum(['0', '1']).optional(),
  includeSummarySheet: z.enum(['0', '1']).optional(),
})

const FORGOT_OK_MESSAGE =
  'Si existe una cuenta con ese correo, te enviamos un enlace para restablecer la contraseña.'

const LOGIN_CODE_OK_MESSAGE =
  'Si existe una cuenta con ese correo, te enviamos un código para entrar. Vence en 10 minutos.'

// Un solo mensaje para todo código rechazado (incorrecto, vencido, usado,
// intentos agotados o mail sin cuenta): distinguirlos le diría a quien prueba
// qué casillas tienen cuenta. El motivo real queda en la auditoría.
const LOGIN_CODE_REJECTED_MESSAGE = 'El código no es válido o ya venció. Revisalo o pedí uno nuevo.'

const PASSWORD_RESET_TTL_MS = 1000 * 60 * 30

const PASSWORD_RESET_TTL_MINUTES = PASSWORD_RESET_TTL_MS / 60_000

const availabilitySchema = z
  .object({
    email: z.string().trim().toLowerCase().email().optional(),
    documentId: z
      .string()
      .trim()
      .transform((value) => value.replace(/[.\-\s]/g, ''))
      .optional(),
  })
  .refine((value) => Boolean(value.email || value.documentId), {
    message: 'Indicá un correo o un documento.',
  })

function athleteExistsError(availability) {
  const fields = {}
  if (availability.emailTaken) fields.email = 'taken'
  if (availability.documentTaken) fields.documentId = 'taken'
  const message =
    availability.emailTaken && !availability.documentTaken
      ? 'Este correo ya tiene una cuenta. Ingresá o usá otro.'
      : availability.documentTaken && !availability.emailTaken
        ? 'Este documento ya tiene una cuenta. Ingresá o usá otro.'
        : 'Ya existe una cuenta con ese correo o documento.'
  return new HttpError(409, message, { code: 'ATHLETE_EXISTS', fields })
}

/**
 * DNI y apto médico: nada en la caché de disco del navegador. En una PC
 * compartida del staff, `max-age=86400` dejaba el documento un día entero al
 * alcance de quien usara la máquina después, aun con la sesión cerrada.
 */
function athleteDocumentCacheControl() {
  return 'private, no-store'
}

export function createAthleteRoutes({
  getPrisma,
  getSupabaseAdmin,
  repository,
  registrationAccessRepository,
  platformSettingsRepository,
  eventCredentialRepository,
  env = process.env,
  brevo,
}) {
  const router = Router()
  const client = () => getSupabaseAdmin?.()

  // Casilla probada del atleta logueado, para el link de Seguridad del menú.
  // Se consulta sólo si su cuenta de staff es de puerta (pocas personas).
  async function athleteEmailVerified(athleteId) {
    const { data, error } = await client()
      .from('athletes')
      .select('email_verified_at')
      .eq('id', athleteId)
      .maybeSingle()
    return !error && Boolean(data?.email_verified_at)
  }
  const repo = () => repository ?? createSupabaseAthleteRepository(client())
  const accessRepo = () => {
    // Los dobles históricos de tests no conocen la tabla de tandas. En el
    // runtime real no hay bypass: la ausencia de tabla/servicio falla cerrada.
    if (!registrationAccessRepository && (env.NODE_ENV ?? process.env.NODE_ENV) === 'test') {
      return { findActiveGate: async () => null, recordUse: async () => null }
    }
    return registrationAccessRepository ?? createSupabaseRegistrationAccessRepository(client())
  }
  const platformSettingsRepo = () => {
    // Mismo criterio que accessRepo: los dobles de test no conocen la tabla
    // de interruptores, así que en test quedan abiertos por defecto (igual
    // que la columna `default true` de la migración). En runtime real no hay
    // bypass.
    if (!platformSettingsRepository && (env.NODE_ENV ?? process.env.NODE_ENV) === 'test') {
      // Vacío = abierto: los asserts sólo cortan con `false` explícito, así que
      // no hace falta enumerar cada interruptor nuevo en este doble.
      return { get: async () => ({}) }
    }
    return platformSettingsRepository ?? createSupabasePlatformSettingsRepository(client())
  }
  /**
   * ¿El cupón de esta compra destraba el canal manual pedido? Sólo aplica a
   * transferencia y efectivo: un cupón no reabre Mercado Pago si Administración
   * lo cerró (ver `assertPaymentChannelEnabled`). Para Mercado Pago ni se
   * consulta la tabla de cupones.
   *
   * `scope` es el alcance con el que se busca el código: 'membership',
   * 'registration' o 'combo' — el combo no matchea los dos primeros sueltos.
   */
  const manualChannelOverride = async (body, scope) => {
    if (!isManualPaymentMethod(body?.paymentMethod)) return false
    const channel = manualPaymentChannel(body.paymentMethod)
    if (body?.discountCode && typeof repo().discountCodeChannelPolicy === 'function') {
      const policy = await repo().discountCodeChannelPolicy(body.discountCode, scope)
      if (policy?.found && !promotionCodeAllowsChannel(policy, channel)) {
        throw new HttpError(409, 'Ese código de promoción no admite el medio de pago elegido.', {
          code: 'PLU29',
          requestedChannel: channel,
          manualChannels: policy.manualChannels,
          mercadoPagoEnabled: policy.mercadoPagoEnabled,
        })
      }
      if (policy?.found) return promotionCodeAllowsChannel(policy, channel)
    }
    return repo().discountCodeManualEligibility(body.discountCode, scope, channel)
  }
  /**
   * El otro sentido del mismo dato: un código que CIERRA la pasarela
   * (`mercado_pago_enabled = false`, ver 20260908100000) no se puede pagar con
   * Mercado Pago aunque Administración la tenga abierta. Sólo se consulta para
   * Mercado Pago; los canales manuales los decide `manualChannelOverride`.
   *
   * El mensaje es lo único que aporta: la guarda dura está en
   * `apply_discount_code_to_order` (PLU28) y voltea la orden entera. Si el
   * repositorio no expone la lectura —un doble de test viejo—, no bloquea:
   * dejar caer el checkout por una lectura ausente sería peor que un 409 con el
   * mensaje de la RPC.
   */
  const assertCodeAcceptsMercadoPago = async (body, scope) => {
    if (isManualPaymentMethod(body?.paymentMethod)) return
    if (!body?.discountCode || typeof repo().discountCodeChannelPolicy !== 'function') return
    const policy = await repo().discountCodeChannelPolicy(body.discountCode, scope)
    if (!policy?.found || promotionCodeAllowsChannel(policy, 'mercado_pago')) return
    throw new HttpError(409, 'Ese código no se puede pagar con Mercado Pago.', {
      code: 'PLU28',
      manualChannels: policy.manualChannels,
    })
  }
  const athlete = async (req) => requireAthleteSession({ client: client(), req })
  const prisma = getPrisma()

  /**
   * Normaliza el gimnasio declarado contra el catálogo de Prisma.
   *
   * Es una mejora de dato, no un requisito del alta: si el catálogo no está
   * disponible —falta `DATABASE_URL`, las tablas del esquema legado no existen
   * (local y CI corren sólo el corpus de Supabase), Prisma no conecta— el alta
   * tiene que seguir con el nombre que escribió la persona. Sin esta guarda
   * cualquiera de esos casos devolvía 500 en `POST /api/athletes/register`, que
   * es la puerta de entrada del producto.
   *
   * Preferencia de nombre: entre variantes del mismo core, gana el más completo
   * (más largo). Si el input es más largo que el canónico guardado, se actualiza.
   *
   * El corte es antes de Prisma: sin `DATABASE_URL` el cliente igual loguea
   * `Environment variable not found` y recién después tira. En CI la suite de
   * integración no tiene ese esquema, y el alta tiene que seguir en silencio.
   */
  const resolveGymName = async (rawName) => {
    if (!rawName || !rawName.trim()) return rawName
    const cleanName = String(rawName).trim()
    if (!process.env.DATABASE_URL?.trim()) return cleanName
    const core = getCoreName(cleanName)

    try {
      const org = await prisma.organization.findFirst()
      if (!org) return cleanName
      const organizationId = org.id

      const existing = await prisma.gym.findMany({ where: { organizationId } })

      for (const gym of existing) {
        if (!isSimilarCore(core, gym.coreName)) continue

        const preferred = preferGymName(gym.name, cleanName)
        if (preferred !== gym.name) {
          const updated = await prisma.gym.update({
            where: { id: gym.id },
            data: { name: preferred },
          })
          return updated.name
        }
        return gym.name
      }

      const created = await prisma.gym.upsert({
        where: {
          organizationId_coreName: {
            organizationId,
            coreName: core,
          },
        },
        update: {},
        create: {
          organizationId,
          name: cleanName,
          coreName: core,
        },
      })
      return created.name
    } catch (error) {
      logger.warn('athlete.gym_normalization_skipped', {
        err: error,
        gym: cleanName,
      })
      return cleanName
    }
  }
  const adminGuard = requirePermission(
    [
      'admin.athletes.read',
      'admin.memberships.read',
      'admin.registrations.read',
      'admin.payments.read',
      'admin.dashboard.read',
    ],
    { prisma },
    { mode: 'any' },
  )
  const exportGuard = requirePermission(
    ['admin.exports.admin', 'admin.exports.plu_usa'],
    { prisma },
    { mode: 'any' },
  )
  // DNI y apto médico: solo quien ve la ficha del atleta o revisa afiliaciones,
  // que son las dos pantallas que los muestran. El adminGuard general también
  // deja pasar tablero y pagos, que no tienen por qué ver un documento.
  const documentsGuard = requirePermission(
    ['admin.athletes.read', 'admin.memberships.read'],
    { prisma },
    { mode: 'any' },
  )
  const financeGuard = requirePermission('admin.payments.approve', { prisma })
  const financeReadGuard = requirePermission('admin.payments.read', { prisma })
  // Variantes que un organizador (rol por evento) SÍ puede usar sobre las órdenes de
  // inscripción de SUS eventos: antes de actuar se verifica el evento de la orden.
  const scopedFinanceReadGuard = requirePermission(
    'admin.payments.read',
    { prisma },
    { eventScoped: true },
  )
  const scopedFinanceGuard = requirePermission(
    'admin.payments.approve',
    { prisma },
    { eventScoped: true },
  )
  const staffApplicationsReadGuard = requirePermission('admin.staff_applications.read', { prisma })
  const staffApplicationsApproveGuard = requirePermission('admin.staff_applications.approve', {
    prisma,
  })
  const membershipWriteGuard = requirePermission('admin.memberships.write', { prisma })
  const registrationWriteGuard = requirePermission('admin.registrations.write', { prisma })
  const registrationReadGuard = requirePermission('admin.registrations.read', { prisma })
  const membershipDeleteGuard = requirePermission('admin.memberships.delete', { prisma })
  const registrationDeleteGuard = requirePermission('admin.registrations.delete', { prisma })
  const accountGuard = requirePermission('admin.athletes.write', { prisma })
  const athleteDeleteGuard = requirePermission('admin.athletes.delete', { prisma })
  // Deliberadamente sin `division`: vive en event_registrations y queda
  // bloqueada por trigger una vez que existe la inscripción.
  const athletePatchFields = {
    status: z
      .enum(['pre_registrado', 'registrado', 'afiliado_activo', 'afiliado_vencido', 'bloqueado'])
      .optional(),
    gym: z.string().trim().min(1).max(160).optional(),
  }
  const athletePatchFieldsSchema = z
    .object(athletePatchFields)
    .refine((data) => data.status !== undefined || data.gym !== undefined, {
      message: 'Ingresá al menos un campo para actualizar.',
    })
  // La ficha individual también marca «Es entrenador/a» (12/12: hasta ahora
  // sólo lo podía declarar la propia persona). El lote no lo toca.
  const athleteAdminPatchSchema = z
    .object({ ...athletePatchFields, isCoach: z.boolean().optional() })
    .refine(
      (data) => data.status !== undefined || data.gym !== undefined || data.isCoach !== undefined,
      {
        message: 'Ingresá al menos un campo para actualizar.',
      },
    )
  const athleteBulkUpdateSchema = z.object({
    athleteIds: z.array(z.string().uuid()).min(1).max(100),
    patch: athletePatchFieldsSchema,
  })
  const profileNoticeSchema = z.object({
    message: z.string().trim().max(PROFILE_NOTICE_MESSAGE_MAX).optional(),
  })
  const profileNoticeBulkSchema = z.object({
    athleteIds: z.array(z.string().uuid()).min(1).max(PROFILE_NOTICE_BULK_MAX),
    message: z.string().trim().max(PROFILE_NOTICE_MESSAGE_MAX).optional(),
  })
  // Mismo formato que usa el check-in (`server/routes/tickets.js`): el actor
  // queda identificable en `domain_audit_logs` sin depender de que el id de
  // usuario siga existiendo cuando se lea la auditoría.
  const actorLabel = (req) => `${req.auth.user.id}:${req.auth.user.email}`
  const mailer = brevo ?? createBrevoAdapter({ env })
  const appUrl = (resolveDeploymentAppUrl(env) || env.VITE_APP_URL || '').replace(/\/$/, '')

  function auditClient() {
    try {
      return client()
    } catch {
      return null
    }
  }

  function recordFailedLogin(
    req,
    email,
    { method = 'password', reason = 'invalid_credentials' } = {},
  ) {
    return recordOperationalAuditEvent(auditClient(), {
      source: 'identity',
      action: 'auth.login_failed',
      entityType: 'athlete',
      entityId: anonymousIdentityId('email', email),
      actorType: 'anonymous',
      status: 'failed',
      severity: 'warning',
      metadata: requestAuditMetadata(req, { method, reason }),
    })
  }

  /**
   * Abre la sesión de atleta y arma la respuesta de /login: la comparten la
   * contraseña y el código por mail, así las dos entradas devuelven lo mismo.
   */
  async function startAthleteSession(req, res, row, remember) {
    const session = await createAthleteSession({
      client: client(),
      athleteId: row.id,
      req,
      remember,
    })
    res.cookie(
      ATHLETE_SESSION_COOKIE_NAME,
      session.token,
      getAthleteSessionCookieOptions(env, { remember }),
    )
    // Recién logueado por /acceder, el menú ya sabe si hay «Panel» y a
    // qué link de Seguridad lleva: sin esto aparecía recién al recargar.
    const linked = await linkedStaffForAthlete(prisma, {
      email: row.email,
      isEmailVerified: () => Boolean(row.email_verified_at),
    })
    return {
      user: {
        role: 'athlete_plu',
        athleteId: row.id,
        name: tidyPersonName(row.full_name),
        email: row.email,
        ...(linked.staffAvailable ? { staffAvailable: true } : {}),
        ...(linked.staffDoorEventSlug ? { staffDoorEventSlug: linked.staffDoorEventSlug } : {}),
      },
    }
  }

  /**
   * Alta fallida. El trigger de `athletes` ya asienta las altas exitosas, pero
   * un alta que no llega a completarse (documento duplicado, base caida) no
   * dejaba nada: la unica evidencia de que alguien intento afiliarse y no pudo
   * era el reclamo del atleta.
   */
  function recordFailedRegistration(req, { email, documentId, error }) {
    const diagnosis = diagnosePaymentFailure(error)
    logger.warn('identity.registration_failed', {
      requestId: req.requestId,
      reason: error?.details?.code ?? error?.status ?? null,
      err: error,
    })
    return recordOperationalAuditEvent(auditClient(), {
      source: 'identity',
      action: 'account.registration_failed',
      entityType: 'athlete',
      entityId: anonymousIdentityId('email', email),
      actorType: 'anonymous',
      status: 'failed',
      severity: error?.status >= 500 ? 'danger' : 'warning',
      metadata: requestAuditMetadata(req, {
        reason: error?.details?.code ?? 'unexpected_error',
        status: error?.status ?? 500,
        message: error?.message ?? String(error),
        documentFingerprint: documentId ? anonymousIdentityId('document', documentId) : null,
        diagnosis: { code: diagnosis.code, fix: diagnosis.fix },
        stack: typeof error?.stack === 'string' ? error.stack.slice(0, 4_000) : null,
      }),
    })
  }

  /**
   * Alta de una orden de cobro (afiliacion, inscripcion o combo). Es el
   * eslabon anterior al checkout: sin este asiento, una orden que se creaba y
   * nunca llegaba a pagarse no se distinguia de una que jamas se creo.
   */
  function paymentTrail() {
    return createPaymentAuditTrail({ client: auditClient() })
  }

  async function recordOrderCreated(req, { concept, result, planCode = null, eventSlug = null }) {
    const order = result?.paymentOrder ?? result?.order ?? result
    const orderId = order?.id ?? order?.paymentId ?? null
    if (!orderId) return false
    return paymentTrail().record({
      action: PAYMENT_TRAIL_ACTIONS.orderCreated,
      entityType: 'athlete_payment_order',
      entityId: orderId,
      status: order?.status ?? 'pendiente',
      metadata: {
        concept,
        planCode,
        eventSlug,
        method: order?.method ?? null,
        amount: order?.amount ?? null,
        currency: order?.currency ?? null,
      },
    })
  }

  async function recordOrderFailure(req, { concept, error, planCode = null, eventSlug = null }) {
    return paymentTrail().recordFailure({
      stage: `order_create:${concept}`,
      entityType: 'athlete_payment_order',
      entityId: `pending:${concept}`,
      error,
      metadata: { concept, planCode, eventSlug },
    })
  }

  // Un solo dispatcher para los emails de esta ruta. Sin Supabase queda en
  // modo degradado (envía sin log) en vez de romper el armado de la app.
  function mailDispatcher() {
    let notificationRepository = null
    try {
      const supabase = client()
      if (supabase) notificationRepository = createSupabaseNotificationRepository(supabase)
    } catch {
      notificationRepository = null
    }
    return createEmailDispatcher({ repository: notificationRepository, brevo: mailer, env })
  }

  /**
   * Los emails de esta ruta son best-effort: el alta y el pedido de
   * recuperación ya se completaron en la DB antes de llegar acá, así que un
   * fallo de Brevo no puede tirar el request.
   *
   * Devuelve el status del dispatcher (`sent`, `skipped`, `failed`, …) para
   * que el reenvío de verificación no mienta un ok cuando no salió nada.
   */
  async function sendBestEffort(type, input) {
    try {
      return await mailDispatcher().send(type, input)
    } catch (error) {
      console.warn(`[email:${type}] no se pudo enviar`, error?.message ?? error)
      return { status: 'failed', created: false, emailLog: error?.emailLog ?? null }
    }
  }

  function emailWasSent(result) {
    return result?.status === 'sent'
  }

  // Mail "Tu credencial para {evento}" (QR adjunto). Sin Supabase ni doble de
  // repositorio no hay de dónde leer la inscripción: se omite en silencio.
  function credentialMailer() {
    const credentialRepository =
      eventCredentialRepository ?? (client() ? createEventCredentialRepository(client()) : null)
    if (!credentialRepository) return null
    return createEventCredentialNotificationService({
      repository: credentialRepository,
      dispatcher: mailDispatcher(),
      env,
    })
  }

  /** Al confirmar a mano: la confirmación ya quedó en la base, el mail no la revierte. */
  async function sendCredentialBestEffort(registrationId) {
    try {
      return (await credentialMailer()?.sendForRegistration(registrationId)) ?? 'skipped'
    } catch (error) {
      console.warn('[email:event_credential] no se pudo enviar', error?.message ?? error)
      return 'failed'
    }
  }

  async function sendOnboardingEmails(row) {
    // Un solo mail de alta: bienvenida + confirmación + OTP.
    // Antes salían `welcome` y `email_verification` en paralelo y duplicaban
    // la bandeja del atleta con dos asuntos distintos.
    return sendVerificationEmail(row)
  }

  async function sendVerificationEmail(row) {
    const token = createEmailVerificationToken({
      athleteId: row.id,
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
      secret: env.AUTH_SECRET,
    })
    const verificationCode = createEmailVerificationOtp()
    const codeHash = hashEmailVerificationOtp(verificationCode)
    const otpExpiresAt = new Date(Date.now() + EMAIL_OTP_TTL_MS)

    // No enviar nunca un OTP que la base no pudo persistir: el atleta lo
    // recibiría pero no habría forma de validarlo. El caller lo trata como
    // best-effort y permite reintentar el envío cuando se recupere la DB.
    await repo().storeEmailOtp(row.id, codeHash, otpExpiresAt)

    return sendBestEffort('email_verification', {
      to: row.email,
      toName: tidyPersonName(row.full_name),
      entityType: 'athlete',
      entityId: row.id,
      // Un reenvío tiene que llegar de verdad, así que la clave lleva la
      // marca de tiempo: si no, la idempotencia lo descartaría en silencio.
      idempotencyKey: `email:verification:${row.id}:${Date.now()}`,
      params: {
        name: tidyPersonName(row.full_name),
        verificationUrl: buildEmailVerificationUrl(appUrl, token),
        verificationCode,
      },
    })
  }

  /**
   * Afiliarse e inscribirse exigen email confirmado: son las dos acciones que
   * terminan en un pago, y mandar un comprobante a una dirección con un typo
   * deja al atleta sin constancia y sin forma de reclamar.
   */
  async function assertAthleteDocumentsComplete(
    athleteId,
    purpose,
    { requiresMembership = false } = {},
  ) {
    if (typeof repo().findDocumentPack !== 'function') return
    const pack = await repo().findDocumentPack(athleteId)
    if (pack?.unavailable) return
    const athlete = {
      birthDate: pack.birthDate,
      documentsGrandfathered: pack.documentsGrandfathered,
    }
    const gate = documentPackGate(athlete, pack.documents, { purpose, requiresMembership })
    if (!gate.blocked) return
    const labels = gate.missing.map((kind) => ATHLETE_DOCUMENT_KIND_LABELS[kind] ?? kind).join(', ')
    throw new HttpError(
      422,
      `Subí los documentos obligatorios antes de continuar: falta ${labels}.`,
      {
        code: 'ATHLETE_DOCUMENTS_INCOMPLETE',
        missing: gate.missing,
      },
    )
  }

  /**
   * "¿Quién es tu entrenador/a?" es obligatorio en toda inscripción a torneo:
   * el día de la competencia habilita a ese entrenador en la entrada en calor.
   * "Me entreno solo/a" es una respuesta válida. La respuesta que viene con la
   * inscripción se guarda en el perfil (es lo declarado: no habilita accesos;
   * se valida en el pesaje). Sin respuesta nueva alcanza con una ya dada antes.
   *
   * Valida ahora y devuelve con qué guardarla (o null): la ruta la guarda recién
   * antes de crear la orden, para que un pedido rechazado por otra causa (cupo,
   * canal, combo) no cambie el entrenador del perfil. Sin las columnas del
   * entrenador en la base (20271204100000) no se pide: no hay dónde guardarlo.
   */
  async function assertRegistrationCoach(athleteId, coach) {
    if (typeof repo().setCoach !== 'function') return null
    const saved =
      typeof repo().findCoachAnswer === 'function' ? await repo().findCoachAnswer(athleteId) : null
    if (saved?.unavailable) return null
    if (isCoachAnswerGiven(coach)) {
      return () =>
        repo().setCoach(athleteId, {
          athleteId: coach.athleteId ?? null,
          name: coach.selfCoached ? null : (coach.name ?? null),
          selfCoached: coach.selfCoached === true,
        })
    }
    if (saved?.coach_answered_at && isCoachAnswerGiven(saved)) return null
    throw new HttpError(422, 'Contanos quién es tu entrenador/a para inscribirte a este torneo.', {
      code: 'COACH_REQUIRED',
    })
  }

  async function assertMembershipFileComplete(athleteId) {
    if (typeof repo().findProfileCompleteness !== 'function') return
    const row = await repo().findProfileCompleteness(athleteId)
    if (!row) return
    const status = membershipFileStatus(row)
    if (status.complete) return
    throw new HttpError(
      422,
      `Completá los datos de afiliación antes de pagar: falta ${status.labels.join(', ')}.`,
      {
        code: 'ATHLETE_MEMBERSHIP_DATA_INCOMPLETE',
        missing: status.missing,
        invalid: status.invalid,
      },
    )
  }

  async function assertEmailVerified(athleteId) {
    const contact = await repo().findContact(athleteId)
    if (contact && !contact.email_verified_at) {
      // El texto no promete un reenvío que nadie dispara: el enlace sale solo
      // si el atleta lo pide, y el `code` es lo que habilita ese botón en la
      // pantalla donde se cortó el checkout.
      throw new HttpError(
        403,
        'Confirmá tu correo antes de continuar. Revisá tu bandeja o pedí un enlace nuevo.',
        {
          code: 'EMAIL_NOT_VERIFIED',
        },
      )
    }
  }

  /**
   * La inscripción no puede depender de que la UI haya mostrado el aviso: el
   * mismo requisito se verifica para API, reintentos e idempotencia. Los datos
   * de emergencia siguen siendo voluntarios para adultos; se piden y se
   * recuerdan en el perfil, pero no bloquean una inscripción válida.
   */
  async function assertCompetitionProfileComplete(profile) {
    const labels = {
      full_name: 'nombre y apellido',
      birth_date: 'fecha de nacimiento',
      sex: 'sexo competitivo',
      gym: 'equipo o gimnasio',
      phone: 'teléfono',
      country: 'país',
      province: 'provincia',
      category: 'categoría de competencia',
      estimated_weight: 'peso estimado',
    }
    const isMissing = (field) => {
      if (field === 'estimated_weight') {
        const weight = Number(profile?.[field])
        return !Number.isFinite(weight) || weight < 10 || weight > 250
      }
      return !String(profile?.[field] ?? '').trim()
    }
    const missing = Object.entries(labels)
      .filter(([field]) => isMissing(field))
      .map(([, label]) => label)

    if (missing.length) {
      throw new HttpError(
        422,
        `Completá tu perfil antes de inscribirte: falta ${missing.join(', ')}.`,
        {
          code: 'ATHLETE_PROFILE_INCOMPLETE',
          missing: Object.keys(labels).filter((field) => isMissing(field)),
        },
      )
    }
  }

  /** PLU §1.3: franja de edad (+ Open) según DOB y fecha del evento. */
  function assertDeclaredWeightClass(sex, value) {
    const canonical = canonicalDeclaredWeightClass(value)
    if (!canonical || !isDeclaredWeightClassForSex(sex, canonical)) {
      throw new HttpError(422, 'Seleccioná la categoría de peso en la que vas a competir.', {
        code: 'WEIGHT_CLASS_INVALID',
      })
    }
    return canonical
  }

  function embeddedRelation(value) {
    return Array.isArray(value) ? (value[0] ?? null) : (value ?? null)
  }

  function assertRosterOpen(event) {
    if (event?.roster_frozen_at) {
      throw new HttpError(409, 'El padrón de este evento está cerrado después del pesaje.', {
        code: 'ROSTER_FROZEN',
      })
    }
  }

  /**
   * "Solo anuncio" (`rules.salesIntent`): el evento se publica para anunciarlo
   * sin abrir todavía el cobro de inscripciones. Antes solo cambiaba el
   * semáforo del panel y el checkout seguía cobrando igual.
   */
  function assertRegistrationNotAnnounceOnly(event) {
    if (isAnnounceOnly(event?.rules?.salesIntent)) {
      throw new HttpError(
        409,
        'Este evento todavía no vende inscripciones: por ahora está publicado solo como anuncio.',
        { code: 'REGISTRATION_ANNOUNCE_ONLY' },
      )
    }
  }

  /**
   * Módulo «Combo» apagado en el evento: no se vende aunque haya una oferta
   * vigente. El catálogo ya no la publica; esto cubre una pestaña vieja o un
   * pedido armado a mano.
   */
  function assertComboModuleOn(event) {
    if (!isStoredEventModuleOn(event, 'combo')) {
      throw new HttpError(409, 'Este evento no ofrece el combo de afiliación e inscripción.', {
        code: EVENT_MODULE_DISABLED,
      })
    }
  }

  /** Submission admite una inscripción por cada categoría elegida. */
  function eventAllowsMultipleCategories(event) {
    const template = String(event?.rules?.landing?.templateId ?? '')
      .trim()
      .toLowerCase()
    return (
      template === 'submission' ||
      String(event?.slug ?? '')
        .toLowerCase()
        .startsWith('barbell-submission')
    )
  }

  /**
   * División(es) y modalidades de la inscripción, validadas contra la edad en la
   * fecha del evento. Devuelve la selección canónica: la división de edad queda
   * primera (100%), Open segunda (50%).
   */
  function assertCompetitionSelection(body, profile, event) {
    const birthDate = profile?.birth_date ?? profile?.birthDate ?? null
    const eventDate = event?.starts_at ?? event?.startsAt ?? null
    const divisions = validateDivisionSelection({
      division: body.division,
      secondaryDivision: body.secondaryDivision,
      birthDate,
      referenceDate: eventDate || undefined,
    })
    if (!divisions.ok && divisions.code === 'DIVISION_INVALID') {
      throw new HttpError(422, 'Elegí una división válida.', { code: 'DIVISION_INVALID' })
    }
    if (!divisions.ok) {
      const { allowed } = divisions
      throw new HttpError(
        422,
        allowed.length
          ? `La división no corresponde a tu edad en la fecha del evento. Opciones: ${allowed.join(', ')}.`
          : 'No hay una división válida para tu edad en la fecha del evento.',
        { code: 'DIVISION_AGE_MISMATCH', allowed },
      )
    }

    const modalities = validateModalities(body.modalities)
    if (!modalities.ok) {
      const messages = {
        MODALITY_REQUIRED: 'Elegí al menos un levantamiento.',
        MODALITY_INVALID: 'Elegí un levantamiento válido.',
        MODALITY_COMBINATION_INVALID:
          'Push-Pull ya incluye banco y peso muerto: no se combina con ellos.',
      }
      throw new HttpError(422, messages[modalities.code], { code: modalities.code })
    }
    // Lo que el evento ofrece manda sobre el catálogo completo.
    const categories = normalizeRegistrationCategories(
      body.categories?.length ? body.categories : body.category,
    )
    if (!categories.length) {
      throw new HttpError(422, 'Elegí al menos una categoría de competencia.', {
        code: 'CATEGORY_REQUIRED',
      })
    }
    // `category` es obligatoria y tiene que estar entre las elegidas: si no, un
    // cliente desfasado inscribía en otra categoría sin que nadie lo notara.
    if (body.categories?.length && !categories.includes(body.category)) {
      throw new HttpError(
        422,
        'La categoría elegida no coincide con la inscripción. Volvé a elegirla.',
        {
          code: 'CATEGORY_MISMATCH',
        },
      )
    }
    if (categories.length > 1 && !eventAllowsMultipleCategories(event)) {
      throw new HttpError(422, 'Este evento permite una sola categoría de competencia.', {
        code: 'MULTIPLE_CATEGORIES_UNAVAILABLE',
      })
    }
    const offered = validateSelectionAgainstOffering(
      {
        category: categories[0],
        categories,
        division: divisions.primary,
        secondaryDivision: divisions.secondary,
        modalities: modalities.modalities,
      },
      offeringFromRules(event?.rules),
    )
    if (!offered.ok) {
      const messages = {
        OFFERING_CATEGORY_UNAVAILABLE: 'Este evento no ofrece esa categoría de competencia.',
        OFFERING_DIVISION_UNAVAILABLE: 'Este evento no ofrece esa división.',
        OFFERING_MODALITY_UNAVAILABLE: 'Este evento no ofrece esa modalidad.',
      }
      throw new HttpError(422, messages[offered.code], { code: offered.code })
    }
    return {
      category: categories[0],
      categories,
      division: divisions.primary,
      secondaryDivision: divisions.secondary || null,
      modalities: modalities.modalities,
    }
  }

  /**
   * Precios del combo: el paquete por cada categoría, más los recargos (50% por
   * la segunda división y por cada modalidad extra) cotizados sobre la
   * inscripción suelta del evento, en cada canal.
   */
  function comboSelectionPrices(event, comboOffer, selection) {
    const categoryCount = registrationCategoryCount(selection.categories)
    const extras = (registrationPrice) => {
      const priced = priceRegistrationSelection({
        basePrice: registrationPrice,
        secondary: selection.secondaryDivision,
        categoryCount,
        modalities: selection.modalities,
      })
      return priced.surcharge + priced.modalitySurcharge
    }
    const manualBase = comboOffer.manualPrice
    return {
      defaultPrice: Number(comboOffer.price) * categoryCount + extras(event.price),
      manualPrice:
        manualBase === null || manualBase === undefined
          ? null
          : Number(manualBase) * categoryCount + extras(event.manual_price ?? event.price),
    }
  }

  async function recordRegistrationAccessUse(gate, { athleteId, orderId, concept }) {
    if (!gate) return
    await accessRepo().recordUse({ gate, athleteId, orderId, concept })
  }

  // Público y rate-limited: el wizard pregunta al salir del campo si el
  // correo/documento ya están tomados, antes de pedir el resto del perfil.
  router.post(
    '/check-availability',
    publicWriteLimiter,
    validateBody(availabilitySchema),
    async (req, res, next) => {
      try {
        const availability = await repo().checkAvailability(req.validatedBody)
        res.json(availability)
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/register',
    publicWriteLimiter,
    validateBody(registerSchema),
    async (req, res, next) => {
      try {
        const { password, ...form } = req.validatedBody
        // Pre-check con campos concretos: PLU07 del unique es ambiguo
        // (email o documento) y el formulario no sabía qué corregir.
        const availability = await repo().checkAvailability({
          email: form.email,
          documentId: form.documentId,
        })
        if (availability.emailTaken || availability.documentTaken) {
          const conflict = athleteExistsError(availability)
          await recordFailedRegistration(req, {
            email: form.email,
            documentId: form.documentId,
            error: conflict,
          })
          throw conflict
        }
        if (form.gym) {
          form.gym = await resolveGymName(form.gym)
        }
        const row = await repo().register(form, await hashPassword(password))
        const session = await createAthleteSession({
          client: client(),
          athleteId: row.id,
          req,
          remember: true,
        })
        res.cookie(
          ATHLETE_SESSION_COOKIE_NAME,
          session.token,
          getAthleteSessionCookieOptions(env, { remember: true }),
        )
        // La operación de negocio ya quedó confirmada. El dispatcher reserva el
        // outbox antes de llamar a Brevo; esperar este best-effort garantiza que
        // el email crítico quede enviado o programado para reintento antes de que
        // una función serverless pueda finalizar después de responder.
        const delivery = await sendOnboardingEmails(row).catch((error) => {
          logger.warn('identity.onboarding_email_failed', { athleteId: row.id, err: error })
          return { status: 'failed' }
        })
        logger.info('identity.account_created', {
          athleteId: row.id,
          emailVerificationSent: emailWasSent(delivery),
        })
        res.status(201).json({
          athlete: row,
          emailVerification: { sent: emailWasSent(delivery) },
        })
      } catch (error) {
        // Carrera entre dos altas: el unique sigue siendo PLU07. Traducimos a
        // ATHLETE_EXISTS genérico para que el front muestre el mismo copy.
        if (error instanceof HttpError && error.details?.code === 'PLU07') {
          const conflict = new HttpError(409, 'Ya existe una cuenta con ese correo o documento.', {
            code: 'ATHLETE_EXISTS',
            fields: { email: 'taken', documentId: 'taken' },
          })
          await recordFailedRegistration(req, {
            email: req.validatedBody?.email,
            documentId: req.validatedBody?.documentId,
            error: conflict,
          })
          next(conflict)
          return
        }
        // El asiento del conflicto pre-chequeado ya salio arriba; este cubre
        // todo lo demas (base caida, sesion no emitida, hash fallido).
        if (!(error instanceof HttpError && error.details?.code === 'ATHLETE_EXISTS')) {
          await recordFailedRegistration(req, {
            email: req.validatedBody?.email,
            documentId: req.validatedBody?.documentId,
            error,
          })
        }
        next(error)
      }
    },
  )

  /**
   * Colección consolidada de gimnasios para autocompletado en el front.
   * Preferencia: catálogo canónico `Gym`; fallback: strings de atletas fusionados.
   */
  router.get('/gyms', publicReadLimiter, async (req, res, next) => {
    try {
      let gyms = []

      try {
        const supabase = client()
        if (supabase?.from) {
          const { data, error } = await supabase.from('athletes').select('gym')
          if (error) throw error
          const anchors = mergeGymVariants((data ?? []).map((row) => ({ name: row.gym, count: 1 })))
          gyms = anchors.map((g) => g.name).sort((a, b) => a.localeCompare(b, 'es'))
        }
      } catch (athleteCatalogError) {
        logger.warn('athlete.gyms_athlete_catalog_unavailable', { err: athleteCatalogError })
      }

      try {
        if (gyms.length === 0) {
          const org = await prisma.organization.findFirst()
          if (org) {
            const catalog = await prisma.gym.findMany({
              where: { organizationId: org.id },
              select: { name: true },
              orderBy: { name: 'asc' },
            })
            gyms = catalog.map((g) => g.name).filter(Boolean)
          }
        }
      } catch (catalogError) {
        logger.warn('athlete.gyms_catalog_unavailable', { err: catalogError })
      }

      if (gyms.length === 0) {
        const rows = await prisma.organizationAthlete.groupBy({
          by: ['gym'],
          _count: { gym: true },
          // Dos condiciones, no dos veces la misma clave: `{ not: null, not: '' }`
          // es un objeto con `not` duplicada, así que la segunda pisaba la primera
          // y de las dos intenciones sólo sobrevivía una. Con `AND` las dos se
          // aplican, que es lo que este groupBy necesita: sin nulos y sin
          // cadenas vacías, o el listado de gimnasios ancla arranca con una
          // fila fantasma.
          where: { AND: [{ gym: { not: null } }, { gym: { not: '' } }] },
        })
        const anchors = mergeGymVariants(
          rows.map((row) => ({ name: row.gym, count: row._count.gym })),
        )
        gyms = anchors.map((g) => g.name).sort((a, b) => a.localeCompare(b, 'es'))
      }

      res.json({ gyms })
    } catch (error) {
      next(error)
    }
  })

  // Público: el link llega por email y se abre sin sesión iniciada.
  router.post(
    '/verify-email',
    publicWriteLimiter,
    validateBody(
      z.object({ token: z.string().trim().min(20, 'El enlace de verificación no es válido.') }),
    ),
    async (req, res, next) => {
      try {
        const payload = verifyEmailVerificationToken(req.validatedBody.token, {
          secret: env.AUTH_SECRET,
        })
        if (!payload) {
          throw new HttpError(400, 'El enlace de verificación no es válido o ya venció.')
        }
        const result = await repo().verifyEmail(payload.aid)
        if (!result?.verified) {
          throw new HttpError(400, 'El enlace de verificación no es válido o ya venció.')
        }
        res.json({ ok: true, email: result.email })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post('/me/resend-verification', athleteWriteLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const contact = await repo().findContact(auth.athleteId)
      if (!contact) throw new HttpError(404, 'Cuenta no encontrada.')
      if (contact.email_verified_at) {
        res.json({ ok: true, alreadyVerified: true })
        return
      }
      const delivery = await sendVerificationEmail(contact)
      if (!emailWasSent(delivery)) {
        throw new HttpError(503, 'No pudimos enviar el correo. Intentá de nuevo en un momento.', {
          code: 'EMAIL_NOT_SENT',
        })
      }
      res.json({ ok: true, alreadyVerified: false })
    } catch (error) {
      next(error)
    }
  })

  /**
   * El atleta regenera su QR: el anterior (y el QR legado de sus afiliaciones)
   * deja de abrir la credencial y la puerta. Para cuando compartió una captura
   * o perdió el teléfono; queda en la auditoría como acción del atleta.
   */
  router.post('/me/credential/rotate', athleteWriteLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const result = await repo().rotateAthleteCredentialToken(
        auth.athleteId,
        `athlete:${auth.athleteId}`,
        'athlete',
      )
      const credentialToken = result?.athlete?.credential_token ?? null
      if (!credentialToken) throw new HttpError(502, 'No se pudo regenerar el QR.')
      // El código dictado rota con el QR (trigger athletes_sync_gate_code).
      const gateCode = await repo()
        .getAthleteGateCode?.(auth.athleteId)
        .catch(() => null)
      res.set('Cache-Control', 'private, no-store')
      res.json({ credentialToken, gateCode: gateCode ?? null })
    } catch (error) {
      next(error)
    }
  })

  /**
   * El código XXX-XXX de la credencial, para dictarlo en la puerta si el QR no
   * se lee. Es un alias del QR: lo ve sólo el titular y nunca viaja en la
   * fila del atleta (ver 20280112100000_athlete_gate_code.sql).
   */
  router.get('/me/door-code', async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const gateCode = (await repo().getAthleteGateCode?.(auth.athleteId)) ?? null
      res.set('Cache-Control', 'private, no-store')
      res.json({ gateCode })
    } catch (error) {
      next(error)
    }
  })

  // Sus resultados oficiales (para la historia "Mi resultado"): sólo de las
  // planillas de torneos donde estuvo inscripto, emparejados por nombre.
  router.get('/me/results', async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const results = await listAthleteMeetResults(client(), auth.athleteId)
      res.set('Cache-Control', 'private, no-store')
      res.json({ results })
    } catch (error) {
      next(error)
    }
  })

  // Confirma el correo con el OTP del mail cuando el deep link no abre.
  router.post(
    '/me/verify-email-code',
    athleteWriteLimiter,
    validateBody(
      z.object({
        code: z
          .string()
          .trim()
          .regex(/^\d{8}$/, 'Ingresá el código de 8 dígitos del correo.'),
      }),
    ),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const code = normalizeEmailVerificationOtp(req.validatedBody.code)
        if (!code) {
          throw new HttpError(400, 'Ingresá el código de 8 dígitos del correo.')
        }

        const result = await repo().verifyEmailWithOtp(
          auth.athleteId,
          hashEmailVerificationOtp(code),
          EMAIL_OTP_MAX_ATTEMPTS,
        )

        if (result?.verified) {
          res.json({
            ok: true,
            email: result.email,
            alreadyVerified: Boolean(result.alreadyVerified),
          })
          return
        }

        const reason = result?.reason
        if (reason === 'locked') {
          throw new HttpError(429, 'Demasiados intentos. Pedí un código nuevo desde Mi cuenta.', {
            code: 'EMAIL_OTP_LOCKED',
          })
        }
        if (reason === 'expired') {
          throw new HttpError(400, 'El código venció. Pedí uno nuevo desde Mi cuenta.', {
            code: 'EMAIL_OTP_EXPIRED',
          })
        }
        throw new HttpError(400, 'El código no es válido. Revisalo e intentá de nuevo.', {
          code: 'EMAIL_OTP_INVALID',
        })
      } catch (error) {
        next(error)
      }
    },
  )

  // Preset de riesgo de autenticación (no el de escritura pública, que era más
  // permisivo), pero con instancia propia: `authLimiter` lo comparte el login
  // de staff, que el cliente prueba primero en cada intento (ver
  // athleteAuthLimiter en middleware/rateLimit.js).
  router.post(
    '/login',
    athleteAuthLimiter,
    athleteAuthAccountLimiter,
    passwordHashShedder,
    validateBody(loginSchema),
    async (req, res, next) => {
      try {
        // Mismo esquema que el login de staff: el bloqueo por cuenta se consulta
        // antes del bcrypt. Acá pesa incluso más, porque el padrón es mucho más
        // grande que el puñado de cuentas operativas y una lista de credenciales
        // filtradas tiene muchas más casillas para probar.
        const identity = {
          scope: IDENTITY_SCOPES.athleteLogin,
          identity: req.validatedBody.email,
          deps: { supabaseAdmin: client() },
          env,
        }
        await assertIdentityNotLocked(identity)

        const row = await repo().findLogin(req.validatedBody.email)
        // Igual que en el login de staff: bcrypt corre siempre, exista o no la
        // cuenta, para que el tiempo de respuesta no enumere el padrón.
        const passwordMatches = await verifyPassword(req.validatedBody.password, row?.password_hash)

        if (!row || row.status === 'bloqueado' || !passwordMatches) {
          await registerIdentityFailure(identity)
          await recordFailedLogin(req, req.validatedBody.email)
          throw new HttpError(401, 'Credenciales invalidas.')
        }
        await clearIdentityFailures(identity)
        // /acceder prueba primero el login de staff, y ese 401 suma un fallo al
        // mail en `staff_login`. Una persona de puerta que también es atleta
        // juntaba fallos con cada ingreso correcto a su cuenta y terminaba con
        // la contraseña de la puerta bloqueada (auditoría 10/12). Sólo con la
        // casilla probada: si no, cualquiera que diera de alta un atleta con el
        // mail de un guardia le borraría los fallos a su cuenta de staff.
        if (row.email_verified_at) {
          await clearIdentityFailures({ ...identity, scope: IDENTITY_SCOPES.staffLogin })
        }
        const remember = req.validatedBody.remember === true
        res.json(await startAthleteSession(req, res, row, remember))
      } catch (error) {
        next(error)
      }
    },
  )

  // Anti-enumeración: siempre 200 con el mismo mensaje, exista o no la cuenta.
  router.post(
    '/forgot-password',
    publicWriteLimiter,
    validateBody(forgotPasswordSchema),
    async (req, res, next) => {
      try {
        const { email } = req.validatedBody
        const row = await repo().findLogin(email)

        if (row && row.status !== 'bloqueado' && row.password_hash) {
          const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS)
          const token = createPasswordResetToken({ athleteId: row.id, expiresAt })
          await repo().createPasswordResetToken(row.id, hashPasswordResetToken(token), expiresAt)
          const resetUrl = buildPasswordResetUrl(appUrl, token)
          await sendBestEffort('password_reset', {
            to: row.email,
            toName: tidyPersonName(row.full_name),
            entityType: 'athlete',
            entityId: row.id,
            // Cada pedido genera un token nuevo, así que la clave lleva el
            // vencimiento: si el atleta pide dos veces, recibe dos enlaces.
            idempotencyKey: `email:password-reset:${row.id}:${expiresAt.getTime()}`,
            params: {
              name: tidyPersonName(row.full_name),
              resetUrl,
              expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
            },
          })
        }

        res.json({ ok: true, message: FORGOT_OK_MESSAGE })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * «Entrar con un código por mail» (sólo atletas). Pide el código.
   *
   * Anti-enumeración como /forgot-password: siempre 200 con el mismo mensaje,
   * exista o no la cuenta, y el tope por mail cuenta cada pedido (no sólo los
   * de cuentas reales) para que el bloqueo tampoco delate nada. Tope: 5 mails
   * cada 15 minutos por dirección (identityGuard) además de los baldes por IP.
   */
  router.post(
    '/login-code',
    athleteAuthLimiter,
    athleteAuthAccountLimiter,
    validateBody(loginCodeRequestSchema),
    async (req, res, next) => {
      try {
        const { email } = req.validatedBody
        const throttle = {
          scope: IDENTITY_SCOPES.loginCodeRequest,
          identity: email,
          deps: { supabaseAdmin: client() },
          env,
        }
        const { locked } = await inspectIdentityLock(throttle)
        if (!locked) {
          await registerIdentityFailure(throttle)
          const row = await repo().findLogin(email)
          if (row && row.status !== 'bloqueado') {
            await issueAndSendLoginCode(row)
          }
        }
        res.json({ ok: true, message: LOGIN_CODE_OK_MESSAGE })
      } catch (error) {
        next(error)
      }
    },
  )

  // Best-effort: un fallo al guardar o al mandar no puede cambiar la
  // respuesta (diría qué mails tienen cuenta). Queda en el log.
  async function issueAndSendLoginCode(row) {
    try {
      const code = createLoginCode()
      const expiresAt = new Date(Date.now() + LOGIN_CODE_TTL_MS)
      const issued = await repo().issueLoginCode(
        row.id,
        hashLoginCode({ athleteId: row.id, code, env }),
        expiresAt,
      )
      // Nunca mandar un código que la base no guardó: no habría cómo canjearlo.
      if (!issued) {
        logger.warn('identity.login_code_not_issued', { athleteId: row.id })
        return
      }
      await sendBestEffort('login_code', {
        to: row.email,
        toName: row.full_name,
        entityType: 'athlete',
        entityId: row.id,
        // Cada pedido es un código nuevo: la clave lleva el vencimiento.
        idempotencyKey: `email:login-code:${row.id}:${expiresAt.getTime()}`,
        params: { name: row.full_name, code, expiresInMinutes: LOGIN_CODE_TTL_MINUTES },
      })
    } catch (error) {
      logger.warn('identity.login_code_issue_failed', { athleteId: row.id, err: error })
    }
  }

  /**
   * Canjea el código y abre la misma sesión que /login. Bloqueo por mail con
   * su propio alcance (`login_code`): quien quedó bloqueado probando
   * contraseñas tiene que poder entrar por acá.
   */
  router.post(
    '/login-code/verify',
    athleteAuthLimiter,
    athleteAuthAccountLimiter,
    validateBody(loginCodeVerifySchema),
    async (req, res, next) => {
      try {
        const { email, code, remember } = req.validatedBody
        const identity = {
          scope: IDENTITY_SCOPES.loginCode,
          identity: email,
          deps: { supabaseAdmin: client() },
          env,
        }
        await assertIdentityNotLocked(identity)

        const row = await repo().findLogin(email)
        const result =
          row && row.status !== 'bloqueado'
            ? await repo().consumeLoginCode(
                row.id,
                hashLoginCode({ athleteId: row.id, code, env }),
                LOGIN_CODE_MAX_ATTEMPTS,
              )
            : null

        if (!result?.ok) {
          await registerIdentityFailure(identity)
          await recordFailedLogin(req, email, {
            method: 'email_code',
            reason: result?.reason ?? 'no_account',
          })
          throw new HttpError(400, LOGIN_CODE_REJECTED_MESSAGE, { code: 'LOGIN_CODE_REJECTED' })
        }

        // La casilla quedó probada: se limpian los contadores del código, de
        // los pedidos y de la contraseña de atleta (el de staff no se toca:
        // esta entrada no lo prueba).
        await Promise.all([
          clearIdentityFailures(identity),
          clearIdentityFailures({ ...identity, scope: IDENTITY_SCOPES.loginCodeRequest }),
          clearIdentityFailures({ ...identity, scope: IDENTITY_SCOPES.athleteLogin }),
        ])
        const body = await startAthleteSession(req, res, row, remember === true)
        await recordOperationalAuditEvent(auditClient(), {
          source: 'identity',
          action: 'auth.login_succeeded',
          entityType: 'athlete',
          entityId: row.id,
          actorType: 'athlete',
          actorId: row.id,
          status: 'succeeded',
          severity: 'success',
          metadata: requestAuditMetadata(req, {
            method: 'email_code',
            remember: remember === true,
          }),
        })
        res.json(body)
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/reset-password',
    publicWriteLimiter,
    validateBody(resetPasswordSchema),
    async (req, res, next) => {
      try {
        const payload = verifyPasswordResetToken(req.validatedBody.token)
        if (!payload) {
          throw new HttpError(400, 'El enlace de recuperación no es válido o ya venció.')
        }

        const credential = await repo().credential(payload.aid)
        if (!credential) {
          throw new HttpError(400, 'El enlace de recuperación no es válido o ya venció.')
        }

        const reset = await repo().resetPasswordWithToken({
          athleteId: payload.aid,
          tokenHash: hashPasswordResetToken(req.validatedBody.token),
          passwordHash: await hashPassword(req.validatedBody.password),
        })
        if (!reset) {
          throw new HttpError(400, 'El enlace de recuperacion no es valido o ya vencio.')
        }

        res.json({ ok: true })
      } catch (error) {
        next(error)
      }
    },
  )

  // Probe de bootstrap (igual que /api/auth/me): sin cookie responde 200 +
  // user null para que el restore anónimo no figure como error en DevTools.
  router.get('/session', async (req, res, next) => {
    try {
      const auth = await readAthleteSession({
        client: client(),
        token: req.cookies?.[ATHLETE_SESSION_COOKIE_NAME],
      })
      if (!auth) {
        res.json({ user: null })
        return
      }

      const revision = await repo().snapshotRevision(auth.athleteId)
      const etag = weakEtagFromParts('athlete-session', auth.athleteId, revision)
      res.set('ETag', etag)
      res.set('Cache-Control', PRIVATE_REVALIDATE_CACHE)
      if (etagMatches(req.headers['if-none-match'], etag)) {
        res.status(304).end()
        return
      }

      const data = await repo().snapshot(auth.athleteId)
      if (data?.athlete && typeof repo().listOpenProfileNotices === 'function') {
        data.athlete.profile_notices = await repo().listOpenProfileNotices(auth.athleteId)
      }
      // Si convive la cookie de staff (puente staff→atleta), el front necesita
      // `staffAvailable` para mostrar "Administrador" en el menú de perfil.
      // Sin esto, un reload restauraba atleta puro y el acceso al panel
      // desaparecía hasta un login fresco.
      //
      // Si la cookie de staff ya venció pero el email sigue ligado a una cuenta
      // staff activa, igual ofrecemos el acceso: al tocar Admin, si no hay
      // sesión staff el navigate manda a login.
      let staffAvailable = false
      // Con sesión de staff viva «Panel» vuelve directo; sin ella, la persona
      // de puerta va a su link de Seguridad (ver linkedStaffForAthlete).
      let staffDoorEventSlug = null
      try {
        const staff = await readSessionFromRequest({ prisma, req })
        staffAvailable = Boolean(staff?.user)
        if (!staffAvailable && data.athlete?.email) {
          ;({ staffAvailable, staffDoorEventSlug } = await linkedStaffForAthlete(prisma, {
            email: data.athlete.email,
            isEmailVerified: () => athleteEmailVerified(auth.athleteId),
          }))
        }
      } catch {
        staffAvailable = false
        staffDoorEventSlug = null
      }
      res.json({
        user: {
          role: 'athlete_plu',
          athleteId: auth.athleteId,
          name: tidyPersonName(data.athlete.full_name),
          email: data.athlete.email,
          photoUrl: data.athlete.photo_url ?? null,
          ...(staffAvailable ? { staffAvailable: true } : {}),
          ...(staffDoorEventSlug ? { staffDoorEventSlug } : {}),
        },
        ...data,
      })
    } catch (error) {
      next(error)
    }
  })

  router.post('/logout', async (req, res, next) => {
    try {
      await revokeAthleteSession({
        client: client(),
        token: req.cookies?.[ATHLETE_SESSION_COOKIE_NAME],
      })
      res.clearCookie(ATHLETE_SESSION_COOKIE_NAME, getClearAthleteSessionCookieOptions(env))
      res.status(204).end()
    } catch (error) {
      next(error)
    }
  })

  router.patch('/me', athleteWriteLimiter, validateBody(updateSchema), async (req, res, next) => {
    try {
      const auth = await athlete(req)
      if (req.validatedBody.gym) {
        req.validatedBody.gym = await resolveGymName(req.validatedBody.gym)
      }
      if (
        typeof repo().athleteHasFrozenRoster === 'function' &&
        typeof repo().findCompetitionProfile === 'function'
      ) {
        const frozen = await repo().athleteHasFrozenRoster(auth.athleteId)
        if (frozen) {
          const current = await repo().findCompetitionProfile(auth.athleteId)
          if (competitionProfileFieldsChanged(current, req.validatedBody)) {
            throw new HttpError(
              409,
              'El padrón de tu evento está cerrado. División, equipamiento y peso estimado ya no se pueden cambiar.',
              { code: 'ROSTER_FROZEN' },
            )
          }
        }
      }
      // El entrenador va PRIMERO: es lo único que la base puede rechazar por su
      // cuenta (nombre de una letra, elegirse a sí mismo, persona inexistente).
      // Guardado después, un rechazo devolvía error con el resto del perfil ya
      // guardado. Así, si falla, no cambió nada.
      const coach =
        req.validatedBody.coach !== undefined && typeof repo().setCoach === 'function'
          ? await repo().setCoach(auth.athleteId, req.validatedBody.coach)
          : undefined
      const row = await repo().update(auth.athleteId, req.validatedBody)
      if (req.validatedBody.isCoach !== undefined && typeof repo().setIsCoach === 'function') {
        row.is_coach = await repo().setIsCoach(auth.athleteId, req.validatedBody.isCoach)
      }
      if (coach !== undefined) {
        row.coach_athlete_id = coach?.coach_athlete_id ?? null
        row.coach_name = coach?.coach_name ?? null
        row.coach_self_coached = coach?.coach_self_coached ?? false
        row.coach_answered_at = coach?.coach_answered_at ?? null
      }
      if (typeof repo().resolveOpenProfileNotices === 'function') {
        await resolveProfileNoticesIfComplete({
          repository: repo(),
          athlete: { id: auth.athleteId, ...athleteProfileFromRow(row) },
        })
      }
      if (typeof repo().listOpenProfileNotices !== 'function') {
        res.json({ athlete: row })
        return
      }
      res.json({
        athlete: {
          ...row,
          profile_notices: await repo().listOpenProfileNotices(auth.athleteId),
        },
      })
    } catch (error) {
      next(error)
    }
  })

  const membershipFileSchema = z.object({
    fullName: z.string(),
    documentId: z.string(),
    birthDate: z.string(),
    sex: z.string(),
    phone: z.string(),
    country: z.string(),
    province: z.string(),
    city: z.string(),
  })

  router.patch(
    '/me/membership-file',
    athleteWriteLimiter,
    validateBody(membershipFileSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const status = membershipFileStatus(req.validatedBody)
        if (!status.complete) {
          throw new HttpError(
            422,
            `Completá los datos de afiliación: falta ${status.labels.join(', ')}.`,
            {
              code: 'ATHLETE_MEMBERSHIP_DATA_INCOMPLETE',
              missing: status.missing,
              invalid: status.invalid,
            },
          )
        }
        if (typeof repo().updateMembershipFile !== 'function') {
          throw new HttpError(503, 'No se pudo guardar la ficha de afiliación.')
        }
        const row = await repo().updateMembershipFile(auth.athleteId, req.validatedBody)
        res.json({ athlete: row })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Buscador de "Entrenador/a" del perfil, entre las personas de la base.
   * Devuelve sólo nombre, equipo y ciudad; con menos de 3 letras, nada.
   */
  /**
   * Respuesta rápida a "¿Quién es tu entrenador/a?" desde el aviso de Mi
   * cuenta: sólo el entrenador, sin reenviar el perfil entero.
   */
  router.put(
    '/me/coach',
    athleteWriteLimiter,
    validateBody(updateSchema.shape.coach.unwrap()),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        if (typeof repo().setCoach !== 'function') {
          throw new HttpError(503, 'Todavía no se puede guardar el entrenador.')
        }
        const coach = await repo().setCoach(auth.athleteId, req.validatedBody)
        res.json({ coach })
      } catch (error) {
        next(error)
      }
    },
  )

  router.get('/me/coach-search', athleteWriteLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const query = String(req.query.q ?? '')
        .replace(/\p{Cc}/gu, '')
        .trim()
        .slice(0, 80)
      if (query.length < 3) {
        res.json({ results: [] })
        return
      }
      const rows = await repo().searchCoaches(auth.athleteId, query)
      res.json({ results: (rows ?? []).map(toCoachCandidate) })
    } catch (error) {
      next(error)
    }
  })

  router.post('/me/profile-notices/:noticeId/read', athleteWriteLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const noticeId = z.string().uuid().safeParse(req.params.noticeId)
      if (!noticeId.success) throw new HttpError(400, 'Aviso inválido.')
      if (typeof repo().markProfileNotice !== 'function') {
        throw new HttpError(503, 'Avisos de perfil no disponibles.')
      }
      res.json({
        notice: await repo().markProfileNotice(noticeId.data, auth.athleteId, { read: true }),
      })
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/me/profile-notices/:noticeId/dismiss',
    athleteWriteLimiter,
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const noticeId = z.string().uuid().safeParse(req.params.noticeId)
        if (!noticeId.success) throw new HttpError(400, 'Aviso inválido.')
        if (typeof repo().markProfileNotice !== 'function') {
          throw new HttpError(503, 'Avisos de perfil no disponibles.')
        }
        res.json({
          notice: await repo().markProfileNotice(noticeId.data, auth.athleteId, {
            read: true,
            dismissed: true,
          }),
        })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Cómo se paga la inscripción de un evento, para el bloque "Cómo pagar" de
   * la landing pública: qué medios acepta (mismo cruce plataforma × evento que
   * el checkout) y dónde se paga en efectivo. Sin datos bancarios: alias y CBU
   * se muestran en el checkout, a quien ya está pagando.
   */
  router.get(
    '/public/events/:eventSlug/payment-info',
    publicReadLimiter,
    async (req, res, next) => {
      try {
        const eventSlug = String(req.params.eventSlug ?? '').trim()
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(eventSlug)) {
          throw new HttpError(400, 'El identificador del evento es inválido.')
        }
        const [toggles, event] = await Promise.all([
          platformSettingsRepo().get(),
          repo().findEventPricing(eventSlug),
        ])
        if (!event) throw new HttpError(404, 'El evento no existe.')
        const availability = applyEventPaymentChannelOverrides(
          resolvePublicCheckoutAvailability(
            applyEventChannelOpens(toggles, event.payment_channel_overrides),
          ),
          event.payment_channel_overrides,
        )
        const registration = availability.paymentChannels?.registration ?? {}
        res.set('Cache-Control', 'public, max-age=60')
        res.json({
          registrationEnabled: availability.registrationEnabled,
          channels: Object.keys(registration).filter((channel) => registration[channel] === true),
          cashPayment: resolveCashPaymentDetails(event),
        })
      } catch (error) {
        next(error)
      }
    },
  )
  router.get(
    '/me/registration-access-requirements',
    athleteWriteLimiter,
    async (req, res, next) => {
      try {
        await athlete(req)
        const eventSlug = String(req.query?.eventSlug ?? '').trim() || null
        if (eventSlug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(eventSlug)) {
          throw new HttpError(400, 'El identificador del evento es inválido.')
        }
        const [codeRequirements, toggles, event] = await Promise.all([
          resolveRegistrationAccessRequirements(accessRepo(), { eventSlug }),
          platformSettingsRepo().get(),
          eventSlug ? repo().findEventPricing(eventSlug) : Promise.resolve(null),
        ])
        const platformAvailability = resolvePublicCheckoutAvailability(
          applyEventChannelOpens(toggles, event?.payment_channel_overrides),
        )
        // Con eventSlug la matriz de inscripción/ticket se cruza con la decisión
        // del evento (abre o cierra); membership sigue siendo solo plataforma.
        const availability = event
          ? applyEventPaymentChannelOverrides(platformAvailability, event.payment_channel_overrides)
          : platformAvailability
        let bankProfile = null
        if (event?.bank_transfer_profile_id) {
          const supabase = client()
          if (supabase) {
            bankProfile = await createSupabasePaymentProfileRepository(supabase)
              .findById(event.bank_transfer_profile_id)
              .catch(() => null)
          }
        }
        res.json({
          ...codeRequirements,
          // "¿Quién es tu entrenador/a?" obligatorio en todo torneo, antes de
          // crear la orden.
          asksCoach: Boolean(eventSlug) && typeof repo().setCoach === 'function',
          membershipEnabled: availability.membershipEnabled,
          registrationEnabled: availability.registrationEnabled,
          // Sin esto la pantalla ofrecía transferencia/efectivo y recién al
          // enviar el formulario aparecía el 409.
          membershipManualEnabled: availability.membershipManualEnabled,
          registrationManualEnabled: availability.registrationManualEnabled,
          // Celda por celda: la pantalla ofrece exactamente los medios abiertos
          // para cada concepto, incluida la pasarela, que ahora también se
          // puede cerrar desde el panel.
          paymentChannels: availability.paymentChannels,
          bankTransfer: resolveBankTransferDetails(event, env, bankProfile),
          cashPayment: resolveCashPaymentDetails(event),
          bankTransferProfileId: event?.bank_transfer_profile_id ?? null,
          mercadoPagoProfileId: event?.mercado_pago_profile_id ?? null,
          mercadoPagoPublicKey: await resolveMercadoPagoPublicKeyForProfileId(
            client(),
            event?.mercado_pago_profile_id,
            env,
          ),
        })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Chequeo previo del código de un combo restringido, mismo criterio que el de
   * tanda: el checkout puede decir "código incorrecto" antes de que el atleta
   * cargue todo el formulario. No habilita nada por sí solo — el alta de la
   * orden vuelve a exigir el mismo código.
   */
  router.post(
    '/me/combo-access/verify',
    registrationAccessCodeLimiter,
    validateBody(comboAccessVerifySchema),
    async (req, res, next) => {
      try {
        await athlete(req)
        const { eventSlug, code } = req.validatedBody
        const offer = await repo().findEventComboOffer(eventSlug)
        if (!offer) throw new HttpError(404, 'El combo no está disponible para este evento.')
        // Un combo que dejó de ser restringido entre que se pintó la pantalla y
        // se mandó el código no tiene nada que desbloquear: sigue disponible.
        assertComboAccessCode(offer, code)
        res.json({ valid: true, required: offer.audience === 'code' })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/me/registration-access/verify',
    registrationAccessCodeLimiter,
    validateBody(registrationAccessVerifySchema),
    async (req, res, next) => {
      try {
        await athlete(req)
        const { scope, eventSlug = null, code } = req.validatedBody
        if (scope === 'registration' && !eventSlug) {
          throw new HttpError(400, 'Falta el identificador del evento.')
        }
        // Lanza 403 con REGISTRATION_ACCESS_CODE_INVALID si no coincide, y
        // devuelve null cuando la tanda dejó de estar activa entre que se
        // pintó el modal y se envió el código: sin tanda no hay nada que
        // desbloquear, y el checkout sigue igual de disponible.
        const gate = await assertRegistrationAccessCode(accessRepo(), { scope, eventSlug, code })
        res.json({ valid: true, required: Boolean(gate), scope })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/me/membership-orders',
    publicWriteLimiter,
    validateBody(orderSchema),
    async (req, res, next) => {
      const planCode = req.validatedBody?.planCode ?? null
      try {
        await assertPaidCheckoutAvailable(env, new Date(), {
          client: client(),
          checkoutKind: 'membership',
        })
        const toggles = await platformSettingsRepo().get()
        assertCheckoutEnabled(toggles)
        assertMembershipCheckoutEnabled(toggles)
        const membershipChannel = paymentChannelOf(req.validatedBody.paymentMethod)
        if (membershipChannel === 'wise_transfer') {
          throw new HttpError(400, 'Wise solo esta disponible para inscripciones.')
        }
        assertPaymentChannelEnabled(toggles, 'membership', membershipChannel, {
          override: await manualChannelOverride(req.validatedBody, 'membership'),
        })
        await assertCodeAcceptsMercadoPago(req.validatedBody, 'membership')
        const auth = await athlete(req)
        await assertEmailVerified(auth.athleteId)
        await assertMembershipFileComplete(auth.athleteId)
        await assertAthleteDocumentsComplete(auth.athleteId, 'membership')
        const plan = await repo().findMembershipPlan(req.validatedBody.planCode)
        if (!plan) throw new HttpError(404, 'Plan de afiliacion no encontrado.')
        if (isRecurringMembershipPlan(plan)) assertRecurringMembershipAvailable(env)
        const accessGate = await assertRegistrationAccessCode(accessRepo(), {
          scope: 'membership',
          code: req.validatedBody.accessCode,
        })
        const membershipWisePrice =
          membershipChannel === 'wise_transfer'
            ? wisePriceFor({
                concept: 'membership',
                arsAmount: plan.price,
                configuredUsd: plan.wise_price,
              })
            : null
        const created = await repo().createMembershipOrder(auth.athleteId, {
          ...req.validatedBody,
          paymentMethod: storagePaymentMethod(req.validatedBody.paymentMethod),
          planCode: plan.code,
          defaultPrice: membershipWisePrice ? membershipWisePrice.amount : plan.price,
          manualPrice: membershipWisePrice ? null : plan.manual_price,
          manualPaymentChannel: manualPaymentChannel(req.validatedBody.paymentMethod),
          currency: membershipWisePrice?.currency ?? null,
        })
        await recordRegistrationAccessUse(accessGate, {
          athleteId: auth.athleteId,
          orderId: created.order.id,
          concept: 'membership',
        })
        await recordOrderCreated(req, {
          concept: 'membership',
          result: created,
          planCode: plan.code,
        })
        res.status(201).json(created)
      } catch (error) {
        await recordOrderFailure(req, { concept: 'membership', error, planCode })
        next(error)
      }
    },
  )
  router.post(
    '/me/registrations',
    publicWriteLimiter,
    validateBody(registrationSchema),
    async (req, res, next) => {
      const eventSlug = req.validatedBody?.eventSlug ?? null
      try {
        const registrationOpensAt = await resolveScopedRegistrationOpensAt(
          env,
          client(),
          req.validatedBody.eventSlug,
        )
        await assertPaidCheckoutAvailable(env, new Date(), {
          registrationOpensAt,
          skipScheduleLookup: true,
          checkoutKind: 'registration',
        })
        const toggles = await platformSettingsRepo().get()
        assertCheckoutEnabled(toggles)
        assertRegistrationCheckoutEnabled(toggles)
        const registrationChannel = paymentChannelOf(req.validatedBody.paymentMethod)
        const auth = await athlete(req)
        await assertEmailVerified(auth.athleteId)
        const competitionProfile = await repo().findCompetitionProfile(auth.athleteId)
        await assertCompetitionProfileComplete(competitionProfile)
        const event = await repo().findEventPricing(eventSlug)
        if (!event) throw new HttpError(404, 'Evento no encontrado.')
        await assertAthleteDocumentsComplete(auth.athleteId, 'registration', {
          requiresMembership: event.requires_membership === true,
        })
        assertRosterOpen(event)
        assertRegistrationNotAnnounceOnly(event)
        const saveCoach = await assertRegistrationCoach(auth.athleteId, req.validatedBody.coach)
        const selection = assertCompetitionSelection(req.validatedBody, competitionProfile, event)
        const declaredTotals = assertRegistrationDeclaredTotals(req.validatedBody)
        const declaredWeightClass = assertDeclaredWeightClass(
          competitionProfile?.sex,
          req.validatedBody.declaredWeightClass,
        )
        // La segunda división y cada modalidad extra suman el 50% sobre cada
        // precio (lista y manual).
        const pricing = priceRegistrationSelection({
          basePrice: event.price,
          manualPrice: event.manual_price,
          secondary: selection.secondaryDivision,
          categoryCount: registrationCategoryCount(selection.categories),
          modalities: selection.modalities,
        })
        assertEventPaymentChannelEnabled(toggles, 'registration', registrationChannel, {
          override: await manualChannelOverride(req.validatedBody, 'registration'),
          eventOverrides: event.payment_channel_overrides,
        })
        await assertCodeAcceptsMercadoPago(req.validatedBody, 'registration')
        const accessGate = await assertRegistrationAccessCode(accessRepo(), {
          scope: 'registration',
          eventSlug,
          code: req.validatedBody.accessCode,
        })
        // Mismo motivo que en el combo: un código atado a otra inscripción
        // tiene que explicarse acá, no salir como un error genérico de alta.
        await assertDiscountCodeEventScope({
          previewDiscountCode: repo().previewDiscountCode,
          athleteId: auth.athleteId,
          code: req.validatedBody.discountCode,
          appliesTo: 'registration',
          baseAmount: pricing.defaultPrice,
          eventSlug,
        })
        const registrationWisePrice =
          registrationChannel === 'wise_transfer'
            ? wisePriceFor({
                concept: 'registration',
                arsAmount: event.price,
                configuredUsd: event.wise_price,
              })
            : null
        // Los recargos también aplican al importe en USD de Wise.
        const wiseAmount = registrationWisePrice
          ? priceRegistrationSelection({
              basePrice: registrationWisePrice.amount,
              secondary: selection.secondaryDivision,
              categoryCount: registrationCategoryCount(selection.categories),
              modalities: selection.modalities,
            }).defaultPrice
          : null
        await saveCoach?.()
        const created = await repo().createRegistration(auth.athleteId, {
          ...req.validatedBody,
          category: selection.category,
          categories: selection.categories,
          division: selection.division,
          secondaryDivision: selection.secondaryDivision,
          modalities: selection.modalities,
          declaredWeightClass,
          isFirstMeet: declaredTotals.isFirstMeet,
          competitionBestTotalKg: declaredTotals.competitionBestTotalKg,
          trainingBestTotalKg: declaredTotals.trainingBestTotalKg,
          paymentMethod: storagePaymentMethod(req.validatedBody.paymentMethod),
          defaultPrice: registrationWisePrice ? wiseAmount : pricing.defaultPrice,
          manualPrice: registrationWisePrice ? null : pricing.manualPrice,
          manualPaymentChannel: manualPaymentChannel(req.validatedBody.paymentMethod),
          currency: registrationWisePrice?.currency ?? null,
        })
        await recordRegistrationAccessUse(accessGate, {
          athleteId: auth.athleteId,
          orderId: created.order.id,
          concept: 'registration',
        })
        await recordOrderCreated(req, { concept: 'registration', result: created, eventSlug })
        const mercadoPagoPublicKey = await resolveMercadoPagoPublicKeyForProfileId(
          client(),
          event.mercado_pago_profile_id,
          env,
        )
        res.status(201).json({
          ...created,
          mercadoPagoPublicKey,
          mercadoPagoProfileId: event.mercado_pago_profile_id ?? null,
        })
      } catch (error) {
        await recordOrderFailure(req, { concept: 'registration', error, eventSlug })
        next(error)
      }
    },
  )
  router.post(
    '/me/registration-combos',
    publicWriteLimiter,
    validateBody(comboRegistrationSchema),
    async (req, res, next) => {
      const eventSlug = req.validatedBody?.eventSlug ?? null
      try {
        const registrationOpensAt = await resolveScopedRegistrationOpensAt(
          env,
          client(),
          req.validatedBody.eventSlug,
        )
        await assertComboCheckoutAvailable(env, new Date(), {
          registrationOpensAt,
          skipScheduleLookup: true,
          checkoutKind: 'combo',
        })
        // El combo crea afiliación e inscripción juntas: si cualquiera de las
        // dos está cerrada, no hay combo posible.
        const toggles = await platformSettingsRepo().get()
        assertCheckoutEnabled(toggles)
        assertMembershipCheckoutEnabled(toggles)
        assertRegistrationCheckoutEnabled(toggles)
        // El combo destraba con un código de alcance 'combo' o 'both': pasar
        // scope 'combo' hace que discountCodeManualEligibility no matchee
        // 'membership' ni 'registration' solos. El canal pedido también tiene
        // que estar entre los que el código habilita.
        const comboOverride = await manualChannelOverride(req.validatedBody, 'combo')
        const comboChannel = paymentChannelOf(req.validatedBody.paymentMethod)
        if (comboChannel === 'wise_transfer') {
          throw new HttpError(400, 'Wise solo esta disponible para inscripciones individuales.')
        }
        assertPaymentChannelEnabled(toggles, 'membership', comboChannel, {
          override: comboOverride,
        })
        const auth = await athlete(req)
        await assertEmailVerified(auth.athleteId)
        await assertMembershipFileComplete(auth.athleteId)
        await assertAthleteDocumentsComplete(auth.athleteId, 'combo')
        const competitionProfile = await repo().findCompetitionProfile(auth.athleteId)
        await assertCompetitionProfileComplete(competitionProfile)
        const event = await repo().findEventPricing(eventSlug)
        if (!event) throw new HttpError(404, 'Evento no encontrado.')
        assertRosterOpen(event)
        assertRegistrationNotAnnounceOnly(event)
        const saveCoach = await assertRegistrationCoach(auth.athleteId, req.validatedBody.coach)
        assertComboModuleOn(event)
        const selection = assertCompetitionSelection(req.validatedBody, competitionProfile, event)
        const declaredTotals = assertRegistrationDeclaredTotals(req.validatedBody)
        assertEventPaymentChannelEnabled(toggles, 'registration', comboChannel, {
          override: comboOverride,
          eventOverrides: event.payment_channel_overrides,
        })
        await assertCodeAcceptsMercadoPago(req.validatedBody, 'combo')
        // Sin combo vigente el paquete puede ser el de una oferta que este
        // atleta ya canjeó: la llave trae su propia afiliación y se cotiza
        // contra la suma de las partes. Es la misma regla que aplica la RPC.
        let comboOffer = await repo().findEventComboOffer(eventSlug, {
          athleteId: auth.athleteId,
        })
        // Segundo intento: el código que trae el request PUEDE SER esa llave.
        // Un código de combo (`fixed_price` + alcance `combo`) describe el
        // paquete entero desde 20260918100000, pero el resolvedor lo busca en
        // `discount_code_unlocks`, así que hay que registrarlo antes — si no,
        // quien pega el código directo en el checkout recibe un 404 y la única
        // salida sería pasar primero por Mi cuenta.
        //
        // Sólo cuando no hubo paquete: con un combo del evento vigente manda
        // ese, y escribir un canje que nadie va a leer sería ruido en la
        // auditoría. El canje no consume cupo ni fija importe —sólo deja
        // constancia de que este atleta tiene el código— y la validación real
        // sigue siendo la de más abajo, así que un código que no sirva no gana
        // nada por haber pasado por acá.
        if (!comboOffer) {
          // Los dos campos, porque el atleta pega el código en el que le
          // resulta familiar: mismo criterio que
          // `assertComboAccessCodeOrDiscountCode`.
          for (const candidate of [
            req.validatedBody.discountCode,
            req.validatedBody.comboAccessCode,
          ]) {
            if (!candidate) continue
            await repo().unlockOfferCode(auth.athleteId, candidate)
          }
          comboOffer = await repo().findEventComboOffer(eventSlug, {
            athleteId: auth.athleteId,
          })
        }
        if (!comboOffer) throw new HttpError(404, 'El combo no está disponible para este evento.')
        // Acepta el access_code del evento o un discount_code kind='access':
        // el atleta puede haber pegado el código secreto en cualquiera de los
        // dos campos del formulario (ver registrationAccessService.js).
        await assertComboAccessCodeOrDiscountCode(comboOffer, {
          comboAccessCode: req.validatedBody.comboAccessCode,
          discountCode: req.validatedBody.discountCode,
          previewDiscountCode: repo().previewDiscountCode,
          athleteId: auth.athleteId,
          baseAmount: comboOffer.price,
          eventSlug,
        })
        // Un código con alcance de inscripción no se puede canjear contra otra:
        // corta acá para que el atleta reciba el motivo real en vez del PLU27
        // de la RPC envuelto en "no se pudo crear el combo".
        await assertDiscountCodeEventScope({
          previewDiscountCode: repo().previewDiscountCode,
          athleteId: auth.athleteId,
          code: req.validatedBody.discountCode,
          appliesTo: 'combo',
          baseAmount: comboOffer.price,
          eventSlug,
        })
        const membershipAccessGate = await assertRegistrationAccessCode(accessRepo(), {
          scope: 'membership',
          code: req.validatedBody.membershipAccessCode,
        })
        const registrationAccessGate = await assertRegistrationAccessCode(accessRepo(), {
          scope: 'registration',
          eventSlug,
          code: req.validatedBody.registrationAccessCode,
        })
        const comboWisePrice =
          comboChannel === 'wise_transfer'
            ? wisePriceFor({ concept: 'combo', arsAmount: comboOffer.price })
            : null
        const declaredWeightClass = assertDeclaredWeightClass(
          competitionProfile?.sex,
          req.validatedBody.declaredWeightClass,
        )
        // La segunda división y las modalidades extra se suman al paquete: 50%
        // del precio de la inscripción suelta del evento, en cada canal.
        const comboSelectionPricing = comboSelectionPrices(event, comboOffer, selection)
        const comboCategoryCount = registrationCategoryCount(selection.categories)
        await saveCoach?.()
        const created = await repo().createRegistrationCombo(auth.athleteId, {
          ...req.validatedBody,
          category: selection.category,
          categories: selection.categories,
          division: selection.division,
          secondaryDivision: selection.secondaryDivision,
          modalities: selection.modalities,
          declaredWeightClass,
          isFirstMeet: declaredTotals.isFirstMeet,
          competitionBestTotalKg: declaredTotals.competitionBestTotalKg,
          trainingBestTotalKg: declaredTotals.trainingBestTotalKg,
          paymentMethod: storagePaymentMethod(req.validatedBody.paymentMethod),
          defaultPrice: comboWisePrice
            ? priceRegistrationSelection({
                basePrice: comboWisePrice.amount,
                secondary: selection.secondaryDivision,
                categoryCount: comboCategoryCount,
                modalities: selection.modalities,
              }).defaultPrice
            : comboSelectionPricing.defaultPrice,
          manualPrice: comboWisePrice ? null : comboSelectionPricing.manualPrice,
          manualPaymentChannel: manualPaymentChannel(req.validatedBody.paymentMethod),
          currency: comboWisePrice?.currency ?? null,
        })
        await recordRegistrationAccessUse(membershipAccessGate, {
          athleteId: auth.athleteId,
          orderId: created.order.id,
          concept: 'combo',
        })
        await recordRegistrationAccessUse(registrationAccessGate, {
          athleteId: auth.athleteId,
          orderId: created.order.id,
          concept: 'combo',
        })
        await recordOrderCreated(req, { concept: 'combo', result: created, eventSlug })
        const mercadoPagoPublicKey = await resolveMercadoPagoPublicKeyForProfileId(
          client(),
          event?.mercado_pago_profile_id,
          env,
        )
        res.status(201).json({
          ...created,
          mercadoPagoPublicKey,
          mercadoPagoProfileId: event?.mercado_pago_profile_id ?? null,
        })
      } catch (error) {
        await recordOrderFailure(req, { concept: 'combo', error, eventSlug })
        next(error)
      }
    },
  )
  /**
   * Corte por cuenta para las superficies que prueban códigos promocionales,
   * complementario al balde por IP (`promotionCodeLimiter`): un pool de IPs
   * rotando sobre la misma sesión no ve el límite por IP, y acá cada intento
   * que ni siquiera acierta un código real suma al contador del atleta.
   *
   * Sólo cuentan los motivos de enumeración (`not_found`/`inactive`): un
   * código real vencido o ya usado prueba que el atleta lo tiene en la mano,
   * y castigarlo bloquearía reintentos legítimos. Cualquier resultado sobre
   * un código real limpia el contador, igual que un login correcto.
   */
  const promotionCodeIdentity = (athleteId) => ({
    scope: IDENTITY_SCOPES.accessCode,
    identity: athleteId,
    deps: { supabaseAdmin: client() },
    env,
    threshold: 8,
  })
  const settlePromotionCodeAttempt = async (identity, reason) => {
    if (reason === 'not_found' || reason === 'inactive') await registerIdentityFailure(identity)
    else await clearIdentityFailures(identity)
  }
  /**
   * El balde depende de si viaja un código: con código es un intento sobre el
   * espacio de códigos y cuenta en el balde estricto de enumeración; sin
   * código es la consulta de la promo pública —el checkout la dispara en cada
   * montaje y cambio de canal/paquete— y va al balde holgado de lectura. Sin
   * esta separación, mirar el checkout agotaba el cupo y el canje real
   * respondía 429.
   */
  const discountPreviewLimiter = (req, res, next) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : ''
    const limiter = code ? promotionCodeLimiter : publicPromoPreviewLimiter
    return limiter(req, res, next)
  }
  /**
   * Preview de solo lectura de un código de descuento: valida y calcula sin
   * redimir, para que el checkout muestre "ahorrás $X" antes de confirmar. El
   * monto real que se cobra sale únicamente de la respuesta del POST que crea
   * la orden (membership-orders/registrations) — nunca de este preview.
   */
  router.post(
    '/me/discount-preview',
    discountPreviewLimiter,
    validateBody(discountPreviewSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const codeGuard = promotionCodeIdentity(auth.athleteId)
        await assertIdentityNotLocked(codeGuard)
        const {
          code,
          appliesTo,
          planCode,
          eventSlug,
          paymentMethod,
          secondaryDivision,
          categories,
          modalities: requestedModalities,
        } = req.validatedBody
        // Solo cotiza: una combinación inválida se rechaza al crear la orden.
        const modalities = normalizeModalities(requestedModalities)
        let baseAmount
        let manualPrice
        if (appliesTo === 'membership') {
          if (!planCode) throw new HttpError(400, 'Falta el plan de afiliación.')
          const plan = await repo().findMembershipPlan(planCode)
          if (!plan) throw new HttpError(404, 'Plan de afiliación no encontrado.')
          baseAmount = plan.price
          manualPrice = plan.manual_price
        } else if (appliesTo === 'combo') {
          if (!eventSlug) throw new HttpError(400, 'Falta el evento.')
          // Igual que el alta: sin combo vigente cotiza el paquete de la oferta
          // desbloqueada, para que el ahorro que se anuncia sea el que se cobra.
          const offer = await repo().findEventComboOffer(eventSlug, { athleteId: auth.athleteId })
          if (!offer) throw new HttpError(404, 'El combo no está disponible para este evento.')
          baseAmount = offer.price
          manualPrice = offer.manualPrice
          // El combo suma el 50% de la inscripción suelta por la segunda
          // división y por cada modalidad extra, y se repite por categoría.
          if (secondaryDivision || categories?.length > 1 || modalities.length > 1) {
            const event = await repo().findEventPricing(eventSlug)
            if (!event) throw new HttpError(404, 'Evento no encontrado.')
            const priced = comboSelectionPrices(event, offer, {
              secondaryDivision,
              categories: eventAllowsMultipleCategories(event)
                ? normalizeRegistrationCategories(categories)
                : [],
              modalities,
            })
            baseAmount = priced.defaultPrice
            manualPrice = priced.manualPrice
          }
        } else {
          if (!eventSlug) throw new HttpError(400, 'Falta el evento.')
          const event = await repo().findEventPricing(eventSlug)
          if (!event) throw new HttpError(404, 'Evento no encontrado.')
          const priced = priceRegistrationSelection({
            basePrice: event.price,
            manualPrice: event.manual_price,
            secondary: secondaryDivision,
            categoryCount: eventAllowsMultipleCategories(event)
              ? registrationCategoryCount(categories)
              : 1,
            modalities,
          })
          baseAmount = priced.defaultPrice
          manualPrice = priced.manualPrice
        }
        // Misma política que usa la creación de la orden: el canal manual cotiza
        // contra el precio manual del plan/evento/combo cuando está configurado,
        // nunca contra el de Mercado Pago.
        if (paymentMethod && isManualPaymentMethod(paymentMethod) && manualPrice != null) {
          baseAmount = manualPrice
        }
        const preview = assertPreviewEventScope(
          await repo().previewDiscountCode(auth.athleteId, {
            code,
            appliesTo,
            baseAmount,
            // El mismo `method` con el que se guardaría la orden: la RPC lo usa
            // para elegir el precio promocional del canal (`fixed_price` vs
            // `fixed_price_manual`). Sin esto, una promo con precio manual
            // anunciaba el importe de Mercado Pago y cobraba el otro.
            paymentMethod: paymentMethod ? storagePaymentMethod(paymentMethod) : null,
          }),
          eventSlug,
        )
        // Sin código no hubo intento que asentar: el preview de la promo
        // pública no toca el contador del guard — ni para sumar ni para
        // limpiar, que era la parte peligrosa: intercalar un preview vacío
        // reseteaba el candado de enumeración de la cuenta.
        if (code) {
          await settlePromotionCodeAttempt(codeGuard, preview?.valid ? 'valid' : preview?.reason)
        }
        res.json({ preview: concealInactiveReason(preview) })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Canje universal. Clasifica cualquier código sin obligar al navegador a
   * conocer su alcance. Las ofertas secretas quedan desbloqueadas; descuentos
   * y precios promocionales vuelven con el checkout al que pertenecen.
   */
  router.post(
    '/me/codes/redeem',
    promotionCodeLimiter,
    validateBody(promotionCodeRedeemSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const codeGuard = promotionCodeIdentity(auth.athleteId)
        await assertIdentityNotLocked(codeGuard)
        const result = (await repo().redeemPromotionCode(auth.athleteId, req.validatedBody)) ?? {
          status: 'rejected',
          reason: 'not_found',
        }
        await settlePromotionCodeAttempt(
          codeGuard,
          result.status === 'rejected' ? result.reason : 'valid',
        )
        res.json(concealInactiveReason(result))
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Canje del código secreto de una oferta exclusiva.
   *
   * Es deliberadamente independiente del preview: la pantalla de afiliación no
   * sabe contra qué evento cotizar (todavía no eligió ninguno) y la oferta trae
   * su propia inscripción. Devuelve 200 con `unlocked: false` y un motivo
   * cuando el código no sirve — no es un error de la petición, es una respuesta
   * que la pantalla tiene que poder explicar.
   *
   * No habilita el cobro por sí solo: el checkout del combo vuelve a validar el
   * código (`assertComboAccessCodeOrDiscountCode`) y la redención con su cupo
   * ocurre dentro de la transacción que crea la orden.
   */
  router.post(
    '/me/offer-unlocks',
    promotionCodeLimiter,
    validateBody(offerUnlockSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const codeGuard = promotionCodeIdentity(auth.athleteId)
        await assertIdentityNotLocked(codeGuard)
        const result = (await repo().unlockOfferCode(auth.athleteId, req.validatedBody.code)) ?? {
          unlocked: false,
          reason: 'not_found',
        }
        await settlePromotionCodeAttempt(codeGuard, result.unlocked ? 'valid' : result.reason)
        res.json(concealInactiveReason(result))
      } catch (error) {
        next(error)
      }
    },
  )
  router.get('/me/offer-unlocks', publicReadLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      res.json({ offers: (await repo().listOfferUnlocks(auth.athleteId)) ?? [] })
    } catch (error) {
      next(error)
    }
  })
  /**
   * Comprobante de transferencia. Las órdenes de entrada ya tenían el ciclo
   * completo (subida firmada + revisión); las de afiliación tenían las
   * columnas en la tabla desde la fase 2 pero nada que las escribiera, así que
   * Finanzas aprobaba sin evidencia adjunta.
   */
  router.post(
    '/me/payment-orders/:orderId/manual-confirmation',
    athleteWriteLimiter,
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const orderId = z.string().uuid().safeParse(req.params.orderId)
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        res.json(await repo().confirmManualPayment(auth.athleteId, orderId.data))
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * El atleta cierra su propia orden abierta para poder elegir otro medio.
   *
   * Sin esto, una orden por transferencia que quedó `pendiente` no tiene salida
   * del lado del atleta: el checkout la reusa hasta que vence (24 h) y, si
   * arrastra un cupón consumido, el mismo código rebota con PLU22 en el intento
   * siguiente. La RPC devuelve el cupón y libera la inscripción; las guardas
   * (comprobante adjunto, pago declarado, intento de pasarela en vuelo) viajan
   * con errcode propio para que la pantalla explique cuál aplica.
   */
  router.post('/me/payment-orders/:orderId/cancel', athleteWriteLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const orderId = z.string().uuid().safeParse(req.params.orderId)
      if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
      res.json(await repo().cancelOpenOrder(auth.athleteId, orderId.data))
    } catch (error) {
      next(error)
    }
  })
  /**
   * Pago diferido de una orden financiada.
   *
   * Hermana de la declaración de arriba y deliberadamente distinta: acá la
   * persona no dice "ya pagué", dice "voy a pagar dentro del plazo". Queda
   * habilitada igual —para eso existe el financiamiento— pero la orden no entra
   * a la cola de Finanzas, y el reloj de `financed_payment_due_at` arranca. Si
   * vence sin acreditar, `expire_financed_payment_orders` da de baja lo
   * otorgado, igual que en cualquier otra orden financiada.
   */
  router.post(
    '/me/payment-orders/:orderId/financing-deferral',
    athleteWriteLimiter,
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const orderId = z.string().uuid().safeParse(req.params.orderId)
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        res.json(await repo().deferFinancedPayment(auth.athleteId, orderId.data))
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/me/payment-orders/:orderId/proof-upload',
    athleteWriteLimiter,
    validateBody(proofUploadSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const orderId = z.string().uuid().safeParse(req.params.orderId)
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        res.json(
          await repo().createPaymentProofUpload(
            auth.athleteId,
            orderId.data,
            req.validatedBody.fileName,
          ),
        )
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/me/payment-orders/:orderId/proof',
    athleteWriteLimiter,
    validateBody(proofSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const orderId = z.string().uuid().safeParse(req.params.orderId)
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        const registered = await repo().registerPaymentProof(
          auth.athleteId,
          orderId.data,
          req.validatedBody.proofPath,
          req.validatedBody.notes,
        )
        // Huella del archivo para avisar si el mismo comprobante aparece en otra
        // orden. Recién después de que la RPC validó que la ruta es de esta
        // orden; best-effort, nunca frena el registro (no lanza).
        await repo().fingerprintPaymentProof?.(req.validatedBody.proofPath, { logger })
        res.json(registered)
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/me/photo-upload',
    athleteWriteLimiter,
    validateBody(uploadSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        res.json(await repo().createPhotoUpload(auth.athleteId, req.validatedBody))
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Postulación al Cuerpo de Staff. La página es pública, pero enviarla exige
   * sesión de atleta (`athlete(req)` abajo) — mismo gate que cualquier otra
   * escritura de `/me/*`.
   */
  router.post(
    '/me/staff-applications/upload-url',
    athleteWriteLimiter,
    validateBody(staffApplicationUploadSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        res.json(
          await repo().createStaffApplicationUpload(
            auth.athleteId,
            req.validatedBody.purpose,
            req.validatedBody.fileName,
          ),
        )
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/me/staff-applications',
    athleteWriteLimiter,
    validateBody(submitStaffApplicationSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        // La RPC guarda las rutas tal cual: sin esto, un postulante podía
        // adjuntar como propio el certificado de antecedentes de otro.
        assertAthleteOwnsDocumentPath(auth.athleteId, 'photo', req.validatedBody.photoPath)
        assertAthleteOwnsDocumentPath(
          auth.athleteId,
          'certificate',
          req.validatedBody.backgroundCheckPath,
        )
        res.json(await repo().submitStaffApplication(auth.athleteId, req.validatedBody))
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/me/documents/upload-url',
    athleteWriteLimiter,
    validateBody(documentUploadSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        if (
          req.validatedBody.contentType === 'application/pdf' &&
          req.validatedBody.size > ATHLETE_DOCUMENT_PDF_MAX_BYTES
        ) {
          throw new HttpError(400, ATHLETE_DOCUMENT_PDF_TOO_LARGE_MESSAGE)
        }
        res.json(await repo().createDocumentUpload(auth.athleteId, req.validatedBody))
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/me/documents',
    athleteWriteLimiter,
    validateBody(registerDocumentSchema),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        if (
          req.validatedBody.contentType === 'application/pdf' &&
          req.validatedBody.sizeBytes > ATHLETE_DOCUMENT_PDF_MAX_BYTES
        ) {
          throw new HttpError(400, ATHLETE_DOCUMENT_PDF_TOO_LARGE_MESSAGE)
        }
        assertAthleteOwnsDocumentPath(
          auth.athleteId,
          req.validatedBody.kind,
          req.validatedBody.storagePath,
        )
        if (
          !isSafeAthleteDocumentPath(req.validatedBody.storagePath, {
            athleteId: auth.athleteId,
            kind: req.validatedBody.kind,
          })
        ) {
          throw new HttpError(400, 'Ruta de documento inválida.')
        }
        const document = await repo().registerDocument(auth.athleteId, req.validatedBody)
        res.status(201).json({ document })
      } catch (error) {
        next(error)
      }
    },
  )
  router.get('/me/membership-certificate', athleteWriteLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const source = await repo().findMembershipCertificateSource(auth.athleteId)
      if (!source) throw new HttpError(404, 'Atleta no encontrado.')
      const issuedAt = new Date()
      const built = buildMembershipCertificate({
        athlete: source.athlete,
        memberships: source.memberships,
        appUrl,
        now: membershipCertificateNow(todayInBuenosAires(), issuedAt),
        issuedAt,
      })
      if (!built.ok) {
        throw new HttpError(
          409,
          built.code === MEMBERSHIP_CERTIFICATE_NOT_CURRENT
            ? 'La constancia se emite solo con una afiliación vigente.'
            : 'No se puede emitir la constancia.',
          { code: built.code },
        )
      }
      await repo().recordMembershipCertificateIssued({
        athleteId: auth.athleteId,
        membershipId: built.membershipId,
        memberCode: built.certificate.memberCode,
      })
      res.set('Cache-Control', 'private, no-store')
      res.json(built.certificate)
    } catch (error) {
      next(error)
    }
  })
  router.get('/me/documents', athleteWriteLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const pack = await repo().findDocumentPack(auth.athleteId)
      res.json({
        documents: pack.documents,
        documentsGrandfathered: pack.documentsGrandfathered,
      })
    } catch (error) {
      next(error)
    }
  })
  router.get('/me/documents/:kind', publicReadLimiter, async (req, res, next) => {
    try {
      const auth = await athlete(req)
      const kind = documentKindSchema.safeParse(req.params.kind)
      if (!kind.success) throw new HttpError(400, 'Documento inválido.')
      const supabase = getSupabaseAdmin?.()
      if (!supabase) throw new HttpError(503, 'Supabase no está configurado en el servidor.')
      const path = await repo().athleteDocumentPath(auth.athleteId, kind.data)
      await sendPortraitBinary({
        req,
        res,
        client: supabase,
        path,
        bucket: 'athlete-documents',
        cacheControl: athleteDocumentCacheControl(),
      })
    } catch (error) {
      next(error)
    }
  })

  /**
   * Binario del retrato autenticado. URL estable + ETag/LRU: If-None-Match
   * responde 304 sin tocar Storage (mayor parte del egress del panel).
   */
  router.get('/portrait', publicReadLimiter, async (req, res, next) => {
    try {
      const path = String(req.query.p ?? '').trim()
      if (!isSafeStoragePhotoPath(path)) {
        res.status(400).json({ error: 'Retrato inválido.' })
        return
      }

      const staff = await readSessionFromRequest({ prisma, req })
      // Mismo criterio que requireAuth: con la contraseña temporal sin cambiar,
      // la cuenta del panel todavía no opera.
      const staffAllowed =
        staff?.user &&
        !staff.user.mustChangePassword &&
        hasPermission(staff.user, 'admin.athletes.read')
      if (!staffAllowed) {
        const athleteAuth = await readAthleteSession({
          client: client(),
          token: req.cookies?.[ATHLETE_SESSION_COOKIE_NAME],
        })
        if (!athleteAuth) {
          res.status(401).json({ error: 'No autenticado.' })
          return
        }
        try {
          assertAthleteOwnsPath(athleteAuth.athleteId, path)
        } catch {
          res.status(403).json({ error: 'Sin permisos para este retrato.' })
          return
        }
      }

      const supabase = getSupabaseAdmin?.()
      if (!supabase) {
        throw new HttpError(503, 'Supabase no está configurado en el servidor.')
      }

      await sendPortraitBinary({
        req,
        res,
        client: supabase,
        path,
        cacheControl: AUTH_PORTRAIT_CACHE_CONTROL,
      })
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/me/photo',
    athleteWriteLimiter,
    validateBody(z.object({ photoPath: z.string().trim().nullable() })),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        if (req.validatedBody.photoPath)
          assertAthleteOwnsPath(auth.athleteId, req.validatedBody.photoPath)
        res.json({
          athlete: await repo().registerPhoto(auth.athleteId, req.validatedBody.photoPath),
        })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/me/password',
    athleteWriteLimiter,
    validateBody(
      z.object({
        currentPassword: z.string().min(1).max(72),
        newPassword: z.string().min(12).max(72),
      }),
    ),
    async (req, res, next) => {
      try {
        const auth = await athlete(req)
        const credential = await repo().credential(auth.athleteId)
        if (
          !credential ||
          !(await verifyPassword(req.validatedBody.currentPassword, credential.password_hash))
        ) {
          throw new HttpError(401, 'La contraseña actual no es correcta.')
        }
        // setPassword revoca TODAS las sesiones del atleta, incluida ésta: es el
        // punto del cambio de contraseña (si la cuenta estaba tomada, el atacante
        // se queda afuera). Para no expulsar también a quien la acaba de cambiar,
        // se emite una sesión nueva y se pisa la cookie.
        await repo().setPassword(auth.athleteId, await hashPassword(req.validatedBody.newPassword))
        const session = await createAthleteSession({
          client: client(),
          athleteId: auth.athleteId,
          req,
          remember: true,
        })
        res.cookie(
          ATHLETE_SESSION_COOKIE_NAME,
          session.token,
          getAthleteSessionCookieOptions(env, { remember: true }),
        )
        res.status(204).end()
      } catch (error) {
        next(error)
      }
    },
  )

  router.get('/admin', ...adminGuard, staffLimiter, async (req, res, next) => {
    try {
      const parsedFilters = adminDataQuerySchema.safeParse(req.query)
      if (!parsedFilters.success) throw new HttpError(400, 'Filtros de panel inválidos.')
      const canReadAthletes = hasPermission(req.auth.user, 'admin.athletes.read')
      const canReadMemberships = hasPermission(req.auth.user, 'admin.memberships.read')
      const canReadRegistrations = hasPermission(req.auth.user, 'admin.registrations.read')
      const canReadPayments = hasPermission(req.auth.user, 'admin.payments.read')
      // No leemos segmentos que el rol no puede recibir. Antes se cargaban
      // las cuatro tablas y luego se descartaban del JSON: costaba base y
      // transferencia aun para perfiles de alcance acotado.
      const scope = {
        athletes: canReadAthletes,
        memberships: canReadMemberships,
        registrations: canReadRegistrations,
        paymentOrders: canReadPayments,
      }
      const revision = await repo().adminDataRevision(scope)
      const etag = weakEtagFromParts(
        'admin-data',
        parsedFilters.data.photos ?? '1',
        parsedFilters.data.athleteStatus ?? '',
        parsedFilters.data.membershipStatus ?? '',
        parsedFilters.data.registrationStatus ?? '',
        parsedFilters.data.q ?? '',
        parsedFilters.data.limit ?? '',
        parsedFilters.data.offset ?? '',
        canReadAthletes,
        canReadMemberships,
        canReadRegistrations,
        canReadPayments,
        revision,
      )
      res.set('ETag', etag)
      res.set('Cache-Control', PRIVATE_REVALIDATE_CACHE)
      if (etagMatches(req.headers['if-none-match'], etag)) {
        res.status(304).end()
        return
      }

      // Los agregados del dashboard se calculan en la base sin importar la
      // ventana: con el snapshot acotado, contar el array que viaja dejaría de
      // ser el total pasado el primer recorte sin que ninguna pantalla lo
      // dijera. Van sólo con los segmentos que el rol puede leer.
      const [data, summary] = await Promise.all([
        repo().adminData(scope, parsedFilters.data),
        repo().adminDataSummary(scope),
      ])

      res.json({
        athletes: canReadAthletes ? data.athletes : [],
        memberships: canReadMemberships ? data.memberships : [],
        registrations: canReadRegistrations ? data.registrations : [],
        // El adaptador del frontend normaliza `paymentOrders`. Antes se
        // agregaba `payments: []`, pero `...data` seguía exponiendo las
        // órdenes aunque el rol no tuviera admin.payments.read.
        paymentOrders: canReadPayments ? data.paymentOrders : [],
        totals: data.totals ?? null,
        summary: summary ?? null,
      })
    } catch (error) {
      next(error)
    }
  })

  /**
   * Export CSV/XLS con join real athletes↔inscripciones (no el snapshot de 400).
   * type=lifters → planilla LiftingCast estilada; format=json → readiness.
   * Permisos: admin.exports.admin / admin.exports.plu_usa.
   */
  router.get('/admin/export', ...exportGuard, staffLimiter, async (req, res, next) => {
    try {
      const parsed = adminExportQuerySchema.safeParse(req.query)
      if (!parsed.success) throw new HttpError(400, 'Parámetros de export inválidos.')
      let {
        type,
        format,
        eventSlug,
        preset,
        columns,
        rowFilter,
        highlightEmpty,
        freezeHeader,
        includeSummarySheet,
      } = parsed.data
      if (type === 'lifters' && format === 'csv') format = 'xls'

      const exportPermission = type === 'plu_usa' ? 'admin.exports.plu_usa' : 'admin.exports.admin'
      if (!hasPermission(req.auth.user, exportPermission)) {
        throw new HttpError(403, 'Sin permisos para este export.')
      }

      const dataset = await repo().adminExportDataset({
        type: type === 'lifters' ? 'admin' : type,
        eventSlug: eventSlug ?? null,
      })

      if (type === 'lifters') {
        const liftersOptions = normalizeLiftersExportOptions({
          preset,
          columns,
          rowFilter,
          highlightEmpty,
          freezeHeader,
          includeSummarySheet,
        })
        const liftersRows = buildLiftersExportRows(
          dataset.registrations,
          dataset.athletes,
          dataset.memberships,
        )
        if (!liftersRows.length) {
          throw new HttpError(404, 'No hay datos para exportar con esos filtros.')
        }
        const readiness = buildLiftersReadiness(liftersRows)
        const filteredRows = filterLiftersRowsByCompleteness(liftersRows, liftersOptions.rowFilter)
        const exportCheck = validateLifterExport(filteredRows)
        const meetSummary = summarizeLifterMeet(filteredRows)
        const importColumnsMissing = liftersImportColumnsMissing(liftersOptions)
        if (format === 'json') {
          res.setHeader('Cache-Control', 'no-store')
          res.json({
            readiness,
            exportCheck,
            meetSummary,
            importColumnsMissing,
            rows: liftersRows,
            options: liftersOptions,
            truncated: dataset.truncated,
            event: dataset.event,
          })
          return
        }
        if (!exportCheck.valid) {
          throw new HttpError(422, 'Hay atletas con datos que no se pueden exportar.', {
            code: 'LIFTERS_EXPORT_INVALID',
            errors: exportCheck.issues.slice(0, 50),
          })
        }
        if (importColumnsMissing) {
          throw new HttpError(422, 'La plantilla de importación necesita todas las columnas.', {
            code: 'LIFTERS_EXPORT_COLUMNS',
          })
        }
        const slugPart = dataset.event?.slug
          ? `-${dataset.event.slug}`
          : eventSlug
            ? `-${String(eventSlug)
                .replaceAll(/[^a-z0-9-]+/gi, '-')
                .toLowerCase()}`
            : ''
        const sheetName =
          String(dataset.event?.slug || 'Lifters')
            .replaceAll(/[[\]:*?/\\]/g, ' ')
            .trim()
            .slice(0, 31) || 'Lifters'
        const columnKeys = resolveLiftersColumnKeys(liftersOptions)
        const body =
          format === 'xls'
            ? serializeLiftersSpreadsheet(liftersRows, sheetName, liftersOptions)
            : serializeCsv(liftersRowsForSpreadsheet(filteredRows, columnKeys))
        if (!body) throw new HttpError(404, 'No hay datos para exportar con esos filtros.')
        const filename = `lifters-export${slugPart}.${format === 'xls' ? 'xls' : 'csv'}`
        res.setHeader(
          'Content-Type',
          format === 'xls' ? 'application/vnd.ms-excel; charset=utf-8' : 'text/csv; charset=utf-8',
        )
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('X-PLU-Export-Incomplete', String(readiness.incomplete))
        res.setHeader('X-PLU-Export-Division-Mismatch', String(readiness.divisionMismatch ?? 0))
        res.setHeader(
          'X-PLU-Export-Division-Open-Upgrade',
          String(readiness.divisionOpenUpgrade ?? 0),
        )
        if (dataset.truncated) {
          res.setHeader('X-PLU-Export-Truncated', '1')
          res.setHeader('X-PLU-Export-Row-Count', String(liftersRows.length))
        }
        res.send(body)
        return
      }

      const rows =
        type === 'plu_usa'
          ? buildPluUsaExportRows(dataset.athletes, dataset.memberships, dataset.registrations)
          : buildAdminExportRows(
              dataset.registrations,
              dataset.athletes,
              dataset.memberships,
              dataset.payments,
            )

      if (!rows.length) {
        throw new HttpError(404, 'No hay datos para exportar con esos filtros.')
      }

      if (format === 'json') {
        throw new HttpError(400, 'format=json sólo aplica a type=lifters.')
      }

      let mismatchCount = 0
      let openUpgradeCount = 0
      const mismatchKey = type === 'plu_usa' ? 'division_mismatch' : 'division_desajuste'
      const upgradeKey = 'division_open_upgrade'
      for (const row of rows) {
        if (row[mismatchKey] === '1') mismatchCount += 1
        if (row[upgradeKey] === '1') openUpgradeCount += 1
      }

      const slugPart = dataset.event?.slug
        ? `-${dataset.event.slug}`
        : eventSlug
          ? `-${String(eventSlug)
              .replaceAll(/[^a-z0-9-]+/gi, '-')
              .toLowerCase()}`
          : ''
      const baseName =
        type === 'plu_usa' ? `plu-usa-export${slugPart}` : `plu-arg-admin-export${slugPart}`
      const filename = `${baseName}.${format}`
      const body =
        format === 'xls'
          ? serializeSpreadsheet(rows, type === 'plu_usa' ? 'PLU USA' : 'Inscripciones')
          : serializeCsv(rows)

      if (!body) throw new HttpError(404, 'No hay datos para exportar con esos filtros.')

      res.setHeader(
        'Content-Type',
        format === 'xls' ? 'application/vnd.ms-excel; charset=utf-8' : 'text/csv; charset=utf-8',
      )
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-PLU-Export-Division-Mismatch', String(mismatchCount))
      res.setHeader('X-PLU-Export-Division-Open-Upgrade', String(openUpgradeCount))
      if (dataset.truncated) {
        res.setHeader('X-PLU-Export-Truncated', '1')
        res.setHeader('X-PLU-Export-Row-Count', String(rows.length))
      }
      res.send(body)
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/admin/photo-urls',
    ...adminGuard,
    staffLimiter,
    validateBody(photoUrlsSchema),
    async (req, res, next) => {
      try {
        if (!hasPermission(req.auth.user, 'admin.athletes.read')) {
          throw new HttpError(403, 'Sin permisos para leer fotos de atletas.')
        }
        res.json({ urls: await repo().signAthletePhotoPaths(req.validatedBody.paths) })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Interruptor de validación: con el concepto congelado desde el panel nadie
   * acredita ni rechaza esa orden, tenga o no `admin.payments.approve`. El corte
   * llega antes de la RPC para que el 409 salga sin haber tocado la orden.
   */
  async function assertOrderValidationEnabled(orderId) {
    const order = await repo().paymentOrderSummary(orderId)
    if (!order) throw new HttpError(404, 'Orden no encontrada.')
    assertConceptValidationEnabled(await platformSettingsRepo().get(), order.concept)
    return order
  }

  /**
   * Aprobación manual (transferencia, link de pago). Los emails salen de acá y
   * no del frontend: antes los disparaba `useAppData.handleApprovePayment` con
   * el adaptador del browser, que resolvía el template desde variables
   * `VITE_*` y no dejaba registro en `transactional_email_logs`. El camino de
   * Mercado Pago ya notificaba server-side; ahora los dos coinciden.
   */
  async function notifyManualApproval(result) {
    const order = result?.order
    if (!order?.athlete_id) return

    const athlete = await repo().findContact(order.athlete_id)
    if (!athlete?.email) return

    const common = {
      to: athlete.email,
      toName: tidyPersonName(athlete.full_name),
      entityType: 'athlete_payment_order',
      entityId: order.id,
    }
    // La fila de inscripción que devuelve la RPC solo trae `event_id`; se
    // completa antes de armar el único mail para que no pierda información.
    const registrationEvent = result.registration?.event_id
      ? await repo().findEventSummary(result.registration.event_id)
      : null
    // Distingue alta de renovación para el copy del mail: un socio nuevo
    // recibe bienvenida, uno que renueva recibe la confirmación habitual.
    const isFirstMembership = result.membership?.id
      ? await repo().isFirstMembership(order.athlete_id, result.membership.id)
      : false

    await sendBestEffort('payment_confirmation', {
      ...common,
      idempotencyKey: `email:payment-confirmation:manual:${order.id}`,
      params: buildPaymentConfirmationParams({
        order: { ...order, kind: 'athlete' },
        payment: {
          amount: order.amount,
          paidAt: order.approved_at ?? new Date().toISOString(),
          paymentMethod: order.method,
        },
        result,
        recipientName: tidyPersonName(athlete.full_name),
        appUrl,
        registrationEvent,
        isFirstMembership,
      }),
    })
  }

  /**
   * Rechazo manual: comprobante revisado y descartado (ilegible, monto
   * distinto, titular que no coincide). Deja la orden en `rechazado` —mismo
   * vocabulario terminal que usa el webhook de Mercado Pago— y el socio queda
   * libre para iniciar una orden nueva: `create_membership_order_v2`/combo
   * reutilizan la fila de membership `pendiente_pago` del año, no queda
   * ningún bloqueo residual que lo obligue a esperar.
   */
  async function notifyManualRejection(order, reason) {
    if (!order?.athlete_id) return
    const athlete = await repo().findContact(order.athlete_id)
    if (!athlete?.email) return

    await sendBestEffort('payment_rejected', {
      to: athlete.email,
      toName: tidyPersonName(athlete.full_name),
      entityType: 'athlete_payment_order',
      entityId: order.id,
      idempotencyKey: `email:payment-rejected:manual:${order.id}:${order.updated_at}`,
      params: {
        name: tidyPersonName(athlete.full_name),
        amount: order.amount,
        concept: displayPaymentConcept(order.concept),
        reason,
        retryUrl: `${appUrl}/mi-cuenta?section=payments`,
      },
    })
  }

  router.post(
    '/admin/payment-orders/:orderId/reject',
    ...scopedFinanceGuard,
    staffLimiter,
    validateBody(rejectPaymentSchema),
    async (req, res, next) => {
      const orderId = z.string().uuid().safeParse(req.params.orderId)
      try {
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        await assertAthleteOrderInScope(req, getSupabaseAdmin?.(), orderId.data)
        await assertOrderValidationEnabled(orderId.data)
        const result = await repo().rejectPayment(
          orderId.data,
          req.validatedBody.reason,
          actorLabel(req),
        )
        await paymentTrail().record({
          action: PAYMENT_TRAIL_ACTIONS.manualRejection,
          entityType: 'athlete_payment_order',
          entityId: orderId.data,
          status: result?.order?.status ?? 'rechazado',
          severity: 'warning',
          metadata: {
            stage: 'manual_rejection',
            method: result?.order?.method ?? 'manual_link',
            rejectedBy: actorLabel(req),
            reason: req.validatedBody.reason,
          },
        })
        // Best-effort: la orden ya quedó rechazada, un fallo de email no lo revierte.
        await notifyManualRejection(result?.order, req.validatedBody.reason).catch((error) =>
          logger.warn('payment.manual_rejection_email_failed', {
            orderId: orderId.data,
            err: error,
          }),
        )
        res.json(result)
      } catch (error) {
        await paymentTrail().recordFailure({
          stage: 'manual_rejection',
          entityType: 'athlete_payment_order',
          entityId: orderId.success ? orderId.data : String(req.params.orderId),
          error,
          metadata: { rejectedBy: req.auth?.user?.email ?? null },
        })
        next(error)
      }
    },
  )
  /**
   * Revisión de transferencias (20271212100000): las tres salidas que le
   * faltaban a Finanzas además de aprobar y rechazar. Comparten forma —orden
   * en el alcance del operador, RPC con guardas propias, bitácora de pagos y
   * aviso al atleta con el motivo— y difieren en la RPC y en quién puede:
   * cancelar y marcar falso van con el permiso de rechazar (un organizador lo
   * hace sobre SUS eventos); anular una aprobación saca derechos ya otorgados y
   * queda, como acreditar a mano, para Finanzas de toda la organización.
   *
   * El aviso reusa el mail de pago rechazado con el motivo escrito: para la
   * persona es la misma noticia (no se acreditó) y la plantilla vive en un
   * archivo compartido con otros cambios en curso.
   */
  function staffOrderAction({ stage, trailAction, severity, perform, validationToggle = false }) {
    return async (req, res, next) => {
      const orderId = z.string().uuid().safeParse(req.params.orderId)
      try {
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        await assertAthleteOrderInScope(req, getSupabaseAdmin?.(), orderId.data)
        if (validationToggle) await assertOrderValidationEnabled(orderId.data)
        const result = await perform(orderId.data, req.validatedBody, actorLabel(req))
        if (!result?.duplicate) {
          await paymentTrail().record({
            action: trailAction,
            entityType: 'athlete_payment_order',
            entityId: orderId.data,
            status: result?.order?.status ?? 'cancelado',
            severity,
            metadata: {
              stage,
              method: result?.order?.method ?? 'manual_link',
              actor: actorLabel(req),
              reason: req.validatedBody.reason,
              flagProof: req.validatedBody.flagProof === true,
              registrationsCancelled: result?.registrationsCancelled ?? 0,
              membershipsCancelled: result?.membershipsCancelled ?? 0,
              athleteDowngraded: result?.athleteDowngraded === true,
            },
          })
          // Best-effort: la orden ya quedó cerrada, un fallo de email no lo revierte.
          await notifyManualRejection(result?.order, req.validatedBody.reason).catch((error) =>
            logger.warn(`payment.${stage}_email_failed`, { orderId: orderId.data, err: error }),
          )
        }
        res.json(result)
      } catch (error) {
        await paymentTrail().recordFailure({
          stage,
          entityType: 'athlete_payment_order',
          entityId: orderId.success ? orderId.data : String(req.params.orderId),
          error,
          metadata: { actor: req.auth?.user?.email ?? null },
        })
        next(error)
      }
    }
  }

  router.post(
    '/admin/payment-orders/:orderId/cancel',
    ...scopedFinanceGuard,
    staffLimiter,
    validateBody(staffOrderReasonSchema),
    staffOrderAction({
      stage: 'manual_cancellation',
      trailAction: PAYMENT_TRAIL_ACTIONS.manualCancellation,
      severity: 'warning',
      perform: (orderId, body, actor) =>
        repo().cancelPaymentOrderByStaff(orderId, body.reason, actor),
    }),
  )
  router.post(
    '/admin/payment-orders/:orderId/flag-proof',
    ...scopedFinanceGuard,
    staffLimiter,
    validateBody(staffOrderReasonSchema),
    staffOrderAction({
      stage: 'proof_flagged',
      trailAction: PAYMENT_TRAIL_ACTIONS.proofFlagged,
      severity: 'warning',
      // Es una decisión de validación de comprobantes: respeta el interruptor
      // que apaga esa validación, igual que aprobar y rechazar.
      validationToggle: true,
      perform: (orderId, body, actor) => repo().flagPaymentProof(orderId, body.reason, actor),
    }),
  )
  router.post(
    '/admin/payment-orders/:orderId/revoke-approval',
    ...financeGuard,
    staffLimiter,
    validateBody(revokeApprovalSchema),
    staffOrderAction({
      stage: 'approval_revoked',
      trailAction: PAYMENT_TRAIL_ACTIONS.approvalRevoked,
      severity: 'warning',
      perform: (orderId, body, actor) =>
        repo().revokePaymentApproval(
          orderId,
          { reason: body.reason, flagProof: body.flagProof === true },
          actor,
        ),
    }),
  )

  /**
   * Todo lo que hace falta al lado del comprobante para decidir: lo que la
   * orden esperaba (monto, referencia, plazos, la cuenta que cobra), los otros
   * archivos con la misma huella y el historial de transferencias de la
   * persona. Se pide al abrir el diálogo, no en la bandeja.
   *
   * La cuenta se resuelve HOY con la misma regla que el checkout (perfil
   * vinculado > columnas del evento > plataforma): la orden no guarda una foto
   * de la cuenta, así que si cambió desde entonces lo dice la pantalla.
   */
  router.get(
    '/admin/payment-orders/:orderId/review',
    ...scopedFinanceReadGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const orderId = z.string().uuid().safeParse(req.params.orderId)
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        const supabase = getSupabaseAdmin?.()
        await assertAthleteOrderInScope(req, supabase, orderId.data)

        let context = await repo().paymentReviewContext(orderId.data)
        // Órdenes subidas antes de que existiera la huella: se calcula al
        // revisarlas por primera vez y se relee para traer los repetidos.
        if (context?.proof?.path && !context.proof.sha256) {
          const fingerprint = await repo().fingerprintPaymentProof?.(context.proof.path, { logger })
          if (fingerprint) context = await repo().paymentReviewContext(orderId.data)
        }

        const channel = context?.order?.manualPaymentChannel ?? 'bank_transfer'
        let account = null
        if (channel !== 'cash_pitbull') {
          const event = context?.event ?? null
          let bankProfile = null
          if (event?.bankTransferProfileId && supabase) {
            bankProfile = await createSupabasePaymentProfileRepository(supabase)
              .findById(event.bankTransferProfileId)
              .catch(() => null)
          }
          account = resolveBankTransferDetails(
            event
              ? {
                  bank_transfer_alias: event.bankTransferAlias,
                  bank_transfer_cbu: event.bankTransferCbu,
                  bank_transfer_holder: event.bankTransferHolder,
                }
              : null,
            env,
            bankProfile,
          )
        }

        res.json({
          order: context?.order ?? null,
          athlete: context?.athlete ?? null,
          event: context?.event
            ? {
                id: context.event.id,
                title: context.event.title,
                slug: context.event.slug,
                startsAt: context.event.startsAt,
              }
            : null,
          proof: context?.proof
            ? { sha256: context.proof.sha256 ?? null, bytes: context.proof.bytes ?? null }
            : null,
          duplicates: Array.isArray(context?.duplicates) ? context.duplicates : [],
          history: context?.history ?? { counts: {}, recent: [] },
          account,
        })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Bandeja de órdenes de atleta. Antes la única forma de llegar a una orden
   * de afiliación pendiente era entrar atleta por atleta desde el padrón, y el
   * acceso directo del dashboard llevaba a una sección que ni siquiera las
   * renderizaba.
   */
  router.get('/admin/payment-orders', ...financeReadGuard, staffLimiter, async (req, res, next) => {
    try {
      const parsed = paymentOrdersQuerySchema.safeParse(req.query)
      if (!parsed.success) throw new HttpError(400, 'Filtros de pago inválidos.')
      const { withCounts, withTotals, ...filters } = parsed.data
      if (filters.from && filters.to && filters.from > filters.to) {
        throw new HttpError(400, 'El período está invertido.')
      }
      // Los contadores viajan sólo si se piden: el listado se relee en cada
      // aprobación y los cuatro `count` de la bandeja no cambian por eso.
      const [orders, counts, totals] = await Promise.all([
        repo().listPaymentOrders(filters),
        withCounts ? repo().paymentOrderCounts() : Promise.resolve(null),
        withTotals && repo().paymentOrderTotals
          ? repo().paymentOrderTotals(filters)
          : Promise.resolve(null),
      ])
      res.json({
        orders,
        ...(counts ? { counts } : {}),
        ...(totals ? { totals } : {}),
      })
    } catch (error) {
      next(error)
    }
  })
  /**
   * Comprobantes: URLs estables al proxy. El lote de la bandeja ya no firma
   * Storage; el binario se sirve con cookie de staff + cache privada corta.
   */
  router.post(
    '/admin/payment-orders/proof-urls',
    ...financeReadGuard,
    staffLimiter,
    validateBody(proofUrlsSchema),
    async (req, res, next) => {
      try {
        res.json({ urls: await repo().paymentProofUrls(req.validatedBody.orderIds) })
      } catch (error) {
        next(error)
      }
    },
  )
  router.get(
    '/admin/payment-orders/:orderId/proof-url',
    ...scopedFinanceReadGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const orderId = z.string().uuid().safeParse(req.params.orderId)
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        await assertAthleteOrderInScope(req, getSupabaseAdmin?.(), orderId.data)
        res.json({ url: await repo().paymentProofUrl(orderId.data) })
      } catch (error) {
        next(error)
      }
    },
  )
  router.get(
    '/admin/payment-orders/:orderId/proof',
    ...scopedFinanceReadGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const orderId = z.string().uuid().safeParse(req.params.orderId)
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')

        const supabase = getSupabaseAdmin?.()
        if (!supabase) {
          throw new HttpError(503, 'Supabase no está configurado en el servidor.')
        }
        await assertAthleteOrderInScope(req, supabase, orderId.data)

        const path = await repo().paymentProofPath(orderId.data)
        // Best-effort: registro de acceso para auditoría de retención.
        void touchProofAccessed(supabase, {
          table: 'athlete_payment_orders',
          orderId: orderId.data,
        }).catch(() => {})
        await sendPortraitBinary({
          req,
          res,
          client: supabase,
          path,
          bucket: 'athlete-payment-proofs',
          // Corto: el comprobante es evidencia operativa, no un asset público.
          cacheControl: 'private, max-age=300, stale-while-revalidate=60',
        })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Postulaciones al Cuerpo de Staff. Lectura y revisión con permisos
   * propios (`admin.staff_applications.*`) — no reusa `admin.payments.*`,
   * son dominios distintos aunque comparten el patrón de archivo + revisión.
   */
  router.get(
    '/admin/staff-applications',
    ...staffApplicationsReadGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const status = ['pendiente', 'aprobada', 'rechazada'].includes(req.query.status)
          ? req.query.status
          : null
        const limit = Number(req.query.limit) || 50
        res.json({ applications: await repo().listStaffApplications({ status, limit }) })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/staff-applications/:applicationId/review',
    ...staffApplicationsApproveGuard,
    staffLimiter,
    validateBody(reviewStaffApplicationSchema),
    async (req, res, next) => {
      try {
        const applicationId = z.string().uuid().safeParse(req.params.applicationId)
        if (!applicationId.success) throw new HttpError(400, 'Postulación inválida.')
        res.json(
          await repo().reviewStaffApplication(
            applicationId.data,
            req.validatedBody,
            actorLabel(req),
          ),
        )
      } catch (error) {
        next(error)
      }
    },
  )
  router.get(
    '/admin/staff-applications/:applicationId/photo',
    ...staffApplicationsReadGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const applicationId = z.string().uuid().safeParse(req.params.applicationId)
        if (!applicationId.success) throw new HttpError(400, 'Postulación inválida.')
        const supabase = getSupabaseAdmin?.()
        if (!supabase) throw new HttpError(503, 'Supabase no está configurado en el servidor.')
        const path = await repo().staffApplicationDocumentPath(applicationId.data, 'photo')
        await sendPortraitBinary({
          req,
          res,
          client: supabase,
          path,
          bucket: 'staff-application-documents',
          cacheControl: 'private, max-age=300, stale-while-revalidate=60',
        })
      } catch (error) {
        next(error)
      }
    },
  )
  router.get(
    '/admin/staff-applications/:applicationId/certificate',
    ...staffApplicationsReadGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const applicationId = z.string().uuid().safeParse(req.params.applicationId)
        if (!applicationId.success) throw new HttpError(400, 'Postulación inválida.')
        const supabase = getSupabaseAdmin?.()
        if (!supabase) throw new HttpError(503, 'Supabase no está configurado en el servidor.')
        const path = await repo().staffApplicationDocumentPath(applicationId.data, 'certificate')
        await sendPortraitBinary({
          req,
          res,
          client: supabase,
          path,
          bucket: 'staff-application-documents',
          cacheControl: 'private, max-age=300, stale-while-revalidate=60',
        })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/payment-orders/:orderId/approve',
    ...scopedFinanceGuard,
    staffLimiter,
    validateBody(approvePaymentSchema),
    async (req, res, next) => {
      const orderId = z.string().uuid().safeParse(req.params.orderId)
      try {
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        await assertAthleteOrderInScope(req, getSupabaseAdmin?.(), orderId.data)
        await assertOrderValidationEnabled(orderId.data)
        const overrideReason = req.validatedBody?.overrideReason ?? null
        const checklist = req.validatedBody?.checklist ?? null
        const result = await repo().approvePayment(orderId.data, actorLabel(req), {
          overrideReason,
        })
        // La aprobacion manual mueve plata igual que Mercado Pago: queda en la
        // misma bitacora, con el operador que la firmo.
        await paymentTrail().record({
          action: PAYMENT_TRAIL_ACTIONS.applied,
          entityType: 'athlete_payment_order',
          entityId: orderId.data,
          status: result?.order?.status ?? 'aprobado',
          severity: overrideReason ? 'warning' : 'success',
          metadata: {
            stage: 'manual_approval',
            method: result?.order?.method ?? 'manual_link',
            approvedBy: actorLabel(req),
            amount: result?.order?.amount ?? null,
            overrideWithoutProof: Boolean(overrideReason),
            overrideReason: overrideReason || null,
            reviewChecklist: checklist,
          },
        })
        // Best-effort: el pago ya quedó acreditado, un fallo de email no lo revierte.
        await notifyManualApproval(result).catch((error) =>
          logger.warn('payment.manual_approval_email_failed', {
            orderId: orderId.data,
            err: error,
          }),
        )
        res.json(result)
      } catch (error) {
        await paymentTrail().recordFailure({
          stage: 'manual_approval',
          entityType: 'athlete_payment_order',
          entityId: orderId.success ? orderId.data : String(req.params.orderId),
          error,
          metadata: { approvedBy: req.auth?.user?.email ?? null },
        })
        next(error)
      }
    },
  )
  /**
   * Acreditación manual de una orden que el proveedor dio por perdida. Es la
   * contracara de `/approve`: aquella solo toca transferencias y solo mientras
   * la orden siga abierta, así que cuando Mercado Pago devolvía `rechazado` o
   * `cancelado` con el dinero ya cobrado no había ninguna salida operativa.
   *
   * A diferencia de forzar la afiliación con `/memberships/:id/status`, esto
   * deja el cobro asentado en `athlete_payments`, que es de donde el reporte
   * financiero saca los ingresos. No pasa por `assertOrderValidationEnabled`:
   * ese interruptor apaga la validación de comprobantes del flujo normal, y
   * esta es justamente la vía de excepción para cuando el flujo normal falló.
   */
  router.post(
    '/admin/payment-orders/:orderId/force-settle',
    ...financeGuard,
    staffLimiter,
    validateBody(forceSettlePaymentSchema),
    async (req, res, next) => {
      const orderId = z.string().uuid().safeParse(req.params.orderId)
      try {
        if (!orderId.success) throw new HttpError(400, 'Orden inválida.')
        const result = await repo().forceSettlePayment(
          orderId.data,
          { reason: req.validatedBody.reason, reference: req.validatedBody.reference ?? null },
          actorLabel(req),
        )
        await paymentTrail().record({
          action: PAYMENT_TRAIL_ACTIONS.forceSettled,
          entityType: 'athlete_payment_order',
          entityId: orderId.data,
          status: result?.order?.status ?? 'aprobado',
          // `warning`, no `success`: acreditar por fuera del proveedor es una
          // excepción y tiene que saltar a la vista en la bitácora.
          severity: 'warning',
          metadata: {
            stage: 'force_settlement',
            method: result?.order?.method ?? null,
            settledBy: actorLabel(req),
            amount: result?.order?.amount ?? null,
            reason: req.validatedBody.reason,
            providerReference: req.validatedBody.reference ?? null,
            duplicate: Boolean(result?.duplicate),
          },
        })
        // Best-effort: el pago ya quedó acreditado, un fallo de email no lo revierte.
        await notifyManualApproval(result).catch((error) =>
          logger.warn('payment.force_settlement_email_failed', {
            orderId: orderId.data,
            err: error,
          }),
        )
        res.json(result)
      } catch (error) {
        await paymentTrail().recordFailure({
          stage: 'force_settlement',
          entityType: 'athlete_payment_order',
          entityId: orderId.success ? orderId.data : String(req.params.orderId),
          error,
          metadata: { settledBy: req.auth?.user?.email ?? null },
        })
        next(error)
      }
    },
  )
  /**
   * Corrección manual del estado de una inscripción. Hasta ahora el panel solo
   * podía aprobar el pago asociado o borrar la inscripción entera: no había
   * forma de observar a un atleta, ni de revertir una cancelación equivocada
   * sin perder división, categoría y horario ya asignados.
   */
  router.post(
    '/admin/registrations/:registrationId/status',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(registrationStatusSchema),
    async (req, res, next) => {
      try {
        const registrationId = z.string().uuid().safeParse(req.params.registrationId)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        const updated = await repo().setRegistrationStatus(
          registrationId.data,
          req.validatedBody.status,
          req.validatedBody.reason,
          actorLabel(req),
        )
        // Confirmar a mano no avisaba nada: ahora sale la credencial con el QR.
        if (req.validatedBody.status === 'confirmada') {
          await sendCredentialBestEffort(registrationId.data)
        }
        res.json(updated)
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Corrección masiva: mismo motivo, mismo destino, para varias inscripciones
   * a la vez -- pensado para vaciar de un lote a las que quedaron
   * `pendiente_pago` y nunca volvieron a completar el pago, sin abrir el
   * diálogo fila por fila. Cada fila se corrige con la misma RPC que la
   * corrección individual (misma auditoría, mismo actor); una fila que falla
   * no frena al resto del lote.
   */
  router.post(
    '/admin/registrations/bulk-status',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(registrationBulkStatusSchema),
    async (req, res, next) => {
      try {
        const { registrationIds, status, reason } = req.validatedBody
        const results = []
        for (const registrationId of registrationIds) {
          try {
            await repo().setRegistrationStatus(registrationId, status, reason, actorLabel(req))
            if (status === 'confirmada') await sendCredentialBestEffort(registrationId)
            results.push({ registrationId, status: 'updated' })
          } catch (error) {
            results.push({
              registrationId,
              status: 'failed',
              error: error instanceof HttpError ? error.message : 'No se pudo actualizar.',
            })
          }
        }
        res.json({
          results,
          updated: results.filter((row) => row.status === 'updated').length,
          failed: results.filter((row) => row.status === 'failed').length,
        })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * "Enviar credenciales": el mail con el QR a todos los confirmados del
   * evento que todavía no lo recibieron. `dryRun` devuelve el conteo para el
   * diálogo de confirmación sin mandar nada; `resend` vuelve a mandarlo a
   * todos (una vez por día como máximo).
   */
  router.post(
    '/admin/events/:eventSlug/credentials/send',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(eventCredentialSendSchema),
    async (req, res, next) => {
      try {
        const eventSlug = z.string().trim().min(1).max(160).safeParse(req.params.eventSlug)
        if (!eventSlug.success) throw new HttpError(400, 'Evento inválido.')
        const mailer = credentialMailer()
        if (!mailer) throw new HttpError(503, 'Supabase Admin no está configurado.')
        res.json(
          await mailer.sendForEvent({
            eventSlug: eventSlug.data,
            dryRun: req.validatedBody.dryRun,
            resend: req.validatedBody.resend,
          }),
        )
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Arma los params del mail de aviso de una inscripción a partir del tipo y
   * de lo que haya escrito el operador. Compartido entre el envío real y la
   * previsualización para que nunca se desalineen.
   *
   * Sin motivo guardado y sin mensaje del operador, `registration_cancelled`
   * usa `DEFAULT_CANCELLED_REASON` en vez de bloquear el aviso: que la
   * inscripción se canceló es siempre cierto, aunque nadie haya escrito por
   * qué.
   */
  function buildRegistrationNotifyParams(registration, type, message) {
    const eventUrl = registration.event?.slug ? `${appUrl}/eventos/${registration.event.slug}` : ''
    const base = {
      name: tidyPersonName(registration.athlete.full_name),
      eventTitle: registration.event?.title ?? '',
      eventUrl,
    }
    if (type !== 'registration_cancelled') return base
    const reason = (
      message ||
      registration.manual_override_reason ||
      DEFAULT_CANCELLED_REASON
    ).trim()
    return { ...base, reason }
  }

  function registrationNotifyIdempotencyKey(registration, type) {
    return type === 'registration_cancelled'
      ? `email:registration-cancelled:${registration.id}:manual:${
          registration.manual_override_at ?? registration.updated_at
        }`
      : // Un recordatorio no está atado a una transición de estado: el
        // tope es un envío por día, no por click.
        `email:registration-reminder:${registration.id}:${new Date().toISOString().slice(0, 10)}`
  }

  /**
   * Aviso manual por mail a inscripciones canceladas: el motivo de la baja o
   * un recordatorio de que el lugar sigue libre. Nunca automático -- lo
   * dispara el operador a propósito, uno por uno o en tandas chicas.
   *
   * Sólo se manda algo cuando la inscripción está efectivamente `cancelada`:
   * el resto vuelve como `skipped` con el motivo, en vez de mandar un mail
   * que no corresponde o fallar todo el lote por una fila mal elegida.
   */
  router.post(
    '/admin/registrations/notify',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(registrationNotifySchema),
    async (req, res, next) => {
      try {
        const { registrationIds, type, message } = req.validatedBody
        const registrations = await repo().findRegistrationsForNotification(registrationIds)
        const byId = new Map(registrations.map((row) => [row.id, row]))

        const results = []
        for (const registrationId of registrationIds) {
          const registration = byId.get(registrationId)
          if (!registration) {
            results.push({ registrationId, status: 'skipped', reason: 'No encontrada.' })
            continue
          }
          if (registration.status !== 'cancelada') {
            results.push({
              registrationId,
              status: 'skipped',
              reason: 'La inscripción no está cancelada.',
            })
            continue
          }
          if (!registration.athlete?.email) {
            results.push({ registrationId, status: 'skipped', reason: 'Sin email de contacto.' })
            continue
          }

          const sendResult = await sendBestEffort(type, {
            to: registration.athlete.email,
            toName: tidyPersonName(registration.athlete.full_name),
            entityType: 'event_registration',
            entityId: registration.id,
            idempotencyKey: registrationNotifyIdempotencyKey(registration, type),
            params: buildRegistrationNotifyParams(registration, type, message),
          })

          results.push({
            registrationId,
            status: emailWasSent(sendResult)
              ? 'sent'
              : sendResult?.status === 'skipped'
                ? 'skipped'
                : 'failed',
          })
        }

        res.json({
          results,
          sent: results.filter((row) => row.status === 'sent').length,
          skipped: results.filter((row) => row.status === 'skipped').length,
          failed: results.filter((row) => row.status === 'failed').length,
        })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Previsualización del mail de aviso, sin mandar nada. Arma el mismo HTML
   * que va a salir (`renderEmail`, el mismo que usa el dispatcher para el
   * fallback) para que el operador vea exactamente lo que va a recibir el
   * atleta antes de confirmar el envío real.
   *
   * Si el tipo tiene un template de Brevo cargado, acá no hay nada que
   * mostrar -- ese HTML vive en el dashboard de Brevo, no en este repo -- y
   * se avisa en vez de mentir con el fallback.
   */
  router.post(
    '/admin/registrations/notify/preview',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(registrationNotifyPreviewSchema),
    async (req, res, next) => {
      try {
        const { registrationId, type, message } = req.validatedBody
        const [registration] = await repo().findRegistrationsForNotification([registrationId])
        if (!registration) throw new HttpError(404, 'Inscripción no encontrada.')
        if (!registration.athlete?.email) {
          throw new HttpError(422, 'La inscripción no tiene email de contacto.')
        }

        if (resolveTemplateId(type, env)) {
          res.json({
            available: false,
            reason:
              'Este aviso usa un template cargado en Brevo: la vista previa no está disponible acá.',
          })
          return
        }

        const rendered = renderEmail(
          type,
          buildRegistrationNotifyParams(registration, type, message),
          {
            subject: getEmailDefinition(type)?.subject,
            appUrl,
            logoUrl: env.EMAIL_LOGO_URL,
          },
        )
        if (!rendered) {
          res.json({ available: false, reason: 'No hay plantilla para este tipo de aviso.' })
          return
        }

        res.json({
          available: true,
          to: registration.athlete.email,
          subject: rendered.subject,
          html: rendered.htmlContent,
        })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Observaciones: el hilo de notas operativas sobre una inscripción o una
   * afiliación.
   *
   * Van por su propia ruta y no colgadas del cambio de estado porque son otra
   * operación: dejar anotado "el pago llegó a nombre del padre" no debería
   * obligar a mover el estado, que es lo que pasaba cuando el único lugar donde
   * escribir era el motivo del diálogo de corrección.
   *
   * El permiso es el de escritura de la entidad observada: quien puede corregir
   * el estado de una inscripción puede anotar sobre ella. No se inventa un
   * permiso nuevo para algo que es estrictamente menos que lo que ya podía hacer.
   */
  const observationGuardFor = (entityType) =>
    entityType === 'membership' ? 'admin.memberships.write' : 'admin.registrations.write'

  router.post(
    '/admin/observations',
    ...adminGuard,
    staffLimiter,
    validateBody(observationSchema),
    async (req, res, next) => {
      try {
        const { entityType, entityId, body } = req.validatedBody
        if (!hasPermission(req.auth.user, observationGuardFor(entityType))) {
          throw new HttpError(403, 'Sin permisos para observar esta entidad.')
        }
        res
          .status(201)
          .json(await repo().addObservation(entityType, entityId, body, actorLabel(req)))
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/admin/observations/list',
    ...adminGuard,
    staffLimiter,
    validateBody(observationsQuerySchema),
    async (req, res, next) => {
      try {
        const { entityType, entityIds } = req.validatedBody
        // Lectura con el permiso de lectura, no el de escritura: Finanzas mira
        // la bandeja sin poder corregir inscripciones.
        const readPermission =
          entityType === 'membership' ? 'admin.memberships.read' : 'admin.registrations.read'
        if (!hasPermission(req.auth.user, readPermission)) {
          throw new HttpError(403, 'Sin permisos para leer estas observaciones.')
        }
        res.json({ observations: await repo().listObservations(entityType, entityIds) })
      } catch (error) {
        next(error)
      }
    },
  )

  router.delete(
    '/admin/observations/:observationId',
    ...adminGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const observationId = z.string().uuid().safeParse(req.params.observationId)
        if (!observationId.success) throw new HttpError(400, 'Observación inválida.')
        // Alcanza con poder escribir sobre cualquiera de las dos entidades: la
        // RPC ya resuelve a cuál pertenece y audita quién la sacó.
        if (
          !hasPermission(req.auth.user, 'admin.registrations.write') &&
          !hasPermission(req.auth.user, 'admin.memberships.write')
        ) {
          throw new HttpError(403, 'Sin permisos para borrar observaciones.')
        }
        res.json(await repo().deleteObservation(observationId.data, actorLabel(req)))
      } catch (error) {
        next(error)
      }
    },
  )

  registerMembershipShirtRoutes(router, {
    client,
    athlete,
    prisma,
    writeGuard: membershipWriteGuard,
    actorLabel,
    env,
    brevo: mailer,
  })

  /**
   * Credencial de un socio desde el panel: hasta ahora no había forma de ver
   * el QR emitido, y si un token se filtraba la única salida era editar la
   * fila a mano en la base.
   */
  router.get(
    '/admin/memberships/:membershipId/credential',
    ...adminGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        if (!hasPermission(req.auth.user, 'admin.memberships.read')) {
          throw new HttpError(403, 'Sin permisos para ver afiliaciones.')
        }
        const membershipId = z.string().uuid().safeParse(req.params.membershipId)
        if (!membershipId.success) throw new HttpError(400, 'Afiliación inválida.')
        res.json({ membership: await repo().membershipCredential(membershipId.data) })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/memberships/:membershipId/status',
    ...membershipWriteGuard,
    staffLimiter,
    // El motivo y el canal son obligatorios del lado del servidor, no sólo en
    // el formulario: una afiliación activada a mano sobre una orden cancelada es
    // la divergencia que el panel mostraba sin explicación, y el único momento
    // en que el motivo se puede capturar es cuando alguien toma la decisión.
    // `channel` sólo se exige al activar -- dar de baja no atribuye plata a
    // ningún canal, ahí alcanza con el motivo escrito.
    validateBody(
      z
        .object({
          status: z.enum(['activa', 'cancelada']),
          reason: z.string().trim().min(3, 'Indicá el motivo del cambio manual.').max(500),
          channel: z
            .enum([
              'bank_transfer',
              'wise_transfer',
              'cash',
              'courtesy',
              'error_correction',
              'sponsor',
              'other',
            ])
            .nullish(),
        })
        .refine((value) => value.status !== 'activa' || Boolean(value.channel), {
          message: 'Al activar a mano hay que declarar por qué canal se resolvió.',
          path: ['channel'],
        }),
    ),
    async (req, res, next) => {
      try {
        const membershipId = z.string().uuid().safeParse(req.params.membershipId)
        if (!membershipId.success) throw new HttpError(400, 'Afiliación inválida.')
        // Activar a mano es acreditar sin orden: cae bajo el mismo interruptor de
        // validación que la aprobación de un comprobante. La baja también, para no
        // dejar media pantalla operativa con el concepto congelado.
        assertValidationEnabled(await platformSettingsRepo().get(), 'membership')
        const result = await repo().setMembershipStatus(
          membershipId.data,
          req.validatedBody.status,
          actorLabel(req),
          req.validatedBody.reason,
          req.validatedBody.channel ?? null,
        )

        const membership = result?.membership
        if (membership?.athlete_id && !result?.duplicate) {
          try {
            const contact = await repo().findContact(membership.athlete_id)
            if (contact?.email) {
              const type =
                req.validatedBody.status === 'activa'
                  ? 'affiliation_approved'
                  : 'affiliation_cancelled'
              await sendBestEffort(type, {
                to: contact.email,
                toName: tidyPersonName(contact.full_name),
                entityType: 'membership',
                entityId: membership.id,
                // `updated_at` identifica esta transición concreta: repetir el
                // mismo request es idempotente, pero una baja y reactivación
                // posterior de la misma afiliación sí merece un aviso nuevo.
                idempotencyKey:
                  type === 'affiliation_approved'
                    ? `email:affiliation-approved:${membership.id}:manual:${membership.updated_at}`
                    : `email:affiliation-cancelled:${membership.id}:manual:${membership.updated_at}`,
                params:
                  type === 'affiliation_approved'
                    ? {
                        name: tidyPersonName(contact.full_name),
                        memberCode: membership.member_code,
                        expirationDate: membership.expiration_date,
                        accountUrl: `${appUrl}/mi-cuenta`,
                      }
                    : {
                        name: tidyPersonName(contact.full_name),
                        memberCode: membership.member_code,
                        status: membership.status,
                        accountUrl: `${appUrl}/mi-cuenta`,
                      },
              })
            }
          } catch (notificationError) {
            console.warn(
              '[membership-status] no se pudo reservar la notificación',
              notificationError?.message ?? notificationError,
            )
          }
        }

        res.json(result)
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Altas manuales desde el panel: afiliación e inscripción para alguien que
   * pagó en mano (efectivo o transferencia por privado).
   *
   * No hay atajo: la orden se crea con la misma RPC que usa el atleta, con su
   * precio de lista manual, y si ya se cobró se aprueba por el mismo camino
   * que la cola de validación (`approve_athlete_payment_order`, bitácora de
   * pagos, mail de confirmación). Así la plata, el cupo y la auditoría quedan
   * igual que con un pago del sitio.
   *
   * Lo que se saltea es lo propio del checkout público (interruptores del
   * checkout, canales abiertos al público, códigos de acceso y de descuento,
   * mail verificado): es el staff quien cobra. Las reglas de negocio no se
   * saltean: ficha y documentación completas, perfil competitivo, padrón
   * abierto, división y categoría de peso válidas.
   */
  const staffManualEntryFields = {
    athleteId: z.string().uuid('Elegí un atleta.'),
    channel: z.enum(['cash_pitbull', 'bank_transfer']),
    // Cobrado ahora: se acredita en el acto. Si no, la orden queda pendiente
    // en la cola de validación, como una del sitio.
    collected: z.boolean(),
    reason: z.string().trim().min(3, 'Indicá el motivo del alta manual.').max(500),
    idempotencyKey: z
      .string()
      .uuid()
      .default(() => randomUUID()),
  }

  function staffPaymentMethod(channel) {
    return channel === 'cash_pitbull' ? 'cash_pitbull' : 'manual_link'
  }

  /** Antes de crear nada: quien marca "cobrado" tiene que poder acreditar. */
  async function assertStaffCanSettle(req, concept) {
    if (!req.validatedBody.collected) return
    if (!hasPermission(req.auth.user, 'admin.payments.approve')) {
      throw new HttpError(
        403,
        'Tu rol no puede acreditar pagos: cargá el alta como pendiente de validación.',
      )
    }
    assertValidationEnabled(await platformSettingsRepo().get(), concept)
  }

  /**
   * Cierra el alta: deja el motivo en el hilo de observaciones y, si se cobró,
   * acredita la orden. Una transferencia sin comprobante se aprueba con el
   * motivo como override auditado (la misma regla que en la cola).
   */
  async function settleStaffManualEntry(req, { concept, created, entityType, entityId }) {
    const { channel, collected, reason } = req.validatedBody
    const order = created?.paymentOrder ?? created?.order ?? null
    if (entityId) {
      await repo()
        .addObservation(
          entityType,
          entityId,
          `Alta manual desde el panel: ${reason}`,
          actorLabel(req),
        )
        .catch((error) =>
          logger.warn('staff.manual_entry_observation_failed', { concept, entityId, err: error }),
        )
    }
    if (!collected || !order?.id) return { approved: false, result: null }
    // Reintento con la misma clave: la RPC devuelve la orden que ya existía.
    // Si ya quedó acreditada, no se aprueba (ni se avisa) dos veces.
    if (order.status === 'aprobado') return { approved: true, result: null }

    const overrideReason = channel === 'bank_transfer' ? `Alta manual: ${reason}` : null
    const result = await repo().approvePayment(order.id, actorLabel(req), { overrideReason })
    await paymentTrail().record({
      action: PAYMENT_TRAIL_ACTIONS.applied,
      entityType: 'athlete_payment_order',
      entityId: order.id,
      status: result?.order?.status ?? 'aprobado',
      severity: overrideReason ? 'warning' : 'success',
      metadata: {
        stage: 'staff_manual_entry',
        concept,
        method: result?.order?.method ?? staffPaymentMethod(channel),
        approvedBy: actorLabel(req),
        amount: result?.order?.amount ?? order.amount ?? null,
        overrideWithoutProof: Boolean(overrideReason),
        reason,
      },
    })
    await notifyManualApproval(result).catch((error) =>
      logger.warn('payment.manual_approval_email_failed', { orderId: order.id, err: error }),
    )
    return { approved: true, result }
  }

  /** Buscador de atletas para las altas manuales (nombre, documento o email). */
  router.get('/admin/lookup', ...adminGuard, staffLimiter, async (req, res, next) => {
    try {
      if (!hasPermission(req.auth.user, 'admin.athletes.read')) {
        throw new HttpError(403, 'Tu rol no puede ver el padrón de atletas.')
      }
      const parsed = z.object({ q: z.string().trim().min(2).max(80) }).safeParse(req.query)
      if (!parsed.success) {
        res.json({ athletes: [] })
        return
      }
      res.set('Cache-Control', 'private, no-store')
      res.json({ athletes: await repo().lookupAthletes(parsed.data.q) })
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/admin/manual-memberships',
    ...membershipWriteGuard,
    staffLimiter,
    validateBody(
      z.object({
        ...staffManualEntryFields,
        planCode: z.string().trim().min(2),
      }),
    ),
    async (req, res, next) => {
      const { athleteId, planCode, channel, idempotencyKey } = req.validatedBody
      try {
        await assertStaffCanSettle(req, 'membership')
        await assertMembershipFileComplete(athleteId)
        await assertAthleteDocumentsComplete(athleteId, 'membership')
        const plan = await repo().findMembershipPlan(planCode)
        if (!plan) throw new HttpError(404, 'Plan de afiliación no encontrado.')
        if (isRecurringMembershipPlan(plan)) {
          throw new HttpError(
            400,
            'Los planes con débito automático se contratan desde la cuenta del atleta.',
          )
        }
        const paymentMethod = staffPaymentMethod(channel)
        const created = await repo().createMembershipOrder(athleteId, {
          paymentMethod: storagePaymentMethod(paymentMethod),
          planCode: plan.code,
          idempotencyKey,
          defaultPrice: plan.price,
          manualPrice: plan.manual_price,
          manualPaymentChannel: manualPaymentChannel(paymentMethod),
        })
        await recordOrderCreated(req, {
          concept: 'membership',
          result: created,
          planCode: plan.code,
        })
        const membershipId = created?.membership?.id ?? null
        const settled = await settleStaffManualEntry(req, {
          concept: 'membership',
          created,
          entityType: 'membership',
          entityId: membershipId,
        })
        res.status(201).json({
          ...created,
          ...(settled.result ?? {}),
          approved: settled.approved,
        })
      } catch (error) {
        await recordOrderFailure(req, { concept: 'membership', error, planCode })
        next(error)
      }
    },
  )

  router.post(
    '/admin/manual-registrations',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(
      registrationSchema
        .omit({ paymentMethod: true, discountCode: true, accessCode: true, idempotencyKey: true })
        .extend(staffManualEntryFields),
    ),
    async (req, res, next) => {
      const { athleteId, eventSlug, channel } = req.validatedBody
      try {
        await assertStaffCanSettle(req, 'registration')
        const competitionProfile = await repo().findCompetitionProfile(athleteId)
        await assertCompetitionProfileComplete(competitionProfile)
        const event = await repo().findEventPricing(eventSlug)
        if (!event) throw new HttpError(404, 'Evento no encontrado.')
        await assertAthleteDocumentsComplete(athleteId, 'registration', {
          requiresMembership: event.requires_membership === true,
        })
        assertRosterOpen(event)
        assertRegistrationNotAnnounceOnly(event)
        // El staff puede cargarla sin entrenador; si lo manda, se valida igual.
        const saveCoach = req.validatedBody.coach
          ? await assertRegistrationCoach(athleteId, req.validatedBody.coach)
          : null
        const selection = assertCompetitionSelection(req.validatedBody, competitionProfile, event)
        const declaredTotals = assertRegistrationDeclaredTotals(req.validatedBody)
        const declaredWeightClass = assertDeclaredWeightClass(
          competitionProfile?.sex,
          req.validatedBody.declaredWeightClass,
        )
        const pricing = priceRegistrationSelection({
          basePrice: event.price,
          manualPrice: event.manual_price,
          secondary: selection.secondaryDivision,
          categoryCount: registrationCategoryCount(selection.categories),
          modalities: selection.modalities,
        })
        const paymentMethod = staffPaymentMethod(channel)
        await saveCoach?.()
        const created = await repo().createRegistration(athleteId, {
          ...req.validatedBody,
          category: selection.category,
          categories: selection.categories,
          division: selection.division,
          secondaryDivision: selection.secondaryDivision,
          modalities: selection.modalities,
          declaredWeightClass,
          isFirstMeet: declaredTotals.isFirstMeet,
          competitionBestTotalKg: declaredTotals.competitionBestTotalKg,
          trainingBestTotalKg: declaredTotals.trainingBestTotalKg,
          paymentMethod: storagePaymentMethod(paymentMethod),
          discountCode: null,
          defaultPrice: pricing.defaultPrice,
          manualPrice: pricing.manualPrice,
          manualPaymentChannel: manualPaymentChannel(paymentMethod),
        })
        await recordOrderCreated(req, { concept: 'registration', result: created, eventSlug })
        const registrationId = created?.registration?.id ?? null
        const settled = await settleStaffManualEntry(req, {
          concept: 'registration',
          created,
          entityType: 'registration',
          entityId: registrationId,
        })
        res.status(201).json({
          ...created,
          ...(settled.result ?? {}),
          approved: settled.approved,
        })
      } catch (error) {
        await recordOrderFailure(req, { concept: 'registration', error, eventSlug })
        next(error)
      }
    },
  )

  // Rota la credencial de la persona. Es la que hay que usar cuando un token
  // se filtró: la de afiliación solo alcanza a las cards del modelo viejo.
  router.post(
    '/admin/:athleteId/rotate-credential',
    ...membershipWriteGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const athleteId = z.string().uuid().safeParse(req.params.athleteId)
        if (!athleteId.success) throw new HttpError(400, 'Atleta inválido.')
        res.json(await repo().rotateAthleteCredentialToken(athleteId.data, actorLabel(req)))
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/memberships/:membershipId/rotate-qr',
    ...membershipWriteGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const membershipId = z.string().uuid().safeParse(req.params.membershipId)
        if (!membershipId.success) throw new HttpError(400, 'Afiliación inválida.')
        res.json(await repo().rotateMembershipQrToken(membershipId.data, actorLabel(req)))
      } catch (error) {
        next(error)
      }
    },
  )
  router.delete(
    '/admin/memberships/:membershipId',
    ...membershipDeleteGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const membershipId = z.string().uuid().safeParse(req.params.membershipId)
        if (!membershipId.success) throw new HttpError(400, 'Afiliación inválida.')
        res.json({
          deletedMembership: await repo().deleteMembership(membershipId.data, actorLabel(req)),
        })
      } catch (error) {
        next(error)
      }
    },
  )
  router.delete(
    '/admin/registrations/:registrationId',
    ...registrationDeleteGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const registrationId = z.string().uuid().safeParse(req.params.registrationId)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        res.json({
          deletedRegistration: await repo().deleteRegistration(
            registrationId.data,
            actorLabel(req),
          ),
        })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/registrations/:registrationId/public-visibility',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(z.object({ publicVisible: z.boolean() })),
    async (req, res, next) => {
      try {
        const registrationId = z.string().uuid().safeParse(req.params.registrationId)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        res.json({
          registration: await repo().setRegistrationPublicVisibility(
            registrationId.data,
            req.validatedBody.publicVisible,
            actorLabel(req),
          ),
        })
      } catch (error) {
        next(error)
      }
    },
  )
  const weightClassField = z
    .string({
      error: 'Seleccioná la categoría de peso en la que vas a competir.',
    })
    .trim()
    .min(1, 'Seleccioná la categoría de peso en la que vas a competir.')

  router.post(
    '/admin/events/:eventSlug/roster-freeze',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(z.object({ frozen: z.boolean() })),
    async (req, res, next) => {
      try {
        const eventSlug = String(req.params.eventSlug ?? '').trim()
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(eventSlug)) {
          throw new HttpError(400, 'El identificador del evento es inválido.')
        }
        const event = await repo().setEventRosterFrozen(eventSlug, req.validatedBody.frozen)
        if (!event) throw new HttpError(404, 'Evento no encontrado.')
        await recordOperationalAuditEvent(auditClient(), {
          source: 'identity',
          action: req.validatedBody.frozen ? 'event.roster_frozen' : 'event.roster_reopened',
          entityType: 'event',
          entityId: event.id,
          actorType: 'staff',
          actorId: actorLabel(req),
          status: req.validatedBody.frozen ? 'frozen' : 'open',
          severity: 'warning',
          metadata: requestAuditMetadata(req, { slug: event.slug }),
        })
        res.json({ event })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Planilla de inscripciones (.xlsx) de vuelta: `apply: false` devuelve qué
   * cambiaría cada fila; `apply: true` aplica las válidas. El archivo se lee
   * en el navegador y llega en tandas (`REGISTRATION_IMPORT_BATCH_SIZE`).
   */
  router.post(
    '/admin/registrations/import',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(
      z.object({
        apply: z.boolean().default(false),
        eventSlug: z.string().trim().min(1).max(160).nullable().optional(),
        rows: z
          .array(
            z.object({
              row: z.number().int().min(1).max(1_000_000),
              registrationId: z.string().uuid(),
              values: z
                .object({
                  division: z.string().trim().max(40).optional(),
                  category: z.string().trim().max(40).optional(),
                  modalities: z.array(z.string().trim().max(30)).max(10).optional(),
                  declaredWeightClass: z.string().trim().max(20).optional(),
                  bodyweightKg: z.number().nullable().optional(),
                })
                .strict(),
            }),
          )
          .min(1)
          .max(REGISTRATION_IMPORT_BATCH_SIZE),
      }),
    ),
    async (req, res, next) => {
      try {
        const { apply, eventSlug = null, rows } = req.validatedBody
        const result = await runRegistrationSheetImport({
          repository: repo(),
          rows,
          apply,
          eventSlug,
          actor: actorLabel(req),
        })
        if (apply && result.summary.applied + result.summary.failed > 0) {
          await recordOperationalAuditEvent(auditClient(), {
            source: 'identity',
            action: 'registration.sheet_import',
            entityType: 'event_registration',
            entityId: 'bulk',
            actorType: 'staff',
            actorId: actorLabel(req),
            status: result.summary.failed ? 'partial' : 'updated',
            severity: result.summary.failed ? 'warning' : 'info',
            metadata: requestAuditMetadata(req, {
              eventSlug,
              applied: result.summary.applied,
              failed: result.summary.failed,
              registrationIds: result.rows
                .filter((row) => row.state === 'applied')
                .map((row) => row.registrationId),
            }),
          })
        }
        res.json(result)
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/registrations/weight-class/bulk',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(
      z.object({
        registrationIds: z.array(z.string().uuid()).min(1).max(100),
        declaredWeightClass: weightClassField,
      }),
    ),
    async (req, res, next) => {
      try {
        const ids = [...new Set(req.validatedBody.registrationIds)]
        const rows = await repo().findRegistrationWeightClassContexts(ids)
        if (!rows || rows.length !== ids.length) {
          throw new HttpError(404, 'Alguna inscripción no existe.')
        }
        const frozen = rows
          .map((row) => embeddedRelation(row.event))
          .filter((event) => event?.roster_frozen_at)
        if (frozen.length) {
          throw new HttpError(409, 'El padrón de este evento está cerrado después del pesaje.', {
            code: 'ROSTER_FROZEN',
          })
        }
        const invalid = []
        let canonical = ''
        for (const row of rows) {
          try {
            canonical = assertDeclaredWeightClass(
              embeddedRelation(row.athlete)?.sex,
              req.validatedBody.declaredWeightClass,
            )
          } catch (error) {
            invalid.push({
              registrationId: row.id,
              message: error.message,
            })
          }
        }
        if (invalid.length) {
          throw new HttpError(422, 'Seleccioná la categoría de peso en la que vas a competir.', {
            code: 'WEIGHT_CLASS_INVALID',
            errors: invalid,
          })
        }
        const updated = await repo().updateDeclaredWeightClasses(ids, canonical, actorLabel(req))
        await recordOperationalAuditEvent(auditClient(), {
          source: 'identity',
          action: 'registration.declared_weight_class_bulk',
          entityType: 'event_registration',
          entityId: 'bulk',
          actorType: 'staff',
          actorId: actorLabel(req),
          status: 'updated',
          severity: 'info',
          metadata: requestAuditMetadata(req, {
            count: updated?.length ?? ids.length,
            declaredWeightClass: canonical,
          }),
        })
        res.json({ updated })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/registrations/:registrationId/weight-class',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(
      z.object({
        declaredWeightClass: z
          .string({
            error: 'Seleccioná la categoría de peso en la que vas a competir.',
          })
          .trim()
          .min(1, 'Seleccioná la categoría de peso en la que vas a competir.'),
      }),
    ),
    async (req, res, next) => {
      try {
        const registrationId = z.string().uuid().safeParse(req.params.registrationId)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        const current = await repo().findRegistrationWeightClassContext(registrationId.data)
        if (!current) throw new HttpError(404, 'Inscripción no encontrada.')
        assertRosterOpen(embeddedRelation(current.event))
        const declaredWeightClass = assertDeclaredWeightClass(
          embeddedRelation(current.athlete)?.sex,
          req.validatedBody.declaredWeightClass,
        )
        const registration = await repo().updateDeclaredWeightClass(
          registrationId.data,
          declaredWeightClass,
          actorLabel(req),
        )
        await recordOperationalAuditEvent(auditClient(), {
          source: 'identity',
          action: 'registration.declared_weight_class_updated',
          entityType: 'event_registration',
          entityId: registrationId.data,
          actorType: 'staff',
          actorId: actorLabel(req),
          status: 'updated',
          severity: 'info',
          metadata: requestAuditMetadata(req, { declaredWeightClass }),
        })
        res.json({ registration })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/registrations/:registrationId/weigh-in',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(
      z.object({
        weighInBodyweightKg: z.number().min(20).max(400).nullable(),
      }),
    ),
    async (req, res, next) => {
      try {
        const registrationId = z.string().uuid().safeParse(req.params.registrationId)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        const current = await repo().findRegistrationWeightClassContext(registrationId.data)
        if (!current) throw new HttpError(404, 'Inscripción no encontrada.')
        assertRosterOpen(embeddedRelation(current.event))
        const registration = await repo().updateWeighInBodyweight(
          registrationId.data,
          req.validatedBody.weighInBodyweightKg,
          actorLabel(req),
        )
        await recordOperationalAuditEvent(auditClient(), {
          source: 'identity',
          action: 'registration.weigh_in_recorded',
          entityType: 'event_registration',
          entityId: registrationId.data,
          actorType: 'staff',
          actorId: actorLabel(req),
          status: req.validatedBody.weighInBodyweightKg == null ? 'cleared' : 'updated',
          severity: 'info',
          metadata: requestAuditMetadata(req, {
            weighInBodyweightKg: req.validatedBody.weighInBodyweightKg,
          }),
        })
        res.json({ registration })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Buscador del pesaje: personas de la base por nombre (tolera apodos y
   * tildes), con su inscripción en este torneo si la tienen. Sólo nombre,
   * equipo y ciudad: el staff de pesaje no necesita más.
   */
  router.get(
    '/admin/events/:eventId/coach-search',
    ...registrationReadGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const eventId = z.string().uuid().safeParse(req.params.eventId)
        if (!eventId.success) throw new HttpError(400, 'Evento inválido.')
        const registrationId = z
          .string()
          .uuid()
          .optional()
          .safeParse(req.query.registrationId || undefined)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        assertEventAccess(req, { eventId: eventId.data })
        const query = String(req.query.q ?? '')
          .replace(/\p{Cc}/gu, '')
          .trim()
          .slice(0, 80)
        if (query.length < 3) {
          res.json({ results: [] })
          return
        }
        const rows = await repo().searchEventCoaches(
          eventId.data,
          registrationId.data ?? null,
          query,
        )
        res.json({
          results: (rows ?? []).map((row) => ({
            ...toCoachCandidate(row),
            registrationId: row.registration_id ?? null,
            // El pesaje ve a toda la base; marca a quien activó "Soy entrenador/a".
            isCoach: row.is_coach === true,
          })),
        })
      } catch (error) {
        next(error)
      }
    },
  )
  /** Entrenadores cargados en el pesaje para todos los competidores de un evento. */
  router.get(
    '/admin/events/:eventId/registration-coaches',
    ...registrationReadGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const eventId = z.string().uuid().safeParse(req.params.eventId)
        if (!eventId.success) throw new HttpError(400, 'Evento inválido.')
        assertEventAccess(req, { eventId: eventId.data })
        const [coaches, suggestions] = await Promise.all([
          repo().listRegistrationCoaches(eventId.data),
          repo().listCoachSuggestions(eventId.data),
        ])
        res.json({ coaches, suggestions })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * En el pesaje: quiénes entrenan a este competidor (personas de la base,
   * hasta 3; lista vacía = sin entrenador). Si el entrenador está inscripto en
   * el torneo, su credencial abre la entrada en calor los días en que compite
   * este atleta. La lista reemplaza a la anterior.
   */
  router.put(
    '/admin/registrations/:registrationId/coaches',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(
      z.object({
        coachAthleteIds: z.array(z.string().uuid()).max(3),
        source: z.enum(['weigh_in', 'staff']).default('weigh_in'),
      }),
    ),
    async (req, res, next) => {
      try {
        const registrationId = z.string().uuid().safeParse(req.params.registrationId)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        const current = await repo().findRegistrationWeightClassContext(registrationId.data)
        if (!current) throw new HttpError(404, 'Inscripción no encontrada.')
        assertEventAccess(req, { eventId: embeddedRelation(current.event)?.id ?? null })
        const coaches = await repo().setRegistrationCoaches(
          registrationId.data,
          req.validatedBody.coachAthleteIds,
          req.validatedBody.source,
          actorLabel(req),
        )
        res.json({ coaches })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/registrations/:registrationId/official-weight-class',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(
      z.object({
        officialWeightClass: z.string().trim().max(8),
      }),
    ),
    async (req, res, next) => {
      try {
        const registrationId = z.string().uuid().safeParse(req.params.registrationId)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        const current = await repo().findRegistrationWeightClassContext(registrationId.data)
        if (!current) throw new HttpError(404, 'Inscripción no encontrada.')
        const raw = req.validatedBody.officialWeightClass
        const officialWeightClass = raw
          ? assertDeclaredWeightClass(embeddedRelation(current.athlete)?.sex, raw)
          : null
        const registration = await repo().updateOfficialWeightClass(
          registrationId.data,
          officialWeightClass,
          actorLabel(req),
        )
        await recordOperationalAuditEvent(auditClient(), {
          source: 'identity',
          action: 'registration.official_weight_class_updated',
          entityType: 'event_registration',
          entityId: registrationId.data,
          actorType: 'staff',
          actorId: actorLabel(req),
          status: officialWeightClass ? 'updated' : 'cleared',
          severity: 'info',
          metadata: requestAuditMetadata(req, { officialWeightClass }),
        })
        res.json({ registration })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/registrations/:registrationId/competition-correction',
    ...registrationWriteGuard,
    staffLimiter,
    validateBody(
      z.object({
        division: z.enum(COMPETITION_DIVISIONS),
        category: z.enum(COMPETITION_CATEGORIES),
        bodyweightKg: z.number().min(10).max(250),
      }),
    ),
    async (req, res, next) => {
      try {
        const registrationId = z.string().uuid().safeParse(req.params.registrationId)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        const current = await repo().findRegistrationWeightClassContext(registrationId.data)
        if (!current) throw new HttpError(404, 'Inscripción no encontrada.')
        assertRosterOpen(embeddedRelation(current.event))
        res.json({
          registration: await repo().correctRegistrationCompetition(
            registrationId.data,
            req.validatedBody,
            actorLabel(req),
          ),
        })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/admin/:athleteId/credential',
    ...accountGuard,
    staffLimiter,
    validateBody(z.object({ password: z.string().min(12).max(72) })),
    async (req, res, next) => {
      try {
        const athleteId = z.string().uuid().safeParse(req.params.athleteId)
        if (!athleteId.success) throw new HttpError(400, 'Atleta invalido.')
        await repo().setPassword(
          athleteId.data,
          await hashPassword(req.validatedBody.password),
          actorLabel(req),
        )
        res.status(204).end()
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Aviso in-app de perfil incompleto. El segmento literal `profile-notices`
   * tiene que ir antes de `/admin/:athleteId` para no caer en el param route.
   */
  router.post(
    '/admin/profile-notices/bulk',
    ...accountGuard,
    staffLimiter,
    validateBody(profileNoticeBulkSchema),
    async (req, res, next) => {
      try {
        if (typeof repo().upsertProfileNotice !== 'function') {
          throw new HttpError(503, 'Avisos de perfil no disponibles.')
        }
        const result = await sendProfileNoticesBulk({
          repository: repo(),
          athleteIds: req.validatedBody.athleteIds,
          message: req.validatedBody.message,
          createdBy: actorLabel(req),
        })
        await recordOperationalAuditEvent(auditClient(), {
          source: 'identity',
          action: 'athlete.profile_notice_sent',
          entityType: 'athlete_profile_notice',
          entityId: 'bulk',
          actorType: 'staff',
          actorId: req.auth.user.id,
          status: 'sent',
          severity: 'info',
          metadata: requestAuditMetadata(req, {
            sent: result.sent.length,
            skipped: result.skipped.length,
            failed: result.failed.length,
          }),
        })
        res.status(201).json(result)
      } catch (error) {
        next(error)
      }
    },
  )

  router.get(
    '/admin/:athleteId/documents',
    ...documentsGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const athleteId = z.string().uuid().safeParse(req.params.athleteId)
        if (!athleteId.success) throw new HttpError(400, 'Atleta inválido.')
        const pack = await repo().findDocumentPack(athleteId.data)
        res.json({
          documents: pack.documents,
          documentsGrandfathered: pack.documentsGrandfathered,
        })
      } catch (error) {
        next(error)
      }
    },
  )
  router.get(
    '/admin/:athleteId/documents/:kind',
    ...documentsGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const athleteId = z.string().uuid().safeParse(req.params.athleteId)
        const kind = documentKindSchema.safeParse(req.params.kind)
        if (!athleteId.success) throw new HttpError(400, 'Atleta inválido.')
        if (!kind.success) throw new HttpError(400, 'Documento inválido.')
        const supabase = getSupabaseAdmin?.()
        if (!supabase) throw new HttpError(503, 'Supabase no está configurado en el servidor.')
        const path = await repo().athleteDocumentPath(athleteId.data, kind.data)
        await sendPortraitBinary({
          req,
          res,
          client: supabase,
          path,
          bucket: 'athlete-documents',
          cacheControl: athleteDocumentCacheControl(),
        })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/admin/:athleteId/profile-notices',
    ...accountGuard,
    staffLimiter,
    validateBody(profileNoticeSchema),
    async (req, res, next) => {
      try {
        const athleteId = z.string().uuid().safeParse(req.params.athleteId)
        if (!athleteId.success) throw new HttpError(400, 'Atleta inválido.')
        if (typeof repo().upsertProfileNotice !== 'function') {
          throw new HttpError(503, 'Avisos de perfil no disponibles.')
        }
        const result = await sendProfileNotice({
          repository: repo(),
          athleteId: athleteId.data,
          message: req.validatedBody.message,
          createdBy: actorLabel(req),
        })
        await recordOperationalAuditEvent(auditClient(), {
          source: 'identity',
          action: 'athlete.profile_notice_sent',
          entityType: 'athlete_profile_notice',
          entityId: result.notice?.id ?? athleteId.data,
          actorType: 'staff',
          actorId: req.auth.user.id,
          status: 'sent',
          severity: 'info',
          metadata: requestAuditMetadata(req, {
            athleteId: athleteId.data,
            missing: result.missing,
          }),
        })
        res.status(201).json(result)
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Edición en bloque (status/gym) — pensada para la selección múltiple de
   * `AthletesSection`. Partial success: cada id se actualiza independiente
   * con Promise.allSettled (no hay update-many equivalente para esta tabla
   * en Supabase/RPC), así una fila inválida no frena al resto del lote.
   * Registrada ANTES de `/admin/:athleteId` a propósito: si fuera después,
   * el segmento literal "bulk" caería en ese param route.
   */
  router.patch(
    '/admin/bulk',
    ...accountGuard,
    staffLimiter,
    validateBody(athleteBulkUpdateSchema),
    async (req, res, next) => {
      try {
        const { athleteIds, patch } = req.validatedBody
        const actor = actorLabel(req)
        const settled = await Promise.allSettled(
          athleteIds.map((athleteId) => repo().updateAthleteAdmin(athleteId, patch, actor)),
        )
        const updated = []
        const failed = []
        settled.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            updated.push(result.value)
          } else {
            failed.push({ athleteId: athleteIds[index], reason: result.reason?.message || 'error' })
          }
        })
        res.json({ updated, failed })
      } catch (error) {
        next(error)
      }
    },
  )
  router.patch(
    '/admin/:athleteId',
    ...accountGuard,
    staffLimiter,
    validateBody(athleteAdminPatchSchema),
    async (req, res, next) => {
      try {
        const athleteId = z.string().uuid().safeParse(req.params.athleteId)
        if (!athleteId.success) throw new HttpError(400, 'Atleta inválido.')
        const { isCoach, ...fields } = req.validatedBody
        const actor = actorLabel(req)
        // Primero el «entrenador»: la RPC de abajo devuelve la fila completa
        // (aunque no cambie estado ni gimnasio) y ya la trae actualizada.
        if (isCoach !== undefined) await repo().setIsCoachByStaff(athleteId.data, isCoach, actor)
        const athlete = await repo().updateAthleteAdmin(athleteId.data, fields, actor)
        res.json({ athlete })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Borrado definitivo del atleta y todo lo asociado (afiliaciones,
   * inscripciones, ordenes, sesiones, foto). Exige el permiso granular
   * admin.athletes.delete y no tiene vuelta atrás. La cascada y la auditoría viven en la RPC
   * delete_athlete (20260810230000_athlete_hard_delete.sql).
   */
  router.delete(
    '/admin/:athleteId',
    ...athleteDeleteGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const athleteId = z.string().uuid().safeParse(req.params.athleteId)
        if (!athleteId.success) throw new HttpError(400, 'Atleta inválido.')
        const deleted = await repo().deleteAthlete(athleteId.data, actorLabel(req))
        res.json({ deletedAthlete: deleted })
      } catch (error) {
        next(error)
      }
    },
  )

  return router
}
