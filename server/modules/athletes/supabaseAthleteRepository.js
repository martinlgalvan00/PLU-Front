import { pickCompetitorCheckInToday } from '../../../src/lib/ticketValidityPolicy.js'
import { EXPORT_ROW_LIMIT, normalizeExportDate } from '../../../shared/exportRows.js'
import { memberCodeLookupCandidates } from '../../../shared/spokenMemberCode.js'
import { HttpError } from '../../lib/errors.js'
import { stripAthleteSnapshotSecrets } from './athleteSnapshotSecrets.js'
import { PRIMARY_ORGANIZATION_ID } from '../../lib/organizations.js'
import { isSafeStorageObjectPath } from '../../lib/validate.js'
import { authenticatedPortraitUrl } from '../../lib/publicPortraitUrl.js'
import { forgetPortraitCache } from '../../lib/portraitBinaryCache.js'
import {
  assertSupabaseResult,
  isMissingRelation,
  isMissingSchemaColumn,
  requireSupabaseClient,
} from '../../lib/supabaseRpc.js'
import { forgetAthleteSessionCache } from '../../services/athleteSessionService.js'
import { trashFilesOfOrders } from '../payments/paymentProofTrash.js'
import { recordProofFingerprint } from '../payments/paymentProofFingerprint.js'
import {
  argentinaDate,
  argentinaDayEnd,
  argentinaDayStart,
  fetchAllRows,
} from '../finance/ledgerReport.js'
import { ORDER_EXPORT_MAX, summarizeOrderTotals } from '../finance/orderTotals.js'

const PHOTO_BUCKET = 'athlete-photos'
const PAYMENT_PROOF_BUCKET = 'athlete-payment-proofs'
const STAFF_APPLICATION_BUCKET = 'staff-application-documents'
const DOCUMENT_BUCKET = 'athlete-documents'
const DOCUMENT_LIST_COLUMNS =
  'id, athlete_id, kind, storage_path, content_type, size_bytes, original_name, uploaded_at'
// Tope de la bandeja de validación: más de esto deja de ser una optimización
// y pasa a ser trabajo especulativo.
const PAYMENT_PROOF_BATCH_LIMIT = 60
/**
 * Techo del snapshot admin para `athlete_payment_orders`. Sin `.range()` el
 * poll del panel arrastraba el historial entero (y sus attempts) en cada
 * ciclo — la mayor parte del egress de API. Finanzas/audit tienen endpoints
 * propios para el historial largo; el padrón operativo alcanza con las
 * últimas N. Un `limit` explícito en la query lo puede subir hasta 1000.
 */
const ADMIN_PAYMENT_ORDERS_DEFAULT_LIMIT = 500
/**
 * Techo del padrón operativo (atletas/membresías/inscripciones) cuando la
 * query no trae `limit` explícito. Antes la primera carga del panel bajaba la
 * tabla entera con sus joins — el dashboard y los badges sólo necesitan
 * conteos, que viajan por `totals`/`summary`— y pasado el primer centenar de
 * filas cada sesión de staff convertía su carga inicial en un dump de la base.
 * Un `limit` explícito lo puede subir hasta 1000 para exportar o auditar.
 */
const ADMIN_SNAPSHOT_DEFAULT_LIMIT = 400
/**
 * Tope duro de filas para export admin/PLU USA (`EXPORT_ROW_LIMIT` en shared).
 * Por encima el archivo avisa `truncated` y el operador puede filtrar por evento.
 * PostgREST pagina de a 1000.
 */
const ADMIN_EXPORT_MAX_ROWS = EXPORT_ROW_LIMIT
const ADMIN_EXPORT_PAGE_SIZE = 1000
/** PostgREST cuando la tabla todavía no está en el schema cache (migración pendiente). */
const MISSING_RELATION_CODE = 'PGRST205'
/** Estados que todavía esperan una decisión de Finanzas. */
const OPEN_PAYMENT_ORDER_STATUSES = ['pendiente', 'validacion_manual']
/**
 * Órdenes que se pueden cerrar al borrar su inscripción: las mismas que acepta
 * `staff_cancel_athlete_payment_order` (20271212100000).
 */
const CANCELLABLE_PAYMENT_ORDER_STATUSES = new Set(['creado', 'pendiente', 'validacion_manual'])
/**
 * Una orden de inscripción (o combo) sin inscripción que la apunte: se borró, o
 * el atleta se reinscribió con otra orden. Aprobarla cobra sin inscribir (caso
 * real del Pitbull: inscripción borrada el 12/09, pago aprobado el 12/10).
 */
export const ORPHAN_REGISTRATION_ORDER_MESSAGE =
  'La inscripción de este pago ya no existe (se eliminó o el atleta se reinscribió con otra orden). ' +
  'Aprobarlo cobraría sin inscribir a nadie: cancelá la orden o restituí la inscripción antes.'
/**
 * Misma ventana que `isExpiringSoon` del frontend: si una divergiera, el
 * resumen del dashboard contaría "por vencer" distinto que la tabla de
 * afiliaciones y las dos pantallas se contradecirían.
 */
const MEMBERSHIP_EXPIRING_SOON_DAYS = 30
/**
 * Techo de la suma de lo pendiente. No hay `sum()` en PostgREST sin una RPC y
 * no vale la pena una función nueva para un total que se muestra al lado del
 * contador: con más órdenes abiertas que esto, el número sale marcado como
 * parcial.
 */
const OPEN_AMOUNT_SAMPLE_LIMIT = 1000
/**
 * Columnas que consume la bandeja de órdenes del panel (`toCamelPaymentOrder`
 * en src/services/athleteApi.js). Explícitas para que agregar una columna a la
 * tabla no engorde esta lectura sin que nadie lo decida.
 */
const PAYMENT_ORDER_LIST_COLUMNS = [
  'id',
  'athlete_id',
  'concept',
  'amount',
  'currency',
  'method',
  'manual_payment_channel',
  'status',
  'reference',
  'rejected_by',
  'rejection_reason',
  'rejected_at',
  'payment_proof_path',
  'payment_proof_uploaded_at',
  'payment_proof_accessed_at',
  'payment_proof_purged_at',
  'financing_allowed',
  'manual_payment_declared_at',
  'financed_entitlements_at',
  'financed_entitlements_revoked_at',
  // El vencimiento del plazo (20260922100000). La bandeja ya pintaba la cuenta
  // regresiva —`financingDueInfo(row.financedPaymentDueAt)` en
  // AthletePaymentOrdersSection— pero la columna nunca viajaba, así que Finanzas
  // veía "habilitado sin cobrar" sin la única fecha que dice cuánto falta para
  // que el reloj (`expire_financed_payment_orders`) dé de baja lo habilitado.
  'financed_payment_due_at',
  'discount_code',
  'discount_amount',
  'notes',
  'created_at',
  'athlete:athletes(id, full_name, document_id, email)',
].join(', ')

/**
 * Filtrar por evento necesita unir la inscripción de la orden: `!inner` deja
 * solo las órdenes con una inscripción en ese evento. Sin evento no se une
 * nada (una afiliación no tiene inscripción).
 */
function paymentOrderColumns(columns, { eventId } = {}) {
  return eventId ? `${columns}, event_registrations!inner(event_id)` : columns
}

function stripEventJoin(row) {
  if (!row || !('event_registrations' in row)) return row
  const { event_registrations: _join, ...rest } = row
  return rest
}

/**
 * Filtros de la bandeja de Cobros, compartidos por el listado, los totales y
 * la exportación para que los tres cuenten exactamente lo mismo. Las fechas
 * son días en hora argentina sobre la creación de la orden.
 */
function applyPaymentOrderFilters(
  query,
  { status, statuses, method, concept, channel, financed, from, to, eventId, athleteId } = {},
) {
  let next = query
  // Ficha del atleta: sus totales salen de la base, no de las 500 órdenes más
  // recientes de toda la organización que trae el snapshot del panel.
  if (athleteId) next = next.eq('athlete_id', athleteId)
  if (status) next = next.eq('status', status)
  // `statuses` filtra en la base lo que el panel filtraba en el navegador:
  // la vista "pendientes" son dos estados, y traerse las 200 para descartar
  // las aprobadas era transferencia pura.
  else if (Array.isArray(statuses) && statuses.length > 0) next = next.in('status', statuses)
  // El canal manual sólo existe en órdenes `manual_link`: filtrar por él
  // sin fijar el método dejaría pasar filas con canal null de Mercado Pago
  // y el chip mostraría "efectivo" mezclado con pagos de tarjeta.
  if (channel) {
    next = next.eq('method', 'manual_link').eq('manual_payment_channel', channel)
  } else if (method) {
    next = next.eq('method', method)
  }
  if (concept) next = next.eq('concept', concept)
  // Combo financiado: derechos ya otorgados con la deuda todavía abierta.
  // Es la única vista donde el club tiene plata comprometida sin cobrar.
  if (financed === true) {
    next = next.eq('financing_allowed', true).not('financed_entitlements_at', 'is', null)
  }
  if (from) next = next.gte('created_at', argentinaDayStart(from))
  if (to) next = next.lte('created_at', argentinaDayEnd(to))
  if (eventId) next = next.eq('event_registrations.event_id', eventId)
  return next
}

