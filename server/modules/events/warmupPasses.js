import { HttpError } from '../../lib/errors.js'

/**
 * Entrada en calor habilitada por la organización (event_warmup_passes,
 * 20280124100000): la credencial de competidor de estas personas abre la
 * entrada en calor todos los días del torneo, entrene o no a alguien que
 * compite ese día. Es una excepción explícita, por evento y por persona.
 *
 * Solo competidores CONFIRMADOS del evento: la excepción vive en su
 * credencial de competidor; sin inscripción no hay QR que la use.
 * Cargar o quitar una cambia la revisión de la lista sin señal sola
 * (staff_get_event_checkin_allowlist_revision), así que los teléfonos de la
 * puerta la bajan en la próxima sincronización.
 */

const CANDIDATE_LIMIT = 8
const NOTE_MAX = 200

function check(result, message) {
  if (result?.error) throw new HttpError(502, message)
  return result?.data ?? null
}

async function loadEvent(client, slug) {
  const event = check(
    await client.from('events').select('id, slug, organization_id').eq('slug', slug).maybeSingle(),
    'No se pudo leer el evento.',
  )
  if (!event) throw new HttpError(404, 'Evento no encontrado.')
  return event
}

function competesDayOf(registration) {
  const day = registration?.event_days
  return (Array.isArray(day) ? day[0]?.date : day?.date) ?? null
}

/** Quiénes tienen la excepción en este evento, con su día de competencia. */
export async function listWarmupPasses(client, slug) {
  const event = await loadEvent(client, slug)
  const passes =
    check(
      await client
        .from('event_warmup_passes')
        .select('athlete_id, note, created_by, created_at')
        .eq('event_id', event.id)
        .order('created_at', { ascending: true }),
      'No se pudieron leer los habilitados de la entrada en calor.',
    ) ?? []
  if (passes.length === 0) return { eventId: event.id, passes: [] }

  const athleteIds = passes.map((pass) => pass.athlete_id)
  const registrations =
    check(
      await client
        .from('event_registrations')
        .select('athlete_id, status, athletes(full_name), event_days(date)')
        .eq('event_id', event.id)
        .in('athlete_id', athleteIds),
      'No se pudieron leer las inscripciones.',
    ) ?? []
  const byAthlete = new Map(registrations.map((row) => [row.athlete_id, row]))

  return {
    eventId: event.id,
    passes: passes.map((pass) => {
      const registration = byAthlete.get(pass.athlete_id)
      const athlete = Array.isArray(registration?.athletes) ? registration.athletes[0] : registration?.athletes
      return {
        athleteId: pass.athlete_id,
        name: athlete?.full_name ?? null,
        competesDay: competesDayOf(registration),
        // Si la inscripción se dio de baja, la excepción queda pero no abre nada.
        confirmed: registration?.status === 'confirmada',
        note: pass.note ?? null,
        createdBy: pass.created_by ?? null,
        createdAt: pass.created_at,
      }
    }),
  }
}

/** Competidores confirmados del evento que coinciden con lo buscado. */
export async function searchWarmupPassCandidates(client, slug, query) {
  const term = String(query ?? '')
    .trim()
    .replace(/[%_,()]/g, ' ')
    .replace(/\s+/g, ' ')
  if (term.length < 2) return []
  const event = await loadEvent(client, slug)
  const rows =
    check(
      await client
        .from('event_registrations')
        .select('athlete_id, athletes!inner(full_name), event_days(date)')
        .eq('event_id', event.id)
        .eq('status', 'confirmada')
        .ilike('athletes.full_name', `%${term}%`)
        .limit(CANDIDATE_LIMIT),
      'No se pudo buscar entre los competidores.',
    ) ?? []
  return rows.map((row) => {
    const athlete = Array.isArray(row.athletes) ? row.athletes[0] : row.athletes
    return { athleteId: row.athlete_id, name: athlete?.full_name ?? null, competesDay: competesDayOf(row) }
  })
}

async function audit(client, action, eventId, athleteId, actor, metadata) {
  check(
    await client.from('domain_audit_logs').insert({
      action,
      entity_type: 'event',
      entity_id: eventId,
      actor_type: 'staff',
      actor_id: actor,
      metadata: { athleteId, ...metadata },
    }),
    'No se pudo registrar el cambio.',
  )
}

/** Habilita a un competidor confirmado. Repetirlo no duplica nada. */
export async function grantWarmupPass(client, slug, athleteId, { actor, note = null } = {}) {
  const event = await loadEvent(client, slug)
  const registration = check(
    await client
      .from('event_registrations')
      .select('id')
      .eq('event_id', event.id)
      .eq('athlete_id', athleteId)
      .eq('status', 'confirmada')
      .limit(1)
      .maybeSingle(),
    'No se pudo leer la inscripción.',
  )
  if (!registration) {
    throw new HttpError(422, 'Solo se habilita a competidores confirmados de este evento.', {
      code: 'WARMUP_PASS_NOT_COMPETITOR',
    })
  }
  const cleanNote = note ? String(note).trim().slice(0, NOTE_MAX) || null : null
  check(
    await client.from('event_warmup_passes').upsert(
      {
        event_id: event.id,
        organization_id: event.organization_id ?? null,
        athlete_id: athleteId,
        created_by: actor,
        note: cleanNote,
      },
      { onConflict: 'event_id,athlete_id', ignoreDuplicates: true },
    ),
    'No se pudo habilitar a esa persona.',
  )
  await audit(client, 'warmup_pass.granted', event.id, athleteId, actor, { eventSlug: event.slug, note: cleanNote })
  return listWarmupPasses(client, slug)
}

/** Quita la excepción. Sin excepción no hay nada que quitar: no es error. */
export async function revokeWarmupPass(client, slug, athleteId, { actor } = {}) {
  const event = await loadEvent(client, slug)
  check(
    await client.from('event_warmup_passes').delete().eq('event_id', event.id).eq('athlete_id', athleteId),
    'No se pudo quitar la habilitación.',
  )
  await audit(client, 'warmup_pass.revoked', event.id, athleteId, actor, { eventSlug: event.slug })
  return listWarmupPasses(client, slug)
}
