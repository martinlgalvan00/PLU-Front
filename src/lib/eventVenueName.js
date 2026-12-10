function fold(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

/**
 * Nombre de sede para un título: el panel suele cargarla como
 * "La Troupé multieventos - Banfield", y la localidad ya se muestra en su
 * propia línea. Saca el último tramo ("- Banfield", "· Banfield") solo si ese
 * tramo aparece en la localidad; si no, devuelve el nombre tal cual.
 */
export function venueTitleWithoutLocality(venue, locality = '') {
  const name = String(venue || '').trim()
  if (!name) return ''
  const parts = name.split(/\s+[-–—·|]\s+/)
  if (parts.length < 2) return name
  const tail = fold(parts.at(-1)).trim()
  if (!tail || !fold(locality).includes(tail)) return name
  return parts.slice(0, -1).join(' - ').trim()
}
