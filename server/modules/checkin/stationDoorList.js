/**
 * stationDoorList.js — PLU ARG
 *
 * Lista de respaldo del puesto de Seguridad (cuarta vía, docs/PLAN_B_PUERTA.md):
 * quiénes pueden entrar por la puerta de la cuenta, para bajarla al teléfono
 * en PDF y trabajar si el sistema no anda.
 *
 * Sale de la misma planilla que baja el responsable (`loadDoorSheet`), pero
 * recortada para el teléfono de cada guardia (decisión del 10/12/2026):
 * - sólo quien hoy pasaría: entrada `pagada`, inscripción `confirmada` (lo
 *   mismo que exigen `staff_check_in_ticket` y `staff_check_in_registration`);
 * - sólo quien abre la zona de la cuenta, si tiene una;
 * - del DNI, sólo los últimos cuatro: alcanzan para cotejar con el documento
 *   en la mano sin llevarse el padrón;
 * - ni mail ni teléfono ni la referencia de la planilla: el puesto no carga papel;
 * - del código XXX-XXX, sólo la primera mitad (auditoría 10/12): entero abre la
 *   puerta dictado, y un PDF que se reenvía o un teléfono perdido daba los
 *   códigos de toda la zona.
 */
import {
  canZoneScanCredential,
  credentialOpensZone,
} from '../../../src/services/securityZoneService.js'
import { maskGateCode } from '../../../src/lib/ticketGateCode.js'

const READY_STATUS = Object.freeze({ ticket: 'pagada', registration: 'confirmada' })

/** Últimos cuatro dígitos del documento, o vacío. Nunca el número entero. */
export function documentLast4(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.length >= 4 ? digits.slice(-4) : ''
}

function opensZone(row, zoneScope) {
  if (!zoneScope) return true
  if (!canZoneScanCredential(zoneScope, row.kind)) return false
  return row.kind !== 'ticket' || credentialOpensZone(row.credentialScopes, zoneScope)
}

/**
 * Proyección de las filas de `assembleDoorSheet` para el puesto. Pura: arma
 * campo por campo (no copia la fila), así un dato nuevo de la planilla no se
 * filtra solo al teléfono.
 */
export function projectStationDoorList(rows = [], { zoneScope = null } = {}) {
  return rows
    .filter((row) => READY_STATUS[row.kind] === row.status && opensZone(row, zoneScope))
    .map((row) => {
      const first = row.checkIns?.[0] ?? null
      return {
        kind: row.kind,
        name: String(row.name ?? ''),
        typeName: row.kind === 'ticket' ? String(row.typeName ?? '') : null,
        gateCode: maskGateCode(row.gateCode),
        documentLast4: documentLast4(row.documentId),
        access: row.access ?? { mode: 'all' },
        competesDay: row.competesDay ?? null,
        entered: first ? { at: first.at ?? null, gate: String(first.gate ?? '') } : null,
      }
    })
}
