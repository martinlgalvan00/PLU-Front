import { describe, expect, it } from 'vitest'
import {
  STATION_REPLAY_WINDOW_MS,
  resolveStationReplay,
  stationFailureIsOutage,
  stationOutcomeAdmits,
} from '../src/services/securityStation.js'

const NOW = Date.parse('2026-12-12T15:00:30Z')
const CODE = 'ABC-DEF'

function alreadyUsed(previous = {}) {
  return {
    outcome: 'already_used',
    person: { kind: 'ticket', name: 'Persona Ficticia' },
    previous: { at: '2026-12-12T15:00:20Z', gate: 'Principal', byCurrentAccount: true, ...previous },
    serverNow: '2026-12-12T15:00:30Z',
    closesAt: null,
  }
}

describe('resolveStationReplay: la respuesta perdida no deja afuera al titular', () => {
  it('el reintento del código en duda, acreditado por esta cuenta hace instantes, es el ingreso de antes, en ámbar', () => {
    // Auditoría 10/12: salía en el verde de un ingreso nuevo. En esos dos
    // minutos el mismo QR lo puede mostrar otra persona: quien está en la
    // puerta tiene que ver "hace 10 s" y cotejar.
    const resolved = resolveStationReplay(alreadyUsed(), { code: CODE, at: NOW - 8000 }, CODE, NOW)
    expect(resolved).toMatchObject({ outcome: 'replayed_admission', replayed: true, agoSeconds: 10 })
    expect(resolved.person.name).toBe('Persona Ficticia')
    expect(resolved.previous).toMatchObject({ at: '2026-12-12T15:00:20Z', gate: 'Principal' })
    expect(stationOutcomeAdmits(resolved.outcome)).toBe(true)
  })

  it('la operación repetida por el motor (misma clave) también es el ingreso de antes', () => {
    const replayed = resolveStationReplay(
      {
        outcome: 'checked_in',
        serverNow: '2026-12-12T15:00:30Z',
        accreditation: { replayed: true, checkIn: { scannedAt: '2026-12-12T15:00:05Z' } },
      },
      null,
      CODE,
      NOW,
    )
    expect(replayed).toMatchObject({ outcome: 'replayed_admission', agoSeconds: 25 })
    const fresh = { outcome: 'checked_in', accreditation: { replayed: false } }
    expect(resolveStationReplay(fresh, null, CODE, NOW)).toBe(fresh)
  })

  it('sin un escaneo en duda, un ya usado sigue siendo ya usado', () => {
    expect(resolveStationReplay(alreadyUsed(), null, CODE, NOW).outcome).toBe('already_used')
  })

  it('otro código no hereda la duda', () => {
    const pending = { code: 'XYZ-123', at: NOW - 8000 }
    expect(resolveStationReplay(alreadyUsed(), pending, CODE, NOW).outcome).toBe('already_used')
  })

  it('si el ingreso previo lo registró otra cuenta, sale en rojo (captura de pantalla)', () => {
    const pending = { code: CODE, at: NOW - 8000 }
    const result = alreadyUsed({ byCurrentAccount: false })
    expect(resolveStationReplay(result, pending, CODE, NOW).outcome).toBe('already_used')
  })

  it('la misma cuenta en otro teléfono no es la respuesta perdida de este (t5-5)', () => {
    const pending = { code: CODE, at: NOW - 8000 }
    const result = alreadyUsed({ byThisDevice: false })
    expect(resolveStationReplay(result, pending, CODE, NOW).outcome).toBe('already_used')
    expect(resolveStationReplay(alreadyUsed({ byThisDevice: true }), pending, CODE, NOW).outcome).toBe('replayed_admission')
  })

  it('un ingreso previo viejo no se toma como el reintento', () => {
    const pending = { code: CODE, at: NOW - 8000 }
    const result = alreadyUsed({ at: new Date(NOW - STATION_REPLAY_WINDOW_MS - 1000).toISOString() })
    expect(resolveStationReplay(result, pending, CODE, NOW).outcome).toBe('already_used')
  })

  it('una duda vencida no habilita nada', () => {
    const pending = { code: CODE, at: NOW - STATION_REPLAY_WINDOW_MS - 1 }
    expect(resolveStationReplay(alreadyUsed(), pending, CODE, NOW).outcome).toBe('already_used')
  })

  it('no toca los demás veredictos', () => {
    const pending = { code: CODE, at: NOW - 8000 }
    const notReady = { outcome: 'not_ready', serverNow: '2026-12-12T15:00:30Z' }
    expect(resolveStationReplay(notReady, pending, CODE, NOW)).toBe(notReady)
  })
})

describe('escaneo en duda guardado: sobrevive a recargar la pestaña', () => {
  const SLUG = 'pitbull-classic-2026'

  it('reconoce el mismo código dentro de la ventana y no guarda el código en claro', async () => {
    const { rememberStationPending, recallStationPending } = await import(
      '../src/services/securityStation.js'
    )
    sessionStorage.clear()
    await rememberStationPending(SLUG, CODE, NOW - 5000)
    const stored = sessionStorage.getItem(`plu:station-pending:${SLUG}`)
    expect(stored).not.toContain(CODE)

    const pending = await recallStationPending(SLUG, CODE, NOW)
    expect(pending).toEqual({ code: CODE, at: NOW - 5000, key: null })
    expect(resolveStationReplay(alreadyUsed(), pending, CODE, NOW)).toMatchObject({
      outcome: 'replayed_admission',
    })
  })

  it('otro código o una duda vencida no se reconocen', async () => {
    const { rememberStationPending, recallStationPending } = await import(
      '../src/services/securityStation.js'
    )
    sessionStorage.clear()
    await rememberStationPending(SLUG, CODE, NOW - 5000)
    expect(await recallStationPending(SLUG, 'XYZ-QRS', NOW)).toBeNull()
    expect(await recallStationPending(SLUG, CODE, NOW + STATION_REPLAY_WINDOW_MS)).toBeNull()
    // La vencida se borra al leerla.
    expect(sessionStorage.getItem(`plu:station-pending:${SLUG}`)).toBeNull()
  })

  it('cada evento guarda su propia duda', async () => {
    const { forgetStationPending, rememberStationPending, recallStationPending } = await import(
      '../src/services/securityStation.js'
    )
    sessionStorage.clear()
    await rememberStationPending(SLUG, CODE, NOW - 1000)
    expect(await recallStationPending('otro-evento', CODE, NOW)).toBeNull()
    forgetStationPending(SLUG)
    expect(await recallStationPending(SLUG, CODE, NOW)).toBeNull()
  })
})

// Auditoría 09/12 (A-06): un QR con el texto "PT1:A" devolvía 503 y el puesto
// quedaba 30 s validando contra la lista, sin ver los ingresos de otras puertas.
describe('stationFailureIsOutage: qué falla pasa el puesto a la lista por un rato', () => {
  it('sin respuesta, timeout o 5xx del servidor: sí', () => {
    expect(stationFailureIsOutage({ status: 0, body: { timeoutMs: 8000 } })).toBe(true)
    expect(stationFailureIsOutage(new TypeError('Failed to fetch'))).toBe(true)
    expect(stationFailureIsOutage({ status: 500, body: { error: 'Error interno' } })).toBe(true)
    expect(stationFailureIsOutage({ status: 502, body: null })).toBe(true)
  })

  it('una credencial firmada que el servidor no puede verificar: no, depende de lo escaneado', () => {
    expect(
      stationFailureIsOutage({ status: 503, body: { error: 'Error interno', code: 'TICKET_CREDENTIAL_UNAVAILABLE' } }),
    ).toBe(false)
  })
})
