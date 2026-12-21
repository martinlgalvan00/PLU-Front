import { normalizeWarmupAccess } from '../lib/warmupAccess.js'
import { normalizeCredentialCoaches, normalizeDoorWindow } from '../lib/athleteDoorProfile.js'
import { publishAthleteSnapshotInvalidation } from './liveSyncService.js'
import { chunkProfileNoticeAthleteIds } from '../../shared/profileNotice.js'
import { callRpc } from '../lib/rpcErrors.js'
import { apiDelete, apiGet, apiGetMeta, apiPatch, apiPost, apiPut, apiRequest } from '../lib/api.js'
import { toCamelSchedule } from '../lib/eventSchedule.js'
import { describePaymentConcept } from '../lib/paymentConcept.js'
import { derivePaymentProgress } from '../lib/paymentProgress.js'

/**
 * athleteApi.js — PLU ARG
 *
 * Capa de acceso a Supabase para atletas/membresías/inscripciones a
 * torneo — hasta ahora este dominio vivía solo en localStorage (por eso el
 * QR de un socio codificaba el memberCode legible y solo podía verificarse
 * en el mismo dispositivo donde se generó). Mismo patrón que ticketApi.js:
 * RPCs SECURITY DEFINER (supabase/migrations/20260715000100_phase2_rpc_functions.sql)
 * como única vía de escritura, columnas snake_case normalizadas a las
 * mismas claves camelCase que ya usaban los componentes existentes
 * (adminService.js, exportService.js, membershipService.js, CheckInSection)
 * para no tener que reescribirlos.
 */

function numericKg(value) {
  if (value === null || value === undefined || value === '') return null
  const total = Number(value)
  return Number.isFinite(total) ? total : null
}

// Las respuestas de perfil y foto sólo traen la fila de athletes. El legajo
// vive en otra tabla y puede haber cambiado mientras se guardaba la ficha.
export function mergeAthleteUpdate(current, updated) {
  return {
    ...current,
    ...updated,
    documents: current.documents,
    documentsGrandfathered: current.documentsGrandfathered,
  }
}

export function toCamelAthlete(row) {
  if (!row) return row
  return {
    id: row.id,
    fullName: row.full_name,
    documentId: row.document_id,
    email: row.email,
    birthDate: row.birth_date,
    phone: row.phone,
    country: row.country,
    province: row.province,
    city: row.city,
    streetAddress: row.street_address ?? row.streetAddress ?? '',
    postalCode: row.postal_code ?? row.postalCode ?? '',
    gym: row.gym,
    sex: row.sex,
    division: row.division,
    category: row.category,
    estimatedWeight: row.estimated_weight,
    bestTotalKg: numericKg(row.declared_best_total_kg ?? row.bestTotalKg),
    isFirstMeet:
      (row.is_first_meet ?? row.isFirstMeet) === true
        ? true
        : (row.is_first_meet ?? row.isFirstMeet) === false
          ? false
          : null,
    trainingBestTotalKg: numericKg(row.training_best_total_kg ?? row.trainingBestTotalKg),
    emergencyContactName: row.emergency_contact_name ?? row.emergencyContactName ?? '',
    emergencyContactPhone: row.emergency_contact_phone ?? row.emergencyContactPhone ?? '',
    instagramHandle: row.instagram_handle ?? row.instagramHandle ?? '',
    // "Entrenador/a" del perfil: persona de la base (id) o texto libre (sólo nombre).
    coachAthleteId: row.coach_athlete_id ?? row.coachAthleteId ?? null,
    coachName: row.coach_name ?? row.coachName ?? '',
    coachSelfCoached: Boolean(row.coach_self_coached ?? row.coachSelfCoached ?? false),
    coachAnsweredAt: row.coach_answered_at ?? row.coachAnsweredAt ?? null,
    // La base ya tiene la pregunta (20271204100000). Sin la columna, no se pide:
    // guardar fallaría y el aviso no se podría cerrar.
    coachQuestionEnabled:
      Object.prototype.hasOwnProperty.call(row, 'coach_answered_at') ||
      Boolean(row.coachQuestionEnabled),
    // "Soy entrenador/a": aparece en el buscador de entrenador de otros atletas.
    isCoach: Boolean(row.is_coach ?? row.isCoach ?? false),
    // Sin la columna (20280112120000) el switch no se muestra: guardar fallaría.
    coachAvailabilityEnabled:
      Object.prototype.hasOwnProperty.call(row, 'is_coach') ||
      Boolean(row.coachAvailabilityEnabled),
    status: row.status,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
    photoPath: row.photo_path,
    photoUrl: row.photo_url ?? null,
    // Afiliarse e inscribirse exigen correo confirmado (ver
    // `assertEmailVerified` en server/routes/athletes.js). Sin este campo la
    // cuenta no podía avisar por qué el checkout se bloqueaba ni ofrecer el
    // reenvío del enlace.
    emailVerifiedAt: row.email_verified_at ?? null,
    // Credencial de la persona: estable de por vida, a diferencia del
    // `qrToken` de cada afiliación (que cambia con cada renovación y no existe
    // para un inscripto a un evento que no exige afiliación).
    credentialToken: row.credential_token ?? null,
    documentsGrandfathered:
      row.documents_grandfathered === true || row.documentsGrandfathered === true,
    documents: (row.documents ?? []).map(toCamelAthleteDocument),
    ...(row.profile_notices !== undefined || row.profileNotices !== undefined
      ? {
          profileNotices: (row.profile_notices ?? row.profileNotices ?? []).map(
            toCamelProfileNotice,
          ),
        }
      : {}),
  }
}

function toCamelAthleteDocument(row) {
  if (!row) return row
  return {
    kind: row.kind,
    contentType: row.content_type ?? row.contentType ?? null,
    sizeBytes: row.size_bytes ?? row.sizeBytes ?? null,
    originalName: row.original_name ?? row.originalName ?? null,
    uploadedAt: row.uploaded_at ?? row.uploadedAt ?? null,
  }
}

function toCamelProfileNotice(row) {
  if (!row) return row
  return {
    id: row.id,
    athleteId: row.athlete_id ?? row.athleteId,
    kind: row.kind,
    missingFields: row.missing_fields ?? row.missingFields ?? [],
    message: row.message ?? '',
    createdBy: row.created_by ?? row.createdBy ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
    readAt: row.read_at ?? row.readAt ?? null,
    dismissedAt: row.dismissed_at ?? row.dismissedAt ?? null,
    resolvedAt: row.resolved_at ?? row.resolvedAt ?? null,
  }
}

/**
 * Procedencia de un estado que puso una persona y no un cobro
 * (`manual_override_*`, ver 20260910100000).
 *
 * Vive acá y no en cada mapper porque la pregunta que contesta es idéntica para
 * afiliaciones e inscripciones: "¿este estado lo decidió alguien, y por qué?".
 * Sin esto, una afiliación activa sobre una orden cancelada se lee como un bug
 * del sistema en vez de como la decisión operativa que fue.
 *
 * Devuelve `null` -- y no un objeto con todo en null -- cuando el estado salió
 * del cobro: así la UI pregunta `if (manualOverride)` en vez de tener que
 * chequear campo por campo.
 */
function toCamelManualOverride(row) {
  const at = row?.manual_override_at ?? row?.manualOverrideAt ?? null
  if (!at) return null
  return {
    status: row.manual_override_status ?? row.manualOverrideStatus ?? null,
    channel: row.manual_override_channel ?? row.manualOverrideChannel ?? null,
    reason: row.manual_override_reason ?? row.manualOverrideReason ?? null,
    by: row.manual_override_by ?? row.manualOverrideBy ?? null,
    at,
  }
}

function toCamelMembership(row) {
  if (!row) return row
  return {
    id: row.id,
    athleteId: row.athlete_id,
    year: row.year,
    status: row.status,
    startDate: row.start_date,
    expirationDate: row.expiration_date,
    memberCode: row.member_code,
    qrToken: row.qr_token,
    paymentOrderId: row.payment_order_id,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
    manualOverride: toCamelManualOverride(row),
  }
}

function toCamelPaymentOrder(row) {
  if (!row) return row
  return {
    id: row.id,
    athleteId: row.athlete_id,
    concept: row.concept,
    amount: row.amount,
    currency: row.currency,
    method: row.method,
    manualPaymentChannel: row.manual_payment_channel ?? row.manualPaymentChannel ?? null,
    status: row.status,
    reference: row.reference,
    rejectedBy: row.rejected_by ?? row.rejectedBy ?? null,
    rejectionReason: row.rejection_reason ?? row.rejectionReason ?? null,
    rejectedAt: row.rejected_at ?? row.rejectedAt ?? null,
    // Motivo de cierre sellado por la base (20260910100000): toda orden cerrada
    // dice por qué. Sin esto, una fila cancelada llega al panel sin nada que
    // distinguir un checkout abandonado de un cobro resuelto por transferencia.
    cancellationCode: row.cancellation_code ?? row.cancellationCode ?? null,
    cancellationReason: row.cancellation_reason ?? row.cancellationReason ?? null,
    cancelledAt: row.cancelled_at ?? row.cancelledAt ?? null,
    cancelledBy: row.cancelled_by ?? row.cancelledBy ?? null,
    paymentProofPath: row.payment_proof_path ?? row.paymentProofPath ?? null,
    paymentProofUploadedAt: row.payment_proof_uploaded_at ?? row.paymentProofUploadedAt ?? null,
    paymentProofAccessedAt: row.payment_proof_accessed_at ?? row.paymentProofAccessedAt ?? null,
    paymentProofPurgedAt: row.payment_proof_purged_at ?? row.paymentProofPurgedAt ?? null,
    financingAllowed: row.financing_allowed ?? row.financingAllowed ?? false,
    manualPaymentDeclaredAt: row.manual_payment_declared_at ?? row.manualPaymentDeclaredAt ?? null,
    financedEntitlementsAt: row.financed_entitlements_at ?? row.financedEntitlementsAt ?? null,
    financedEntitlementsRevokedAt:
      row.financed_entitlements_revoked_at ?? row.financedEntitlementsRevokedAt ?? null,
    // Vencimiento del plazo de financiamiento (20260922100000): se calcula al
    // declarar el pago, no al crear la orden — ver el comentario de la columna.
    financedPaymentDueAt: row.financed_payment_due_at ?? row.financedPaymentDueAt ?? null,
    discountCode: row.discount_code ?? row.discountCode ?? null,
    discountAmount: Number(row.discount_amount ?? row.discountAmount) || 0,
    notes: row.notes ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
  }
}

