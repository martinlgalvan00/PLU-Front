/**
 * Remera sin cargo para afiliados: una por atleta y temporada.
 * Los talles tienen que coincidir con `supabase/migrations/20280205100000_membership_shirts.sql`.
 */

export const MEMBERSHIP_SHIRT_SIZES = Object.freeze([
  'XS',
  'S',
  'M',
  'L',
  'XL',
  'XXL',
  '3XL',
  '4XL',
])

export const MEMBERSHIP_SHIRT_SEASON_MAX = 20
/** Vista conjunta de todas las temporadas en el panel. */
export const MEMBERSHIP_SHIRTS_ALL_SEASONS = 'all'

/** Mails por atleta y temporada. Coincide con `membership_shirt_reminders.sent_count`. */
export const MEMBERSHIP_SHIRT_REMINDER_MAX = 3

export const MEMBERSHIP_SHIRT_STATUS = Object.freeze({
  MISSING: 'missing',
  PENDING: 'pending',
  DELIVERED: 'delivered',
})

export const MEMBERSHIP_SHIRT_ERRORS = Object.freeze({
  UNAVAILABLE: 'MEMBERSHIP_SHIRTS_UNAVAILABLE',
  NOT_FOUND: 'MEMBERSHIP_SHIRT_NOT_FOUND',
  NOT_ELIGIBLE: 'MEMBERSHIP_SHIRT_NOT_ELIGIBLE',
  DELIVERED: 'MEMBERSHIP_SHIRT_DELIVERED',
  SIZE_CHANGED: 'MEMBERSHIP_SHIRT_SIZE_CHANGED',
  MAIL_UNAVAILABLE: 'MEMBERSHIP_SHIRT_MAIL_UNAVAILABLE',
})

export function membershipShirtStatus(row) {
  if (row?.deliveredAt) return MEMBERSHIP_SHIRT_STATUS.DELIVERED
  return row?.size ? MEMBERSHIP_SHIRT_STATUS.PENDING : MEMBERSHIP_SHIRT_STATUS.MISSING
}

/** Totales de la temporada y por talle, en una sola pasada. */
export function summarizeMembershipShirts(rows = []) {
  const bySize = new Map(
    MEMBERSHIP_SHIRT_SIZES.map((size) => [size, { size, total: 0, pending: 0, delivered: 0 }]),
  )
  const summary = { total: 0, missing: 0, pending: 0, delivered: 0 }

  for (const row of rows) {
    const status = membershipShirtStatus(row)
    summary.total += 1
    summary[status] += 1
    const bucket = bySize.get(row.size)
    if (bucket) {
      bucket.total += 1
      bucket[status] += 1
    }
  }

  return { ...summary, sizes: [...bySize.values()] }
}

const STATUS_LABELS = {
  [MEMBERSHIP_SHIRT_STATUS.MISSING]: 'Sin talle',
  [MEMBERSHIP_SHIRT_STATUS.PENDING]: 'Pendiente de entrega',
  [MEMBERSHIP_SHIRT_STATUS.DELIVERED]: 'Entregada',
}

const argentinaDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const argentinaDate = (value) => (value ? argentinaDay.format(new Date(value)) : '')

function coverageLabel(row) {
  if (!row.eligible) return 'Sin vigencia'
  return row.scheduled ? 'Programada' : 'Vigente'
}

/** Con `season` en null es la vista conjunta: cada fila trae su temporada. */
export function buildMembershipShirtExport(season, rows = []) {
  const summary = summarizeMembershipShirts(rows)
  const perSeason = new Map()
  if (!season) {
    for (const row of rows) {
      const totals = perSeason.get(row.season) ?? {
        temporada: row.season,
        con_talle: 0,
        pendientes: 0,
        entregadas: 0,
        sin_talle: 0,
      }
      const status = membershipShirtStatus(row)
      if (status === MEMBERSHIP_SHIRT_STATUS.MISSING) totals.sin_talle += 1
      else {
        totals.con_talle += 1
        totals[status === MEMBERSHIP_SHIRT_STATUS.DELIVERED ? 'entregadas' : 'pendientes'] += 1
      }
      perSeason.set(row.season, totals)
    }
  }
  return {
    seasons: [...perSeason.values()].sort((a, b) =>
      String(b.temporada).localeCompare(String(a.temporada)),
    ),
    rows: rows.map((row) => ({
      temporada: row.season ?? season,
      atleta: row.fullName ?? '',
      documento: row.documentId ?? '',
      codigo_afiliado: row.memberCode ?? '',
      afiliacion: coverageLabel(row),
      talle: row.size ?? '',
      estado: STATUS_LABELS[membershipShirtStatus(row)],
      talle_pedido_el: argentinaDate(row.requestedAt),
      entregada_el: argentinaDate(row.deliveredAt),
      // Se guarda como `id:email`; al Excel va solo quién fue.
      entregada_por: String(row.deliveredBy ?? '').replace(/^[^:@]*:/, ''),
      email: row.email ?? '',
      telefono: row.phone ?? '',
      gimnasio: row.gym ?? '',
      ciudad: row.city ?? '',
      provincia: row.province ?? '',
    })),
    totals: [
      ...summary.sizes.map((bucket) => ({
        talle: bucket.size,
        total: bucket.total,
        pendientes: bucket.pending,
        entregadas: bucket.delivered,
      })),
      {
        talle: 'Total con talle',
        total: summary.pending + summary.delivered,
        pendientes: summary.pending,
        entregadas: summary.delivered,
      },
      { talle: 'Sin talle', total: summary.missing, pendientes: null, entregadas: null },
    ],
  }
}
