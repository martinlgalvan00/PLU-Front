import { randomUUID } from 'node:crypto'
import {
  ATHLETE_SESSION_COOKIE_NAME,
  createAthleteSession,
} from '../../../server/services/athleteSessionService.js'

/**
 * athleteSession.js — helpers de integración
 *
 * Espejo de staffSession.js para el otro lado del sistema: la sesión del
 * atleta (cookie plu_athlete_session) se valida contra Supabase, no contra
 * Prisma, así que acá sí hace falta la instancia real (`supabase start`).
 * El alta va directo a la tabla en vez de pasar por POST /api/athletes/register
 * para no arrastrar el envío de emails de onboarding a un test de cupos.
 */
/**
 * El Supabase local del CI pasa por un gateway (Kong) que a veces devuelve un
 * 502 "An invalid response was received from the upstream server" mientras
 * PostgREST se recicla. No es el escenario de ningún test: se reintenta corto
 * sólo ante esa familia de errores; cualquier otro error sale en el acto.
 */
const TRANSIENT_GATEWAY_RE =
  /upstream server|bad gateway|service unavailable|fetch failed|ECONNRESET/i

export function isTransientGatewayError(error) {
  if (!error) return false
  const status = Number(error.status ?? error.code)
  return [502, 503, 504].includes(status) || TRANSIENT_GATEWAY_RE.test(String(error.message ?? ''))
}

/** @template T @param {() => PromiseLike<{ data: T, error: any }>} run */
export async function withGatewayRetry(run, { attempts = 4, delayMs = 400 } = {}) {
  let result
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    result = await run()
    if (!isTransientGatewayError(result?.error) || attempt === attempts) return result
    await new Promise((resolve) => setTimeout(resolve, delayMs * attempt))
  }
  return result
}

/**
 * Afiliación, combo e inscripción exigen DNI frente y dorso. Los tests de
 * checkout no están probando el legajo: sin estas dos filas la ruta corta en
 * 422 ATHLETE_DOCUMENTS_INCOMPLETE antes del precio, el cupo o el interruptor.
 */
export async function seedRequiredAthleteDocuments(client, athleteId) {
  const rows = ['dni_front', 'dni_back'].map((kind) => ({
    athlete_id: athleteId,
    kind,
    storage_path: `${athleteId}/${kind}/integration.webp`,
    content_type: 'image/webp',
    size_bytes: 1024,
    original_name: `${kind}.webp`,
  }))
  const { error } = await withGatewayRetry(() =>
    client.from('athlete_documents').upsert(rows, { onConflict: 'athlete_id,kind' }),
  )
  if (error) {
    throw new Error(`No se pudieron cargar los documentos de prueba: ${error.message}`)
  }
}

/**
 * Toda inscripción a torneo exige "¿Quién es tu entrenador/a?" (COACH_REQUIRED):
 * el atleta de prueba ya respondió "me entreno solo/a" para que los tests de
 * checkout ejerciten precio y cupo, no esa validación.
 */
const ANSWERED_COACH = () => ({
  coach_self_coached: true,
  coach_answered_at: new Date().toISOString(),
})

/** Mail confirmado, DNI y entrenador respondido: lo que el checkout pide antes de crear la orden. */
export async function prepareTestAthleteForCheckout(client, athleteId) {
  const { error } = await withGatewayRetry(() =>
    client
      .from('athletes')
      .update({ email_verified_at: new Date().toISOString(), ...ANSWERED_COACH() })
      .eq('id', athleteId),
  )
  if (error) throw new Error(`No se pudo verificar el email de prueba: ${error.message}`)
  await seedRequiredAthleteDocuments(client, athleteId)
}

export async function createTestAthlete(client, overrides = {}) {
  const suffix = randomUUID().slice(0, 8)
  // El documento se sortea una vez: si el 502 llegó después de insertar, el
  // reintento choca con el mismo DNI/mail y se lee la fila que ya quedó.
  const row = {
    full_name: `Atleta Cupo ${suffix}`,
    // 8 dígitos, sin colisionar con datos reales ni entre corridas.
    document_id: String(90_000_000 + Math.floor(Math.random() * 9_999_999)),
    email: `capacity-${suffix}@pluarg.test`,
    status: 'registrado',
    // Las inscripciones reales requieren el perfil competitivo completo.
    // Mantenerlo en el helper hace que los tests de checkout ejerciten el
    // precio y cupo, no una validación de perfil ajena al escenario.
    birth_date: '1994-05-18',
    sex: 'Masculino',
    gym: 'PLU Test Team',
    phone: '+5491100000000',
    country: 'Argentina',
    province: 'Buenos Aires',
    city: 'CABA',
    division: 'Open',
    category: 'Raw',
    estimated_weight: 90,
    // Sin esto assertEmailVerified (server/routes/athletes.js) responde 403
    // y el test nunca llegaría a ejercitar el chequeo de cupo.
    email_verified_at: new Date().toISOString(),
    ...ANSWERED_COACH(),
    ...overrides,
  }
  let { data, error } = await withGatewayRetry(() =>
    client.from('athletes').insert(row).select('id').single(),
  )
  if (error?.code === '23505') {
    ;({ data, error } = await withGatewayRetry(() =>
      client.from('athletes').select('id').eq('email', row.email).single(),
    ))
  }

  if (error) throw new Error(`No se pudo crear el atleta de prueba: ${error.message}`)
  await seedRequiredAthleteDocuments(client, data.id)
  return data.id
}

export async function athleteSessionCookie(client, athleteId) {
  const session = await createAthleteSession({
    client,
    athleteId,
    req: { get: () => undefined, ip: '127.0.0.1' },
  })
  return `${ATHLETE_SESSION_COOKIE_NAME}=${session.token}`
}
