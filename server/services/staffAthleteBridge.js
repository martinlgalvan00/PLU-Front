import { randomBytes } from 'node:crypto'
import { HttpError } from '../lib/errors.js'
import { PRIMARY_ORGANIZATION_ID } from '../lib/organizations.js'
import { assertSupabaseResult, requireSupabaseClient } from '../lib/supabaseRpc.js'

/**
 * Puente staff → atleta: misma persona, mismo email.
 * Reutiliza el flujo de cobro/afiliación/inscripción sin unificar cookies ni RBAC.
 */

function normalizeEmail(email) {
  return String(email ?? '')
    .trim()
    .toLowerCase()
}

function staffFullName(staffUser) {
  const fromName = String(staffUser?.name ?? '').trim()
  if (fromName) return fromName
  const email = normalizeEmail(staffUser?.email)
  return email ? email.split('@')[0] : 'Staff PLU'
}

function provisionalDocumentId(staffUserId) {
  // document_id es NOT NULL UNIQUE. Prefijo no numérico: no choca con DNI AR
  // y el atleta lo reemplaza al completar el perfil competitivo.
  return `STAFF-${staffUserId}`
}

async function findAthleteByEmail(client, organizationId, email) {
  return assertSupabaseResult(
    await client
      .from('athletes')
      .select('id, full_name, email, status, email_verified_at, document_id')
      .eq('organization_id', organizationId)
      .eq('email', email)
      .maybeSingle(),
    'No se pudo buscar el perfil de atleta.',
  )
}

/**
 * Busca, por email, si el perfil de atleta existente puede ser de esta cuenta.
 * Un perfil con el email sin verificar lo pudo crear cualquiera tipeando ese
 * email: unirlo le daba al staff la cuenta de un tercero (y al tercero, lo que
 * el staff cargara ahí). Se une sólo si el atleta ya probó que la casilla es suya.
 */
export function bridgeableAthlete(athlete) {
  if (athlete.email_verified_at) return athlete
  throw new HttpError(
    409,
    'Ya hay un perfil de atleta con tu email que todavía no se confirmó. Entrá como atleta con "Olvidé mi contraseña" para confirmarlo y volvé a intentar.',
    { code: 'athlete_email_unverified' },
  )
}

/** Si ese email ya es de un atleta (cualquiera sea su estado). */
export async function athleteEmailExists(client, email, organizationId = PRIMARY_ORGANIZATION_ID) {
  requireSupabaseClient(client)
  const normalized = normalizeEmail(email)
  if (!normalized) return false
  return Boolean(await findAthleteByEmail(client, organizationId, normalized))
}

async function createAthleteFromStaff(client, organizationId, staffUser) {
  const email = normalizeEmail(staffUser.email)
  const fullName = staffFullName(staffUser)
  const documentId = provisionalDocumentId(staffUser.id)

  const inserted = assertSupabaseResult(
    await client
      .from('athletes')
      .insert({
        organization_id: organizationId,
        full_name: fullName,
        document_id: documentId,
        email,
        phone: staffUser.phone ?? null,
        status: 'registrado',
        email_verified_at: new Date().toISOString(),
      })
      .select('id, full_name, email, status, email_verified_at, document_id')
      .single(),
    'No se pudo crear el perfil de atleta para el staff.',
  )

  // Credencial no usable para login por password: el acceso diario es vía
  // staff bridge o recuperación de contraseña. register_athlete_v2 exige
  // hash >= 40 chars; un token aleatorio cumple sin filtrar una clave real.
  const placeholderHash = `bridge:${randomBytes(32).toString('base64url')}`
  assertSupabaseResult(
    await client.from('athlete_credentials').insert({
      athlete_id: inserted.id,
      organization_id: organizationId,
      password_hash: placeholderHash,
    }),
    'No se pudo crear la credencial provisional del atleta.',
  )

  return inserted
}

