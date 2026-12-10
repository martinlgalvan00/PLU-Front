import { describe, expect, it } from 'vitest'
import { createStationDniGuard } from '../server/modules/checkin/stationDniLookup.js'

/**
 * El freno de la búsqueda por DNI del puesto cuenta personas, no pedidos: una
 * ficha son dos pedidos con el mismo DNI (ver y confirmar). Recorrer el padrón
 * sigue frenado porque exige números distintos.
 */
function clock() {
  let at = 1_000_000
  return { now: () => at, advance: (ms) => (at += ms) }
}

const ACCOUNT = 'guardia-1'
const fp = (n) => `fp-${n}`

describe('freno de DNI del puesto', () => {
  it('un puesto que trabaja por DNI (ver + confirmar) atiende 60 personas en 10 minutos sin trabarse', () => {
    const time = clock()
    const guard = createStationDniGuard({ now: time.now })
    for (let person = 0; person < 60; person += 1) {
      expect(guard.check(ACCOUNT).ok).toBe(true)
      guard.record(ACCOUNT, true, fp(person)) // ver
      guard.record(ACCOUNT, true, fp(person)) // confirmar
      time.advance(10_000)
    }
    expect(guard.check(ACCOUNT).ok).toBe(true)
  })

  it('recorrer 80 DNI distintos en 10 minutos sí traba la cuenta', () => {
    const time = clock()
    const guard = createStationDniGuard({ now: time.now })
    for (let n = 0; n < 80; n += 1) {
      guard.record(ACCOUNT, true, fp(n))
      time.advance(1_000)
    }
    expect(guard.check(ACCOUNT).ok).toBe(false)
  })

  it('8 DNI distintos sin nadie traban; el mismo número mal tipeado repetido no', () => {
    const time = clock()
    const probing = createStationDniGuard({ now: time.now })
    for (let n = 0; n < 8; n += 1) probing.record(ACCOUNT, false, fp(`azar-${n}`))
    expect(probing.check(ACCOUNT).ok).toBe(false)

    const retyping = createStationDniGuard({ now: time.now })
    for (let n = 0; n < 8; n += 1) retyping.record(ACCOUNT, false, fp('mal-tipeado'))
    expect(retyping.check(ACCOUNT).ok).toBe(true)
  })

  it('pasada la ventana, el mismo DNI vuelve a contar', () => {
    const time = clock()
    const guard = createStationDniGuard({ now: time.now })
    for (let round = 0; round < 8; round += 1) {
      guard.record(ACCOUNT, false, fp('mismo'))
      time.advance(10 * 60_000)
    }
    // Cada búsqueda cayó en otra ventana de fallos (5 min): nunca 8 juntas.
    expect(guard.check(ACCOUNT).ok).toBe(true)
  })

  it('sin huella del DNI cuenta cada pedido, como antes', () => {
    const time = clock()
    const guard = createStationDniGuard({ now: time.now })
    for (let n = 0; n < 8; n += 1) guard.record(ACCOUNT, false, null)
    expect(guard.check(ACCOUNT).ok).toBe(false)
  })
})