function toCamelRegistrationEntry({ registration, event, checkIn, schedule }) {
  return {
    id: registration.id,
    athleteId: registration.athlete_id,
    eventId: event?.id ?? registration.event_id ?? registration.eventId ?? null,
    event: event?.title ?? registration.event_title,
    eventSlug: event?.slug ?? registration.event_slug,
    // La fecha del evento ya viajaba en la proyección y se descartaba acá, así
    // que la credencial no tenía con qué decir cuándo se compite.
    eventStartsAt: event?.starts_at ?? registration.event_starts_at ?? null,
    eventEndsAt: event?.ends_at ?? registration.event_ends_at ?? null,
    category: registration.category,
    categories: [
      registration.category,
      ...(registration.additional_categories ?? registration.additionalCategories ?? []),
    ].filter(Boolean),
    division: registration.division,
    secondaryDivision: registration.secondary_division ?? registration.secondaryDivision ?? '',
    modalities: registration.modalities ?? ['full_power'],
    bodyweight: registration.bodyweight_kg,
    isFirstMeet:
      (registration.is_first_meet ?? registration.isFirstMeet) === true
        ? true
        : (registration.is_first_meet ?? registration.isFirstMeet) === false
          ? false
          : null,
    competitionBestTotalKg: numericKg(
      registration.competition_best_total_kg ?? registration.competitionBestTotalKg,
    ),
    trainingBestTotalKg: numericKg(
      registration.training_best_total_kg ?? registration.trainingBestTotalKg,
    ),
    declaredWeightClass:
      registration.declared_weight_class ?? registration.declaredWeightClass ?? '',
    officialWeightClass:
      registration.official_weight_class ?? registration.officialWeightClass ?? '',
    rosterFrozenAt:
      event?.roster_frozen_at ??
      registration.roster_frozen_at ??
      registration.rosterFrozenAt ??
      null,
    weighInBodyweight:
      registration.weigh_in_bodyweight_kg ?? registration.weighInBodyweight ?? null,
    weighInRecordedAt: registration.weigh_in_recorded_at ?? registration.weighInRecordedAt ?? null,
    weighInRecordedBy: registration.weigh_in_recorded_by ?? registration.weighInRecordedBy ?? '',
    declaredWeightClassSetAt:
      registration.declared_weight_class_set_at ?? registration.declaredWeightClassSetAt ?? null,
    declaredWeightClassSetBy:
      registration.declared_weight_class_set_by ?? registration.declaredWeightClassSetBy ?? '',
    officialWeightClassSetAt:
      registration.official_weight_class_set_at ?? registration.officialWeightClassSetAt ?? null,
    officialWeightClassSetBy:
      registration.official_weight_class_set_by ?? registration.officialWeightClassSetBy ?? '',
    publicVisible: registration.public_visible ?? registration.publicVisible ?? true,
    status: registration.status,
    paymentOrderId: registration.payment_order_id,
    createdAt: registration.created_at ?? registration.createdAt ?? null,
    updatedAt: registration.updated_at ?? registration.updatedAt ?? null,
    checkedInAt: checkIn?.scanned_at ?? null,
    // Día y tanda asignados. null mientras la organización no armó la grilla.
    schedule: toCamelSchedule(schedule ?? registration.schedule),
    // El torneo todavía no terminó. Lo calcula la proyección contra el reloj,
    // no contra `events.status`, que se edita a mano y queda viejo.
    upcoming: registration.upcoming ?? null,
    // Misma bandera que mira el check-in: si el meet la pide, la puerta
    // exige afiliación vigente aunque la inscripción ya esté confirmada.
    requiresMembership:
      registration.requires_membership ??
      event?.requires_membership ??
      event?.requiresMembership ??
      null,
    manualOverride: toCamelManualOverride(registration),
    notes: '',
  }
}

const CONCEPT_LABELS = {
  membership: 'Afiliación anual',
  registration: 'Inscripción',
  combo: 'Afiliación + inscripción',
}

/**
 * Une atletas/membresías/inscripciones/órdenes de pago devueltos por
 * get_athlete_snapshot / list_athlete_admin_data en la forma plana que ya
 * esperaban los componentes (incluye el array `payments`, que antes vivía
 * suelto en localStorage).
 */
export function mapAthleteData({ athletes, athlete, memberships, registrations, paymentOrders }) {
  const athleteRows = (athletes ?? (athlete ? [athlete] : [])).map(toCamelAthlete)
  const membershipRows = (memberships ?? []).map(toCamelMembership)
  const registrationRows = (registrations ?? []).map(toCamelRegistrationEntry)
  const orders = paymentOrders ?? []

  const registrationByOrderId = new Map(
    registrationRows
      .filter((item) => item.paymentOrderId)
      .map((item) => [item.paymentOrderId, item]),
  )
  const membershipByOrderId = new Map(
    membershipRows.filter((item) => item.paymentOrderId).map((item) => [item.paymentOrderId, item]),
  )

  const paymentRows = orders.map((order) => {
    const registration = registrationByOrderId.get(order.id) ?? null
    const membership = membershipByOrderId.get(order.id) ?? null
    const paymentProofPath = order.payment_proof_path ?? order.paymentProofPath ?? null
    // La descripción declarada sale del mismo módulo que arma el título que
    // viaja a Mercado Pago: lo que ve el atleta en la app y lo que le llega al
    // resumen de la tarjeta dicen lo mismo.
    const described = describePaymentConcept({
      concept: order.concept,
      membershipYear: membership?.year ?? null,
      fallbackYear: String(order.created_at ?? order.createdAt ?? '').slice(0, 4) || null,
      eventTitle: registration?.event ?? null,
      division: registration?.division ?? null,
      category: registration?.category ?? null,
    })
    const normalizedOrder = {
      status: order.status,
      method: order.method,
      manualPaymentChannel: order.manual_payment_channel ?? order.manualPaymentChannel ?? null,
      expiresAt: order.expires_at ?? order.expiresAt ?? null,
      updatedAt: order.updated_at ?? order.updatedAt ?? null,
      rejectionReason: order.rejection_reason ?? order.rejectionReason ?? null,
      // Motivo de cierre sellado por la base (20260910100000). Va al progreso
      // para que el estado que se muestra traiga siempre su explicación:
      // "Cancelado" sin motivo es la mitad de un hecho.
      cancellationCode: order.cancellation_code ?? order.cancellationCode ?? null,
      cancellationReason: order.cancellation_reason ?? order.cancellationReason ?? null,
      cancelledAt: order.cancelled_at ?? order.cancelledAt ?? null,
      cancelledBy: order.cancelled_by ?? order.cancelledBy ?? null,
      paymentProofUploadedAt:
        order.payment_proof_uploaded_at ?? order.paymentProofUploadedAt ?? null,
      paymentProofAccessedAt:
        order.payment_proof_accessed_at ?? order.paymentProofAccessedAt ?? null,
      paymentProofPurgedAt:
        order.payment_proof_purged_at ?? order.paymentProofPurgedAt ?? null,
      financingAllowed: order.financing_allowed ?? order.financingAllowed ?? false,
      manualPaymentDeclaredAt:
        order.manual_payment_declared_at ?? order.manualPaymentDeclaredAt ?? null,
      financedEntitlementsAt:
        order.financed_entitlements_at ?? order.financedEntitlementsAt ?? null,
      financedEntitlementsRevokedAt:
        order.financed_entitlements_revoked_at ?? order.financedEntitlementsRevokedAt ?? null,
      financedPaymentDueAt:
        order.financed_payment_due_at ?? order.financedPaymentDueAt ?? null,
    }

    return {
      id: order.id,
      athleteId: order.athlete_id,
      concept: described.title,
      conceptDetail: described.detail,
      // Valor crudo ('membership' | 'registration' | 'combo'), distinto de
      // `concept` (la etiqueta ya formateada arriba) -- lo necesita
      // paymentReconciliationService para saber qué entitlement debería
      // existir sin tener que parsear el label.
      conceptType: order.concept,
      // Slug del meet ligado a la orden (inscripción o combo). Pagos lo usa
      // para retomar el checkout del torneo correcto sin reparsear el título.
      eventSlug: registration?.eventSlug ?? null,
      amount: order.amount,
      currency: order.currency ?? 'ARS',
      method: order.method,
      manualPaymentChannel: normalizedOrder.manualPaymentChannel,
      status: order.status,
      reference: order.reference,
      rejectionReason: normalizedOrder.rejectionReason,
      cancellationCode: normalizedOrder.cancellationCode,
      cancellationReason: normalizedOrder.cancellationReason,
      cancelledAt: normalizedOrder.cancelledAt,
      cancelledBy: normalizedOrder.cancelledBy,
      expiresAt: normalizedOrder.expiresAt,
      updatedAt: normalizedOrder.updatedAt,
      paymentProofPath:
        typeof paymentProofPath === 'string' ? paymentProofPath.trim() || null : paymentProofPath,
      paymentProofUploadedAt: normalizedOrder.paymentProofUploadedAt,
      paymentProofAccessedAt: normalizedOrder.paymentProofAccessedAt,
      paymentProofPurgedAt: normalizedOrder.paymentProofPurgedAt,
      financingAllowed: normalizedOrder.financingAllowed,
      manualPaymentDeclaredAt: normalizedOrder.manualPaymentDeclaredAt,
      financedEntitlementsAt: normalizedOrder.financedEntitlementsAt,
      financedEntitlementsRevokedAt: normalizedOrder.financedEntitlementsRevokedAt,
      financedPaymentDueAt: normalizedOrder.financedPaymentDueAt,
      createdAt: order.created_at ?? order.createdAt ?? null,
      // Estado real derivado del agregado + el libro de intentos, no del último
      // intento aplicado. `outcome` es el derecho que este cobro pagaba: si el
      // cobro murió y el derecho igual quedó otorgado (activación manual desde
      // el panel), la fila lo dice en vez de contradecir a la sección de
      // Afiliación.
      progress: derivePaymentProgress({
        order: normalizedOrder,
        attempts: order.attempts ?? [],
        // `manualOverride` viaja con el resultado: cuando el cobro murió y el
        // derecho quedó otorgado igual, es lo único que convierte una
        // contradicción aparente ("Afiliación activa" / "Pago cancelado") en un
        // hecho explicable -- quién lo decidió, cuándo y por qué.
        outcome: membership
          ? {
              kind: 'membership',
              status: membership.status,
              manualOverride: membership.manualOverride ?? null,
            }
          : registration
            ? {
                kind: 'registration',
                status: registration.status,
                manualOverride: registration.manualOverride ?? null,
              }
            : null,
      }),
    }
  })

  const paymentStatusByOrderId = new Map(paymentRows.map((payment) => [payment.id, payment.status]))
  membershipRows.forEach((membership) => {
    membership.paymentStatus = membership.paymentOrderId
      ? (paymentStatusByOrderId.get(membership.paymentOrderId) ?? null)
      : null
  })
  registrationRows.forEach((registration) => {
    registration.paymentStatus = registration.paymentOrderId
      ? (paymentStatusByOrderId.get(registration.paymentOrderId) ?? null)
      : null
  })

  return {
    athletes: athleteRows,
    memberships: membershipRows,
    registrations: registrationRows,
    payments: paymentRows,
  }
}