/**
 * @param {{
 *   client: import('@supabase/supabase-js').SupabaseClient,
 *   staffUser: { id: string, email: string, name?: string, phone?: string | null },
 *   organizationId?: string,
 * }} params
 * @returns {Promise<{ athlete: object, created: boolean }>}
 */
export async function ensureAthleteForStaff({
  client,
  staffUser,
  organizationId = PRIMARY_ORGANIZATION_ID,
}) {
  requireSupabaseClient(client)

  const email = normalizeEmail(staffUser?.email)
  if (!email || !staffUser?.id) {
    throw new HttpError(400, 'La cuenta de staff no tiene correo válido.')
  }

  let athlete = await findAthleteByEmail(client, organizationId, email)
  let created = false

  if (!athlete) {
    try {
      athlete = await createAthleteFromStaff(client, organizationId, {
        ...staffUser,
        email,
      })
      created = true
    } catch (error) {
      // Carrera: otro request creó el atleta entre el find y el insert.
      const raced = await findAthleteByEmail(client, organizationId, email)
      if (!raced) throw error
      athlete = raced
    }
  }

  if (athlete.status === 'bloqueado') {
    throw new HttpError(403, 'Este perfil de atleta está bloqueado.')
  }

  if (!created) athlete = bridgeableAthlete(athlete)

  return { athlete, created }
}

/**
 * La cuenta de staff que comparte mail con un atleta ya logueado, para el menú
 * de su perfil: `staffAvailable` muestra «Panel», y `staffDoorEventSlug` dice a
 * qué link de Seguridad mandarlo cuando no tiene sesión de staff abierta.
 *
 * Sin el slug, «Panel» terminaba en /acceder: la persona de puerta tipeaba su
 * clave de atleta (la que le dice el mail de bienvenida), el login de staff la
 * rechazaba porque esa clave sólo vale desde el link del evento, y /acceder la
 * dejaba otra vez en su cuenta de atleta. Nunca llegaba a la puerta.
 *
 * El slug sólo sale para cuentas que entran por el link (puerta de un evento,
 * o Administrador de Seguridad con un solo evento) y con la casilla del atleta
 * probada: es el mismo criterio con el que el link acepta su clave de atleta,
 * y evita que un perfil creado con el mail de un guardia sepa dónde trabaja.
 * El Administrador general tiene clave de panel y sigue yendo a /acceder.
 *
 * Nunca lanza: ante cualquier falla responde sin acceso.
 */
export async function linkedStaffForAthlete(prisma, { email, isEmailVerified } = {}) {
  const normalized = normalizeEmail(email)
  if (!normalized || typeof prisma?.user?.findFirst !== 'function') {
    return { staffAvailable: false, staffDoorEventSlug: null }
  }
  try {
    const user = await prisma.user.findFirst({
      where: { email: normalized, status: 'active' },
      select: {
        id: true,
        role: true,
        eventSlug: true,
        accessRole: { select: { key: true, active: true } },
      },
    })
    if (!user) return { staffAvailable: false, staffDoorEventSlug: null }

    let doorSlug = null
    if (user.role === 'seguridad_plu_arg' && user.eventSlug) {
      doorSlug = user.eventSlug
    } else if (
      user.accessRole?.key === 'coordinador_seguridad' &&
      user.accessRole.active !== false &&
      typeof prisma.userEventAccess?.findMany === 'function'
    ) {
      // Dos filas alcanzan para saber si hay más de un evento: con varios no
      // hay un link obvio y «Panel» sigue yendo a /acceder.
      const grants = await prisma.userEventAccess.findMany({
        where: { userId: user.id },
        select: { eventSlug: true },
        take: 2,
      })
      if (grants.length === 1) doorSlug = grants[0].eventSlug
    }
    if (doorSlug && !(await isEmailVerified?.())) doorSlug = null
    return { staffAvailable: true, staffDoorEventSlug: doorSlug || null }
  } catch {
    return { staffAvailable: false, staffDoorEventSlug: null }
  }
}
