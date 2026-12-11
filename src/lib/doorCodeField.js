/**
 * Cuánto lleva escrito el campo "Código" de la puerta, para la guía de seis
 * marcas debajo del texto.
 *
 * El campo acepta más que el código de puerta (número de compra, DNI, el
 * enlace del QR): la guía sólo aparece mientras lo escrito tiene la forma
 * XXX-XXX que deja `formatManualScanInput`. Con otra cosa el campo vuelve a
 * ser un texto común, sin marcas que sugieran un largo que no es.
 */
export const DOOR_CODE_LENGTH = 6

const GATE_CODE_SHAPE = /^[A-Z0-9]{1,3}(-[A-Z0-9]{0,3})?$/

/**
 * @param {string} value  lo que muestra el campo (ya formateado)
 * @returns {{ codeLike: boolean, filled: number, complete: boolean }}
 */
export function doorCodeProgress(value) {
  const text = String(value ?? '').trim()
  if (!text) return { codeLike: true, filled: 0, complete: false }
  if (!GATE_CODE_SHAPE.test(text)) return { codeLike: false, filled: 0, complete: false }
  const filled = Math.min(DOOR_CODE_LENGTH, text.replace('-', '').length)
  return { codeLike: true, filled, complete: filled === DOOR_CODE_LENGTH }
}