const EMPTY_ATHLETE_SESSION = {
  user: null,
  athlete: null,
  memberships: [],
  registrations: [],
  payments: [],
}

const LIVE_SYNC_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Clave del tópico en vivo de la cuenta (`account-sync:<clave>`). Sólo llega en
 * el snapshot propio; cualquier otra forma se ignora y queda el sondeo.
 */
export function readLiveSyncKey(value) {
  return typeof value === 'string' && LIVE_SYNC_KEY_PATTERN.test(value) ? value.toLowerCase() : null
}

/** Snapshot público de UN atleta (perfil propio, sin sesión de Supabase Auth). */
export async function fetchAthleteSnapshot({ etag = null } = {}) {
  const { data: result, etag: nextEtag, notModified } = await apiGetMeta('/api/athletes/session', {
    etag,
  })
  if (notModified) {
    return { notModified: true, etag: nextEtag }
  }
  if (!result?.user) {
    return {
      athlete: null,
      memberships: [],
      registrations: [],
      payments: [],
      etag: nextEtag,
      notModified: false,
    }
  }
  const mapped = mapAthleteData(result)
  return {
    athlete: mapped.athletes[0] ?? null,
    memberships: mapped.memberships,
    registrations: mapped.registrations,
    payments: mapped.payments,
    liveSyncKey: readLiveSyncKey(result.athlete?.live_sync_key),
    etag: nextEtag,
    notModified: false,
  }
}

export async function fetchAthleteSession() {
  const result = await apiGet('/api/athletes/session')
  if (!result?.user) return { ...EMPTY_ATHLETE_SESSION }
  const mapped = mapAthleteData(result)
  return {
    user: result.user,
    athlete: mapped.athletes[0] ?? null,
    memberships: mapped.memberships,
    registrations: mapped.registrations,
    payments: mapped.payments,
  }
}

export function logoutAthleteSession() {
  return apiPost('/api/athletes/logout', {})
}

export function loginAthleteSession(credentials) {
  return apiPost('/api/athletes/login', credentials)
}

export async function fetchGyms() {
  const result = await apiGet('/api/athletes/gyms')
  return result.gyms ?? []
}


export function forgotAthletePassword(email) {
  return apiPost('/api/athletes/forgot-password', { email })
}

/**
 * «Entrar con un código por mail» (sólo cuentas de atleta). Pedirlo responde
 * siempre lo mismo, exista o no la cuenta; canjearlo abre la misma sesión que
 * `loginAthleteSession`.
 */
export function requestAthleteLoginCode(email) {
  return apiPost('/api/athletes/login-code', { email })
}

export function verifyAthleteLoginCode({ email, code, remember = false }) {
  return apiPost('/api/athletes/login-code/verify', { email, code, remember })
}

export function resetAthletePassword({ token, password }) {
  return apiPost('/api/athletes/reset-password', { token, password })
}

/** Confirma el correo desde el link que llega por email. No requiere sesión. */
export function verifyAthleteEmail(token) {
  return apiPost('/api/athletes/verify-email', { token })
}

/** Reenvía el enlace de confirmación al atleta con sesión iniciada. */
export function resendAthleteVerification() {
  return apiPost('/api/athletes/me/resend-verification', {})
}

/** Confirma el correo con el OTP del mail (fallback si el link no abre). */
export function verifyAthleteEmailCode(code) {
  return apiPost('/api/athletes/me/verify-email-code', { code })
}

/**
 * Snapshot operativo para el panel admin/seguridad.
 *
 * `q` busca el padrón en el servidor (nombre, documento o email): el snapshot
 * viene acotado por ventana, así que el filtro del navegador sólo encontraba
 * a quien ya hubiera entrado en ella. La respuesta trae además `totals` (filas
 * reales por segmento con los filtros aplicados) y `summary` (agregados del
 * dashboard contados sobre la tabla entera), para que ningún número del panel
 * se lea como total cuando es una ventana.
 */
export async function fetchAdminAthleteData({ photos = true, etag = null, q = null } = {}) {
  const params = new URLSearchParams()
  if (!photos) params.set('photos', '0')
  if (q) params.set('q', q)
  const path = `/api/athletes/admin${params.toString() ? `?${params.toString()}` : ''}`
  const { data: result, etag: nextEtag, notModified } = await apiGetMeta(path, { etag })
  if (notModified) {
    return { notModified: true, etag: nextEtag }
  }
  return {
    ...mapAthleteData(result),
    totals: result?.totals ?? null,
    summary: result?.summary ?? null,
    etag: nextEtag,
    notModified: false,
  }
}

export async function fetchAdminPhotoUrls(paths = []) {
  const unique = [...new Set(paths.filter(Boolean))]
  if (unique.length === 0) return {}
  const { urls } = await apiPost('/api/athletes/admin/photo-urls', { paths: unique })
  return urls ?? {}
}

/**
 * Descarga CSV/XLS del endpoint server-side (join athletes, sin ventana de 400).
 * `eventSlug` acota al meet seleccionado en el panel.
 * type=lifters + format=xls → planilla LiftingCast estilada.
 */
export async function downloadAdminExport({
  type = 'admin',
  format = 'csv',
  eventSlug = null,
  liftersOptions = null,
} = {}) {
  const params = new URLSearchParams()
  params.set('type', type)
  params.set('format', format)
  if (eventSlug) params.set('eventSlug', eventSlug)
  if (type === 'lifters' && liftersOptions && typeof liftersOptions === 'object') {
    for (const [key, value] of Object.entries(liftersOptions)) {
      if (value == null || value === '') continue
      params.set(key, String(value))
    }
  }
  const { blob, headers } = await apiRequest(`/api/athletes/admin/export?${params.toString()}`, {
    responseType: 'blob',
    timeoutMs: 120_000,
  })
  const disposition = headers?.get?.('Content-Disposition') ?? ''
  const match = disposition.match(/filename="([^"]+)"/i)
  const filename =
    match?.[1] ??
    (type === 'lifters'
      ? `lifters-export.${format}`
      : type === 'plu_usa'
        ? `plu-usa-export.${format}`
        : `plu-arg-admin-export.${format}`)
  return {
    blob,
    filename,
    truncated: headers?.get?.('X-PLU-Export-Truncated') === '1',
    incomplete: Number(headers?.get?.('X-PLU-Export-Incomplete') || 0) || 0,
    divisionMismatch: Number(headers?.get?.('X-PLU-Export-Division-Mismatch') || 0) || 0,
    rowCount: Number(headers?.get?.('X-PLU-Export-Row-Count') || 0) || null,
  }
}

/** Preview de completitud Lifters (sin descargar archivo). */
export async function fetchLiftersExportReadiness({ eventSlug = null } = {}) {
  const params = new URLSearchParams()
  params.set('type', 'lifters')
  params.set('format', 'json')
  if (eventSlug) params.set('eventSlug', eventSlug)
  return apiGet(`/api/athletes/admin/export?${params.toString()}`)
}

