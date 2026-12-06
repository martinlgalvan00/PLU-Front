/**
 * Documento que la puerta puede mostrar de una fila de la lista offline.
 *
 * La lista nueva no trae el documento: trae su huella y los últimos cuatro
 * caracteres. Una lista vieja todavía guardada en el teléfono sí lo trae
 * entero y se sigue mostrando hasta que se reemplace.
 */
export function offlineDocumentLabel(entry) {
  const raw = entry?.attendeeDni ?? entry?.athleteDocument
  if (raw) return String(raw)
  const last4 = entry?.attendeeDocumentLast4 ?? entry?.documentLast4
  return last4 ? `···${last4}` : null
}

/** "···1234": documento recortado de la lista offline. */
export function isMaskedDocument(value) {
  return String(value ?? '').startsWith('···')
}
