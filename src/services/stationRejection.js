import { looksLikeSignedTicketCredential, parseTicketCredential } from '../../shared/ticketCredential.js'
import { prepareCheckinScan } from '../lib/doorSpokenCode.js'

/**
 * Rechazos del puesto que no tienen ficha: lo escaneado no llevó a ninguna
 * entrada. El 12 y 13/12 fueron ~25 escaneos con el mismo "Credencial no
 * encontrada" para cosas distintas: un QR que no era de PLU, una captura que
 * la cámara leyó a medias, un QR de otro evento o uno reemplazado. Cada caso
 * pide algo distinto en la puerta, y ninguno muestra datos de nadie.
 */

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
// Pedazo de un token: sólo hexadecimales y guiones, sin la forma completa.
const TOKEN_FRAGMENT = /^[0-9a-f-]+$/i
const MIN_FRAGMENT_HEX = 8

/**
 * Qué forma tiene lo que se escaneó, sin preguntarle a nadie (anda igual sin
 * señal). Sólo mira el texto: no dice si la entrada existe.
 * - `plu`: un QR firmado entero, el token de una entrada (pelado o en el link
 *   de la credencial) o un código de puerta XXX-XXX.
 * - `unreadable`: empieza como un QR de PLU pero está cortado o roto (la
 *   cámara leyó una captura con poco brillo o de lejos).
 * - `not_plu`: cualquier otra cosa (un link de otro sitio, wifi, texto).
 * @param {string} raw
 * @returns {'plu' | 'unreadable' | 'not_plu'}
 */
export function stationScanFormat(raw) {
  const prepared = prepareCheckinScan(raw)
  if (prepared.kind === 'empty') return 'unreadable'
  if (prepared.kind === 'door' || prepared.kind === 'member') return 'plu'
  const text = prepared.raw
  if (looksLikeSignedTicketCredential(text)) {
    const parsed = parseTicketCredential(text)
    if (parsed.ok) return 'plu'
    // Cortado o con caracteres de más: lectura a medias. Otra versión u otro
    // tipo ("PT9:…") no es algo que PLU emita.
    return parsed.stage === 'version' || parsed.stage === 'type' ? 'not_plu' : 'unreadable'
  }
  if (UUID.test(prepared.parsed?.code ?? '')) return 'plu'
  // El link de la credencial con el token cortado.
  if (/credencial=/i.test(text)) return 'unreadable'
  const compact = text.replace(/\s+/g, '')
  const hex = compact.replace(/-/g, '').length
  if (TOKEN_FRAGMENT.test(compact) && hex >= MIN_FRAGMENT_HEX) return 'unreadable'
  return 'not_plu'
}

const UNMATCHED = new Set(['not_found', 'invalid', 'offline_not_found', 'offline_credential_invalid'])

/**
 * El texto del rechazo sin ficha (`securityGate.station.rejection.*`), o null
 * si el veredicto no es de estos o no se sabe qué se escaneó.
 * - `other_event`: lo dice el servidor (con señal).
 * - `replaced`: el servidor o la lista firmada dicen que hubo una reemisión.
 * - `not_plu` / `unreadable`: por la forma del texto, con o sin señal.
 * - `not_found`: forma de PLU y nada en la base. Sin señal no se puede saber
 *   si existe: queda el "No está en la lista" de siempre.
 * La búsqueda por DNI tiene su propio "no figura".
 * @param {{ outcome?: string | null, format?: string, replaced?: boolean, viaDni?: boolean }} scan
 * @returns {'not_plu' | 'other_event' | 'unreadable' | 'not_found' | 'replaced' | null}
 */
export function stationRejection(scan) {
  if (!scan || scan.viaDni) return null
  if (scan.outcome === 'other_event') return 'other_event'
  if (!UNMATCHED.has(scan.outcome)) return null
  if (scan.replaced) return 'replaced'
  if (scan.format === 'not_plu' || scan.format === 'unreadable') return scan.format
  if (scan.format !== 'plu' || scan.outcome === 'offline_not_found') return null
  return 'not_found'
}