export async function registerAthlete(form) {
  const { athlete: row, emailVerification } = await apiPost('/api/athletes/register', {
    fullName: form.fullName,
    documentId: form.documentId,
    email: form.email,
    birthDate: form.birthDate,
    phone: form.phone,
    country: form.country,
    province: form.province,
    city: form.city,
    gym: form.gym,
    sex: form.sex,
    division: form.division,
    category: form.category,
    estimatedWeight: form.estimatedWeight,
    password: form.password,
  })
  return { athlete: toCamelAthlete(row), emailVerification }
}

/**
 * Consulta pública: ¿email/documento ya tienen cuenta?
 * Devuelve solo booleanos (`emailTaken`, `documentTaken`).
 */
export function checkAthleteAvailability({ email, documentId } = {}) {
  const body = {}
  if (email) body.email = email
  if (documentId) body.documentId = documentId
  return apiPost('/api/athletes/check-availability', body)
}

export async function saveMembershipFile(file) {
  const { athlete: row } = await apiPatch('/api/athletes/me/membership-file', file)
  return { athlete: toCamelAthlete(row) }
}

export async function updateAthleteProfile(_athleteId, updates) {
  const { athlete: row } = await apiRequest('/api/athletes/me', {
    method: 'PATCH',
    body: JSON.stringify(updates),
  })
  return { athlete: toCamelAthlete(row) }
}

/**
 * Guarda sólo "¿Quién es tu entrenador/a?" (el aviso de Mi cuenta).
 * `coach` = `{ athleteId, name, selfCoached }`. Devuelve los campos en camelCase
 * para mezclarlos en el atleta en memoria.
 */
export async function saveMyCoach(coach) {
  const { coach: row } = await apiPut('/api/athletes/me/coach', coach)
  return {
    coachAthleteId: row?.coach_athlete_id ?? null,
    coachName: row?.coach_name ?? '',
    coachSelfCoached: Boolean(row?.coach_self_coached),
    coachAnsweredAt: row?.coach_answered_at ?? null,
  }
}

export async function sendAthleteProfileNotice(athleteId, message) {
  const result = await apiPost(
    `/api/athletes/admin/${encodeURIComponent(athleteId)}/profile-notices`,
    message ? { message } : {},
  )
  return {
    notice: toCamelProfileNotice(result.notice),
    missing: result.missing ?? [],
  }
}

function mapBulkProfileNoticeResult(result) {
  return {
    sent: (result.sent ?? []).map((item) => ({
      athleteId: item.athleteId,
      notice: toCamelProfileNotice(item.notice),
    })),
    skipped: result.skipped ?? [],
    failed: result.failed ?? [],
  }
}

async function sendAthleteProfileNoticesBulkChunk(athleteIds, message) {
  const result = await apiPost('/api/athletes/admin/profile-notices/bulk', {
    athleteIds,
    ...(message ? { message } : {}),
  })
  return mapBulkProfileNoticeResult(result)
}

export async function sendAthleteProfileNoticesBulk(athleteIds, message, { onProgress } = {}) {
  const chunks = chunkProfileNoticeAthleteIds(athleteIds)
  const sent = []
  const skipped = []
  const failed = []
  let processed = 0
  const total = chunks.reduce((count, chunk) => count + chunk.length, 0)

  for (const chunk of chunks) {
    onProgress?.({
      from: processed + 1,
      to: processed + chunk.length,
      total,
    })
    try {
      const result = await sendAthleteProfileNoticesBulkChunk(chunk, message)
      sent.push(...result.sent)
      skipped.push(...result.skipped)
      failed.push(...result.failed)
      processed += chunk.length
    } catch (error) {
      error.partial = { sent, skipped, failed, remaining: total - processed }
      throw error
    }
  }

  return { sent, skipped, failed }
}

export async function markAthleteProfileNoticeRead(noticeId) {
  const { notice } = await apiPost(
    `/api/athletes/me/profile-notices/${encodeURIComponent(noticeId)}/read`,
    {},
  )
  return { notice: toCamelProfileNotice(notice) }
}

export async function dismissAthleteProfileNotice(noticeId) {
  const { notice } = await apiPost(
    `/api/athletes/me/profile-notices/${encodeURIComponent(noticeId)}/dismiss`,
    {},
  )
  return { notice: toCamelProfileNotice(notice) }
}

function toCamelMembershipPlan(row) {
  if (!row) return row
  return {
    id: row.id,
    code: row.code,
    familyCode: row.familyCode ?? row.family_code,
    version: row.version,
    name: row.name,
    description: row.description,
    price: row.price,
    currency: row.currency,
    billingFrequency: row.billing_frequency,
    collectionMode: row.collection_mode,
    intervalCount: row.interval_count,
    graceDays: row.grace_days,
    effectiveFrom: row.effectiveFrom ?? row.effective_from,
  }
}

export async function createMembershipOrder(
  _athleteId,
  paymentMethod,
  planCode = 'plu-annual',
  idempotencyKey = crypto.randomUUID(),
  discountCode,
  accessCode,
) {
  const result = await apiPost('/api/athletes/me/membership-orders', {
    paymentMethod,
    planCode,
    idempotencyKey,
    discountCode: discountCode || undefined,
    accessCode: accessCode || undefined,
  })
  return {
    order: toCamelPaymentOrder(result.order),
    membership: toCamelMembership(result.membership),
    plan: toCamelMembershipPlan(result.plan),
  }
}

export async function createCompetitionRegistration({
  eventSlug,
  division,
  secondaryDivision,
  modalities,
  category,
  categories,
  bodyweightKg,
  declaredWeightClass,
  firstMeet = false,
  competitionBestTotalKg,
  trainingBestTotalKg,
  paymentMethod,
  idempotencyKey = crypto.randomUUID(),
  discountCode,
  accessCode,
  coach,
}) {
  const result = await apiPost('/api/athletes/me/registrations', {
    eventSlug,
    division,
    secondaryDivision: secondaryDivision || undefined,
    modalities: modalities?.length ? modalities : undefined,
    category,
    categories: categories?.length ? categories : undefined,
    bodyweightKg,
    declaredWeightClass,
    firstMeet: firstMeet === true,
    competitionBestTotalKg: competitionBestTotalKg ?? null,
    trainingBestTotalKg: trainingBestTotalKg ?? null,
    paymentMethod,
    idempotencyKey,
    discountCode: discountCode || undefined,
    accessCode: accessCode || undefined,
    // Toda inscripción a torneo lo pide: se guarda en el perfil.
    coach: coach || undefined,
  })
  return {
    order: toCamelPaymentOrder(result.order),
    registration: toCamelRegistrationEntry({
      registration: result.registration,
      event: { slug: eventSlug },
    }),
  }
}

/**
 * Sin `code` el servidor responde con la promoción pública que se va a aplicar
 * sola al crear la orden (`source: 'public_promo'`). Es la única forma de que
 * el checkout muestre el precio real antes de confirmar: el auto-aplicado pasa
 * dentro de la transacción de compra, no acá.
 */
/**
 * Chequeo previo del código de un combo restringido. Devuelve true o lanza el
 * 403 del servidor: no habilita nada por sí solo, el alta de la orden vuelve a
 * exigir el mismo código.
 */
export async function verifyComboAccessCode({ eventSlug, code }) {
  const result = await apiPost('/api/athletes/me/combo-access/verify', { eventSlug, code })
  return result?.valid === true
}

