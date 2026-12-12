import { beforeEach, describe, expect, it, vi } from 'vitest'

// Estado de módulo: cada test arranca con una copia limpia.
let door
beforeEach(async () => {
  vi.resetModules()
  door = await import('../src/lib/doorActivity.js')
})

describe('acquireDoorBusy', () => {
  it('mantiene ocupada la puerta aunque el escáner haga setDoorBusy(false)', () => {
    const release = door.acquireDoorBusy()
    door.setDoorBusy(true)
    door.setDoorBusy(false)
    expect(door.isDoorBusy()).toBe(true)
    release()
    expect(door.isDoorBusy()).toBe(false)
  })

  it('whenDoorIdle espera a que se suelte y corre una sola vez', () => {
    const run = vi.fn()
    const release = door.acquireDoorBusy()
    door.whenDoorIdle(run)
    expect(run).not.toHaveBeenCalled()
    release()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('soltar dos veces no descuenta otra toma', () => {
    const first = door.acquireDoorBusy()
    const second = door.acquireDoorBusy()
    first()
    first()
    expect(door.isDoorBusy()).toBe(true)
    second()
    expect(door.isDoorBusy()).toBe(false)
  })

  it('avisa a los suscriptores al ocuparse y al liberarse', () => {
    const listener = vi.fn()
    door.subscribeDoorBusy(listener)
    const release = door.acquireDoorBusy()
    release()
    expect(listener.mock.calls.map(([busy]) => busy)).toEqual([true, false])
  })
})
