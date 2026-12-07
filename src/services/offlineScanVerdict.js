import { doorDate } from '../lib/doorClock.js'
import { offlineDocumentLabel } from '../lib/offlineDocument.js'
import { TICKET_VALIDITY_STATUS, ticketValidityStatus } from '../lib/ticketValidity.js'
import { ticketRequiresLiveDoor } from '../lib/ticketValidityPolicy.js'
import { WARMUP_ZONE_SCOPE, offlineWarmupAccess } from '../lib/warmupAccess.js'
import {
  applyTicketZoneOutcome,
  athleteDoorWindowOutcome,
  registrationCheckinStatus,
  registrationZoneOutcome,
} from './checkinScanService.js'

/**
 * Una entrada se sincroniza con su token (vino de escanear el QR) o con su id
 * (fila de la lista v2, que no trae token). Sin ninguno, sólo con señal.
 */
export function offlineTicketSyncable(entry) {
  return Boolean(entry?.qrToken || entry?.ticketId)
}

/** Id de fila estable: la lista v2 no trae el token. */
function offlineTicketRowId(entry) {
  return `tkt-${entry.ticketId ?? entry.qrToken ?? entry.qrHash ?? entry.ticketCode}`
}

/**
 * Veredicto sin servidor contra la lista descargada (findInAllowlist): la
 * misma regla para el escáner del panel y el puesto de Seguridad. `ready`
 * todavía no es un ingreso: quien llama decide si lo encola.
 */
export function buildOfflineScanResult(found, zoneScope) {
  if (!found) return { outcome: 'not_found', offline: true }

  const { kind, entry } = found
  const alreadyUsed = Boolean(entry.checkedInAt) || entry.checkedInLocally

  if (kind === 'ticket') {
    if (ticketRequiresLiveDoor(entry)) {
      return applyTicketZoneOutcome(
        {
          kind: 'ticket',
          outcome: 'needs_online',
          offline: true,
          canCheckIn: false,
          qrToken: entry.qrToken,
          status: entry.status,
          row: {
            id: offlineTicketRowId(entry),
            ticketCode: entry.ticketCode,
            gateCode: entry.gateCode ?? null,
            qrToken: entry.qrToken ?? null,
            qrHash: entry.qrHash ?? null,
            ticketId: entry.ticketId ?? null,
            type: 'espectador',
            name: entry.attendeeName,
            document: offlineDocumentLabel(entry),
            meta: entry.ticketTypeName ?? entry.ticketCode,
            ticketTypeName: entry.ticketTypeName,
            validityMode: entry.validityMode,
            credentialLabel: entry.credentialLabel ?? null,
            credentialScopes: entry.credentialScopes ?? [],
            status: entry.status,
            validFrom: entry.validFrom ?? null,
            validUntil: entry.validUntil ?? null,
          },
        },
        zoneScope,
      )
    }
    const validity = ticketValidityStatus(entry, doorDate())
    const verdict = alreadyUsed
      ? 'already_used'
      : entry.status !== 'pagada'
        ? 'not_ready'
        : validity === TICKET_VALIDITY_STATUS.UPCOMING
          ? 'not_yet_valid'
          : validity === TICKET_VALIDITY_STATUS.EXPIRED
            ? 'expired'
            : 'ready'
    // Lista v2 sin `ticketId` (servidor viejo) y sin escanear el QR: no hay con
    // qué sincronizar el ingreso después. Pide señal en vez de encolarlo.
    const outcome = verdict === 'ready' && !offlineTicketSyncable(entry) ? 'needs_online' : verdict
    return applyTicketZoneOutcome(
      {
        kind: 'ticket',
        outcome,
        offline: true,
        localList: true,
        canCheckIn: outcome === 'ready',
        qrToken: entry.qrToken,
        status: alreadyUsed ? 'usada' : entry.status,
        row: {
          id: offlineTicketRowId(entry),
          ticketCode: entry.ticketCode,
          gateCode: entry.gateCode ?? null,
          qrToken: entry.qrToken ?? null,
          qrHash: entry.qrHash ?? null,
          ticketId: entry.ticketId ?? null,
          type: 'espectador',
          name: entry.attendeeName,
          document: offlineDocumentLabel(entry),
          meta: entry.ticketTypeName ?? entry.ticketCode,
          ticketTypeName: entry.ticketTypeName,
          ticketTypeDescription: entry.ticketTypeDescription ?? null,
          // Sin señal en la puerta esto es lo único que tiene el escáner.
          credentialLabel: entry.credentialLabel ?? null,
          credentialScopes: entry.credentialScopes ?? [],
          status: alreadyUsed ? 'usada' : entry.status,
          validFrom: entry.validFrom ?? null,
          validUntil: entry.validUntil ?? null,
          accessWindowKey: entry.accessWindowKey ?? null,
          accessUsageMode: entry.accessUsageMode ?? null,
        },
      },
      zoneScope,
    )
  }

  // Entrada en calor: decide con el dato de la lista y cuenta su propio
  // ingreso del día (ventana `warmup:`), no el de la puerta general.
  const warmup = zoneScope === WARMUP_ZONE_SCOPE ? offlineWarmupAccess(entry.warmup, doorDate()) : null
  const used = warmup ? Boolean(warmup.checkedInAt) || Boolean(entry.checkedInLocally) : alreadyUsed
  const status = registrationCheckinStatus({
    status: entry.status,
    checkedInAt: used ? 'offline' : null,
  })
  const doorWindow = found.doorWindow ?? null
  const outcome = athleteDoorWindowOutcome(
    registrationZoneOutcome(status, zoneScope, warmup, { offline: true }),
    doorWindow,
  )
  return {
    kind: 'registration',
    outcome,
    warmup,
    offline: true,
    localList: true,
    canCheckIn: outcome === 'ready',
    registrationId: entry.registrationId,
    status,
    row: {
      id: `reg-${entry.registrationId}`,
      registrationId: entry.registrationId,
      type: 'atleta',
      name: entry.athleteName,
      document: offlineDocumentLabel(entry),
      meta: [entry.category, entry.division].filter(Boolean).join(' · '),
      dayIndexes: 'all',
      status,
      doorWindow,
    },
  }
}