export async function previewDiscountCode({
  code = '',
  appliesTo,
  planCode,
  eventSlug,
  paymentMethod,
  secondaryDivision,
  categories,
  modalities,
} = {}) {
  const result = await apiPost('/api/athletes/me/discount-preview', {
    code,
    appliesTo,
    planCode: planCode || undefined,
    eventSlug: eventSlug || undefined,
    // La segunda división suma el 50% a la base sobre la que se cotiza el cupón.
    secondaryDivision: secondaryDivision || undefined,
    categories: categories?.length ? categories : undefined,
    // Cada modalidad extra suma el 50%: sin ellas el cupón cotiza otro número.
    modalities: modalities?.length ? modalities : undefined,
    // Sin el canal, el servidor calcula el ahorro sobre el precio de catálogo
    // y muestra un número distinto al que se cobra durante la ventana Pitbull.
    paymentMethod: paymentMethod || undefined,
  })
  const preview = result.preview ?? {}
  const disabledOffer = ['offer', 'access'].includes(preview.kind)
  return {
    // Un backend durante un despliegue escalonado puede seguir resolviendo una
    // modalidad histórica. Se la trata como no disponible antes de que cualquier
    // checkout llegue a construir una tarjeta, precio o redirección.
    valid: preview.valid === true && !disabledOffer,
    reason: disabledOffer ? 'offer_unavailable' : (preview.reason ?? null),
    code: preview.code ?? null,
    // 'code' lo tipeó el atleta; 'public_promo' se aplica sola.
    source: preview.source === 'public_promo' ? 'public_promo' : 'code',
    description: preview.description ?? '',
    // 'percent' descuenta un porcentaje; 'fixed_price' fija el importe final;
    // 'access' no descuenta nada, sólo desbloquea el combo; 'offer' desbloquea
    // y además fija el importe — es la oferta exclusiva de un código secreto.
    // Un rechazo de una RPC anterior puede no incluir modalidad. No se lo
    // inventa como porcentaje: las pantallas deben consultar el alcance combo
    // o el endpoint de canje antes de concluir que no aplica.
    kind: disabledOffer ? null : (preview.kind ?? null),
    // Alcance del código: viaja también con `reason: 'not_applicable'` y con
    // `reason: 'other_event'`, para poder decir de qué inscripción es en vez de
    // un "no aplica" seco.
    appliesTo: preview.appliesTo ?? null,
    eventSlug: preview.eventSlug ?? null,
    eventTitle: preview.eventTitle ?? null,
    percentOff: preview.percentOff ?? null,
    // Ya viene resuelto para el canal que se mandó en `paymentMethod`: una
    // promo puede tener un importe pactado para Mercado Pago y otro para
    // transferencia o efectivo, y el servidor elige antes de responder.
    fixedPrice: preview.fixedPrice ?? null,
    // Ventana de la promo. `startsAt` también viaja con `reason: 'not_started'`,
    // para poder decir desde cuándo sirve un código que todavía no abrió.
    startsAt: preview.startsAt ?? null,
    expiresAt: preview.expiresAt ?? null,
    discountAmount: preview.discountAmount ?? null,
    finalAmount: preview.finalAmount ?? null,
    // Canales manuales que este código destraba además de la pasarela. Un
    // código anterior a la lista sólo trae el booleano.
    manualChannels: Array.isArray(preview.manualChannels)
      ? preview.manualChannels
      : preview.enablesManualPayment
        ? ['bank_transfer', 'cash_pitbull']
        : [],
    // La otra mitad de la matriz: `false` cierra Mercado Pago para este código
    // (20260908100000). Ausente = abierta, que es lo que valía para todos los
    // códigos anteriores y también lo que responde una API sin la migración.
    mercadoPagoEnabled: preview.mercadoPagoEnabled !== false,
    // El código deja delegar el pago: avisar la transferencia o el efectivo
    // habilita en el momento y deja la deuda abierta (20260912100000). Ausente
    // = no financia, que es lo que valía antes de la migración.
    financed: preview.financed === true,
    // Días para que Finanzas acredite antes de que el plazo venza y se dé de
    // baja lo habilitado (20260922100000). Sin valor propio, 7.
    financingTermDays: Number(preview.financingTermDays) || 7,
  }
}

/**
 * Canje de un código secreto de oferta exclusiva.
 *
 * A diferencia del preview, no necesita saber contra qué se está comprando: la
 * oferta trae su propia inscripción y su propio precio. Es lo que permite
 * canjear el código desde Afiliación, donde el atleta todavía no eligió evento.
 *
 * Devuelve `{ unlocked: false, reason }` cuando el código no sirve: no es un
 * error de red, es una respuesta que la pantalla tiene que explicar.
 */
export async function unlockOfferCode({ code }) {
  const result = await apiPost('/api/athletes/me/offer-unlocks', { code })
  return {
    unlocked: result?.unlocked === true,
    alreadyUnlocked: result?.alreadyUnlocked === true,
    reason: result?.reason ?? null,
    startsAt: result?.startsAt ?? null,
    offer: result?.offer ?? null,
  }
}

/** Resolvedor universal: el servidor decide beneficio, alcance y destino. */
export async function redeemPromotionCodeRequest({ code, context = {} }) {
  const result = await apiPost('/api/athletes/me/codes/redeem', { code, context })
  return {
    status: result?.status === 'accepted' ? 'accepted' : 'rejected',
    accepted: result?.status === 'accepted',
    reason: result?.reason ?? null,
    action: result?.action ?? null,
    code: result?.code ?? code,
    kind: result?.kind ?? null,
    appliesTo: result?.appliesTo ?? null,
    destination: result?.destination ?? null,
    campaign: result?.campaign ?? null,
    benefit: result?.benefit ?? null,
    offer: result?.offer ?? null,
    startsAt: result?.startsAt ?? null,
  }
}

/**
 * Códigos-paquete que este atleta ya canjeó. Sostiene la ficha de Mi cuenta.
 *
 * El filtro no es cosmético. Las modalidades `offer` y `access` —las ofertas
 * exclusivas de 20260902100000— están retiradas del producto (20260915100000) y
 * ninguna pantalla sabe dibujarlas: un servidor que todavía devolviera una fila
 * histórica no puede terminar renderizada por accidente. Lo único que llega a la
 * ficha es la modalidad viva, el precio promocional con alcance de combo, que ES
 * el paquete desde 20260918100000.
 *
 * Se filtra acá y no en la RPC porque la RPC también alimenta la auditoría del
 * panel, donde las filas históricas sí tienen que seguir siendo legibles.
 */
export function isBundleOffer(offer) {
  return offer?.kind === 'fixed_price' && offer?.appliesTo === 'combo'
}

export async function fetchOfferUnlocks() {
  const result = await apiGet('/api/athletes/me/offer-unlocks')
  return (result?.offers ?? []).filter(isBundleOffer)
}

/**
 * Pago diferido: quedar habilitado sin declarar un pago que todavía no se hizo.
 *
 * No es lo mismo que `confirmAthleteManualPayment`, y la diferencia importa del
 * lado de Finanzas: acá no se marca ninguna declaración, así que la orden no
 * entra a la cola de validación. Lo que sí arranca es el reloj del plazo.
 */
export async function deferAthleteFinancedPayment(orderId) {
  const result = await apiPost(
    `/api/athletes/me/payment-orders/${orderId}/financing-deferral`,
    {},
  )
  return {
    order: toCamelPaymentOrder(result.order),
    membership: result.membership ? toCamelMembership(result.membership) : null,
    registration: result.registration
      ? toCamelRegistrationEntry({ registration: result.registration })
      : null,
    entitlementsGranted: result.entitlementsGranted === true,
    duplicate: result.duplicate === true,
  }
}

export async function createCompetitionRegistrationCombo({
  eventSlug,
  division,
  secondaryDivision,
  modalities,
  category,
  categories,
  bodyweightKg,
  declaredWeightClass,
  firstMeet = false,
  competitionBestTotalKg,
  trainingBestTotalKg,
  paymentMethod,
  idempotencyKey = crypto.randomUUID(),
  membershipAccessCode,
  registrationAccessCode,
  comboAccessCode,
  discountCode,
  coach,
}) {
  const result = await apiPost('/api/athletes/me/registration-combos', {
    eventSlug,
    division,
    secondaryDivision: secondaryDivision || undefined,
    modalities: modalities?.length ? modalities : undefined,
    category,
    categories: categories?.length ? categories : undefined,
    bodyweightKg,
    declaredWeightClass,
    firstMeet: firstMeet === true,
    competitionBestTotalKg: competitionBestTotalKg ?? null,
    trainingBestTotalKg: trainingBestTotalKg ?? null,
    paymentMethod,
    idempotencyKey,
    discountCode: discountCode || undefined,
    membershipAccessCode: membershipAccessCode || undefined,
    registrationAccessCode: registrationAccessCode || undefined,
    comboAccessCode: comboAccessCode || undefined,
    coach: coach || undefined,
  })
  return {
    order: toCamelPaymentOrder(result.order),
    membership: toCamelMembership(result.membership),
    registration: toCamelRegistrationEntry({
      registration: result.registration,
      event: { slug: eventSlug },
    }),
    plan: toCamelMembershipPlan(result.plan),
    comboOffer: result.comboOffer
      ? {
          id: result.comboOffer.id,
          membershipPlanId:
            result.comboOffer.membership_plan_id ?? result.comboOffer.membershipPlanId ?? null,
          price: result.comboOffer.price,
          manualPrice: result.comboOffer.manual_price ?? result.comboOffer.manualPrice ?? null,
          currency: result.comboOffer.currency,
          audience: result.comboOffer.audience,
          financed: result.comboOffer.financed === true,
          startsAt: result.comboOffer.starts_at ?? result.comboOffer.startsAt ?? null,
          endsAt: result.comboOffer.ends_at ?? result.comboOffer.endsAt ?? null,
        }
      : null,
  }
}

export async function approveAthletePaymentOrder(orderId, { overrideReason, checklist } = {}) {
  const result = await apiPost(`/api/athletes/admin/payment-orders/${orderId}/approve`, {
    ...(overrideReason ? { overrideReason } : {}),
    ...(checklist ? { checklist } : {}),
  })
  return {
    order: toCamelPaymentOrder(result.order),
    membership: toCamelMembership(result.membership),
    registration: result.registration
      ? toCamelRegistrationEntry({ registration: result.registration })
      : null,
  }
}

export async function rejectAthletePaymentOrder(orderId, reason) {
  const result = await apiPost(`/api/athletes/admin/payment-orders/${orderId}/reject`, { reason })
  return { order: toCamelPaymentOrder(result.order) }
}

/**
 * Revisión de transferencias (20271212100000). Las tres devuelven la orden
 * cerrada y cuánto de lo que habilitaba se dio de baja.
 */
function toReviewActionResult(result) {
  return {
    order: toCamelPaymentOrder(result?.order),
    duplicate: result?.duplicate === true,
    registrationsCancelled: Number(result?.registrationsCancelled) || 0,
    membershipsCancelled: Number(result?.membershipsCancelled) || 0,
    athleteDowngraded: result?.athleteDowngraded === true,
  }
}

/** Cierra una orden abierta (sin reintento sobre esa orden). */
export async function cancelAthletePaymentOrderAsStaff(orderId, reason) {
  return toReviewActionResult(
    await apiPost(`/api/athletes/admin/payment-orders/${orderId}/cancel`, { reason }),
  )
}