export function createSupabaseAthleteRepository(
  client,
  { organizationId = PRIMARY_ORGANIZATION_ID } = {},
) {
  requireSupabaseClient(client)
  const rpc = async (name, args, fallback) =>
    assertSupabaseResult(await client.rpc(name, args), fallback)

  /** Corta la aprobación de una orden de inscripción que quedó sin inscripción. */
  async function assertOrderStillHasRegistration(orderId, concept) {
    if (concept !== 'registration' && concept !== 'combo') return
    const rows = assertSupabaseResult(
      await client
        .from('event_registrations')
        .select('id')
        .eq('payment_order_id', orderId)
        .limit(1),
      'No se pudo leer la inscripción de la orden.',
    )
    if (!rows?.length) throw new HttpError(409, ORPHAN_REGISTRATION_ORDER_MESSAGE)
  }

  async function listDocumentPackSafe(athleteId, knownAthlete = null) {
    const empty = { birthDate: null, documentsGrandfathered: false, documents: [], unavailable: false }
    try {
      // El snapshot ya trajo la fila del atleta. No la volvemos a leer.
      const athlete =
        knownAthlete ??
        assertSupabaseResult(
          await client
            .from('athletes')
            .select('birth_date, documents_grandfathered')
            .eq('id', athleteId)
            .maybeSingle(),
          'No se pudo leer el perfil.',
        )
      if (!athlete) return { ...empty, unavailable: true }
      const documents = assertSupabaseResult(
        await client
          .from('athlete_documents')
          .select(DOCUMENT_LIST_COLUMNS)
          .eq('athlete_id', athleteId)
          .order('kind', { ascending: true }),
        'No se pudieron leer los documentos.',
      )
      return {
        birthDate: athlete.birth_date ?? athlete.birthDate ?? null,
        documentsGrandfathered:
          athlete.documents_grandfathered === true || athlete.documentsGrandfathered === true,
        documents: documents ?? [],
        unavailable: false,
      }
    } catch (error) {
      if (error?.details?.code === MISSING_RELATION_CODE || isMissingSchemaColumn(error)) {
        return { ...empty, documentsGrandfathered: true, unavailable: true }
      }
      throw error
    }
  }

  /**
   * URL estable al proxy autenticado. Sin firma de Storage: el browser cachea
   * por path y el poll del panel ya no rota tokens ni re-dispara egress.
   */
  function attachPortraitUrls(payload) {
    const athletes = payload.athletes ?? (payload.athlete ? [payload.athlete] : [])
    athletes.forEach((athlete) => {
      // `get_athlete_snapshot` arma el atleta con `to_jsonb(v_athlete)`: sin
      // este recorte el JSON de sesión lleva hashes de contraseña y OTP.
      stripAthleteSnapshotSecrets(athlete)
      athlete.photo_url = authenticatedPortraitUrl(athlete.photo_path)
    })
    return payload
  }

  /**
   * Medios de pago que decide un cupón para esta compra. Lectura simple (no
   * RPC): la redención real, con todas sus validaciones (vencido, agotado, ya
   * usado por este atleta), sigue pasando únicamente por
   * `apply_discount_code_to_order` dentro de la misma transacción que crea la
   * orden — si el cupón resulta inválido ahí, la orden entera se cae, así que
   * una lectura desactualizada acá nunca deja una orden sin cupón real detrás.
   *
   * Cuando el codigo aplica, `manualChannels` y `mercadoPagoEnabled` forman su
   * lista cerrada de medios. Los manuales declarados pueden destrabar un canal
   * global, pero los omitidos quedan prohibidos aunque este abierto globalmente.
   *
   * Un código que no aplica —inexistente, apagado, fuera de ventana, de otro
   * alcance— devuelve el estado neutro: no abre ningún canal manual y no cierra
   * la pasarela. Es lo mismo que comprar sin cupón.
   */
  async function discountCodeChannelPolicy(code, scope) {
    const neutral = { found: false, manualChannels: [], mercadoPagoEnabled: true }
    if (!code) return neutral
    const row = assertSupabaseResult(
      await client
        .from('discount_codes')
        .select('active, applies_to, starts_at, expires_at, manual_channels, mercado_pago_enabled')
        .eq('organization_id', organizationId)
        .eq('code', String(code).trim().toUpperCase())
        // Los códigos se archivan, no se borran, y el mismo texto se puede
        // volver a publicar. Sin este filtro `maybeSingle()` ve la versión
        // histórica y la vigente, y PostgREST responde PGRST116 antes de que el
        // checkout pueda crear la orden.
        .is('archived_at', null)
        .maybeSingle(),
      'No se pudo validar el cupón.',
    )
    if (!row || !row.active) return neutral
    const now = new Date()
    // Una promo programada todavía no abre nada: sin este chequeo el canal se
    // ofrecía desde que la promo existía, no desde que empezaba.
    if (row.starts_at && new Date(row.starts_at) > now) return neutral
    if (row.expires_at && new Date(row.expires_at) < now) return neutral
    if (row.applies_to !== scope && row.applies_to !== 'both') return neutral
    // La lista de invitados NO se chequea acá: esta lectura no conoce al
    // atleta. Quien no esté invitado ve el canal ofrecido y la orden se cae
    // con PLU26 al enviarla — el preview (`/me/discount-preview`) sí devuelve
    // `not_invited` antes, así que el caso queda explicado en pantalla.
    return {
      found: true,
      manualChannels: row.manual_channels ?? [],
      // Una columna ausente significa la pasarela abierta: es el
      // comportamiento de todos los códigos anteriores a 20260908100000.
      mercadoPagoEnabled: row.mercado_pago_enabled !== false,
    }
  }

  return {
    async register(form, passwordHash) {
      return rpc(
        'register_athlete_v2',
        {
          p_form: form,
          p_password_hash: passwordHash,
        },
        'No se pudo registrar el atleta.',
      )
    },
    /**
     * Solo booleanos: sirve para el alta y el check temprano del formulario.
     * No devuelve datos del atleta (email enumeration mitigada con rate limit).
     */
    async checkAvailability({ email, documentId } = {}) {
      const result = { emailTaken: false, documentTaken: false }
      const normalizedEmail = email ? String(email).trim().toLowerCase() : ''
      const normalizedDocument = documentId
        ? String(documentId)
            .trim()
            .replace(/[.\-\s]/g, '')
        : ''

      if (normalizedEmail) {
        const row = assertSupabaseResult(
          await client
            .from('athletes')
            .select('id')
            .eq('organization_id', organizationId)
            .eq('email', normalizedEmail)
            .maybeSingle(),
          'No se pudo validar el correo.',
        )
        result.emailTaken = Boolean(row)
      }

      if (normalizedDocument) {
        const row = assertSupabaseResult(
          await client
            .from('athletes')
            .select('id')
            .eq('organization_id', organizationId)
            .eq('document_id', normalizedDocument)
            .maybeSingle(),
          'No se pudo validar el documento.',
        )
        result.documentTaken = Boolean(row)
      }

      return result
    },
    async findLogin(email) {
      const athlete = assertSupabaseResult(
        await client
          .from('athletes')
          .select('id,full_name,email,status,email_verified_at')
          .eq('organization_id', organizationId)
          .eq('email', email.toLowerCase())
          .maybeSingle(),
        'No se pudo validar la cuenta.',
      )
      if (!athlete) return null
      const credentials = assertSupabaseResult(
        await client
          .from('athlete_credentials')
          .select('password_hash')
          .eq('athlete_id', athlete.id)
          .maybeSingle(),
        'No se pudo validar la cuenta.',
      )
      return { ...athlete, password_hash: credentials?.password_hash ?? null }
    },
    // Via RPC y no con un upsert suelto: cambiar la contraseña tiene que
    // cortar las sesiones abiertas en la misma transaccion. athlete_sessions no
    // esta expuesta a PostgREST (revocada en 20260716000000), asi que desde
    // aca no se puede tocar; la RPC lo resuelve del lado de la base.
    // Devuelve { revokedSessions }.
    // La caché en memoria se purga acá y no en cada ruta: la RPC corta las
    // sesiones en la base, pero una sesión ya resuelta seguiría contestando
    // desde `athleteSessionCache` hasta que venciera su TTL -- justo después de
    // un cambio de contraseña, que es cuando cortar importa.
    setPassword: async (athleteId, passwordHash, actor = null) => {
      const result = await rpc(
        'set_athlete_password',
        { p_athlete_id: athleteId, p_password_hash: passwordHash, p_actor: actor },
        'No se pudo actualizar la credencial del atleta.',
      )
      forgetAthleteSessionCache(athleteId)
      return result
    },
    credential: async (athleteId) =>
      assertSupabaseResult(
        await client
          .from('athlete_credentials')
          .select('password_hash')
          .eq('athlete_id', athleteId)
          .maybeSingle(),
        'No se pudo validar la credencial.',
      ),
    createPasswordResetToken: async (athleteId, tokenHash, expiresAt) =>
      assertSupabaseResult(
        await client.from('athlete_password_reset_tokens').insert({
          athlete_id: athleteId,
          token_hash: tokenHash,
          expires_at: expiresAt.toISOString(),
        }),
        'No se pudo crear el token de recuperacion.',
      ),
    async consumePasswordResetToken({ athleteId, tokenHash }) {
      const row = assertSupabaseResult(
        await client
          .from('athlete_password_reset_tokens')
          .select('id, used_at, expires_at')
          .eq('athlete_id', athleteId)
          .eq('token_hash', tokenHash)
          .maybeSingle(),
        'No se pudo validar el token de recuperacion.',
      )
      if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) return false

      const consumed = assertSupabaseResult(
        await client
          .from('athlete_password_reset_tokens')
          .update({ used_at: new Date().toISOString() })
          .eq('id', row.id)
          .is('used_at', null)
          .select('id')
          .maybeSingle(),
        'No se pudo consumir el token de recuperacion.',
      )
      return Boolean(consumed)
    },
    resetPasswordWithToken: async ({ athleteId, tokenHash, passwordHash }) => {
      const result = await rpc(
        'reset_athlete_password_with_token',
        {
          p_athlete_id: athleteId,
          p_token_hash: tokenHash,
          p_password_hash: passwordHash,
        },
        'No se pudo restablecer la contraseña.',
      )
      // Mismo motivo que en `setPassword`: recuperar la cuenta desde el mail
      // tiene que dejar afuera a quien tuviera la sesión abierta, y eso incluye
      // la copia en memoria.
      forgetAthleteSessionCache(athleteId)
      return result
    },
    snapshot: async (athleteId) => {
      const payload = attachPortraitUrls(
        await rpc(
          'get_athlete_snapshot',
          { p_athlete_id: athleteId },
          'No se pudo leer el perfil.',
        ),
      )
      if (payload?.athlete) {
        const pack = await listDocumentPackSafe(athleteId, payload.athlete)
        payload.athlete.documents = pack.documents
        payload.athlete.documents_grandfathered = pack.documentsGrandfathered
      }
      return payload
    },

    /**
     * Revision barata del snapshot de un atleta (count + max updated_at por
     * tabla). Sirve para ETag/304 en el poll de /session sin bajar el JSON.
     */
    async snapshotRevision(athleteId) {
      // Una sola consulta que cubre todo lo que muestra el snapshot, ingreso
      // por puerta, evento y tanda incluidos (20271209100000). Sin la
      // migración se cae al cálculo de abajo, que no los mira.
      const revision = await client.rpc('get_athlete_snapshot_revision', {
        p_athlete_id: athleteId,
        p_organization_id: organizationId,
      })
      if (!revision.error) {
        return typeof revision.data === 'string' ? revision.data : `missing:${athleteId}`
      }
      if (!isMissingRelation(revision.error)) {
        assertSupabaseResult(revision, 'No se pudo leer la versión del perfil.')
      }

      const athlete = assertSupabaseResult(
        await client
          .from('athletes')
          .select('updated_at, photo_path')
          .eq('id', athleteId)
          .eq('organization_id', organizationId)
          .maybeSingle(),
        'No se pudo leer el perfil.',
      )
      if (!athlete) return `missing:${athleteId}`

      const stamp = async (table) => {
        const result = await client
          .from(table)
          .select('updated_at', { count: 'exact' })
          .eq('athlete_id', athleteId)
          .eq('organization_id', organizationId)
          .order('updated_at', { ascending: false })
          .limit(1)
        const rows = assertSupabaseResult(result, `No se pudo leer ${table}.`)
        return `${result.count ?? 0}:${rows?.[0]?.updated_at ?? '0'}`
      }

      const stampNotices = async () => {
        try {
          return await stamp('athlete_profile_notices')
        } catch (error) {
          // La sesión no puede caerse si el código llegó antes que la migración.
          if (error?.details?.code === MISSING_RELATION_CODE) return '0:0'
          throw error
        }
      }

      const [memberships, registrations, paymentOrders, notices] = await Promise.all([
        stamp('memberships'),
        stamp('event_registrations'),
        stamp('athlete_payment_orders'),
        stampNotices(),
      ])

      const orderRows = assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select('id')
          .eq('athlete_id', athleteId)
          .eq('organization_id', organizationId),
        'No se pudieron leer las órdenes del atleta.',
      )
      let payments = '0:0'
      const orderIds = (orderRows ?? []).map((row) => row.id)
      if (orderIds.length > 0) {
        const payResult = await client
          .from('athlete_payments')
          .select('updated_at', { count: 'exact' })
          .in('order_id', orderIds)
          .order('updated_at', { ascending: false })
          .limit(1)
        const payRows = assertSupabaseResult(payResult, 'No se pudieron leer los intentos de cobro.')
        payments = `${payResult.count ?? 0}:${payRows?.[0]?.updated_at ?? '0'}`
      }

      return [
        athlete.updated_at ?? '0',
        athlete.photo_path ?? '',
        memberships,
        registrations,
        paymentOrders,
        payments,
        notices,
      ].join('|')
    },
    async update(athleteId, data) {
      const row = await rpc(
        'update_athlete_profile_v7',
        {
          p_athlete_id: athleteId,
          p_email: data.email,
          p_phone: data.phone,
          p_city: data.city,
          p_province: data.province,
          p_gym: data.gym,
          p_emergency_contact_name: data.emergencyContactName,
          p_emergency_contact_phone: data.emergencyContactPhone,
          p_instagram_handle: data.instagramHandle,
          p_declared_best_total_kg: data.bestTotalKg,
          p_division: data.division,
          p_category: data.category,
          p_estimated_weight: data.estimatedWeight,
          p_sex: data.sex ?? null,
          p_full_name: data.fullName ?? null,
          p_birth_date: data.birthDate ?? null,
          p_country: data.country ?? null,
          p_street_address: data.streetAddress ?? null,
          p_postal_code: data.postalCode ?? null,
          p_is_first_meet: data.firstMeet === true,
          p_training_best_total_kg: data.trainingBestTotalKg ?? null,
        },
        'No se pudo actualizar el perfil.',
      )
      delete row.password_hash
      return row
    },
    /**
     * "Entrenador/a" del perfil. Con persona de la base el nombre sale de su
     * ficha; si no, texto libre. Los dos vacíos lo borran (20271204100000).
     */
    setCoach: (athleteId, { athleteId: coachAthleteId = null, name = null, selfCoached = false } = {}) =>
      rpc(
        'athlete_set_coach',
        {
          p_athlete_id: athleteId,
          p_coach_athlete_id: selfCoached ? null : coachAthleteId || null,
          p_coach_name: selfCoached ? null : name || null,
          p_self_coached: Boolean(selfCoached),
        },
        'No se pudo guardar tu entrenador.',
      ),
    /**
     * "Soy entrenador/a" (20280112120000): si aparece en el buscador de
     * entrenador de otros atletas. Devuelve el valor guardado.
     */
    async setIsCoach(athleteId, isCoach) {
      const { data, error } = await client
        .from('athletes')
        .update({ is_coach: isCoach === true, is_coach_updated_at: new Date().toISOString() })
        .eq('organization_id', organizationId)
        .eq('id', athleteId)
        .select('is_coach')
        .maybeSingle()
      if (error) {
        if (isMissingSchemaColumn(error)) {
          throw new HttpError(503, 'Falta aplicar la migración de entrenadores en la base.')
        }
        throw new HttpError(500, 'No se pudo guardar si sos entrenador/a.')
      }
      if (!data) throw new HttpError(404, 'Atleta no encontrado.')
      return data.is_coach === true
    },
    /**
     * Respuesta del atleta a "¿Quién es tu entrenador/a?". Sin las columnas
     * (base sin 20271204100000) devuelve `{ unavailable: true }`: no se exige.
     */
    async findCoachAnswer(athleteId) {
      const { data, error } = await client
        .from('athletes')
        .select('coach_athlete_id, coach_name, coach_self_coached, coach_answered_at')
        .eq('organization_id', organizationId)
        .eq('id', athleteId)
        .maybeSingle()
      if (error) {
        if (isMissingSchemaColumn(error)) return { unavailable: true }
        throw new HttpError(500, 'No se pudo leer el entrenador del atleta.')
      }
      return data
    },
    /** Buscador del perfil: nombre, equipo, ciudad y a cuántos entrena. Nada de DNI ni mail. */
    searchCoaches: async (athleteId, query) =>
      (await rpc(
        'athlete_coach_search',
        { p_athlete_id: athleteId, p_query: query, p_limit: 8 },
        'No se pudo buscar.',
      )) ?? [],
    /** Entrenadores de cada competidor de un evento (cargados en el pesaje). */
    listRegistrationCoaches: async (eventId) =>
      (await rpc(
        'staff_list_registration_coaches',
        { p_event_id: eventId, p_registration_id: null },
        'No se pudieron leer los entrenadores.',
      )) ?? [],
    /**
     * Buscador del pesaje: personas de la base (no sólo inscriptos), con su
     * inscripción en el torneo si la tienen. Excluye al propio competidor.
     */
    searchEventCoaches: async (eventId, registrationId, query) =>
      (await rpc(
        'staff_event_coach_search',
        { p_event_id: eventId, p_registration_id: registrationId ?? null, p_query: query },
        'No se pudo buscar.',
      )) ?? [],
    /** Lo que declaró cada competidor en su perfil y si el pesaje ya respondió. */
    listCoachSuggestions: async (eventId) =>
      (await rpc(
        'staff_event_coach_suggestions',
        { p_event_id: eventId },
        'No se pudieron leer las sugerencias.',
      )) ?? [],
    /** Reemplaza la lista de entrenadores validados (hasta 3 personas; vacía = sin entrenador). */
    setRegistrationCoaches: async (registrationId, coachAthleteIds, source, actor) =>
      (await rpc(
        'staff_set_registration_coaches',
        {
          p_registration_id: registrationId,
          p_coach_athlete_ids: coachAthleteIds,
          p_source: source,
          p_actor: actor,
        },
        'No se pudieron guardar los entrenadores.',
      )) ?? [],
    /**
     * Edición administrativa (status/gym) — a diferencia de `update`, que es
     * autoservicio del propio atleta. Usada por el PATCH admin individual y
     * por el bulk (que la itera una vez por id con Promise.allSettled, no
     * hay update-many equivalente en Supabase/RPC para esta tabla).
     */
    /** El staff marca o desmarca «Es entrenador/a» desde la ficha, con auditoría. */
    async setIsCoachByStaff(athleteId, isCoach, actor) {
      const saved = await this.setIsCoach(athleteId, isCoach)
      const audit = await client.from('domain_audit_logs').insert({
        organization_id: organizationId,
        action: isCoach ? 'athlete.coach_marked' : 'athlete.coach_unmarked',
        entity_type: 'athlete',
        entity_id: String(athleteId),
        actor_type: 'staff',
        actor_id: String(actor ?? ''),
        metadata: { isCoach: isCoach === true, source: 'admin_athlete_detail' },
      })
      assertSupabaseResult(audit, 'No se pudo registrar el cambio de entrenador.')
      return saved
    },
    updateAthleteAdmin: (athleteId, { status, gym }, actor) =>
      rpc(
        'staff_update_athlete',
        {
          p_athlete_id: athleteId,
          p_status: status ?? null,
          p_gym: gym ?? null,
          p_actor: actor,
        },
        'No se pudo actualizar el atleta.',
      ),
    createMembershipOrder: (athleteId, data) =>
      rpc(
        'create_membership_order_checkout',
        {
          p_athlete_id: athleteId,
          p_payment_method: data.paymentMethod,
          p_plan_code: data.planCode,
          p_idempotency_key: data.idempotencyKey,
          p_discount_code: data.discountCode || null,
          p_default_price: data.defaultPrice,
          p_manual_price: data.manualPrice ?? null,
          p_manual_payment_channel: data.manualPaymentChannel,
          p_currency: data.currency ?? null,
        },
        'No se pudo crear la orden de afiliacion.',
      ),
    async findMembershipPlan(planCode) {
      const readPlan = async (column) =>
        assertSupabaseResult(
          await client
            .from('membership_plans')
            .select(
              'id, code, family_code, version, collection_mode, active, price, manual_price, wise_price, currency',
            )
            .eq('organization_id', organizationId)
            .eq(column, planCode)
            .eq('active', true)
            .order('version', { ascending: false })
            .limit(1)
            .maybeSingle(),
          'No se pudo validar el plan de afiliacion.',
        )

      // `code` identifica una version inmutable (plu-annual-v2); la UI y los
      // enlaces historicos usan el alias estable de familia (plu-annual).
      // Primero respetamos un code vigente explicito y, si fue retirado o era
      // un alias, resolvemos la ultima version activa de esa familia.
      const plan = (await readPlan('code')) ?? (await readPlan('family_code'))
      if (!plan) return null
      // `wise_price` pertenece a una migración posterior. Mantener esta
      // lectura opcional permite que Mercado Pago y los canales ARS sigan
      // funcionando mientras producción termina de aplicar la migración.
      const wiseResult = await client.from('membership_plans').select('wise_price').eq('id', plan.id).maybeSingle()
      return wiseResult.error ? { ...plan, wise_price: null } : { ...plan, wise_price: wiseResult.data?.wise_price ?? null }
    },
    async findEventPricing(eventSlug) {
      const event = assertSupabaseResult(
        await client
          .from('events')
          .select(
            'id, slug, venue, location, starts_at, price, manual_price, currency, requires_membership, payment_channel_overrides, bank_transfer_alias, bank_transfer_cbu, bank_transfer_holder, bank_transfer_profile_id, mercado_pago_profile_id',
          )
          .eq('organization_id', organizationId)
          .eq('slug', eventSlug)
          .maybeSingle(),
        'No se pudo validar el evento.',
      )
      if (!event) return null
      // Lecturas opcionales: columnas de migraciones que pueden no haber
      // corrido todavía. Sin ellas el checkout sigue, con el precio Wise vacío
      // y el efectivo cobrado en la sede del evento.
      const [wiseResult, cashResult, freezeResult, rulesResult, placesResult] = await Promise.all([
        client.from('events').select('wise_price').eq('id', event.id).maybeSingle(),
        client
          .from('events')
          .select('cash_payment_place, cash_payment_notes')
          .eq('id', event.id)
          .maybeSingle(),
        client.from('events').select('roster_frozen_at').eq('id', event.id).maybeSingle(),
        // `rules.offering`: qué ofrece el evento. Sin lectura = ofrece todo.
        client.from('events').select('rules').eq('id', event.id).maybeSingle(),
        // Direcciones para Maps/Waze (20270102110000).
        client
          .from('events')
          .select('venue_address, cash_payment_address, cash_payment_hours, cash_payment_contact')
          .eq('id', event.id)
          .maybeSingle(),
      ])
      const places = placesResult?.error ? {} : (placesResult?.data ?? {})
      return {
        ...event,
        // Si la lectura de `rules` falla, no se manda la clave: un error de esa
        // columna opcional no puede cerrar la venta. `rules: null` sí cierra,
        // porque es una fila leída sin el interruptor, igual que la RPC.
        ...(rulesResult.error ? {} : { rules: rulesResult.data?.rules ?? null }),
        wise_price: wiseResult.error ? null : (wiseResult.data?.wise_price ?? null),
        cash_payment_place: cashResult.error ? null : (cashResult.data?.cash_payment_place ?? null),
        cash_payment_notes: cashResult.error ? null : (cashResult.data?.cash_payment_notes ?? null),
        roster_frozen_at: freezeResult.error ? null : (freezeResult.data?.roster_frozen_at ?? null),
        venue_address: places.venue_address ?? null,
        cash_payment_address: places.cash_payment_address ?? null,
        cash_payment_hours: places.cash_payment_hours ?? null,
        cash_payment_contact: places.cash_payment_contact ?? null,
      }
    },
    // Precio vigente del combo (afiliación + inscripción) para el preview de
    // cupón: mismo criterio de vigencia (active + ventana starts/ends) que ya
    // aplica create_membership_registration_combo_order_core al validar la
    // oferta antes de crear la orden.
    //
    // Con `athleteId` cae en el paquete de la oferta que ese atleta ya canjeó
    // cuando el evento no tiene combo vigente: una oferta autosuficiente trae
    // su propia afiliación y se cotiza contra la suma de las partes
    // (`athlete_event_offer_bundle`, 20260913100000). Sin `athleteId` el
    // comportamiento es el de siempre — null y 404 — porque el paquete depende
    // de quién tiene la llave.
    async findEventComboOffer(eventSlug, { athleteId = null } = {}) {
      const event = assertSupabaseResult(
        await client
          .from('events')
          .select(
            'id, comboOffer:event_combo_offers(price, manual_price, currency, active, starts_at, ends_at, audience, access_code, financed, archived_at)',
          )
          .eq('organization_id', organizationId)
          .eq('slug', eventSlug)
          .maybeSingle(),
        'No se pudo validar el combo del evento.',
      )
      const offer = Array.isArray(event?.comboOffer) ? event.comboOffer[0] : event?.comboOffer
      // Privado significa habilitado para administración, pero fuera de todo
      // canal comercial. Ni un request directo al checkout puede comprarlo, y
      // ninguna llave lo reabre: es una decisión explícita del panel.
      if (offer?.audience === 'private') return null
      const now = new Date()
      // Un combo archivado no es un combo vigente aunque conserve `active`:
      // 20260914100000 archivó todas las filas sin apagarlas (para que las
      // órdenes viejas sigan legibles), y la RPC del checkout ya filtra por
      // `archived_at is null`. Sin este filtro el preview cotizaba —y
      // anunciaba el precio de— un combo que el alta después rechazaba.
      const usable =
        Boolean(offer?.active) &&
        !offer.archived_at &&
        !(offer.starts_at && new Date(offer.starts_at) > now) &&
        !(offer.ends_at && new Date(offer.ends_at) < now)
      if (!usable) {
        if (!athleteId) return null
        const bundle = await rpc(
          'athlete_event_offer_bundle',
          {
            p_organization_id: organizationId,
            p_athlete_id: athleteId,
            p_event_slug: eventSlug,
          },
          'No se pudo validar el paquete de la oferta.',
        )
        if (!bundle) return null
        return {
          price: bundle.price,
          manualPrice: bundle.manualPrice ?? null,
          currency: bundle.currency,
          // El paquete existe sólo detrás de la llave, y la llave es el propio
          // código de descuento: no hay `access_code` de combo que comparar.
          audience: 'code',
          accessCode: null,
          financed: bundle.financed === true,
        }
      }
      return {
        price: offer.price,
        manualPrice: offer.manual_price,
        currency: offer.currency,
        // `accessCode` no sale de acá hacia ninguna respuesta: sólo lo compara
        // la ruta de checkout antes de crear la orden.
        audience: offer.audience === 'code' ? 'code' : 'public',
        accessCode: offer.access_code ?? null,
        financed: offer.financed === true,
      }
    },
    // `paymentMethod` es el `method` con el que se guardaría la orden
    // (`storagePaymentMethod`), no el medio que eligió el atleta: la RPC lo usa
    // para elegir entre `fixed_price` y `fixed_price_manual`, con el mismo
    // criterio que `resolve_channel_price` usa para el precio de catálogo.
    previewDiscountCode: (athleteId, { code, appliesTo, baseAmount, paymentMethod = null }) =>
      rpc(
        'athlete_preview_discount_code',
        {
          p_organization_id: organizationId,
          p_athlete_id: athleteId,
          p_code: code,
          p_applies_to: appliesTo,
          p_base_amount: baseAmount,
          p_payment_method: paymentMethod,
        },
        'No se pudo validar el código de descuento.',
      ),
    /**
     * Canje de la llave de una oferta exclusiva. NO es una redención: no
     * consume cupo ni escribe importe, sólo registra que este atleta tiene el
     * código (ver la cabecera de 20260902100000). Lo que habilita es la ficha
     * "Oferta exclusiva" de Mi cuenta; el cobro sigue saliendo del checkout.
     *
     * Devuelve `{ unlocked: false, reason }` en vez de fallar: la pantalla
     * necesita distinguir "no existe" de "venció" de "sin cupo".
     */
    unlockOfferCode: (athleteId, code) =>
      rpc(
        'athlete_unlock_offer_code',
        {
          p_organization_id: organizationId,
          p_athlete_id: athleteId,
          p_code: code,
        },
        'No se pudo canjear el código.',
      ),
    redeemPromotionCode: (athleteId, { code, context = {} }) =>
      rpc(
        'athlete_redeem_promotion_code',
        {
          p_organization_id: organizationId,
          p_athlete_id: athleteId,
          p_code: code,
          p_context: context,
        },
        'No se pudo resolver el código.',
      ),
    listOfferUnlocks: (athleteId) =>
      rpc(
        'athlete_list_offer_unlocks',
        {
          p_organization_id: organizationId,
          p_athlete_id: athleteId,
        },
        'No se pudieron leer tus ofertas desbloqueadas.',
      ),
    discountCodeChannelPolicy,
    async discountCodeManualEligibility(code, scope, channel) {
      if (!code || !channel) return false
      const policy = await discountCodeChannelPolicy(code, scope)
      // Un código que sólo destraba transferencia no habilita efectivo: el
      // canal pedido tiene que estar en su lista.
      return policy.manualChannels.includes(channel)
    },
    async createRegistration(athleteId, data) {
      return rpc(
        'create_competition_registration_checkout_v5',
        {
          p_athlete_id: athleteId,
          p_event_slug: data.eventSlug,
          p_division: data.division,
          p_category: data.category,
          p_additional_categories: (data.categories ?? []).slice(1),
          p_bodyweight_kg: data.bodyweightKg,
          p_payment_method: data.paymentMethod,
          p_idempotency_key: data.idempotencyKey,
          p_discount_code: data.discountCode || null,
          p_default_price: data.defaultPrice,
          p_manual_price: data.manualPrice ?? null,
          p_manual_payment_channel: data.manualPaymentChannel,
          p_currency: data.currency ?? null,
          p_declared_weight_class: data.declaredWeightClass,
          p_secondary_division: data.secondaryDivision ?? null,
          p_modalities: data.modalities ?? ['full_power'],
          p_is_first_meet: data.isFirstMeet === true,
          p_competition_best_total_kg: data.competitionBestTotalKg ?? null,
          p_training_best_total_kg: data.trainingBestTotalKg ?? null,
        },
        'No se pudo crear la inscripcion.',
      )
    },
    async createRegistrationCombo(athleteId, data) {
      return rpc(
        'create_membership_registration_combo_checkout_v5',
        {
          p_athlete_id: athleteId,
          p_event_slug: data.eventSlug,
          p_division: data.division,
          p_category: data.category,
          p_additional_categories: (data.categories ?? []).slice(1),
          p_bodyweight_kg: data.bodyweightKg,
          p_payment_method: data.paymentMethod,
          p_idempotency_key: data.idempotencyKey,
          p_default_price: data.defaultPrice,
          p_manual_price: data.manualPrice ?? null,
          p_manual_payment_channel: data.manualPaymentChannel,
          p_discount_code: data.discountCode || null,
          p_currency: data.currency ?? null,
          p_declared_weight_class: data.declaredWeightClass,
          p_secondary_division: data.secondaryDivision ?? null,
          p_modalities: data.modalities ?? ['full_power'],
          p_is_first_meet: data.isFirstMeet === true,
          p_competition_best_total_kg: data.competitionBestTotalKg ?? null,
          p_training_best_total_kg: data.trainingBestTotalKg ?? null,
        },
        'No se pudo crear el combo de afiliacion e inscripcion.',
      )
    },
    async findRegistrationWeightClassContext(registrationId) {
      return assertSupabaseResult(
        await client
          .from('event_registrations')
          .select(
            'id, bodyweight_kg, declared_weight_class, official_weight_class, athlete:athletes(sex), event:events(id, slug, roster_frozen_at)',
          )
          .eq('organization_id', organizationId)
          .eq('id', registrationId)
          .maybeSingle(),
        'No se pudo leer la inscripción.',
      )
    },
    async findRegistrationWeightClassContexts(registrationIds) {
      return assertSupabaseResult(
        await client
          .from('event_registrations')
          .select(
            'id, bodyweight_kg, declared_weight_class, official_weight_class, athlete:athletes(sex), event:events(id, slug, roster_frozen_at)',
          )
          .eq('organization_id', organizationId)
          .in('id', registrationIds),
        'No se pudieron leer las inscripciones.',
      )
    },
    async updateDeclaredWeightClass(registrationId, declaredWeightClass, actor) {
      return assertSupabaseResult(
        await client
          .from('event_registrations')
          .update({
            declared_weight_class: declaredWeightClass,
            declared_weight_class_set_at: new Date().toISOString(),
            declared_weight_class_set_by: actor ?? null,
          })
          .eq('organization_id', organizationId)
          .eq('id', registrationId)
          .select('id, athlete_id, bodyweight_kg, declared_weight_class, official_weight_class')
          .single(),
        'No se pudo guardar la categoría de peso.',
      )
    },
    async updateDeclaredWeightClasses(registrationIds, declaredWeightClass, actor) {
      return assertSupabaseResult(
        await client
          .from('event_registrations')
          .update({
            declared_weight_class: declaredWeightClass,
            declared_weight_class_set_at: new Date().toISOString(),
            declared_weight_class_set_by: actor ?? null,
          })
          .eq('organization_id', organizationId)
          .in('id', registrationIds)
          .select('id, athlete_id, bodyweight_kg, declared_weight_class'),
        'No se pudo guardar la categoría de peso.',
      )
    },
    /** Lo que necesita la importación de la planilla para comparar y validar. */
    async findRegistrationImportContexts(registrationIds) {
      const rows = []
      // `.in()` viaja en la URL: de a tandas para no pasar el límite de PostgREST.
      for (let index = 0; index < registrationIds.length; index += 200) {
        const chunk = registrationIds.slice(index, index + 200)
        const data = assertSupabaseResult(
          await client
            .from('event_registrations')
            .select(
              'id, status, division, secondary_division, category, modalities, bodyweight_kg, declared_weight_class, is_first_meet, competition_best_total_kg, training_best_total_kg, athlete:athletes(full_name, sex), event:events(id, slug, title, roster_frozen_at, rules)',
            )
            .eq('organization_id', organizationId)
            .in('id', chunk),
          'No se pudieron leer las inscripciones.',
        )
        rows.push(...(data ?? []))
      }
      return rows
    },
    // Las modalidades no están bajo el lock de la selección competitiva (solo
    // división, categoría y peso): se corrigen con un update directo y el
    // CHECK de la columna valida la combinación.
    async updateRegistrationDeclaredTotals(registrationId, data) {
      return rpc(
        'staff_set_registration_declared_totals',
        {
          p_registration_id: registrationId,
          p_is_first_meet: data.isFirstMeet === true,
          p_competition_best_total_kg: data.competitionBestTotalKg ?? null,
          p_training_best_total_kg: data.trainingBestTotalKg ?? null,
        },
        'No se pudo guardar el máximo total.',
      )
    },
    async updateRegistrationModalities(registrationId, modalities) {
      return assertSupabaseResult(
        await client
          .from('event_registrations')
          .update({ modalities, updated_at: new Date().toISOString() })
          .eq('organization_id', organizationId)
          .eq('id', registrationId)
          .select('id, modalities')
          .single(),
        'No se pudieron guardar las modalidades.',
      )
    },
    async updateOfficialWeightClass(registrationId, officialWeightClass, actor) {
      return assertSupabaseResult(
        await client
          .from('event_registrations')
          .update({
            official_weight_class: officialWeightClass,
            official_weight_class_set_at: officialWeightClass ? new Date().toISOString() : null,
            official_weight_class_set_by: officialWeightClass ? (actor ?? null) : null,
          })
          .eq('organization_id', organizationId)
          .eq('id', registrationId)
          .select('id, athlete_id, bodyweight_kg, declared_weight_class, official_weight_class')
          .single(),
        'No se pudo guardar la categoría oficial.',
      )
    },
    async updateWeighInBodyweight(registrationId, weighInBodyweightKg, actor) {
      const recorded = weighInBodyweightKg != null
      return assertSupabaseResult(
        await client
          .from('event_registrations')
          .update({
            weigh_in_bodyweight_kg: weighInBodyweightKg,
            weigh_in_recorded_at: recorded ? new Date().toISOString() : null,
            weigh_in_recorded_by: recorded ? (actor ?? null) : null,
          })
          .eq('organization_id', organizationId)
          .eq('id', registrationId)
          .select('id, athlete_id, bodyweight_kg, weigh_in_bodyweight_kg, declared_weight_class')
          .single(),
        'No se pudo guardar el peso del pesaje.',
      )
    },
    async athleteHasFrozenRoster(athleteId) {
      const rows = assertSupabaseResult(
        await client
          .from('event_registrations')
          .select('id, status, event:events(roster_frozen_at)')
          .eq('organization_id', organizationId)
          .eq('athlete_id', athleteId),
        'No se pudo leer el padrón del atleta.',
      )
      return (rows ?? []).some((row) => {
        if (row.status === 'cancelada') return false
        const event = Array.isArray(row.event) ? row.event[0] : row.event
        return Boolean(event?.roster_frozen_at)
      })
    },
    async setEventRosterFrozen(eventSlug, frozen) {
      const event = assertSupabaseResult(
        await client
          .from('events')
          .select('id, slug')
          .eq('organization_id', organizationId)
          .eq('slug', eventSlug)
          .maybeSingle(),
        'No se pudo leer el evento.',
      )
      if (!event) return null
      return assertSupabaseResult(
        await client
          .from('events')
          .update({ roster_frozen_at: frozen ? new Date().toISOString() : null })
          .eq('organization_id', organizationId)
          .eq('id', event.id)
          .select('id, slug, roster_frozen_at')
          .single(),
        'No se pudo cerrar el padrón.',
      )
    },
    // Datos mínimos de contacto para notificar. No usa get_athlete_snapshot
    // porque ese arma el perfil completo con URLs firmadas de foto.
    async findContact(athleteId) {
      return assertSupabaseResult(
        await client
          .from('athletes')
          .select('id, full_name, email, status, email_verified_at')
          .eq('id', athleteId)
          .maybeSingle(),
        'No se pudo leer el atleta.',
      )
    },
    async findCompetitionProfile(athleteId) {
      return assertSupabaseResult(
        await client
          .from('athletes')
          .select(
            'id, full_name, birth_date, phone, country, province, gym, sex, division, category, estimated_weight',
          )
          .eq('id', athleteId)
          .maybeSingle(),
        'No se pudo leer el perfil competitivo.',
      )
    },

    async updateMembershipFile(athleteId, data) {
      const documentId = String(data.documentId ?? '').replace(/[.\-\s]/g, '')
      const taken = assertSupabaseResult(
        await client
          .from('athletes')
          .select('id')
          .eq('document_id', documentId)
          .neq('id', athleteId)
          .maybeSingle(),
        'No se pudo verificar el documento.',
      )
      if (taken?.id) {
        throw new HttpError(409, 'Ese documento ya está en otra cuenta.', { code: 'DOCUMENT_TAKEN' })
      }

      const row = assertSupabaseResult(
        await client
          .from('athletes')
          .update({
            full_name: data.fullName,
            document_id: documentId,
            birth_date: data.birthDate,
            sex: data.sex,
            phone: data.phone,
            country: data.country,
            province: data.province,
            city: data.city,
            updated_at: new Date().toISOString(),
          })
          .eq('id', athleteId)
          .select('*')
          .single(),
        'No se pudo guardar la ficha de afiliación.',
      )
      delete row.password_hash
      return row
    },

  async findProfileCompleteness(athleteId) {
      return assertSupabaseResult(
        await client
          .from('athletes')
          .select(
            'id, full_name, birth_date, sex, country, email, phone, city, province, document_id, street_address, postal_code, gym, division, category, estimated_weight, emergency_contact_name, emergency_contact_phone',
          )
          .eq('id', athleteId)
          .eq('organization_id', organizationId)
          .maybeSingle(),
        'No se pudo leer el perfil.',
      )
    },

    async findProfileCompletenessMany(athleteIds) {
      if (!athleteIds?.length) return []
      return assertSupabaseResult(
        await client
          .from('athletes')
          .select(
            'id, full_name, birth_date, sex, country, email, phone, city, province, document_id, street_address, postal_code, gym, division, category, estimated_weight, emergency_contact_name, emergency_contact_phone',
          )
          .eq('organization_id', organizationId)
          .in('id', athleteIds),
        'No se pudieron leer los perfiles.',
      )
    },

    async listOpenProfileNotices(athleteId) {
      const result = await client
        .from('athlete_profile_notices')
        .select(
          'id, athlete_id, kind, missing_fields, message, created_by, created_at, updated_at, read_at, dismissed_at, resolved_at',
        )
        .eq('athlete_id', athleteId)
        .eq('organization_id', organizationId)
        .is('resolved_at', null)
        .order('updated_at', { ascending: false })
      if (result?.error?.code === MISSING_RELATION_CODE) return []
      return assertSupabaseResult(result, 'No se pudieron leer los avisos de perfil.')
    },

    async upsertProfileNotice({ athleteId, missingFields, message, createdBy }) {
      const existing = assertSupabaseResult(
        await client
          .from('athlete_profile_notices')
          .select('id')
          .eq('athlete_id', athleteId)
          .eq('organization_id', organizationId)
          .is('resolved_at', null)
          .maybeSingle(),
        'No se pudo leer el aviso de perfil.',
      )
      const payload = {
        missing_fields: missingFields,
        message,
        created_by: createdBy ?? null,
        updated_at: new Date().toISOString(),
        read_at: null,
        dismissed_at: null,
      }
      if (existing?.id) {
        return assertSupabaseResult(
          await client
            .from('athlete_profile_notices')
            .update(payload)
            .eq('id', existing.id)
            .eq('organization_id', organizationId)
            .select(
              'id, athlete_id, kind, missing_fields, message, created_by, created_at, updated_at, read_at, dismissed_at, resolved_at',
            )
            .single(),
          'No se pudo actualizar el aviso de perfil.',
        )
      }
      return assertSupabaseResult(
        await client
          .from('athlete_profile_notices')
          .insert({
            organization_id: organizationId,
            athlete_id: athleteId,
            kind: 'profile_incomplete',
            ...payload,
          })
          .select(
            'id, athlete_id, kind, missing_fields, message, created_by, created_at, updated_at, read_at, dismissed_at, resolved_at',
          )
          .single(),
        'No se pudo crear el aviso de perfil.',
      )
    },

    async markProfileNotice(noticeId, athleteId, { read = false, dismissed = false } = {}) {
      const patch = { updated_at: new Date().toISOString() }
      if (read) patch.read_at = new Date().toISOString()
      if (dismissed) {
        patch.dismissed_at = new Date().toISOString()
        patch.read_at = patch.read_at ?? new Date().toISOString()
      }
      const row = assertSupabaseResult(
        await client
          .from('athlete_profile_notices')
          .update(patch)
          .eq('id', noticeId)
          .eq('athlete_id', athleteId)
          .eq('organization_id', organizationId)
          .is('resolved_at', null)
          .select(
            'id, athlete_id, kind, missing_fields, message, created_by, created_at, updated_at, read_at, dismissed_at, resolved_at',
          )
          .maybeSingle(),
        'No se pudo actualizar el aviso de perfil.',
      )
      if (!row) throw new HttpError(404, 'No se encontró el aviso.')
      return row
    },

    async resolveOpenProfileNotices(athleteId) {
      return assertSupabaseResult(
        await client
          .from('athlete_profile_notices')
          .update({
            resolved_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('athlete_id', athleteId)
          .eq('organization_id', organizationId)
          .is('resolved_at', null)
          .select('id'),
        'No se pudieron cerrar los avisos de perfil.',
      )
    },

    verifyEmail: (athleteId) =>
      rpc('verify_athlete_email', { p_athlete_id: athleteId }, 'No se pudo verificar el correo.'),

    storeEmailOtp: (athleteId, codeHash, expiresAt) =>
      rpc(
        'store_athlete_email_otp',
        {
          p_athlete_id: athleteId,
          p_code_hash: codeHash,
          p_expires_at: expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt,
        },
        'No se pudo guardar el código de verificación.',
      ),

    // «Entrar con un código por mail» (20280202100000_athlete_login_codes.sql).
    issueLoginCode: (athleteId, codeHash, expiresAt) =>
      rpc(
        'issue_athlete_login_code',
        {
          p_athlete_id: athleteId,
          p_code_hash: codeHash,
          p_expires_at: expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt,
        },
        'No se pudo guardar el código de ingreso.',
      ),

    consumeLoginCode: (athleteId, codeHash, maxAttempts) =>
      rpc(
        'consume_athlete_login_code',
        { p_athlete_id: athleteId, p_code_hash: codeHash, p_max_attempts: maxAttempts },
        'No se pudo validar el código de ingreso.',
      ),

    verifyEmailWithOtp: (athleteId, codeHash, maxAttempts = 8) =>
      rpc(
        'verify_athlete_email_with_otp',
        {
          p_athlete_id: athleteId,
          p_code_hash: codeHash,
          p_max_attempts: maxAttempts,
        },
        'No se pudo verificar el código.',
      ),

    async findEventSummary(eventId) {
      const withLead = await client
        .from('events')
        .select('id, title, slug, starts_at, venue, ticket_reveal_lead_minutes')
        .eq('id', eventId)
        .maybeSingle()
      if (!withLead.error) return withLead.data ?? null
      if (!isMissingSchemaColumn(withLead.error)) {
        return assertSupabaseResult(withLead, 'No se pudo leer el evento.')
      }
      return assertSupabaseResult(
        await client
          .from('events')
          .select('id, title, slug, starts_at, venue')
          .eq('id', eventId)
          .maybeSingle(),
        'No se pudo leer el evento.',
      )
    },
    /**
     * Datos mínimos de una orden para decidir antes de tocarla. La ruta necesita
     * el `concept` para saber qué interruptor de validación la cubre, y devolver
     * 409 sin haber intentado la RPC.
     */
    async paymentOrderSummary(orderId) {
      return assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select('id, concept, method, status')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
    },
    async approvePayment(orderId, actor = null, { overrideReason = null } = {}) {
      const order = assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select('method,status,payment_proof_path,manual_payment_channel,concept')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order) throw new HttpError(404, 'Orden no encontrada.')
      if (order.method === 'mercado_pago') {
        throw new HttpError(400, 'Mercado Pago solo se acredita por webhook.')
      }
      await assertOrderStillHasRegistration(orderId, order.concept)
      // `p_actor` viaja hasta domain_audit_logs: sin él la aprobación manual
      // queda registrada sin responsable, que es justo lo que hay que poder
      // reconstruir ante un reclamo. `p_override_reason` habilita acreditar
      // transferencia/Wise sin comprobante con motivo auditado (no efectivo).
      const trimmedOverride =
        typeof overrideReason === 'string' ? overrideReason.trim() || null : null
      const hasProof =
        typeof order.payment_proof_path === 'string' && order.payment_proof_path.trim().length > 0
      const isCashPayment = order.manual_payment_channel === 'cash_pitbull'
      if (!hasProof && !isCashPayment && !trimmedOverride) {
        throw new HttpError(
          409,
          'Para aprobar una transferencia sin comprobante hay que indicar un motivo.',
        )
      }

      // El motivo es opcional en la firma nueva. Omitirlo cuando no existe
      // permite que una base que todavía conserva la firma de dos parámetros
      // siga aprobando órdenes con comprobante, mientras la migración termina
      // de propagarse. Nunca se usa esa compatibilidad para un override sin
      // comprobante: ese caso requiere la RPC nueva y su auditoría.
      const approvalArgs = {
        p_order_id: orderId,
        p_actor: actor,
      }
      if (trimmedOverride) approvalArgs.p_override_reason = trimmedOverride
      return rpc(
        'approve_athlete_payment_order',
        approvalArgs,
        'No se pudo aprobar el pago.',
      )
    },
    /**
     * Acreditación manual de una orden que el proveedor dio por perdida. Es la
     * única vía para tocar una orden de Mercado Pago a mano, y existe justamente
     * porque `approvePayment` se niega a hacerlo: cuando MP marca rechazado o
     * cancelado pero el dinero entró igual, la orden quedaba muerta y el socio
     * sin afiliación. Deja el intento fallido del proveedor intacto y suma un
     * asiento contable propio, así el reporte financiero incluye ese cobro.
     */
    async forceSettlePayment(orderId, { reason, reference = null } = {}, actor = null) {
      const order = assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select('status, concept')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order) throw new HttpError(404, 'Orden no encontrada.')
      await assertOrderStillHasRegistration(orderId, order.concept)
      return rpc(
        'staff_force_settle_payment_order',
        {
          p_order_id: orderId,
          p_actor: actor,
          p_reason: reason,
          p_reference: reference,
        },
        'No se pudo acreditar el pago a mano.',
      )
    },
    async setRegistrationStatus(registrationId, status, reason, actor = null, channel = null) {
      return rpc(
        'staff_set_registration_status',
        {
          p_registration_id: registrationId,
          p_status: status,
          p_actor: actor,
          p_reason: reason,
          // Opcional acá y obligatorio en la afiliación a propósito: una
          // inscripción se pone en 'observada' por razones que no tienen ningún
          // canal de cobro detrás. El canal se pide cuando hay plata que
          // atribuir, no por simetría.
          p_channel: channel,
        },
        'No se pudo cambiar el estado de la inscripción.',
      )
    },
    /**
     * Datos mínimos para armar el mail manual de aviso de cancelación o de
     * recordatorio: contacto del atleta, evento y el motivo que ya quedó
     * asentado al cancelar. No usa get_athlete_snapshot por lo mismo que
     * `findContact` — acá alcanza con lo que entra en el mail.
     */
    async findRegistrationsForNotification(registrationIds) {
      if (!registrationIds?.length) return []
      return assertSupabaseResult(
        await client
          .from('event_registrations')
          .select(
            `
              id, status, updated_at, manual_override_reason, manual_override_at,
              athlete:athletes(id, full_name, email),
              event:events(id, title, slug, starts_at, venue)
            `,
          )
          .eq('organization_id', organizationId)
          .in('id', registrationIds),
        'No se pudieron leer las inscripciones.',
      )
    },
    /**
     * Observaciones sobre una inscripción o una afiliación.
     *
     * Existen aparte del cambio de estado porque son otra cosa: anotar "el pago
     * llegó a nombre del padre" no debería costar una corrección de estado, que
     * es lo que pasaba cuando el único lugar donde escribir era el motivo del
     * diálogo. El motivo de un cambio de estado sigue entrando al mismo hilo
     * (lo asienta la RPC), así que las dos formas de dejar algo escrito se leen
     * juntas y en orden.
     */
    async addObservation(entityType, entityId, body, actor = null) {
      return rpc(
        'staff_add_observation',
        {
          p_entity_type: entityType,
          p_entity_id: entityId,
          p_body: body,
          p_actor: actor,
        },
        'No se pudo guardar la observación.',
      )
    },
    async deleteObservation(observationId, actor = null) {
      return rpc(
        'staff_delete_observation',
        { p_observation_id: observationId, p_actor: actor },
        'No se pudo borrar la observación.',
      )
    },
    /**
     * El hilo de un lote de entidades en una sola consulta: la lista del panel
     * muestra hasta 200 filas y pedir el historial de cada una sería 200
     * roundtrips contra una instancia que tiene 15 slots de pooler.
     */
    async listObservations(entityType, entityIds, { limitPerEntity = 50 } = {}) {
      const ids = [...new Set((entityIds ?? []).filter(Boolean))]
      if (!ids.length) return []
      return (
        (await rpc(
          'list_domain_observations',
          {
            p_entity_type: entityType,
            p_entity_ids: ids,
            p_limit_per_entity: limitPerEntity,
          },
          'No se pudieron leer las observaciones.',
        )) ?? []
      )
    },
    async rejectPayment(orderId, reason = null, actor = null) {
      const order = assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select('method,status')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order) throw new HttpError(404, 'Orden no encontrada.')
      if (order.method === 'mercado_pago') {
        throw new HttpError(400, 'Mercado Pago solo se rechaza por webhook.')
      }
      return rpc(
        'reject_athlete_payment_order',
        {
          p_order_id: orderId,
          p_reason: reason,
          p_actor: actor,
        },
        'No se pudo rechazar el pago.',
      )
    },

    /**
     * Revisión de transferencias (20271212100000). Las tres salidas que le
     * faltaban a Finanzas además de aprobar y rechazar. Las guardas viven en la
     * RPC y viajan con errcode propio (PLU31/32/34/35/36 → 409).
     */
    cancelPaymentOrderByStaff: (orderId, reason, actor) =>
      rpc(
        'staff_cancel_athlete_payment_order',
        { p_order_id: orderId, p_actor: actor, p_reason: reason },
        'No se pudo cancelar la orden.',
      ),
    flagPaymentProof: (orderId, reason, actor) =>
      rpc(
        'staff_flag_athlete_payment_proof',
        { p_order_id: orderId, p_actor: actor, p_reason: reason },
        'No se pudo marcar el comprobante.',
      ),
    revokePaymentApproval: (orderId, { reason, flagProof = false }, actor) =>
      rpc(
        'staff_revoke_athlete_payment_approval',
        {
          p_order_id: orderId,
          p_actor: actor,
          p_reason: reason,
          p_flag_proof: flagProof === true,
        },
        'No se pudo anular la aprobación.',
      ),
    paymentReviewContext: (orderId) =>
      rpc(
        'staff_athlete_payment_review_context',
        { p_order_id: orderId },
        'No se pudo leer el contexto de la orden.',
      ),
    /** Huella del comprobante (best-effort, no lanza). Ver paymentProofFingerprint.js. */
    fingerprintPaymentProof: (path, options) =>
      recordProofFingerprint(client, { bucket: PAYMENT_PROOF_BUCKET, path }, options),

    /**
     * Órdenes de atleta (afiliación, inscripción, combo) para la bandeja de
     * Finanzas. Hasta ahora la única forma de llegar a una era entrar atleta
     * por atleta desde el padrón.
     *
     * `channel` separa efectivo de transferencia: se validan distinto (el
     * efectivo se cobra en la puerta y no deja adjunto; la transferencia se
     * acredita contra comprobante), y mezclados obligaban a recorrer la bandeja
     * entera para encontrar las que sí se podían cerrar.
     *
     * `sort` ordena la cola de trabajo: `aging` prioriza lo declarado más
     * viejo (quien avisó primero lleva más tiempo esperando) y `financing_due`
     * ordena la deuda financiada por vencimiento — el riesgo del club es la
     * que vence primero, no la última creada.
     */
    /**
     * Órdenes de INSCRIPCIÓN de un evento. Cuelgan del evento por
     * `event_registrations.payment_order_id`. Excluye los combos a propósito: incluyen
     * la afiliación, que es ingreso de PLU y no del organizador.
     */
    async listRegistrationOrdersForEvent(eventId, { limit = 200 } = {}) {
      const registrations = assertSupabaseResult(
        await client
          .from('event_registrations')
          .select('payment_order_id')
          .eq('event_id', eventId)
          .not('payment_order_id', 'is', null)
          .limit(2000),
        'No se pudieron leer las inscripciones del evento.',
      )
      const ids = [...new Set((registrations ?? []).map((row) => row.payment_order_id))]
      if (ids.length === 0) return []
      return assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select(PAYMENT_ORDER_LIST_COLUMNS)
          .eq('organization_id', organizationId)
          .eq('concept', 'registration')
          .in('id', ids)
          .order('created_at', { ascending: false })
          .limit(limit),
        'No se pudieron leer las órdenes de inscripción del evento.',
      )
    },

    async listPaymentOrders(filters = {}) {
      const { sort = 'recent', limit = 100, all = false } = filters
      const build = () => {
        let query = client
          .from('athlete_payment_orders')
          // Lista explícita en lugar de `*`: la bandeja pide hasta 200 filas y
          // `*` arrastraba el idempotency key, la organización y las marcas de
          // preferencia de Mercado Pago, que esta pantalla no usa.
          .select(paymentOrderColumns(PAYMENT_ORDER_LIST_COLUMNS, filters))
          .eq('organization_id', organizationId)

        // El orden por defecto conserva la cronología inversa de siempre; los
        // otros dos son órdenes de trabajo. En PostgREST el segundo criterio
        // desempata, y `nullsFirst: false` manda lo sin-declarar al final en
        // `aging` y lo sin-plazo al final en `financing_due`.
        if (sort === 'aging') {
          query = query
            .order('manual_payment_declared_at', { ascending: true, nullsFirst: false })
            .order('created_at', { ascending: false })
        } else if (sort === 'financing_due') {
          query = query
            .order('financed_payment_due_at', { ascending: true, nullsFirst: false })
            .order('created_at', { ascending: false })
        } else {
          query = query.order('created_at', { ascending: false })
        }
        // Desempate estable: la exportación pagina y no puede repetir ni saltear filas.
        query = query.order('id', { ascending: true })
        return applyPaymentOrderFilters(query, filters)
      }

      // Exportación: el filtro completo, paginado, sin el tope de la bandeja.
      if (all) {
        const result = await fetchAllRows(build)
        const rows = assertSupabaseResult(result, 'No se pudieron leer las órdenes de pago.')
        return rows.slice(0, ORDER_EXPORT_MAX).map(stripEventJoin)
      }
      // Mismo patrón que auditoría: el builder de PostgREST hay que awaitedarlo
      // antes de assertSupabaseResult, si no `data` queda undefined.
      const rows = assertSupabaseResult(
        await build().limit(limit),
        'No se pudieron leer las órdenes de pago.',
      )
      return rows.map(stripEventJoin)
    },

    /**
     * Totales del filtro completo de la bandeja (no de las 200 filas que se
     * listan): cuántas órdenes y cuánta plata, por estado y por moneda.
     */
    async paymentOrderTotals(filters = {}) {
      const result = await fetchAllRows(() =>
        applyPaymentOrderFilters(
          client
            .from('athlete_payment_orders')
            .select(paymentOrderColumns('id, status, amount, currency', filters))
            .eq('organization_id', organizationId)
            .order('id', { ascending: true }),
          filters,
        ),
      )
      return summarizeOrderTotals(
        assertSupabaseResult(result, 'No se pudieron sumar las órdenes de pago.'),
      )
    },

    /**
     * Comprobante de transferencia. Espejo del flujo de entradas: el backend
     * firma la subida contra `<orderId>/` y la RPC valida que la orden sea del
     * atleta con sesión activa antes de registrar la ruta.
     */
    async createPaymentProofUpload(athleteId, orderId, fileName) {
      const order = assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select('id, athlete_id, method, status, expires_at')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order || order.athlete_id !== athleteId) throw new HttpError(404, 'Orden no encontrada.')
      if (order.method !== 'manual_link')
        throw new HttpError(400, 'La orden no admite comprobante.')
      if (!['pendiente', 'validacion_manual'].includes(order.status)) {
        throw new HttpError(409, 'La orden ya no admite comprobantes.')
      }
      if (order.expires_at && new Date(order.expires_at) < new Date()) {
        throw new HttpError(
          409,
          'La ventana para adjuntar el comprobante venció. Generá una nueva orden.',
        )
      }

      const safeName = String(fileName)
        .replace(/[^\w.\-()+ ]/g, '_')
        .slice(0, 120)
      const path = `${orderId}/${Date.now()}-${safeName}`
      const signed = assertSupabaseResult(
        await client.storage.from(PAYMENT_PROOF_BUCKET).createSignedUploadUrl(path),
        'No se pudo preparar el comprobante.',
      )
      return { path, token: signed.token }
    },
    registerPaymentProof: (athleteId, orderId, proofPath, notes) =>
      rpc(
        'register_athlete_payment_proof',
        {
          p_order_id: orderId,
          p_athlete_id: athleteId,
          p_proof_path: proofPath,
          p_notes: notes || null,
        },
        'No se pudo registrar el comprobante.',
      ),
    confirmManualPayment: (athleteId, orderId) =>
      rpc(
        'athlete_confirm_manual_payment',
        {
          p_order_id: orderId,
          p_athlete_id: athleteId,
        },
        'No se pudo registrar el aviso de pago.',
      ),
    /**
     * Cierra una orden abierta a pedido del atleta y le devuelve el cupón, para
     * que pueda abrir otra por el medio que quiera (20261020100000).
     *
     * Los rechazos viajan con errcode propio (PLU31..PLU34) porque la pantalla
     * tiene que decir cuál es: "ya está pagada" y "tiene comprobante en
     * revisión" son salidas distintas para el atleta.
     */
    cancelOpenOrder: (athleteId, orderId) =>
      rpc(
        'athlete_cancel_payment_order',
        {
          p_athlete_id: athleteId,
          p_order_id: orderId,
        },
        'No se pudo cancelar la orden.',
      ),
    /**
     * La otra mitad del financiamiento: quedar habilitado sin declarar un pago
     * que todavía no se hizo (20260926100000). No es un alias de la de arriba —
     * no marca pago declarado ni manda la orden a validación— así que Finanzas
     * no recibe nada que revisar hasta que la persona pague de verdad.
     */
    deferFinancedPayment: (athleteId, orderId) =>
      rpc(
        'athlete_defer_financed_payment',
        {
          p_order_id: orderId,
          p_athlete_id: athleteId,
        },
        'No se pudo activar el pago diferido.',
      ),
    async paymentProofUrl(orderId) {
      const order = assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select('payment_proof_path')
          .eq('id', orderId)
          .eq('organization_id', organizationId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order?.payment_proof_path) throw new HttpError(404, 'La orden no tiene comprobante.')
      // URL estable al proxy autenticado: el browser cachea y el lote de la
      // bandeja ya no dispara createSignedUrls (egress + trabajo de Storage).
      return `/api/athletes/admin/payment-orders/${orderId}/proof`
    },

    async paymentProofPath(orderId) {
      const order = assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select('payment_proof_path')
          .eq('id', orderId)
          .eq('organization_id', organizationId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order?.payment_proof_path) throw new HttpError(404, 'La orden no tiene comprobante.')
      return order.payment_proof_path
    },

    /**
     * Contadores de la bandeja de validación, calculados en la base.
     *
     * Los chips los armaba el navegador sobre las 200 filas que traía la
     * lectura, así que a partir de la orden 201 los números eran mentira: decía
     * "12 pendientes" porque las otras nunca habían viajado. Acá se cuenta
     * sobre la tabla entera y sin transferir filas (`head: true`).
     *
     * El importe abierto sí necesita los montos, pero sólo de las órdenes que
     * esperan decisión — que es un conjunto acotado por definición: si crece,
     * es justamente el problema que la pantalla tiene que mostrar.
     */
    async paymentOrderCounts() {
      const scoped = () =>
        client
          .from('athlete_payment_orders')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', organizationId)

      const [
        openResponse,
        manualResponse,
        financedResponse,
        rejectedResponse,
        approvedResponse,
        totalResponse,
        openAmounts,
        approvedAmounts,
      ] = await Promise.all([
        scoped().in('status', OPEN_PAYMENT_ORDER_STATUSES),
        scoped().eq('status', 'validacion_manual'),
        scoped()
          .in('status', OPEN_PAYMENT_ORDER_STATUSES)
          .eq('financing_allowed', true)
          .not('financed_entitlements_at', 'is', null),
        scoped().eq('status', 'rechazado'),
        scoped().eq('status', 'aprobado'),
        scoped(),
        client
          .from('athlete_payment_orders')
          .select('amount, currency')
          .eq('organization_id', organizationId)
          .in('status', OPEN_PAYMENT_ORDER_STATUSES)
          .limit(OPEN_AMOUNT_SAMPLE_LIMIT),
        // Cobrado del dashboard: mismo techo de muestra que lo abierto. Sin
        // esto el hero sumaba solo el snapshot acotado y quedaba chico frente
        // a `openAmount` de la base.
        client
          .from('athlete_payment_orders')
          .select('amount, currency')
          .eq('organization_id', organizationId)
          .eq('status', 'aprobado')
          .limit(OPEN_AMOUNT_SAMPLE_LIMIT),
      ])

      for (const response of [
        openResponse,
        manualResponse,
        financedResponse,
        rejectedResponse,
        approvedResponse,
        totalResponse,
      ]) {
        assertSupabaseResult(response, 'No se pudieron contar las órdenes de pago.')
      }
      const amounts = assertSupabaseResult(openAmounts, 'No se pudo sumar lo pendiente de cobro.')
      const collected = assertSupabaseResult(
        approvedAmounts,
        'No se pudo sumar lo cobrado.',
      )

      const sumByCurrency = (rows) => {
        const totals = {}
        for (const row of rows ?? []) {
          const code = String(row.currency || 'ARS').toUpperCase()
          totals[code] = (totals[code] ?? 0) + (Number(row.amount) || 0)
        }
        return totals
      }
      const openAmountByCurrency = sumByCurrency(amounts)
      const approvedAmountByCurrency = sumByCurrency(collected)

      return {
        pending: openResponse.count ?? 0,
        validacion_manual: manualResponse.count ?? 0,
        financed: financedResponse.count ?? 0,
        rechazado: rejectedResponse.count ?? 0,
        aprobado: approvedResponse.count ?? 0,
        all: totalResponse.count ?? 0,
        // Pesos argentinos como moneda base (nunca mezclamos USD con ARS).
        openAmount: openAmountByCurrency.ARS ?? 0,
        openAmountByCurrency,
        // El importe queda truncado si hay más órdenes abiertas que la muestra:
        // la pantalla lo dice en vez de mostrar un total que no es el total.
        openAmountTruncated: (openResponse.count ?? 0) > (amounts?.length ?? 0),
        approvedAmount: approvedAmountByCurrency.ARS ?? 0,
        approvedAmountByCurrency,
        approvedAmountTruncated: (approvedResponse.count ?? 0) > (collected?.length ?? 0),
      }
    },

    /**
     * URLs estables de comprobantes para la bandeja. No firma Storage: el
     * binario lo sirve GET /admin/payment-orders/:id/proof con cookie de staff.
     */
    async paymentProofUrls(orderIds = []) {
      const ids = [...new Set(orderIds.filter(Boolean))].slice(0, PAYMENT_PROOF_BATCH_LIMIT)
      if (ids.length === 0) return {}

      const rows = assertSupabaseResult(
        await client
          .from('athlete_payment_orders')
          .select('id, payment_proof_path')
          .eq('organization_id', organizationId)
          .in('id', ids),
        'No se pudieron leer las órdenes.',
      )
      const withProof = (rows ?? []).filter((row) => row.payment_proof_path)
      return Object.fromEntries(
        withProof.map((row) => [row.id, `/api/athletes/admin/payment-orders/${row.id}/proof`]),
      )
    },

    /** Credencial de un socio para el panel: QR, vigencia y datos de emisión. */
    async membershipCredential(membershipId) {
      const membership = assertSupabaseResult(
        await client
          .from('memberships')
          // `credential_token` viaja acá porque es el QR que el socio tiene de
          // verdad: el `qr_token` de la afiliación quedó solo para las cards
          // emitidas con el modelo anterior.
          .select('*, athlete:athletes(id, full_name, document_id, email, credential_token)')
          .eq('id', membershipId)
          .eq('organization_id', organizationId)
          .maybeSingle(),
        'No se pudo leer la afiliación.',
      )
      if (!membership) throw new HttpError(404, 'Afiliación no encontrada.')
      return membership
    },

    async findMembershipCertificateSource(athleteId) {
      const athlete = assertSupabaseResult(
        await client
          .from('athletes')
          .select('id, full_name, document_id, credential_token')
          .eq('id', athleteId)
          .eq('organization_id', organizationId)
          .maybeSingle(),
        'No se pudo leer el perfil.',
      )
      if (!athlete) return null
      const memberships = assertSupabaseResult(
        await client
          .from('memberships')
          .select('id, status, start_date, expiration_date, member_code')
          .eq('athlete_id', athleteId)
          .eq('organization_id', organizationId),
        'No se pudieron leer las afiliaciones.',
      )
      return { athlete, memberships: memberships ?? [] }
    },

    async recordMembershipCertificateIssued({ athleteId, membershipId, memberCode }) {
      assertSupabaseResult(
        await client.from('domain_audit_logs').insert({
          organization_id: organizationId,
          action: 'membership_certificate.issued',
          entity_type: 'membership',
          entity_id: String(membershipId),
          actor_type: 'athlete',
          actor_id: String(athleteId),
          metadata: { memberCode: memberCode ?? null },
        }),
        'No se pudo registrar la constancia.',
      )
    },

    rotateMembershipQrToken: (membershipId, actor) =>
      rpc(
        'staff_rotate_membership_qr_token',
        {
          p_membership_id: membershipId,
          p_actor: actor,
        },
        'No se pudo rotar el código de la credencial.',
      ),

    /**
     * Distingue alta de renovación para el copy del mail de confirmación:
     * `memberships` tiene una fila por año (`unique(athlete_id, year)`), así
     * que "primera afiliación" es que no exista ninguna otra fila del atleta.
     */
    async isFirstMembership(athleteId, membershipId) {
      // `assertSupabaseResult` devuelve solo `.data` (null con `head: true`);
      // acá lo que importa es `.count`, así que se lee de la respuesta cruda.
      const response = await client
        .from('memberships')
        .select('id', { count: 'exact', head: true })
        .eq('athlete_id', athleteId)
        .neq('id', membershipId)
      assertSupabaseResult(response, 'No se pudo verificar el historial de afiliación.')
      return (response.count ?? 0) === 0
    },

    // Activación/baja manual: los casos sin cobro (cortesía, canje, corrección)
    // no pasan por la aprobación de una orden de pago.
    //
    // `reason` y `channel` no son opcionales aunque la firma los deje al final:
    // la RPC de 3 argumentos ahora falla a propósito (ver 20260910100000). Era
    // la única puerta manual del dominio que no pedía motivo, y por eso las
    // afiliaciones activadas a mano eran las únicas que no se podían explicar.
    setMembershipStatus: (membershipId, status, actor, reason, channel = null) =>
      rpc(
        'staff_set_membership_status',
        {
          p_membership_id: membershipId,
          p_status: status,
          p_actor: actor,
          p_reason: reason,
          p_channel: channel,
        },
        'No se pudo actualizar el estado de la afiliación.',
      ),

    // La credencial vigente cuelga del atleta, no del período de afiliación
    // (ver 20260806140000): rotar acá es lo que invalida la card impresa.
    deleteMembership: (membershipId, actor) =>
      rpc(
        'delete_membership',
        {
          p_membership_id: membershipId,
          p_actor: actor,
        },
        'No se pudo eliminar la afiliación.',
      ),
    /**
     * Borra la inscripción y, si su orden de inscripción seguía abierta, la
     * cancela: una orden viva sin inscripción después se podía aprobar y quedaba
     * un cobro sin inscripción. Solo órdenes manuales de concepto inscripción
     * (un combo también paga la afiliación; Mercado Pago se cierra por la
     * pasarela). Cancelar es best-effort: el borrado ya ocurrió y la aprobación
     * igual queda bloqueada por `assertOrderStillHasRegistration`.
     */
    async deleteRegistration(registrationId, actor) {
      const registration = assertSupabaseResult(
        await client
          .from('event_registrations')
          .select('payment_order_id')
          .eq('id', registrationId)
          .maybeSingle(),
        'No se pudo leer la inscripción.',
      )
      const deleted = await rpc(
        'delete_event_registration',
        {
          p_registration_id: registrationId,
          p_actor: actor,
        },
        'No se pudo eliminar la inscripción.',
      )
      const orderId = registration?.payment_order_id
      if (!orderId) return deleted
      try {
        const order = assertSupabaseResult(
          await client
            .from('athlete_payment_orders')
            .select('id, concept, method, status')
            .eq('id', orderId)
            .maybeSingle(),
          'No se pudo leer la orden.',
        )
        if (
          order?.concept !== 'registration' ||
          order.method !== 'manual_link' ||
          !CANCELLABLE_PAYMENT_ORDER_STATUSES.has(order.status)
        ) {
          return deleted
        }
        await rpc(
          'staff_cancel_athlete_payment_order',
          {
            p_order_id: orderId,
            p_actor: actor,
            p_reason: 'Se eliminó la inscripción de esta orden.',
          },
          'No se pudo cancelar la orden.',
        )
        return { ...deleted, cancelledPaymentOrderId: orderId }
      } catch (error) {
        console.warn(
          '[registrations] inscripción borrada con la orden abierta',
          orderId,
          error?.message,
        )
        return { ...deleted, openPaymentOrderId: orderId }
      }
    },
    setRegistrationPublicVisibility: (registrationId, publicVisible, actor) =>
      rpc(
        'staff_set_registration_public_visibility',
        {
          p_registration_id: registrationId,
          p_public_visible: publicVisible,
          p_actor: actor,
        },
        'No se pudo actualizar la visibilidad de la inscripción.',
      ),
    correctRegistrationCompetition: (registrationId, data, actor) =>
      rpc(
        'staff_correct_registration_competition',
        {
          p_registration_id: registrationId,
          p_division: data.division,
          p_category: data.category,
          p_bodyweight_kg: data.bodyweightKg,
          p_actor: actor,
        },
        'No se pudo corregir la inscripción.',
      ),

    // `actorType` sólo viaja cuando no es staff: así la rotación del panel no
    // depende de que la base ya tenga la firma de 3 argumentos.
    rotateAthleteCredentialToken: (athleteId, actor, actorType = null) =>
      rpc(
        'staff_rotate_athlete_credential_token',
        {
          p_athlete_id: athleteId,
          p_actor: actor,
          ...(actorType ? { p_actor_type: actorType } : {}),
        },
        'No se pudo rotar la credencial del atleta.',
      ),

    /**
     * Código XXX-XXX del atleta (20280112100000): alias dictable de su
     * `credential_token`. Sólo para el titular. Sin la migración, null: la
     * cuenta sigue mostrando el número de socio.
     */
    async getAthleteGateCode(athleteId) {
      const result = await client
        .from('athlete_gate_codes')
        .select('gate_code')
        .eq('athlete_id', athleteId)
        .maybeSingle()
      if (result.error && (isMissingRelation(result.error) || result.error.code === '42P01')) return null
      const row = assertSupabaseResult(result, 'No se pudo leer el código de puerta.')
      return row?.gate_code ?? null
    },

    /**
     * La puerta traduce el código dictado al token del QR del atleta. Devuelve
     * sólo el token: los derechos se resuelven después, como con el QR.
     */
    async findCredentialTokenByGateCode(gateCode) {
      const result = await client
        .from('athlete_gate_codes')
        .select('athlete:athletes(credential_token)')
        .eq('gate_code', gateCode)
        .maybeSingle()
      if (result.error && (isMissingRelation(result.error) || result.error.code === '42P01')) return null
      const row = assertSupabaseResult(result, 'No se pudo resolver el código de puerta.')
      return row?.athlete?.credential_token ?? null
    },

    /**
     * Proyección de credencial para el scanner de staff: la pública no trae
     * documento (el member_code es enumerable), pero en la puerta el operador
     * tiene que cotejar el DNI físico.
     */
    staffCredential: async (code, eventSlug) => {
      const candidates = memberCodeLookupCandidates(code)
      const list = candidates.length > 0 ? candidates : [String(code ?? '')]
      let lastError = new HttpError(404, 'No se pudo leer la credencial.')
      for (const candidate of list) {
        try {
          return await rpc(
            'staff_get_membership_by_code_or_token',
            {
              p_code: candidate,
              p_event_slug: eventSlug ?? null,
            },
            'No se pudo leer la credencial.',
          )
        } catch (error) {
          lastError = error
          if (!(error instanceof HttpError) || error.status !== 404) throw error
        }
      }
      throw lastError
    },

    async registerPhoto(athleteId, photoPath) {
      const current = assertSupabaseResult(
        await client.from('athletes').select('photo_path').eq('id', athleteId).maybeSingle(),
        'No se pudo leer la foto actual.',
      )
      const row = await rpc(
        'register_athlete_photo',
        {
          p_athlete_id: athleteId,
          p_photo_path: photoPath,
        },
        'No se pudo actualizar la foto.',
      )
      if (current?.photo_path && current.photo_path !== photoPath) {
        forgetPortraitCache(current.photo_path)
        const removal = await client.storage.from(PHOTO_BUCKET).remove([current.photo_path])
        if (removal.error)
          console.warn('No se pudo borrar la foto anterior:', removal.error.message)
      }
      if (photoPath) forgetPortraitCache(photoPath)
      attachPortraitUrls({ athlete: row })
      return row
    },
    async createPhotoUpload(athleteId, { fileName }) {
      const safeName = String(fileName)
        .replace(/[^\w.\-()+ ]/g, '_')
        .slice(0, 120)
      // Extensión webp favorece el cache inmutable del CDN/browser.
      const path = `${athleteId}/${Date.now()}-${safeName}`
      const signed = assertSupabaseResult(
        await client.storage.from(PHOTO_BUCKET).createSignedUploadUrl(path),
        'No se pudo preparar la carga de la foto.',
      )
      return { path, token: signed.token, cacheControl: '31536000' }
    },

    /**
     * Postulación al Cuerpo de Staff: dos archivos por postulante (foto de
     * perfil, certificado de antecedentes), subidos antes de que la
     * postulación exista como fila — por eso la ruta cuelga de
     * `<athleteId>/<purpose>/`, no de un id de postulación.
     */
    async createStaffApplicationUpload(athleteId, purpose, fileName) {
      const safeName = String(fileName)
        .replace(/[^\w.\-()+ ]/g, '_')
        .slice(0, 120)
      const path = `${athleteId}/${purpose}/${Date.now()}-${safeName}`
      const signed = assertSupabaseResult(
        await client.storage.from(STAFF_APPLICATION_BUCKET).createSignedUploadUrl(path),
        'No se pudo preparar la carga del archivo.',
      )
      return { path, token: signed.token }
    },

    submitStaffApplication: (athleteId, data) =>
      rpc(
        'submit_staff_application',
        {
          p_athlete_id: athleteId,
          p_first_name: data.firstName,
          p_last_name: data.lastName,
          p_document_id: data.documentId,
          p_birth_date: data.birthDate,
          p_street_address: data.streetAddress,
          p_city: data.city,
          p_province: data.province,
          p_postal_code: data.postalCode,
          p_email: data.email,
          p_phone: data.phone,
          p_staff_body: data.staffBody,
          p_technical_training_status: data.technicalTrainingStatus ?? null,
          p_shirt_size: data.shirtSize,
          p_photo_path: data.photoPath,
          p_background_check_path: data.backgroundCheckPath,
          p_background_check_issued_at: data.backgroundCheckIssuedAt,
          p_data_accuracy_declared: data.dataAccuracyDeclared,
          p_data_processing_consent: data.dataProcessingConsent,
        },
        'No se pudo enviar la postulación.',
      ),

    listStaffApplications: ({ status = null, limit = 50 } = {}) =>
      rpc(
        'list_staff_applications',
        { p_status: status, p_limit: limit },
        'No se pudieron leer las postulaciones.',
      ),

    reviewStaffApplication: (applicationId, { status, notes }, actor) =>
      rpc(
        'staff_review_application',
        {
          p_application_id: applicationId,
          p_status: status,
          p_review_notes: notes || null,
          p_actor: actor,
        },
        'No se pudo registrar la revisión.',
      ),

    async staffApplicationDocumentPath(applicationId, purpose) {
      const column = purpose === 'photo' ? 'photo_path' : 'background_check_path'
      const application = assertSupabaseResult(
        await client
          .from('staff_applications')
          .select(column)
          .eq('id', applicationId)
          .maybeSingle(),
        'No se pudo leer la postulación.',
      )
      if (!application?.[column]) throw new HttpError(404, 'Archivo no encontrado.')
      return application[column]
    },

    async findDocumentPack(athleteId) {
      return listDocumentPackSafe(athleteId)
    },

    async listAthleteDocuments(athleteId) {
      const pack = await listDocumentPackSafe(athleteId)
      return pack.documents
    },

    async createDocumentUpload(athleteId, { kind, fileName }) {
      const safeName = String(fileName)
        .replace(/[^\w.\-()+ ]/g, '_')
        .slice(0, 120)
      const path = `${athleteId}/${kind}/${Date.now()}-${safeName}`
      const signed = assertSupabaseResult(
        await client.storage.from(DOCUMENT_BUCKET).createSignedUploadUrl(path),
        'No se pudo preparar la carga del documento.',
      )
      return { path, token: signed.token }
    },

    async registerDocument(athleteId, { kind, storagePath, contentType, sizeBytes, originalName }) {
      const result = await rpc(
        'register_athlete_document',
        {
          p_athlete_id: athleteId,
          p_kind: kind,
          p_storage_path: storagePath,
          p_content_type: contentType,
          p_size_bytes: sizeBytes,
          p_original_name: originalName ?? null,
        },
        'No se pudo registrar el documento.',
      )
      const previousPath = result?.previousPath ?? result?.previous_path ?? null
      if (previousPath && previousPath !== storagePath) {
        forgetPortraitCache(previousPath)
        const removal = await client.storage.from(DOCUMENT_BUCKET).remove([previousPath])
        if (removal.error) {
          console.warn('No se pudo borrar el documento anterior:', removal.error.message)
        }
      }
      return result?.document ?? result
    },

    async athleteDocumentPath(athleteId, kind) {
      const row = assertSupabaseResult(
        await client
          .from('athlete_documents')
          .select('storage_path')
          .eq('athlete_id', athleteId)
          .eq('kind', kind)
          .maybeSingle(),
        'No se pudo leer el documento.',
      )
      if (!row?.storage_path) throw new HttpError(404, 'Documento no encontrado.')
      return row.storage_path
    },
    /**
     * Revision barata del padrón admin (count + max updated_at por segmento
     * del scope). Evita bajar atletas/membresías/inscripciones/órdenes en
     * cada poll cuando nada cambió — ver ETag en GET /api/athletes/admin.
     */
    async adminDataRevision(scope = {}) {
      const read = {
        athletes: scope.athletes !== false,
        memberships: scope.memberships !== false,
        registrations: scope.registrations !== false,
        paymentOrders: scope.paymentOrders !== false,
      }

      const stamp = async (table, enabled) => {
        if (!enabled) return 'skip'
        const result = await client
          .from(table)
          .select('updated_at', { count: 'exact' })
          .eq('organization_id', organizationId)
          .order('updated_at', { ascending: false })
          .limit(1)
        const rows = assertSupabaseResult(result, `No se pudo leer ${table}.`)
        return `${result.count ?? 0}:${rows?.[0]?.updated_at ?? '0'}`
      }

      const [athletes, memberships, registrations, paymentOrders] = await Promise.all([
        stamp('athletes', read.athletes),
        stamp('memberships', read.memberships),
        stamp('event_registrations', read.registrations),
        stamp('athlete_payment_orders', read.paymentOrders),
      ])

      return [athletes, memberships, registrations, paymentOrders].join('|')
    },

    /**
     * `filters` recorta el snapshot (status/búsqueda/paginación). Las fotos
     * viajan como URL estable al proxy (`/api/athletes/portrait`): adjuntarlas
     * no toca Storage. `photos=0` se conserva por compat del poll del panel
     * (antes evitaba firmar tokens); hoy igual adjunta URLs estables.
     *
     * Todos los segmentos van acotados: sin `limit` explícito aplican
     * `ADMIN_SNAPSHOT_DEFAULT_LIMIT`, y el `totals` del payload dice cuántas
     * filas hay de verdad para que ningún número del panel se lea como total
     * cuando es una ventana.
     */
    async adminData(scope = {}, filters = {}) {
      const read = {
        athletes: scope.athletes !== false,
        memberships: scope.memberships !== false,
        registrations: scope.registrations !== false,
        paymentOrders: scope.paymentOrders !== false,
      }
      // La búsqueda del padrón viaja al servidor: con el snapshot acotado,
      // filtrar en el navegador sólo encontraba a quien ya hubiera entrado en
      // la ventana. Se busca por nombre, documento o email — lo mismo que
      // filtraba el cliente, ahora sobre la tabla entera.
      const searchTerm =
        typeof filters.q === 'string' && filters.q.trim()
          ? filters.q.replace(/[,%()\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
          : ''
      const segmentLimit = filters.limit ?? ADMIN_SNAPSHOT_DEFAULT_LIMIT
      const segmentOffset = filters.offset ?? 0
      const rangeOf = (query) =>
        query.range(segmentOffset, segmentOffset + Math.min(segmentLimit, 1000) - 1)
      const withStatus = (query, status) => (status ? query.eq('status', status) : query)
      const paymentOrderLimit = Math.min(
        filters.limit ?? ADMIN_PAYMENT_ORDERS_DEFAULT_LIMIT,
        1000,
      )
      const paymentOrderOffset = filters.offset ?? 0
      const [athletes, memberships, registrations, paymentOrders] = await Promise.all([
        read.athletes
          ? (() => {
              // PostgREST `or`: el término ya viene sanitizado (sin comas ni
              // paréntesis, que son sintaxis del filtro, no contenido), y el
              // builder sólo recibe el filtro cuando hay término — `.or()` con
              // undefined no es un no-op garantizado en todas las versiones.
              let query = client
                .from('athletes')
                .select(
                  'id, full_name, document_id, email, birth_date, phone, country, province, city, street_address, postal_code, gym, sex, division, category, estimated_weight, declared_best_total_kg, is_first_meet, training_best_total_kg, emergency_contact_name, emergency_contact_phone, instagram_handle, status, created_at, updated_at, photo_path, email_verified_at, credential_token, documents_grandfathered, is_coach',
                  { count: 'exact' },
                )
                .eq('organization_id', organizationId)
                .order('created_at', { ascending: false })
              if (searchTerm) {
                query = query.or(
                  `full_name.ilike.%${searchTerm}%,document_id.ilike.%${searchTerm}%,email.ilike.%${searchTerm}%`,
                )
              }
              return rangeOf(withStatus(query, filters.athleteStatus))
            })()
          : Promise.resolve({ data: [], error: null, count: 0 }),
        read.memberships
          ? rangeOf(
              withStatus(
                client
                  .from('memberships')
                  .select(
                    'id, athlete_id, year, status, start_date, expiration_date, member_code, qr_token, payment_order_id, created_at, updated_at, manual_override_status, manual_override_channel, manual_override_reason, manual_override_by, manual_override_at',
                    { count: 'exact' },
                  )
                  .eq('organization_id', organizationId)
                  .order('created_at', { ascending: false }),
                filters.membershipStatus,
              ),
            )
          : Promise.resolve({ data: [], error: null, count: 0 }),
        read.registrations
          ? rangeOf(
              withStatus(
                client
                  .from('event_registrations')
                  .select(
                    `
                      id, athlete_id, category, additional_categories, division, secondary_division, modalities, bodyweight_kg, is_first_meet, competition_best_total_kg, training_best_total_kg, weigh_in_bodyweight_kg, declared_weight_class, official_weight_class, declared_weight_class_set_at, declared_weight_class_set_by, official_weight_class_set_at, official_weight_class_set_by, weigh_in_recorded_at, weigh_in_recorded_by, public_visible, status, payment_order_id, created_at, updated_at,
                      manual_override_status, manual_override_channel, manual_override_reason, manual_override_by, manual_override_at,
                      event:events(id, title, slug, starts_at, ends_at, requires_membership, roster_frozen_at),
                      checkIn:check_ins(scanned_at, access_window_key),
                      eventDay:event_days(id, day_index, label, date),
                      eventSession:event_sessions(id, name, platform, weigh_in_at, starts_at)
                    `,
                    { count: 'exact' },
                  )
                  .eq('organization_id', organizationId)
                  .order('created_at', { ascending: false }),
                filters.registrationStatus,
              ),
            )
          : Promise.resolve({ data: [], error: null, count: 0 }),
        read.paymentOrders
          ? client
              .from('athlete_payment_orders')
              .select(
                // `expires_at`, `updated_at` y `rejection_reason` no son
                // decorativos: son las tres columnas con las que
                // `derivePaymentProgress` distingue "venció sin que nadie
                // pagara" de "lo cerró la organización con un motivo escrito".
                // Sin ellas el panel mostraba un `Cancelado` peludo mientras
                // /mi-cuenta -- que lee el snapshot completo -- sí explicaba el
                // motivo al atleta. El operador que atiende el reclamo veía
                // menos que la persona que lo hacía.
                // `financed_payment_due_at` por el mismo motivo que en
                // PAYMENT_ORDER_LIST_COLUMNS: el dashboard ordena las órdenes
                // financiadas por vencimiento y sin la fecha todas le empataban
                // en "sin plazo".
                'id, athlete_id, concept, amount, currency, method, manual_payment_channel, status, reference, payment_proof_path, payment_proof_uploaded_at, payment_proof_accessed_at, payment_proof_purged_at, discount_code, discount_amount, notes, created_at, updated_at, expires_at, approved_at, rejected_at, rejection_reason, cancelled_at, cancellation_code, cancellation_reason, cancelled_by, financing_allowed, manual_payment_declared_at, financed_entitlements_at, financed_entitlements_revoked_at, financed_payment_due_at',
                { count: 'exact' },
              )
              .eq('organization_id', organizationId)
              .order('created_at', { ascending: false })
              .range(paymentOrderOffset, paymentOrderOffset + paymentOrderLimit - 1)
          : Promise.resolve({ data: [], error: null, count: 0 }),
      ])
      const payload = {
        athletes: assertSupabaseResult(athletes, 'No se pudieron leer los atletas.'),
        memberships: assertSupabaseResult(memberships, 'No se pudieron leer las afiliaciones.'),
        registrations: assertSupabaseResult(
          registrations,
          'No se pudieron leer las inscripciones.',
        ).map((row) => ({
          registration: row,
          event: row.event,
          checkIn: pickCompetitorCheckInToday(row.checkIn),
          schedule: row.eventDay
            ? {
                day_id: row.eventDay.id,
                day_index: row.eventDay.day_index,
                day_label: row.eventDay.label,
                day_date: row.eventDay.date,
                session_id: row.eventSession?.id ?? null,
                session_name: row.eventSession?.name ?? null,
                platform: row.eventSession?.platform ?? null,
                weigh_in_at: row.eventSession?.weigh_in_at ?? null,
                starts_at: row.eventSession?.starts_at ?? null,
              }
            : null,
        })),
        // El código promocional viaja enmascarado ('ONL…'): este snapshot se
        // sirve con cualquiera de cinco permisos de lectura (incluido
        // admin.dashboard.read), mientras que la lista de códigos está detrás
        // de admin.pricing.read. Nada del panel muestra el string completo, y
        // un código con cupo remanente sigue siendo canjeable por otros: no
        // hay motivo para regalarlo por una frontera más ancha.
        paymentOrders: assertSupabaseResult(
          paymentOrders,
          'No se pudieron leer los pagos.',
        ).map((order) =>
          order.discount_code
            ? { ...order, discount_code: `${String(order.discount_code).slice(0, 3)}…` }
            : order,
        ),
        // Filas reales por segmento con los filtros aplicados (sin el tope de
        // la ventana). El panel lo usa para no leer una ventana como total:
        // `athletes.length` es lo que viajó, `totals.athletes` es lo que hay.
        totals: {
          athletes: read.athletes ? athletes.count ?? 0 : 0,
          memberships: read.memberships ? memberships.count ?? 0 : 0,
          registrations: read.registrations ? registrations.count ?? 0 : 0,
          paymentOrders: read.paymentOrders ? paymentOrders.count ?? 0 : 0,
        },
      }

      // Libro de intentos por orden. Va en una consulta aparte y acotada a las
      // órdenes que efectivamente se devuelven -- no a toda la organización --
      // porque es lo que distingue "abandonó el checkout" de "intentó pagar y
      // la tarjeta lo rechazó", y esa diferencia es la respuesta a un reclamo.
      //
      // Sin `raw_payload`: es la respuesta cruda de Mercado Pago (id del
      // pagador, últimos cuatro dígitos, headers internos) y era el 62% del
      // snapshot del atleta antes de 20260907100000. No vuelve por la puerta
      // del panel.
      // Se divide en lotes de 120 UUIDs para evitar desbordes de query string /
      // headers (UND_ERR_HEADERS_OVERFLOW) en PostgREST cuando hay cientos de
      // órdenes o atletas en el snapshot.
      const IN_CHUNK_SIZE = 120

      if (payload.paymentOrders.length) {
        const orderIds = payload.paymentOrders.map((order) => order.id).filter(Boolean)
        const orderChunks = []
        for (let i = 0; i < orderIds.length; i += IN_CHUNK_SIZE) {
          orderChunks.push(orderIds.slice(i, i + IN_CHUNK_SIZE))
        }
        const chunkResults = await Promise.all(
          orderChunks.map(async (chunk) =>
            assertSupabaseResult(
              await client
                .from('athlete_payments')
                .select(
                  'order_id, external_payment_id, status, status_detail, amount, confirmed_at, created_at, updated_at',
                )
                .in('order_id', chunk)
                .order('created_at', { ascending: true }),
              'No se pudieron leer los intentos de cobro.',
            ) ?? [],
          ),
        )
        const attempts = chunkResults.flat()

        const byOrderId = new Map()
        for (const attempt of attempts) {
          const bucket = byOrderId.get(attempt.order_id)
          if (bucket) bucket.push(attempt)
          else byOrderId.set(attempt.order_id, [attempt])
        }
        for (const order of payload.paymentOrders) {
          order.attempts = byOrderId.get(order.id) ?? []
        }
      }

      if (payload.athletes?.length) {
        try {
          const ids = payload.athletes.map((row) => row.id).filter(Boolean)
          const athleteChunks = []
          for (let i = 0; i < ids.length; i += IN_CHUNK_SIZE) {
            athleteChunks.push(ids.slice(i, i + IN_CHUNK_SIZE))
          }
          const docChunkResults = await Promise.all(
            athleteChunks.map(async (chunk) =>
              assertSupabaseResult(
                await client
                  .from('athlete_documents')
                  .select(DOCUMENT_LIST_COLUMNS)
                  .in('athlete_id', chunk),
                'No se pudieron leer los documentos.',
              ) ?? [],
            ),
          )
          const documents = docChunkResults.flat()
          const byAthlete = new Map()
          for (const row of documents) {
            const bucket = byAthlete.get(row.athlete_id)
            if (bucket) bucket.push(row)
            else byAthlete.set(row.athlete_id, [row])
          }
          for (const athlete of payload.athletes) {
            athlete.documents = byAthlete.get(athlete.id) ?? []
          }
        } catch (error) {
          if (error?.details?.code !== MISSING_RELATION_CODE && !isMissingSchemaColumn(error)) {
            throw error
          }
        }
      }

      return attachPortraitUrls(payload)
    },

    /**
     * Agregados del dashboard calculados en la base, sin transferir filas.
     *
     * El snapshot operativo viene acotado (ver ADMIN_SNAPSHOT_DEFAULT_LIMIT),
     * así que los números del dashboard no pueden salir de contar el array que
     * viajó: pasada la ventana, "atletas" y "por vencer" dejarían de ser
     * totales sin que ninguna pantalla lo dijera. Acá cada número es un
     * `count` head-only sobre la tabla entera de la organización — el mismo
     * criterio que ya usa `paymentOrderCounts` para los chips de Finanzas.
     * El total de atletas va sin filtros aquí y no en `totals`, que refleja
     * la búsqueda activa: el dashboard tiene que mostrar el padrón entero
     * aunque alguien esté buscando.
     */
    /**
     * Buscador de las altas manuales: pocas filas y pocas columnas, sobre el
     * padrón entero (el snapshot del panel corta en 400). Mismo saneamiento
     * del término que la búsqueda del padrón.
     */
    async lookupAthletes(q, { limit = 8 } = {}) {
      const term = String(q ?? '')
        .replace(/[,%()\\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80)
      if (term.length < 2) return []
      return assertSupabaseResult(
        await client
          .from('athletes')
          .select('id, full_name, document_id, email, gym, sex, birth_date, status')
          .eq('organization_id', organizationId)
          .or(`full_name.ilike.%${term}%,document_id.ilike.%${term}%,email.ilike.%${term}%`)
          .order('full_name')
          .limit(Math.min(Math.max(limit, 1), 20)),
        'No se pudo buscar el atleta.',
      ) ?? []
    },
    async adminDataSummary(scope = {}) {
      const read = {
        athletes: scope.athletes !== false,
        memberships: scope.memberships !== false,
        registrations: scope.registrations !== false,
        // La ruta manda `paymentOrders` (como adminData y adminDataRevision).
        // Leía `scope.payments`, que nunca llega: los conteos y montos de
        // cobros se calculaban y viajaban aun a roles sin admin.payments.read.
        payments: scope.paymentOrders !== false,
      }
      const skip = { data: [], error: null, count: 0 }
      const membershipScoped = () =>
        client
          .from('memberships')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', organizationId)
      const registrationScoped = () =>
        client
          .from('event_registrations')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', organizationId)
      // Vigencia real en calendario de Argentina (mismo criterio que
      // `membershipService.getMembershipLifecycle` y `shared/affiliatesPdf.js`):
      // una fila `activa` con `expiration_date < todayArg` está vencida, y una
      // con `start_date > todayArg` está programada.
      const todayArg = argentinaDate(new Date().toISOString())
      const shiftArgDay = (dateKey, deltaDays) => {
        const date = new Date(`${dateKey}T12:00:00Z`)
        date.setUTCDate(date.getUTCDate() + deltaDays)
        return date.toISOString().slice(0, 10)
      }
      const tomorrowArg = shiftArgDay(todayArg, 1)
      const expiringBefore = shiftArgDay(todayArg, MEMBERSHIP_EXPIRING_SOON_DAYS)
      const currentMembershipFilter = () =>
        membershipScoped()
          .eq('status', 'activa')
          .or(`start_date.is.null,start_date.lte.${todayArg}`)
          .gte('expiration_date', todayArg)

      const [
        athletesTotal,
        membershipsTotal,
        membershipsActive,
        membershipsScheduled,
        membershipsExpiring,
        membershipsExpiredStatus,
        membershipsExpiredActive,
        membershipsPending,
        membershipsCancelled,
        registrationsTotal,
        registrationsConfirmed,
        registrationsPending,
        registrationsObserved,
        payments,
      ] = await Promise.all([
        read.athletes
          ? client
              .from('athletes')
              .select('id', { count: 'exact', head: true })
              .eq('organization_id', organizationId)
          : skip,
        read.memberships ? membershipScoped() : skip,
        read.memberships ? currentMembershipFilter() : skip,
        read.memberships
          ? membershipScoped()
              .eq('status', 'activa')
              .not('start_date', 'is', null)
              .gte('start_date', tomorrowArg)
          : skip,
        read.memberships ? currentMembershipFilter().lte('expiration_date', expiringBefore) : skip,
        read.memberships ? membershipScoped().eq('status', 'vencida') : skip,
        read.memberships
          ? membershipScoped().eq('status', 'activa').lt('expiration_date', todayArg)
          : skip,
        read.memberships ? membershipScoped().eq('status', 'pendiente_pago') : skip,
        read.memberships ? membershipScoped().eq('status', 'cancelada') : skip,
        read.registrations ? registrationScoped() : skip,
        read.registrations ? registrationScoped().eq('status', 'confirmada') : skip,
        read.registrations ? registrationScoped().eq('status', 'pendiente_pago') : skip,
        read.registrations ? registrationScoped().eq('status', 'observada') : skip,
        read.payments ? this.paymentOrderCounts() : Promise.resolve(null),
      ])

      if (read.athletes || read.memberships || read.registrations) {
        for (const response of [
          athletesTotal,
          membershipsTotal,
          membershipsActive,
          membershipsScheduled,
          membershipsExpiring,
          membershipsExpiredStatus,
          membershipsExpiredActive,
          membershipsPending,
          membershipsCancelled,
          registrationsTotal,
          registrationsConfirmed,
          registrationsPending,
          registrationsObserved,
        ]) {
          assertSupabaseResult(response, 'No se pudo calcular el resumen del panel.')
        }
      }

      return {
        // Total de atletas sin filtros: `totals.athletes` refleja la búsqueda
        // activa, y el número del dashboard tiene que ser el padrón entero
        // aunque alguien esté buscando.
        athletes: read.athletes ? athletesTotal.count ?? 0 : null,
        memberships: read.memberships
          ? {
              total: membershipsTotal.count ?? 0,
              active: membershipsActive.count ?? 0,
              scheduled: membershipsScheduled.count ?? 0,
              expiringSoon: membershipsExpiring.count ?? 0,
              expired: (membershipsExpiredStatus.count ?? 0) + (membershipsExpiredActive.count ?? 0),
              pendingPayment: membershipsPending.count ?? 0,
              cancelled: membershipsCancelled.count ?? 0,
            }
          : null,
        registrations: read.registrations
          ? {
              total: registrationsTotal.count ?? 0,
              confirmed: registrationsConfirmed.count ?? 0,
              pendingPayment: registrationsPending.count ?? 0,
              observed: registrationsObserved.count ?? 0,
            }
          : null,
        payments: read.payments ? payments : null,
      }
    },

    /**
     * Firma solo paths que ya están en el padrón. El poll del panel no pide
     * todas las fotos: si aparece un retrato nuevo, esta llamada cubre ese
     * hueco sin rotar el resto de URLs.
     */
    async signAthletePhotoPaths(paths = []) {
      const unique = [...new Set(paths.map((path) => String(path).trim()).filter(Boolean))].slice(
        0,
        60,
      )
      if (unique.length === 0) return {}

      const rows = assertSupabaseResult(
        await client
          .from('athletes')
          .select('photo_path')
          .eq('organization_id', organizationId)
          .in('photo_path', unique),
        'No se pudieron leer las fotos.',
      )
      const allowed = (rows ?? []).map((row) => row.photo_path).filter(Boolean)
      return Object.fromEntries(
        allowed
          .map((photo_path) => [photo_path, authenticatedPortraitUrl(photo_path)])
          .filter(([, url]) => Boolean(url)),
      )
    },

    /**
     * Borrado definitivo (solo Super Admin, ver el endpoint). La cascada y la
     * auditoría las resuelve la RPC delete_athlete en una sola transacción;
     * acá queda lo que SQL no alcanza: el storage.
     *
     * Las fotos (bajo `<athleteId>/`) se borran en el momento. Los comprobantes
     * NO: pasan a la papelera (`payment_proof_files`) y salen por la purga
     * normal tras el período de gracia, así que durante ese tiempo todavía se
     * pueden descargar. Es best-effort: si la baja a la papelera falla, el
     * barrido de huérfanos recoge esos archivos cuando la orden ya no existe.
     */
    async deleteAthlete(athleteId, actor) {
      const orders = assertSupabaseResult(
        await client.from('athlete_payment_orders').select('id').eq('athlete_id', athleteId),
        'No se pudieron leer las órdenes del atleta.',
      )

      const deleted = await rpc(
        'delete_athlete',
        {
          p_athlete_id: athleteId,
          p_actor: actor,
        },
        'No se pudo eliminar el atleta.',
      )

      const removePrefix = async (bucket, prefix) => {
        const listed = await client.storage.from(bucket).list(prefix, { limit: 100 })
        if (listed.error) {
          console.warn(
            `No se pudieron listar archivos de ${bucket}/${prefix}:`,
            listed.error.message,
          )
          return
        }
        const paths = (listed.data ?? []).map((file) => `${prefix}/${file.name}`)
        if (paths.length === 0) return
        const removal = await client.storage.from(bucket).remove(paths)
        if (removal.error) {
          console.warn(
            `No se pudieron borrar archivos de ${bucket}/${prefix}:`,
            removal.error.message,
          )
        }
      }

      await Promise.all([
        removePrefix(PHOTO_BUCKET, athleteId),
        trashFilesOfOrders(client, {
          orderIds: (orders ?? []).map((order) => order.id),
          actor,
        }).catch((error) => {
          console.warn(
            `No se pudieron mover a la papelera los comprobantes del atleta ${athleteId}:`,
            error?.message ?? error,
          )
        }),
      ])

      return deleted
    },

    /**
     * Dataset completo para CSV/XLS (join athletes en la misma query de
     * inscripciones). No usa el techo del snapshot operativo: pagina hasta
     * ADMIN_EXPORT_MAX_ROWS y marca `truncated` si hay más.
     */
    async adminExportDataset({ type = 'admin', eventSlug = null } = {}) {
      const resolveEvent = async () => {
        if (!eventSlug) return null
        const slug = String(eventSlug).trim()
        if (!slug) return null
        const bySlug = assertSupabaseResult(
          await client
            .from('events')
            .select('id, title, slug')
            .eq('organization_id', organizationId)
            .eq('slug', slug)
            .maybeSingle(),
          'No se pudo resolver el evento del export.',
        )
        if (bySlug) return bySlug
        return assertSupabaseResult(
          await client
            .from('events')
            .select('id, title, slug')
            .eq('organization_id', organizationId)
            .eq('title', slug)
            .maybeSingle(),
          'No se pudo resolver el evento del export.',
        )
      }

      const event = await resolveEvent()
      if (eventSlug && !event) {
        throw new HttpError(404, 'No se encontró el evento para exportar.')
      }

      const fetchRegistrationPages = async () => {
        const rows = []
        let offset = 0
        let truncated = false
        for (;;) {
          let query = client
            .from('event_registrations')
            .select(
              `
                id, athlete_id, category, additional_categories, division, secondary_division, modalities, bodyweight_kg, is_first_meet, competition_best_total_kg, training_best_total_kg, weigh_in_bodyweight_kg, declared_weight_class, official_weight_class, status, payment_order_id, created_at,
                event:events(title, slug, starts_at, roster_frozen_at),
                eventDay:event_days(label, day_index),
                eventSession:event_sessions(name, platform, sort_order),
                athlete:athletes(
                  id, full_name, document_id, email, birth_date, phone, country, province, city,
                  street_address, postal_code, gym, sex, division, category, estimated_weight,
                  emergency_contact_name, emergency_contact_phone, instagram_handle
                )
              `,
            )
            .eq('organization_id', organizationId)
            .order('created_at', { ascending: false })
          if (event) query = query.eq('event_id', event.id)
          const page = assertSupabaseResult(
            await query.range(offset, offset + ADMIN_EXPORT_PAGE_SIZE - 1),
            'No se pudieron leer las inscripciones para exportar.',
          )
          rows.push(...(page ?? []))
          if ((page ?? []).length < ADMIN_EXPORT_PAGE_SIZE) break
          offset += ADMIN_EXPORT_PAGE_SIZE
          if (rows.length >= ADMIN_EXPORT_MAX_ROWS) {
            truncated = true
            break
          }
        }
        return {
          rows: rows.slice(0, ADMIN_EXPORT_MAX_ROWS),
          truncated,
        }
      }

      const { rows: registrationRows, truncated: registrationsTruncated } =
        await fetchRegistrationPages()

      // PLU USA sin filtro de evento: además del padrón de inscriptos, sumamos
      // atletas del org para no perder socios sin meet.
      let extraAthletes = []
      let athletesTruncated = false
      if (type === 'plu_usa' && !event) {
        const members = []
        let offset = 0
        for (;;) {
          const page = assertSupabaseResult(
            await client
              .from('athletes')
              .select(
                'id, full_name, document_id, email, birth_date, phone, country, province, city, street_address, postal_code, gym, sex, division, category, estimated_weight, emergency_contact_name, emergency_contact_phone',
              )
              .eq('organization_id', organizationId)
              .order('created_at', { ascending: false })
              .range(offset, offset + ADMIN_EXPORT_PAGE_SIZE - 1),
            'No se pudieron leer los atletas para exportar.',
          )
          members.push(...(page ?? []))
          if ((page ?? []).length < ADMIN_EXPORT_PAGE_SIZE) break
          offset += ADMIN_EXPORT_PAGE_SIZE
          if (members.length >= ADMIN_EXPORT_MAX_ROWS) {
            athletesTruncated = true
            break
          }
        }
        extraAthletes = members.slice(0, ADMIN_EXPORT_MAX_ROWS)
      }

      const athletesById = new Map()
      for (const row of registrationRows) {
        const athlete = row.athlete
        if (athlete?.id) athletesById.set(athlete.id, athlete)
      }
      for (const athlete of extraAthletes) {
        if (athlete?.id) athletesById.set(athlete.id, athlete)
      }

      const allAthleteIds = [...athletesById.keys()]
      const memberships = []
      const payments = []
      for (let index = 0; index < allAthleteIds.length; index += ADMIN_EXPORT_PAGE_SIZE) {
        const chunk = allAthleteIds.slice(index, index + ADMIN_EXPORT_PAGE_SIZE)
        if (!chunk.length) continue
        const [membershipPage, paymentPage] = await Promise.all([
          assertSupabaseResult(
            await client
              .from('memberships')
              .select(
                'id, athlete_id, year, status, start_date, expiration_date, member_code, payment_order_id',
              )
              .eq('organization_id', organizationId)
              .in('athlete_id', chunk),
            'No se pudieron leer las afiliaciones para exportar.',
          ),
          assertSupabaseResult(
            await client
              .from('athlete_payment_orders')
              .select('id, athlete_id, status, reference, concept, created_at')
              .eq('organization_id', organizationId)
              .in('athlete_id', chunk)
              .order('created_at', { ascending: false }),
            'No se pudieron leer los pagos para exportar.',
          ),
        ])
        memberships.push(...(membershipPage ?? []))
        payments.push(...(paymentPage ?? []))
      }

      const paymentById = new Map(payments.map((order) => [order.id, order]))
      // Un pago por atleta: el más reciente (ya vienen ordenados desc).
      const paymentByAthlete = new Map()
      for (const order of payments) {
        if (!paymentByAthlete.has(order.athlete_id)) {
          paymentByAthlete.set(order.athlete_id, order)
        }
      }

      const toCamelAthlete = (row) => ({
        id: row.id,
        fullName: row.full_name,
        documentId: row.document_id,
        email: row.email,
        birthDate: row.birth_date,
        phone: row.phone,
        country: row.country,
        province: row.province,
        city: row.city,
        streetAddress: row.street_address ?? '',
        postalCode: row.postal_code ?? '',
        gym: row.gym,
        sex: row.sex,
        division: row.division,
        category: row.category,
        estimatedWeight: row.estimated_weight,
        emergencyContactName: row.emergency_contact_name ?? '',
        emergencyContactPhone: row.emergency_contact_phone ?? '',
        instagramHandle: row.instagram_handle ?? '',
      })

      const registrations = registrationRows.map((row) => {
        const order = row.payment_order_id ? paymentById.get(row.payment_order_id) : null
        return {
          id: row.id,
          athleteId: row.athlete_id,
          event: row.event?.title ?? event?.title ?? '',
          eventSlug: row.event?.slug ?? event?.slug ?? '',
          eventStartsAt: normalizeExportDate(row.event?.starts_at),
          category: row.category,
          categories: [row.category, ...(row.additional_categories ?? [])].filter(Boolean),
          division: row.division,
          secondaryDivision: row.secondary_division ?? '',
          modalities: row.modalities ?? ['full_power'],
          bodyweight: row.bodyweight_kg,
          isFirstMeet: row.is_first_meet === true ? true : row.is_first_meet === false ? false : null,
          competitionBestTotalKg:
            row.competition_best_total_kg == null ? null : Number(row.competition_best_total_kg),
          trainingBestTotalKg:
            row.training_best_total_kg == null ? null : Number(row.training_best_total_kg),
          declaredWeightClass: row.declared_weight_class ?? '',
          officialWeightClass: row.official_weight_class ?? '',
          weighInBodyweight: row.weigh_in_bodyweight_kg ?? null,
          rosterFrozenAt: row.event?.roster_frozen_at ?? null,
          platform: row.eventSession?.platform ?? '',
          meetDay: row.eventDay?.label || (row.eventDay?.day_index != null ? String(row.eventDay.day_index + 1) : ''),
          flight: row.eventSession?.name ?? '',
          status: row.status,
          paymentOrderId: row.payment_order_id,
          paymentStatus: order?.status ?? null,
        }
      })

      const camelAthletes = [...athletesById.values()].map(toCamelAthlete)
      const camelMemberships = memberships.map((row) => ({
        id: row.id,
        athleteId: row.athlete_id,
        year: row.year,
        status: row.status,
        startDate: row.start_date,
        expirationDate: row.expiration_date,
        memberCode: row.member_code,
        paymentOrderId: row.payment_order_id,
      }))
      const camelPayments = [...paymentByAthlete.values()].map((row) => ({
        id: row.id,
        athleteId: row.athlete_id,
        status: row.status,
        reference: row.reference,
      }))

      return {
        type,
        event: event ? { id: event.id, title: event.title, slug: event.slug } : null,
        athletes: camelAthletes,
        memberships: camelMemberships,
        registrations,
        payments: camelPayments,
        truncated: registrationsTruncated || athletesTruncated,
        totals: {
          athletes: camelAthletes.length,
          registrations: registrations.length,
          memberships: camelMemberships.length,
        },
      }
    },
  }
}

// El prefijo solo no alcanza: `<atleta>/../<otro>/foto.jpg` también empieza
// con la carpeta del atleta.
export function assertAthleteOwnsPath(athleteId, path) {
  if (!path || !String(path).startsWith(`${athleteId}/`) || !isSafeStorageObjectPath(path)) {
    throw new HttpError(400, 'Ruta de foto invalida.')
  }
}

export function assertAthleteOwnsDocumentPath(athleteId, kind, path) {
  if (
    !path ||
    !String(path).startsWith(`${athleteId}/${kind}/`) ||
    !isSafeStorageObjectPath(path)
  ) {
    throw new HttpError(400, 'Ruta de documento inválida.')
  }
}
