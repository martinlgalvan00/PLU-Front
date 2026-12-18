import { credentialOpensZone } from '../../../src/services/securityZoneService.js'

/**
 * La otra credencial del mismo juego que sí abre esta zona.
 *
 * Un juego (mismo `bundle_id` y tipo) es UNA persona: el entrenador tiene
 * Espectador (puerta general) y ENTRENADOR (entrada en calor). En la puerta
 * principal mostraba el QR de ENTRENADOR, salía "otra zona" y tenía que buscar
 * el otro QR con la fila esperando (12/12: 12 rechazos, dos no entraron). Con
 * esto el puesto escanea la credencial del juego que corresponde a su zona, y
 * decide sobre ella todo lo demás (pago, ya ingresó, vigencia), como siempre.
 *
 * Sólo lectura. Si algo falla devuelve null y el escaneo sigue como antes.
 *
 * @returns {Promise<null | { qrToken: string, credentialLabel: string | null }>}
 */
export async function findBundleSiblingForZone(client, ticketId, zoneScope) {
  if (!client?.from || !ticketId || !zoneScope) return null
  try {
    const own = await client
      .from('tickets')
      .select('id, bundle_id, ticket_type_id')
      .eq('id', ticketId)
      .limit(1)
    const ticket = own?.data?.[0]
    if (own?.error || !ticket?.bundle_id) return null
    const siblings = await client
      .from('tickets')
      .select('id, qr_token, credential_label, credential_scopes, status')
      .eq('bundle_id', ticket.bundle_id)
      .eq('ticket_type_id', ticket.ticket_type_id)
      .limit(10)
    if (siblings?.error) return null
    const match = (siblings?.data ?? []).find(
      (row) =>
        row.id !== ticketId &&
        row.qr_token &&
        row.status !== 'cancelada' &&
        credentialOpensZone(row.credential_scopes, zoneScope),
    )
    return match
      ? { qrToken: match.qr_token, credentialLabel: match.credential_label ?? null }
      : null
  } catch {
    return null
  }
}