/** Marca el comprobante de una orden en revisión como falso y la cierra. */
export async function flagAthletePaymentProof(orderId, reason) {
  return toReviewActionResult(
    await apiPost(`/api/athletes/admin/payment-orders/${orderId}/flag-proof`, { reason }),
  )
}

/** Anula una aprobación manual; revierte la afiliación/inscripción que habilitó. */
export async function revokeAthletePaymentApproval(orderId, { reason, flagProof = false }) {
  return toReviewActionResult(
    await apiPost(`/api/athletes/admin/payment-orders/${orderId}/revoke-approval`, {
      reason,
      ...(flagProof ? { flagProof: true } : {}),
    }),
  )
}

/**
 * Lo que hace falta al lado del comprobante para decidir: lo esperado, la
 * cuenta que cobra, los archivos repetidos y el historial de la persona.
 */
export async function getAthletePaymentReviewContext(orderId) {
  const context = await apiGet(`/api/athletes/admin/payment-orders/${orderId}/review`)
  return {
    order: context?.order ?? null,
    athlete: context?.athlete ?? null,
    event: context?.event ?? null,
    proof: context?.proof ?? null,
    duplicates: Array.isArray(context?.duplicates) ? context.duplicates : [],
    history: {
      counts: context?.history?.counts ?? {},
      recent: Array.isArray(context?.history?.recent) ? context.history.recent : [],
    },
    account: context?.account ?? null,
  }
}

/**
 * Acredita a mano una orden que el proveedor dio por perdida. Devuelve la misma
 * forma que `approveAthletePaymentOrder` para que la bandeja no tenga que
 * distinguir de qué acción viene el resultado.
 */
export async function forceSettleAthletePaymentOrder(orderId, { reason, reference } = {}) {
  const result = await apiPost(`/api/athletes/admin/payment-orders/${orderId}/force-settle`, {
    reason,
    ...(reference ? { reference } : {}),
  })
  return {
    order: toCamelPaymentOrder(result.order),
    membership: toCamelMembership(result.membership),
    registration: result.registration
      ? toCamelRegistrationEntry({ registration: result.registration })
      : null,
    duplicate: Boolean(result.duplicate),
  }
}

export async function setEventRegistrationStatus(registrationId, status, reason) {
  const result = await apiPost(`/api/athletes/admin/registrations/${registrationId}/status`, {
    status,
    reason,
  })
  return {
    registration: result.registration
      ? toCamelRegistrationEntry({ registration: result.registration })
      : null,
    duplicate: Boolean(result.duplicate),
  }
}

/**
 * Aviso manual por mail a inscripciones canceladas (motivo de la baja o
 * recordatorio de que el lugar sigue libre). Nunca automático: lo dispara el
 * operador a propósito desde el panel. Devuelve el resultado real por
 * destinatario, no un ok genérico.
 */
export async function notifyEventRegistrations(registrationIds, { type, message } = {}) {
  return apiPost('/api/athletes/admin/registrations/notify', {
    registrationIds,
    type,
    ...(message ? { message } : {}),
  })
}

/**
 * Corrige el estado de varias inscripciones a la vez con el mismo motivo --
 * pensado para vaciar de un lote las que quedaron sin completar el pago.
 * Devuelve el resultado real por fila, no un ok genérico.
 */
export async function bulkSetEventRegistrationStatus(registrationIds, status, reason) {
  return apiPost('/api/athletes/admin/registrations/bulk-status', {
    registrationIds,
    status,
    reason,
  })
}

/**
 * Arma el mismo HTML que saldría en un envío real, sin mandar nada. Devuelve
 * `{ available: false, reason }` cuando el tipo usa un template de Brevo (ese
 * HTML vive en su dashboard, no acá) en vez de un fallback engañoso.
 */
export async function previewRegistrationNotification(registrationId, { type, message } = {}) {
  return apiPost('/api/athletes/admin/registrations/notify/preview', {
    registrationId,
    type,
    ...(message ? { message } : {}),
  })
}

/**
 * Observaciones sobre una inscripción o una afiliación.
 *
 * El hilo es independiente del estado: `addObservation` no mueve nada de
 * dominio, sólo deja escrito. El motivo de un cambio de estado entra al mismo
 * hilo desde la base (lo asienta `staff_set_registration_status`), así que las
 * dos formas de anotar se leen juntas y en orden sin que la UI las una a mano.
 */
function toCamelObservation(row) {
  if (!row) return null
  return {
    id: row.id,
    entityType: row.entity_type ?? row.entityType,
    entityId: row.entity_id ?? row.entityId,
    body: row.body,
    // `null` = observación suelta. Con valor = la escribió alguien al mover el
    // estado, y es el estado que puso.
    statusChange: row.status_change ?? row.statusChange ?? null,
    author: row.author,
    createdAt: row.created_at ?? row.createdAt,
  }
}

export async function addObservation(entityType, entityId, body) {
  const result = await apiPost('/api/athletes/admin/observations', {
    entityType,
    entityId,
    body,
  })
  return { observation: toCamelObservation(result.observation) }
}

export async function listObservations(entityType, entityIds = []) {
  const ids = [...new Set((entityIds ?? []).filter(Boolean))]
  if (!ids.length) return []
  const result = await apiPost('/api/athletes/admin/observations/list', {
    entityType,
    entityIds: ids,
  })
  return (result.observations ?? []).map(toCamelObservation)
}

export async function deleteObservation(observationId) {
  return apiDelete(`/api/athletes/admin/observations/${observationId}`)
}

function toCredentialResult(result, eventSlug) {
  return {
    // La proyección solo trae documento y fecha de nacimiento cuando el
    // código era un token no adivinable: por member_code, que es correlativo,
    // devolverlos permitiría cosechar el padrón iterando números de socio.
    athlete: toCamelAthlete(result.athlete),
    // Puede venir null: un inscripto a un evento que no exige afiliación
    // también tiene credencial, y su veredicto lo da la inscripción.
    membership: result.membership ? toCamelMembership(result.membership) : null,
    registration: result.registration
      ? toCamelRegistrationEntry({
          registration: result.registration,
          event: {
            slug: eventSlug ?? result.registration.event_slug,
            title: result.registration.event_title,
            starts_at: result.registration.event_starts_at,
            ends_at: result.registration.event_ends_at,
          },
          // La proyección ahora incluye el ingreso ya registrado: sin esto una
          // credencial usada volvía a mostrarse como válida y el rechazo
          // aparecía recién al apretar "marcar ingreso".
          checkIn: result.registration.check_in ?? null,
        })
      : null,
    // Entrada en calor: sólo la trae la credencial de staff (dice a quién entrena).
    warmup: normalizeWarmupAccess(result.registration?.warmup),
    // Quién entrena al competidor: también sólo por la vía de staff.
    coaches: normalizeCredentialCoaches(result.registration?.coaches),
    // Fechas en que la credencial abre la puerta (días del torneo): vía staff.
    doorWindow: normalizeDoorWindow(result.registration?.door_window),
    // Inscripciones vigentes del atleta. Se usan cuando el QR se escanea sin
    // `?evento=`: antes ese caso no devolvía ninguna y la puerta se quedaba
    // sin acción posible.
    registrations: (result.registrations ?? []).map((row) =>
      toCamelRegistrationEntry({
        registration: row,
        event: {
          slug: row.event_slug,
          title: row.event_title,
          starts_at: row.event_starts_at,
          ends_at: row.event_ends_at,
        },
        checkIn: row.check_in ?? null,
      }),
    ),
  }
}

/**
 * Verificación pública de credencial: a donde apunta el QR impreso, sin
 * sesión. La proyección no trae documento ni `qr_token` — el `member_code` es
 * correlativo, así que devolver cualquiera de los dos permitía cosecharlos
 * iterando códigos desde la home.
 *
 * Tampoco trae DNI, nacimiento ni foto: el token viaja en el QR, y el QR
 * termina en capturas e historias. Quien coteja identidad es la puerta, por
 * `getStaffMembershipCredential`. Sólo acepta el token (el número de socio es
 * correlativo).
 */
export async function getMembershipByCodeOrToken(code, eventSlug) {
  const result = await callRpc('get_membership_by_code_or_token', {
    p_code: code,
    p_event_slug: eventSlug ?? null,
  })
  return toCredentialResult(result, eventSlug)
}

/**
 * El código XXX-XXX de mi credencial, para dictarlo en la puerta si el QR no
 * se lee. Alias del QR: rota con él. Null si la base todavía no lo tiene.
 */
export async function fetchMyDoorCode() {
  const { gateCode } = await apiGet('/api/athletes/me/door-code')
  return gateCode ?? null
}

/**
 * El atleta regenera su QR. El anterior (y el QR legado de sus afiliaciones)
 * deja de abrir la credencial y la puerta. Avisa a esta pestaña y a las demás
 * para que la card y Mi QR relean el snapshot en el acto: el QR viejo ya no
 * sirve y no puede quedar en pantalla hasta el próximo sondeo.
 */
export async function rotateMyCredential() {
  const { credentialToken } = await apiPost('/api/athletes/me/credential/rotate', {})
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('plu:credential-rotated'))
  }
  publishAthleteSnapshotInvalidation()
  return credentialToken ?? null
}

/**
 * Misma credencial, con documento, para el operador en la puerta. Va por la
 * API con sesión de staff (`admin.checkin.execute` + alcance de evento) en vez
 * de por la RPC pública.
 */
