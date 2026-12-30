import { PRIMARY_ORGANIZATION_ID } from '../../lib/organizations.js'
import { assertSupabaseResult, isMissingSchemaColumn } from '../../lib/supabaseRpc.js'

const PAGE_SIZE = 1000
const NON_TOURNAMENT_REGISTRATION_STATUSES = new Set(['cancelada', 'borrador'])

export const MEMBERSHIPS_EXPORT_ROW_CAP = 20000

function isUnder18(birthDate, todayIso) {
  const clean = String(birthDate ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false
  const [by, bm, bd] = clean.split('-').map(Number)
  const [ty, tm, td] = todayIso.slice(0, 10).split('-').map(Number)
  let age = ty - by
  if (tm < bm || (tm === bm && td < bd)) age -= 1
  return age < 18
}

/**
 * Lee el padrón completo de afiliaciones de la organización, paginado de a 1000
 * filas (sin el tope de 400 del snapshot del panel) con el perfil del atleta y
 * si tiene una inscripción vigente a un torneo.
 *
 * Se reutiliza tanto en `GET /api/exports/memberships` como en el script local
 * de escritorio (`scripts/export-affiliates-pdf.mjs`).
 */
export async function loadMembershipsExportData(
  client,
  { organizationId = PRIMARY_ORGANIZATION_ID, limit = MEMBERSHIPS_EXPORT_ROW_CAP } = {},
) {
  const cutoff = new Date().toISOString()
  const rawMemberships = []
  let offset = 0
  let truncated = false

  for (;;) {
    const remaining = limit - rawMemberships.length
    if (remaining <= 0) {
      truncated = true
      break
    }
    const pageLimit = Math.min(PAGE_SIZE, remaining)
    const response = await client
      .from('memberships')
      .select(
        `
          id, athlete_id, year, status, start_date, expiration_date, member_code, created_at, updated_at,
          athlete:athletes(
            id, full_name, document_id, email, phone, birth_date, gym, sex, division, category, city, province, country, status, documents_grandfathered
          )
        `,
      )
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + pageLimit - 1)

    const page = assertSupabaseResult(response, 'No se pudieron leer las afiliaciones para exportar.') ?? []
    rawMemberships.push(...page)

    if (page.length < pageLimit) break
    offset += page.length
    if (rawMemberships.length >= limit) {
      // Comprobamos si queda al menos una fila más para marcar `truncated` con exactitud.
      const probe = assertSupabaseResult(
        await client
          .from('memberships')
          .select('id')
          .eq('organization_id', organizationId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(offset, offset),
        'No se pudo comprobar el límite de afiliaciones.',
      )
      if ((probe ?? []).length > 0) truncated = true
      break
    }
  }

  const athleteIds = [...new Set(rawMemberships.map((row) => row.athlete_id).filter(Boolean))]
  const athletesWithTournament = new Set()
  const documentsByAthlete = new Map()

  for (let index = 0; index < athleteIds.length; index += PAGE_SIZE) {
    const chunk = athleteIds.slice(index, index + PAGE_SIZE)
    const [regsResponse, docsResponse] = await Promise.all([
      client
        .from('event_registrations')
        .select('athlete_id, status')
        .eq('organization_id', organizationId)
        .in('athlete_id', chunk),
      client
        .from('athlete_documents')
        .select('athlete_id, kind')
        .in('athlete_id', chunk),
    ])
    const regs =
      assertSupabaseResult(
        regsResponse,
        'No se pudieron leer las inscripciones para el padrón de afiliados.',
      ) ?? []
    for (const reg of regs) {
      if (reg?.athlete_id && !NON_TOURNAMENT_REGISTRATION_STATUSES.has(reg.status)) {
        athletesWithTournament.add(reg.athlete_id)
      }
    }
    if (!docsResponse.error) {
      for (const doc of docsResponse.data ?? []) {
        if (!doc?.athlete_id || !doc?.kind) continue
        let kinds = documentsByAthlete.get(doc.athlete_id)
        if (!kinds) {
          kinds = new Set()
          documentsByAthlete.set(doc.athlete_id, kinds)
        }
        kinds.add(doc.kind)
      }
    } else if (docsResponse.error.code !== 'PGRST205' && !isMissingSchemaColumn(docsResponse.error)) {
      assertSupabaseResult(docsResponse, 'No se pudieron leer los legajos para el padrón de afiliados.')
    }
  }

  const rows = rawMemberships.map((row) => {
    const athlete = row.athlete ?? null
    const docKinds = documentsByAthlete.get(row.athlete_id)
    const documentsComplete = Boolean(
      athlete?.documents_grandfathered === true ||
        (docKinds?.has('dni_front') &&
          docKinds?.has('dni_back') &&
          (!isUnder18(athlete?.birth_date, cutoff) || docKinds?.has('guardian_authorization'))),
    )
    return {
      id: row.id,
      athleteId: row.athlete_id,
      year: row.year,
      status: row.status,
      startDate: row.start_date,
      expirationDate: row.expiration_date,
      memberCode: row.member_code,
      createdAt: row.created_at ?? null,
      updatedAt: row.updated_at ?? null,
      hasTournamentRegistration: athletesWithTournament.has(row.athlete_id),
      documentsComplete,
      athlete: athlete
        ? {
            id: athlete.id,
            fullName: athlete.full_name,
            documentId: athlete.document_id,
            email: athlete.email,
            phone: athlete.phone,
            birthDate: athlete.birth_date,
            gym: athlete.gym,
            sex: athlete.sex,
            division: athlete.division,
            category: athlete.category,
            city: athlete.city,
            province: athlete.province,
            country: athlete.country,
            status: athlete.status,
            documentsGrandfathered: athlete.documents_grandfathered === true,
          }
        : null,
    }
  })

  return {
    generatedAt: cutoff,
    cutoff,
    total: rows.length,
    truncated,
    rows,
  }
}
