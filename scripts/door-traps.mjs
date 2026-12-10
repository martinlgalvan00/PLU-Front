/**
 * door-traps.mjs — PLU ARG
 *
 * Catálogo de QR y códigos TRAMPA para probar el puesto de Seguridad: falsos,
 * adulterados, de otro tipo o con formato roto. Ninguno abre la puerta. De
 * acá salen dos cosas, para que no se desincronicen:
 * - tests/api.stationTraps.test.js: pasa cada trampa por la ruta real del
 *   puesto y exige el resultado esperado;
 * - scripts/generate-door-trap-sheet.mjs: la hoja PDF con los QR para
 *   escanearlos con el teléfono del puesto (en DEV).
 *
 * Los tokens "inventados" son UUID v4 al azar fijos: no corresponden a nada
 * de la base. La credencial firmada falsa tiene la forma exacta de un QR PT1
 * del Pitbull, pero la firma es ruido: el servidor la rechaza antes de buscar
 * nada.
 *
 * `online`: lo que muestra el puesto con señal (outcome del puesto).
 * `offline`: lo que puede mostrar sin señal, contra la lista del teléfono.
 *   Para el QR firmado depende de si el teléfono guardó la lista firmada:
 *   con ella dice "QR no válido"; sin ella deriva a la mesa. Nunca pasa.
 */
import { encodeTicketCredential, serializeTicketClaims } from '../shared/ticketCredential.js'

/** Evento real del Pitbull: la credencial falsa "apunta" a él. */
export const PITBULL_EVENT_ID = 'ef80d557-dc24-464b-b13f-e85af481fe13'

const FAKE_TOKEN = 'bbb1f0ad-d1fa-4d81-9d5a-45d407c6a186'
const FAKE_VERIFY_TOKEN = '519adf7b-18a6-4347-ade3-fc03c50d362a'
const FAKE_SIGNED_TICKET = 'e5229de3-9c8e-4f27-9a5f-ea946b35c23c'

/** QR PT1 con la forma correcta y firma de ruido (determinística). */
export function forgedSignedCredential() {
  const body = serializeTicketClaims({
    kid: 'plu1',
    ticketId: FAKE_SIGNED_TICKET,
    eventId: PITBULL_EVENT_ID,
    generation: 0,
    notBefore: 1_765_000_000,
    expiresAt: 1_766_000_000,
  })
  const signature = Uint8Array.from({ length: 64 }, (_, index) => (index * 37 + 11) % 256)
  return encodeTicketCredential(body, signature)
}

export const DOOR_TRAPS = Object.freeze([
  {
    id: 'texto',
    title: 'Texto cualquiera',
    why: 'Un QR que no es de PLU.',
    text: 'Hola, soy un QR trucho',
    online: 'invalid',
    offline: 'offline_not_found',
  },
  {
    id: 'link',
    title: 'Link a otro sitio',
    why: 'Parece una entrada, pero es de otra página.',
    text: 'https://example.com/entrada/PITBULL-VIP-0001',
    online: 'invalid',
    offline: 'offline_not_found',
  },
  {
    id: 'wifi',
    title: 'QR de wifi',
    why: 'Cualquier QR del lugar.',
    text: 'WIFI:T:WPA;S:PLU-Invitados;P:12345678;;',
    online: 'invalid',
    offline: 'offline_not_found',
  },
  {
    id: 'token',
    title: 'Entrada inventada',
    why: 'Tiene la forma de un QR de PLU, pero no existe.',
    text: FAKE_TOKEN,
    online: 'not_found',
    offline: 'offline_not_found',
  },
  {
    id: 'verificar',
    title: 'Link de entrada inventado',
    why: 'El formato exacto de un QR de entrada de PLU, con un código que no existe.',
    text: `https://plu-arg.com/?credencial=${FAKE_VERIFY_TOKEN}&evento=pitbull-classic-2026&tipo=ticket`,
    online: 'not_found',
    offline: 'offline_not_found',
  },
  {
    id: 'firmado',
    title: 'QR firmado falsificado',
    why: 'Idéntico a un QR nuevo del Pitbull, con la firma inventada.',
    text: forgedSignedCredential(),
    online: 'invalid',
    offline: ['offline_credential_invalid', 'offline_not_found'],
  },
  {
    id: 'version',
    title: 'QR firmado de otra versión',
    why: 'Un formato que PLU no emite.',
    text: 'PT9:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    online: 'invalid',
    offline: ['offline_credential_invalid', 'offline_not_found'],
  },
  {
    id: 'practica',
    title: 'Práctica adulterada',
    why: 'Imita un QR de práctica con un tipo que no existe.',
    text: 'PLU-PRACTICA:vip:01',
    online: 'invalid',
    offline: 'offline_not_found',
  },
  {
    id: 'inyeccion',
    title: 'Intento de inyección',
    why: 'Texto que intenta romper la base.',
    text: "'; DROP TABLE tickets; --",
    online: 'invalid',
    offline: 'offline_not_found',
  },
  {
    id: 'codigo',
    title: 'Código de puerta inventado',
    why: 'Para tipear en Código: bien formado, pero no existe.',
    text: 'Q7W-3ZX',
    typed: true,
    online: 'not_found',
    offline: 'offline_door_code',
  },
])
