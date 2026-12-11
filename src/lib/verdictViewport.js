/**
 * Cuánto desplazar la página para que el veredicto del puesto quede a la
 * vista entero: de su borde de arriba (debajo del encabezado fijo) hasta el
 * final de lo que hay que mirar o tocar (la ficha y, si está, la fila de
 * "Confirmar ingreso / No pasa").
 *
 * Devuelve el desplazamiento vertical en px (negativo = subir) o 0 si ya se
 * ve. Si no entra entero, manda el borde de arriba: el veredicto se lee
 * primero y lo que sigue se alcanza bajando.
 *
 * @param {{ top: number, bottom: number, viewportHeight: number, headerBottom?: number, margin?: number }} box
 *   Coordenadas de pantalla (getBoundingClientRect).
 * @returns {number}
 */
export function verdictScrollDelta({ top, bottom, viewportHeight, headerBottom = 0, margin = 12 }) {
  if (![top, bottom, viewportHeight].every(Number.isFinite)) return 0
  const minTop = Math.max(0, headerBottom) + margin
  const maxBottom = viewportHeight - margin
  if (top < minTop) return Math.round(top - minTop)
  if (bottom <= maxBottom) return 0
  // Bajar lo justo para mostrar el final, sin que el comienzo quede tapado.
  return Math.round(Math.min(bottom - maxBottom, top - minTop))
}
