import { parseManualCheckinCode } from './manualCheckinCode.js'
import { parsePracticeScan } from './practiceQr.js'
import { normalizeDni, parseStationDniCode } from '../../shared/stationDniCode.js'

/**
 * ¿Lo leyó la cámara con forma de DNI (`DNI:<n>` o 7-8 dígitos sueltos)?
 *
 * El DNI se busca sólo tipeado (o dictado), con el documento en la mano. Un
 * QR impreso con el número de otra persona no puede abrir su entrada: el
 * número no es secreto y haría de credencial al portador. Los DNI de mentira
 * de la hoja de práctica siguen su camino.
 *
 * @param {unknown} raw lo leído
 * @param {'camera' | 'manual' | undefined} source de dónde vino; sin dato se
 *   toma como cámara (lo seguro).
 */
export function isCameraReadDni(raw, source) {
  if (source === 'manual') return false
  if (parsePracticeScan(raw)) return false
  return (
    Boolean(parseStationDniCode(raw)) ||
    Boolean(normalizeDni(raw)) ||
    parseManualCheckinCode(raw)?.kind === 'dni'
  )
}
