import { describe, expect, it, vi } from 'vitest'
import {
  DOOR_SALE_STORAGE_KEY,
  discardDoorSale,
  getDoorSaleDraft,
  runDoorSale,
} from '../src/services/doorSaleService.js'

/**
 * Venta en puerta de un toque: crear → subir la foto → habilitar. Un corte en
 * el medio (red, recarga del puesto por un deploy) no puede duplicar la venta
 * ni volver a subir lo que ya subió.
 */

const ORDER_ID = '22222222-2222-4222-8222-222222222222'

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    data,
  }
}

function payload(overrides = {}) {
  return {
    eventSlug: 'pitbull-classic-2026',
    attendees: [{ fullName: 'Camila Rearte', dni: '30111222', ticketTypeId: 'tt-1' }],
    buyer: { name: 'Camila Rearte', email: 'compra@example.com' },
    manualPaymentChannel: 'bank_transfer',
    ...overrides,
  }
}

const photo = { name: 'foto.jpg', type: 'image/jpeg', size: 300_000 }
const prepared = { name: 'foto.jpg', type: 'image/jpeg', size: 120_000 }
const approved = {
  order: { id: ORDER_ID, status: 'aprobado' },
  tickets: [{ id: 't1' }],
  approved: true,
}

function deps(overrides = {}) {
  let uuid = 0
  return {
    create: vi.fn(async (body) => ({
      order: {
        id: ORDER_ID,
        status: body.manualPaymentChannel === 'cash_pitbull' ? 'aprobado' : 'pendiente',
      },
      tickets: [{ id: 't1' }],
      approved: body.manualPaymentChannel === 'cash_pitbull',
      ...(body.proof ? { proofUpload: { path: `${ORDER_ID}/1-foto.jpg`, token: 'tok' } } : {}),
    })),
    prepare: vi.fn(async () => prepared),
    upload: vi.fn(async (proofUpload) => ({ storagePath: proofUpload.path })),
    approve: vi.fn(async () => approved),
    discard: vi.fn(async () => ({ order: { id: ORDER_ID, status: 'cancelado' } })),
    randomUUID: () => `key-${++uuid}`,
    ...overrides,
  }
}