export async function getStaffMembershipCredential(code, eventSlug, { timeoutMs } = {}) {
  const query = eventSlug ? `?eventSlug=${encodeURIComponent(eventSlug)}` : ''
  const path = `/api/tickets/credentials/${encodeURIComponent(code)}${query}`
  const result = timeoutMs ? await apiRequest(path, { timeoutMs }) : await apiGet(path)
  return toCredentialResult(result, eventSlug)
}

/**
 * Órdenes de afiliación/inscripción para la bandeja de Finanzas.
 *
 * Devuelve `{ orders, counts }`: los contadores de los chips los calcula la
 * base sobre la tabla entera. Antes salían de contar las filas traídas, así que
 * pasada la orden 200 el panel mostraba números que no eran los reales.
 * `counts` es `null` si no se pidieron.
 */
export async function listAthletePaymentOrders(filters = {}) {
  const params = new URLSearchParams()
  if (filters.status) params.set('status', filters.status)
  if (Array.isArray(filters.statuses) && filters.statuses.length > 0) {
    params.set('statuses', filters.statuses.join(','))
  }
  if (filters.method) params.set('method', filters.method)
  if (filters.concept) params.set('concept', filters.concept)
  // Canal manual (efectivo vs transferencia): quiénes validan cada canal son
  // circuitos operativos distintos, y la base los separa sin traer filas de
  // más.
  if (filters.channel) params.set('channel', filters.channel)
  // Orden de la cola: `aging` prioriza lo declarado más viejo;
  // `financing_due` ordena la deuda financiada por vencimiento.
  if (filters.sort) params.set('sort', filters.sort)
  if (filters.financed) params.set('financed', 'true')
  if (filters.limit) params.set('limit', String(filters.limit))
  if (filters.withCounts) params.set('withCounts', 'true')
  // Recuento: días en hora argentina sobre la creación de la orden y evento
  // de la inscripción. `withTotals` suma el filtro entero en la base; `all`
  // lo trae completo (paginado del lado del servidor) para exportar.
  if (filters.from) params.set('from', filters.from)
  if (filters.to) params.set('to', filters.to)
  if (filters.eventId) params.set('eventId', filters.eventId)
  if (filters.athleteId) params.set('athleteId', filters.athleteId)
  if (filters.withTotals) params.set('withTotals', 'true')
  if (filters.all) params.set('all', 'true')
  const query = params.toString()
  const { orders, counts, totals } = await apiGet(
    `/api/athletes/admin/payment-orders${query ? `?${query}` : ''}`,
  )

  return {
    orders: (orders ?? []).map((row) => ({
      ...toCamelPaymentOrder(row),
      concept: row.concept,
      conceptLabel: CONCEPT_LABELS[row.concept] ?? row.concept,
      athlete: row.athlete
        ? {
            id: row.athlete.id,
            fullName: row.athlete.full_name,
            documentId: row.athlete.document_id,
            email: row.athlete.email,
          }
        : null,
    })),
    counts: counts ?? null,
    totals: totals ?? null,
  }
}

export async function getAthletePaymentProofUrl(orderId) {
  const { url } = await apiGet(`/api/athletes/admin/payment-orders/${orderId}/proof-url`)
  return url
}

/**
 * Comprobantes de varias órdenes en una sola llamada, para que el diálogo de
 * validación no espere a firmar la URL recién cuando se abre. Devuelve un mapa
 * `{ [orderId]: url }` y omite las órdenes sin comprobante.
 */
export async function getAthletePaymentProofUrls(orderIds = []) {
  const ids = [...new Set(orderIds.filter(Boolean))]
  if (ids.length === 0) return {}
  const { urls } = await apiPost('/api/athletes/admin/payment-orders/proof-urls', {
    orderIds: ids,
  })
  return urls ?? {}
}

export async function registerAthletePaymentProof(orderId, proofPath, notes) {
  const { order } = await apiPost(`/api/athletes/me/payment-orders/${orderId}/proof`, {
    proofPath,
    notes,
  })
  return { order: toCamelPaymentOrder(order) }
}

export async function confirmAthleteManualPayment(orderId) {
  const result = await apiPost(`/api/athletes/me/payment-orders/${orderId}/manual-confirmation`, {})
  return {
    order: toCamelPaymentOrder(result.order),
    membership: result.membership ? toCamelMembership(result.membership) : null,
    registration: result.registration
      ? toCamelRegistrationEntry({ registration: result.registration })
      : null,
    financed: result.financed === true,
    entitlementsGranted: result.entitlementsGranted === true,
    duplicate: result.duplicate === true,
  }
}

/**
 * Cierra una orden abierta del atleta y le devuelve el cupón, para que pueda
 * abrir otra por el medio que quiera.
 *
 * Los rechazos llegan como ApiError 409 con el motivo escrito por la RPC
 * (PLU31..PLU34): la pantalla los muestra tal cual en vez de traducirlos, así
 * "ya subiste un comprobante" no se confunde con "ya está pagada".
 */
export async function cancelAthletePaymentOrder(orderId) {
  const result = await apiPost(`/api/athletes/me/payment-orders/${orderId}/cancel`, {})
  return {
    cancelled: result?.cancelled === true,
    alreadyCancelled: result?.alreadyCancelled === true,
    releasedCode: result?.releasedCode ?? null,
    registrationsCancelled: Number(result?.registrationsCancelled ?? 0),
    order: result?.order ? toCamelPaymentOrder(result.order) : null,
  }
}

/** Credencial emitida de un socio, para verla y reemitirla desde el panel. */
export async function getMembershipCredential(membershipId) {
  const { membership } = await apiGet(`/api/athletes/admin/memberships/${membershipId}/credential`)
  return {
    membership: toCamelMembership(membership),
    athlete: membership.athlete
      ? {
          id: membership.athlete.id,
          fullName: membership.athlete.full_name,
          documentId: membership.athlete.document_id,
          email: membership.athlete.email,
          credentialToken: membership.athlete.credential_token ?? null,
        }
      : null,
  }
}

export async function rotateMembershipQrToken(membershipId) {
  const { membership } = await apiPost(
    `/api/athletes/admin/memberships/${membershipId}/rotate-qr`,
    {},
  )
  return { membership: toCamelMembership(membership) }
}

/**
 * Activa o da de baja una afiliación a mano. Queda auditada con el actor, el
 * motivo y -- al activar -- el canal por el que se resolvió.
 *
 * `reason` es obligatorio y `channel` lo es al activar: los valida el backend y
 * la RPC. Es lo que evita el estado que originó esto -- una afiliación activa
 * sobre un cobro cancelado, sin nada que explique la diferencia.
 */
export async function setMembershipStatus(membershipId, status, { reason, channel } = {}) {
  const { membership } = await apiPost(`/api/athletes/admin/memberships/${membershipId}/status`, {
    status,
    reason,
    channel: channel ?? null,
  })
  return { membership: toCamelMembership(membership) }
}

/**
 * Buscador de atletas para las altas manuales: hasta 8, por nombre, documento
 * o email, sobre el padrón entero (no la foto acotada del panel).
 */
export async function lookupAdminAthletes(query, { signal } = {}) {
  const term = String(query ?? '').trim()
  if (term.length < 2) return []
  const result = await apiGet(
    `/api/athletes/admin/lookup?q=${encodeURIComponent(term.slice(0, 80))}`,
    { signal },
  )
  return (result?.athletes ?? []).map((row) => ({
    id: row.id,
    fullName: row.full_name ?? '',
    documentId: row.document_id ?? '',
    email: row.email ?? '',
    gym: row.gym ?? '',
    sex: row.sex ?? '',
    birthDate: row.birth_date ?? null,
    status: row.status ?? '',
  }))
}

/**
 * Altas manuales del panel (cobro en mano). `collected`: ya se cobró y se
 * acredita en el acto; si no, la orden queda en la cola de validación. El
 * motivo es obligatorio: queda en el hilo de observaciones y en la bitácora.
 */
export async function createManualMembership({
  athleteId,
  planCode,
  channel,
  collected,
  reason,
  idempotencyKey,
}) {
  const result = await apiPost('/api/athletes/admin/manual-memberships', {
    athleteId,
    planCode,
    channel,
    collected,
    reason,
    idempotencyKey,
  })
  return {
    approved: Boolean(result.approved),
    order: toCamelPaymentOrder(result.order),
    membership: result.membership ? toCamelMembership(result.membership) : null,
  }
}

export async function createManualRegistration({ athleteId, channel, collected, reason, idempotencyKey, ...selection }) {
  const result = await apiPost('/api/athletes/admin/manual-registrations', {
    ...selection,
    athleteId,
    channel,
    collected,
    reason,
    idempotencyKey,
  })
  return {
    approved: Boolean(result.approved),
    order: toCamelPaymentOrder(result.order),
    registration: result.registration
      ? toCamelRegistrationEntry({ registration: result.registration })
      : null,
  }
}

export async function deleteMembershipRequest(membershipId) {
  const result = await apiDelete(
    `/api/athletes/admin/memberships/${encodeURIComponent(membershipId)}`,
  )
  return { deletedMembership: result.deletedMembership }
}

export async function deleteRegistrationRequest(registrationId) {
  const result = await apiDelete(
    `/api/athletes/admin/registrations/${encodeURIComponent(registrationId)}`,
  )
  return { deletedRegistration: result.deletedRegistration }
}

function weightClassPatch(registration) {
  return {
    id: registration.id,
    athleteId: registration.athlete_id ?? registration.athleteId,
    bodyweight: registration.bodyweight_kg ?? registration.bodyweight ?? null,
    declaredWeightClass:
      registration.declared_weight_class ?? registration.declaredWeightClass ?? '',
    officialWeightClass:
      registration.official_weight_class ?? registration.officialWeightClass ?? '',
  }
}

