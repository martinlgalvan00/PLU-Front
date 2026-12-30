import { apiGet } from '../lib/api.js'
import {
  buildMembershipShirtExport,
  MEMBERSHIP_SHIRTS_ALL_SEASONS,
} from '../../shared/membershipShirt.js'
import { createXlsx } from './exportService.js'
import { membershipShirtRosterPath } from './membershipShirtService.js'

/**
 * Excel auditado de una temporada o de todas: detalle por afiliado y totales
 * por talle. La vista conjunta suma los totales por temporada.
 */
export async function downloadMembershipShirts(season) {
  const roster = await apiGet(
    membershipShirtRosterPath('/api/athletes/admin/membership-shirts/export', season),
  )
  const allSeasons = season === MEMBERSHIP_SHIRTS_ALL_SEASONS
  if (!Array.isArray(roster?.rows) || (allSeasons && roster.allSeasons !== true)) {
    throw new Error('Respuesta de exportación inválida.')
  }
  const { rows, totals, seasons } = buildMembershipShirtExport(
    allSeasons ? null : roster.season,
    roster.rows,
  )
  if (rows.length === 0) return { empty: true, count: 0, truncated: false }
  const created = await createXlsx(
    `remeras-afiliados-${allSeasons ? 'todas' : roster.season}.xlsx`,
    rows,
    'Remeras',
    {
      extraSheets: [
        { sheetName: 'Totales por talle', rows: totals },
        ...(allSeasons ? [{ sheetName: 'Totales por temporada', rows: seasons }] : []),
      ],
    },
  )
  if (!created) throw new Error('No se generó el archivo.')
  return { empty: false, count: rows.length, truncated: Boolean(roster.truncated) }
}