describe('runDoorSale', () => {
  it('efectivo: crea y devuelve aprobado sin subir nada', async () => {
    const d = deps()
    const storage = memoryStorage()
    const result = await runDoorSale(d, payload({ manualPaymentChannel: 'cash_pitbull' }), null, {
      storage,
    })
    expect(result.approved).toBe(true)
    expect(d.create).toHaveBeenCalledTimes(1)
    expect(d.create.mock.calls[0][0].proof).toBeUndefined()
    expect(d.upload).not.toHaveBeenCalled()
    expect(d.approve).not.toHaveBeenCalled()
    expect(storage.data.has(DOOR_SALE_STORAGE_KEY)).toBe(false)
  })

  it('transferencia: crea, sube y aprueba en ese orden, avisando cada etapa', async () => {
    const d = deps()
    const order = []
    for (const key of ['create', 'upload', 'approve']) {
      const original = d[key]
      d[key] = vi.fn(async (...args) => {
        order.push(key)
        return original(...args)
      })
    }
    const onStage = vi.fn()
    const result = await runDoorSale(d, payload(), photo, { storage: memoryStorage(), onStage })
    expect(result).toEqual(approved)
    expect(order).toEqual(['create', 'upload', 'approve'])
    expect(onStage.mock.calls.map(([stage]) => stage)).toEqual(['create', 'upload', 'approve'])
    expect(d.create.mock.calls[0][0].proof).toEqual({
      fileName: 'foto.jpg',
      contentType: 'image/jpeg',
      size: 120_000,
    })
    expect(d.approve).toHaveBeenCalledWith(ORDER_ID, `${ORDER_ID}/1-foto.jpg`)
  })

  it('transferencia sin foto (12/12): crea «sin comprobante» y vuelve habilitada, sin subir nada', async () => {
    const d = deps({
      create: vi.fn(async () => ({ ...approved, approved: true })),
    })
    const storage = memoryStorage()
    const result = await runDoorSale(d, payload(), null, { storage })
    expect(result.approved).toBe(true)
    expect(d.create).toHaveBeenCalledTimes(1)
    expect(d.create.mock.calls[0][0]).toMatchObject({ withoutProof: true })
    expect(d.create.mock.calls[0][0].proof).toBeUndefined()
    expect(d.prepare).not.toHaveBeenCalled()
    expect(d.upload).not.toHaveBeenCalled()
    expect(d.approve).not.toHaveBeenCalled()
    expect(storage.data.has(DOOR_SALE_STORAGE_KEY)).toBe(false)
  })

  it('una venta que había empezado con foto se puede terminar sin foto, con la misma clave', async () => {
    const d = deps({
      upload: vi.fn(async () => {
        throw new Error('sin señal')
      }),
    })
    const storage = memoryStorage()
    const first = await runDoorSale(d, payload(), photo, { storage })
    expect(first.stage).toBe('upload')
    d.create = vi.fn(async () => ({ ...approved, approved: true }))
    const second = await runDoorSale(d, payload(), null, { storage })
    expect(second.approved).toBe(true)
    expect(d.create.mock.calls[0][0]).toMatchObject({ withoutProof: true, idempotencyKey: 'key-1' })
  })

  it('archivo inválido: error de validación con el mensaje del servicio, sin crear', async () => {
    const d = deps({
      prepare: vi.fn(async () => {
        throw new Error('El archivo supera el límite de 2 MB.')
      }),
    })
    const result = await runDoorSale(d, payload(), photo, { storage: memoryStorage() })
    expect(result).toMatchObject({
      stage: 'validate',
      error: 'El archivo supera el límite de 2 MB.',
    })
    expect(d.create).not.toHaveBeenCalled()
  })

  it('si falla la subida, el reintento usa la misma clave (no duplica) y vuelve a subir', async () => {
    const d = deps({ upload: vi.fn().mockRejectedValueOnce(new Error('Sin señal')) })
    d.upload.mockImplementation(async (proofUpload) => ({ storagePath: proofUpload.path }))
    const storage = memoryStorage()
    const first = await runDoorSale(d, payload(), photo, { storage })
    expect(first).toMatchObject({ stage: 'upload', error: 'Sin señal', canDiscard: true })
    const second = await runDoorSale(d, payload(), photo, { storage })
    expect(second.approved).toBe(true)
    const keys = d.create.mock.calls.map(([body]) => body.idempotencyKey)
    expect(new Set(keys).size).toBe(1)
  })

  it('si falla door-approve, el reintento no vuelve a crear ni a subir', async () => {
    const d = deps({ approve: vi.fn().mockRejectedValueOnce(new Error('Timeout')) })
    d.approve.mockImplementation(async () => approved)
    const storage = memoryStorage()
    const first = await runDoorSale(d, payload(), photo, { storage })
    expect(first).toMatchObject({ stage: 'approve', error: 'Timeout', canDiscard: true })
    const second = await runDoorSale(d, payload(), null, { storage })
    expect(second.approved).toBe(true)
    expect(d.create).toHaveBeenCalledTimes(1)
    expect(d.upload).toHaveBeenCalledTimes(1)
    expect(d.approve).toHaveBeenCalledTimes(2)
  })

  it('el error conserva el código del servidor', async () => {
    const error = Object.assign(new Error('Ya hay un ingreso para ese DNI.'), {
      code: 'DUPLICATE_DNI',
    })
    const d = deps({
      create: vi.fn(async () => {
        throw error
      }),
    })
    const result = await runDoorSale(d, payload(), photo, { storage: memoryStorage() })
    expect(result).toMatchObject({
      stage: 'create',
      error: 'Ya hay un ingreso para ese DNI.',
      code: 'DUPLICATE_DNI',
      canDiscard: false,
    })
  })

  it('cambiar los datos cambia la clave idempotente', async () => {
    const d = deps({ create: vi.fn().mockRejectedValue(new Error('Sin señal')) })
    const storage = memoryStorage()
    await runDoorSale(d, payload(), photo, { storage })
    await runDoorSale(
      d,
      payload({ buyer: { name: 'Otra Persona', email: 'otra@example.com' } }),
      photo,
      {
        storage,
      },
    )
    const [first, second] = d.create.mock.calls.map(([body]) => body.idempotencyKey)
    expect(first).not.toBe(second)
  })

  it('un intento guardado en sessionStorage se retoma tras recargar', async () => {
    const d = deps({ approve: vi.fn().mockRejectedValueOnce(new Error('Recarga')) })
    d.approve.mockImplementation(async () => approved)
    const storage = memoryStorage()
    await runDoorSale(d, payload(), photo, { storage })
    // "Recarga": nada en memoria, sólo lo que quedó en el almacenamiento.
    const draft = getDoorSaleDraft(storage)
    expect(draft).toMatchObject({ created: true, proofUploaded: true })
    expect(draft.payload).toEqual(payload())
    const resumed = await runDoorSale(d, draft.payload, null, { storage })
    expect(resumed.approved).toBe(true)
    expect(d.create).toHaveBeenCalledTimes(1)
    expect(getDoorSaleDraft(storage)).toBeNull()
  })
})

describe('discardDoorSale', () => {
  it('cancela la orden del intento y limpia el borrador', async () => {
    const d = deps({ upload: vi.fn().mockRejectedValue(new Error('Sin señal')) })
    const storage = memoryStorage()
    await runDoorSale(d, payload(), photo, { storage })
    const result = await discardDoorSale(d, { storage })
    expect(result).toEqual({ ok: true })
    expect(d.discard).toHaveBeenCalledWith(ORDER_ID)
    expect(getDoorSaleDraft(storage)).toBeNull()
  })

  it('sin intento guardado no llama al servidor', async () => {
    const d = deps()
    expect(await discardDoorSale(d, { storage: memoryStorage() })).toEqual({ ok: true })
    expect(d.discard).not.toHaveBeenCalled()
  })

  it('si el servidor no deja descartar, conserva el borrador y devuelve el error', async () => {
    const d = deps({
      upload: vi.fn().mockRejectedValue(new Error('Sin señal')),
      discard: vi.fn(async () => {
        throw new Error('Esta venta ya no se puede descartar desde la puerta.')
      }),
    })
    const storage = memoryStorage()
    await runDoorSale(d, payload(), photo, { storage })
    const result = await discardDoorSale(d, { storage })
    expect(result.error).toMatch(/no se puede descartar/)
    expect(getDoorSaleDraft(storage)).not.toBeNull()
  })

  it('un almacenamiento roto no tira: el borrador es null', () => {
    const broken = {
      getItem: () => {
        throw new Error('SecurityError')
      },
    }
    expect(getDoorSaleDraft(broken)).toBeNull()
  })
})