/** Cambia solo la categoría declarada. No toca el peso corporal ni la oficial. */
export async function correctRegistrationWeightClass(registrationId, declaredWeightClass) {
  const { registration } = await apiPost(
    `/api/athletes/admin/registrations/${encodeURIComponent(registrationId)}/weight-class`,
    { declaredWeightClass },
  )
  return { registration: weightClassPatch(registration) }
}

/** Misma categoría declarada para varias inscripciones. Falla entero si alguna no sirve. */
export async function correctRegistrationsWeightClass(registrationIds, declaredWeightClass) {
  const result = await apiPost('/api/athletes/admin/registrations/weight-class/bulk', {
    registrationIds,
    declaredWeightClass,
  })
  return {
    updated: (result.updated ?? []).map(weightClassPatch),
  }
}

/** Peso medido en el pesaje. No toca el peso declarado ni la categoría. */
export async function recordRegistrationWeighIn(registrationId, weighInBodyweightKg) {
  const { registration } = await apiPost(
    `/api/athletes/admin/registrations/${encodeURIComponent(registrationId)}/weigh-in`,
    { weighInBodyweightKg },
  )
  return { registration: weightClassPatch(registration) }
}

/** Categoría confirmada en el pesaje. Puede quedar vacía para borrarla. */
export async function correctOfficialWeightClass(registrationId, officialWeightClass) {
  const { registration } = await apiPost(
    `/api/athletes/admin/registrations/${encodeURIComponent(registrationId)}/official-weight-class`,
    { officialWeightClass },
  )
  return { registration: weightClassPatch(registration) }
}

/** Cierra o reabre el padrón de un evento después del pesaje. */
export async function setEventRosterFrozen(eventSlug, frozen) {
  const { event } = await apiPost(
    `/api/athletes/admin/events/${encodeURIComponent(eventSlug)}/roster-freeze`,
    { frozen },
  )
  return {
    event: {
      id: event.id,
      slug: event.slug,
      rosterFrozenAt: event.roster_frozen_at ?? null,
    },
  }
}

/** Publica u oculta una inscripción del padrón público del evento. */
export async function setRegistrationPublicVisibility(registrationId, publicVisible) {
  const { registration } = await apiPost(
    `/api/athletes/admin/registrations/${encodeURIComponent(registrationId)}/public-visibility`,
    { publicVisible },
  )
  return { registration: toCamelRegistrationEntry({ registration }) }
}

/** Rota la credencial de la persona: invalida la card impresa de ese atleta. */
export async function rotateAthleteCredentialToken(athleteId) {
  const { athlete } = await apiPost(`/api/athletes/admin/${athleteId}/rotate-credential`, {})
  return { athlete: toCamelAthlete(athlete) }
}

/**
 * Borrado definitivo del atleta y todo lo asociado. El backend exige el
 * permiso granular admin.athletes.delete.
 */
export async function deleteAthleteRequest(athleteId) {
  const result = await apiDelete(`/api/athletes/admin/${encodeURIComponent(athleteId)}`)
  return { deletedAthlete: result.deletedAthlete }
}

/** Edición admin de un atleta (status/gym). Requiere admin.athletes.write. */
export async function updateAthleteAdminRequest(athleteId, patch) {
  const { athlete } = await apiPatch(`/api/athletes/admin/${encodeURIComponent(athleteId)}`, patch)
  return { athlete: toCamelAthlete(athlete) }
}

/**
 * Edición en bloque — partial success: `failed` trae los ids que no se
 * pudieron actualizar sin frenar al resto del lote.
 */
export async function bulkUpdateAthletesRequest(athleteIds, patch) {
  const { updated, failed } = await apiPatch('/api/athletes/admin/bulk', { athleteIds, patch })
  return { updated: (updated ?? []).map(toCamelAthlete), failed: failed ?? [] }
}

export async function registerAthletePhoto(_athleteId, photoPath) {
  const { athlete: row } = await apiPost('/api/athletes/me/photo', { photoPath })
  return { athlete: toCamelAthlete(row) }
}

/**
 * `offlineScannedAt` sólo viaja cuando la cola sincroniza un ingreso sin
 * conexión: el servidor rechaza con PLU17 el de otra jornada. `timeoutMs`
 * aborta el pedido de verdad (la puerta no espera 30 s con gente en fila).
 */
export async function checkInRegistration(
  registrationId,
  gate,
  { eventSlug, offlineScannedAt = null, timeoutMs, idempotencyKey } = {},
) {
  const result = await apiPost(
    `/api/tickets/registrations/${registrationId}/checkin`,
    { gate, eventSlug, ...(offlineScannedAt ? { offlineScannedAt } : {}) },
    {
      ...(timeoutMs ? { timeoutMs } : {}),
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
    },
  )
  return {
    registration: toCamelRegistrationEntry({ registration: result.registration }),
    checkIn: {
      id: result.checkIn?.id,
      scannedAt: result.checkIn?.scanned_at,
      accessWindowKey: result.checkIn?.access_window_key ?? null,
    },
  }
}

export async function getEventCheckinAllowlist(eventSlug, { etag = null } = {}) {
  const result = await apiGetMeta(`/api/tickets/allowlist/${encodeURIComponent(eventSlug)}`, {
    etag,
  })
  return {
    notModified: result.notModified,
    etag: result.etag,
    data: result.data,
  }
}

/**
 * "Enviar credenciales" de un evento: el mail con el QR adjunto a los
 * confirmados que todavía no lo recibieron. Con `dryRun` solo cuenta.
 */
export async function sendEventCredentials(eventSlug, { dryRun = false, resend = false } = {}) {
  return apiPost(`/api/athletes/admin/events/${encodeURIComponent(eventSlug)}/credentials/send`, {
    dryRun,
    resend,
  })
}

function toCoachCandidate(row) {
  return {
    id: row.id,
    fullName: row.fullName ?? row.full_name ?? '',
    gym: row.gym ?? null,
    city: row.city ?? null,
    coachedCount: Number(row.coachedCount ?? row.coached_count ?? 0),
    // Sólo en el buscador del pesaje: su inscripción en el torneo, si la tiene.
    registrationId: row.registrationId ?? row.registration_id ?? null,
  }
}

/**
 * "Entrenador/a" del perfil: personas de la base por nombre (mínimo 3 letras;
 * tolera tildes y apodos, y sube a quienes más atletas nombran).
 */
export async function searchCoachCandidates(query) {
  const term = String(query ?? '').trim()
  if (term.length < 3) return []
  const result = await apiGet(`/api/athletes/me/coach-search?q=${encodeURIComponent(term)}`)
  return Array.isArray(result?.results) ? result.results.map(toCoachCandidate) : []
}

/** Buscador del pesaje: personas de la base, con su inscripción en el torneo si la tienen. */
export async function searchEventCoachCandidates(eventId, registrationId, query) {
  const term = String(query ?? '').trim()
  if (!eventId || term.length < 3) return []
  const params = new URLSearchParams({ q: term })
  if (registrationId) params.set('registrationId', registrationId)
  const result = await apiGet(
    `/api/athletes/admin/events/${encodeURIComponent(eventId)}/coach-search?${params}`,
  )
  return Array.isArray(result?.results) ? result.results.map(toCoachCandidate) : []
}

function toCamelRegistrationCoach(row) {
  return {
    registrationId: row.registration_id ?? row.registrationId,
    coachAthleteId: row.coach_athlete_id ?? row.coachAthleteId ?? null,
    coachName: row.coach_name ?? row.coachName ?? '',
    coachGym: row.coach_gym ?? row.coachGym ?? null,
    // Inscripción del entrenador en este torneo: si existe, su credencial abre calor.
    coachRegistrationId: row.coach_registration_id ?? row.coachRegistrationId ?? null,
    source: row.source ?? null,
    createdBy: row.created_by ?? row.createdBy ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
  }
}

/**
 * Entrenadores validados en el pesaje para los competidores de un evento, y lo
 * que cada uno declaró en su perfil (se propone, pero no habilita nada).
 */
export async function listRegistrationCoaches(eventId) {
  const result = await apiGet(
    `/api/athletes/admin/events/${encodeURIComponent(eventId)}/registration-coaches`,
  )
  return {
    links: (result?.coaches ?? []).map(toCamelRegistrationCoach),
    suggestions: (result?.suggestions ?? []).map((row) => ({
      registrationId: row.registration_id ?? row.registrationId,
      coachName: row.coach_name ?? row.coachName ?? '',
      coachAthleteId: row.coach_athlete_id ?? row.coachAthleteId ?? null,
      coachLinked: Boolean(row.coach_linked ?? row.coachLinked ?? false),
      coachSelfCoached: Boolean(row.coach_self_coached ?? row.coachSelfCoached ?? false),
      coachRegistrationId: row.coach_registration_id ?? row.coachRegistrationId ?? null,
      coachesConfirmedAt: row.coaches_confirmed_at ?? row.coachesConfirmedAt ?? null,
    })),
  }
}

/**
 * Responde en el pesaje quién entrena a un competidor: hasta 3 personas de la
 * base. Lista vacía = "sin entrenador" (también queda como respondida).
 */
export async function setRegistrationCoaches(registrationId, coachAthleteIds, source = 'weigh_in') {
  const result = await apiPut(
    `/api/athletes/admin/registrations/${encodeURIComponent(registrationId)}/coaches`,
    { coachAthleteIds, source },
  )
  return (result?.coaches ?? []).map(toCamelRegistrationCoach)
}
