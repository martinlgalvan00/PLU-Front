/**
 * Estándares de clasificación. La tabla numérica oficial todavía no está
 * cargada: no se inventan Elite, Master ni Clase I.
 */

export function officialClassificationTable() {
  return null
}

export function classifyLifter(_row, table = officialClassificationTable()) {
  if (!table) return null
  return null
}

export function bestMeetStandard(_rows = [], table = officialClassificationTable()) {
  if (!table) {
    return {
      available: false,
      reason: 'official_table_pending',
      best: null,
    }
  }
  return {
    available: false,
    reason: 'official_table_pending',
    best: null,
  }
}
