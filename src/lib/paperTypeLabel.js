/**
 * Tipo de entrada para el papel: sin la aclaración entre paréntesis
 * ("Público general 1 día (incluye el ingreso…)" → "Público general 1 día").
 * Los días ya tienen su columna y la aclaración estiraba la fila a seis
 * renglones. Lo usan la planilla del panel y la lista del puesto.
 */
export function paperTypeLabel(label) {
  const text = String(label ?? '')
  const short = text.replace(/\s*\([^)]*\)?\s*$/, '').trim()
  return short || text
}
