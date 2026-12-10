import { describe, expect, it, vi } from 'vitest'
import { syncSecurityAccessToEventClose } from '../server/services/securityAccessCredential.js'

/**
 * La credencial de Seguridad guarda su vencimiento al emitirse: por defecto,
 * el cierre del evento (medianoche, hora argentina, después de la última
 * jornada). Si después se suma una jornada, las credenciales que vencían con
 * el cierre viejo tienen que correrse al nuevo; si no, el segundo día el
 * puesto amanece con "sesión vencida".
 */

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const oneDay = { eventDays: [{ date: '2026-12-12' }] }
const twoDays = { eventDays: [{ date: '2026-12-12' }, { date: '2026-12-13' }] }
const NOW = new Date('2026-12-08T15:00:00Z')

function prismaDouble(count = 3) {
  return { user: { updateMany: vi.fn(async () => ({ count })) } }
}

describe('vencimiento de credenciales de Seguridad al cambiar las jornadas', () => {
  it('sumar la segunda jornada corre al nuevo cierre las que vencían con el viejo', async () => {
    const prisma = prismaDouble()
    const moved = await syncSecurityAccessToEventClose(prisma, {
      eventId: EVENT_ID,
      previousEvent: oneDay,
      event: twoDays,
      now: NOW,
    })
    expect(moved).toBe(3)
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: {
        role: 'seguridad_plu_arg',
        eventId: EVENT_ID,
        status: 'active',
        // Medianoche del 13 en Argentina: el cierre con un solo día.
        securityAccessExpiresAt: new Date('2026-12-13T03:00:00.000Z'),
      },
      data: { securityAccessExpiresAt: new Date('2026-12-14T03:00:00.000Z') },
    })
  })

  it('acortar el evento también las acompaña (nunca quedan más allá del cierre)', async () => {
    const prisma = prismaDouble()
    await syncSecurityAccessToEventClose(prisma, { eventId: EVENT_ID, previousEvent: twoDays, event: oneDay, now: NOW })
    expect(prisma.user.updateMany.mock.calls[0][0].data.securityAccessExpiresAt).toEqual(
      new Date('2026-12-13T03:00:00.000Z'),
    )
  })

  it('si el cierre no cambió no escribe nada', async () => {
    const prisma = prismaDouble()
    const moved = await syncSecurityAccessToEventClose(prisma, {
      eventId: EVENT_ID,
      previousEvent: twoDays,
      event: { eventDays: [{ date: '2026-12-13' }, { date: '2026-12-12' }] },
      now: NOW,
    })
    expect(moved).toBe(0)
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('no reabre credenciales de un evento que ya había cerrado', async () => {
    const prisma = prismaDouble()
    await syncSecurityAccessToEventClose(prisma, {
      eventId: EVENT_ID,
      previousEvent: oneDay,
      event: twoDays,
      now: new Date('2026-12-13T05:00:00Z'),
    })
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('sin jornadas ni fin no hay cierre que seguir', async () => {
    const prisma = prismaDouble()
    await syncSecurityAccessToEventClose(prisma, { eventId: EVENT_ID, previousEvent: {}, event: twoDays, now: NOW })
    await syncSecurityAccessToEventClose(prisma, { eventId: EVENT_ID, previousEvent: null, event: twoDays, now: NOW })
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
  })
})

/**
 * Las sesiones del puesto nacen con el vencimiento del acceso (= cierre del
 * evento) y la cookie con ese mismo Max-Age. Correr el acceso al cierre nuevo
 * sin correr la sesión deja al puesto que pasó la noche apagado deslogueado
 * a la medianoche del cierre viejo. Hoy NO se corre: `it.fails` documenta el
 * hueco (fix/sesiones-al-mover-cierre lo cierra).
 */
describe('sesiones del puesto al cambiar el cierre del evento', () => {
  it.fails('las sesiones vivas que vencían con el cierre viejo pasan al nuevo', async () => {
    const prisma = {
      user: { updateMany: vi.fn(async () => ({ count: 2 })) },
      session: { updateMany: vi.fn(async () => ({ count: 2 })) },
    }
    await syncSecurityAccessToEventClose(prisma, { eventId: EVENT_ID, previousEvent: oneDay, event: twoDays, now: NOW })
    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: {
        revokedAt: null,
        expiresAt: new Date('2026-12-13T03:00:00.000Z'),
        user: { role: 'seguridad_plu_arg', eventId: EVENT_ID, status: 'active' },
      },
      data: { expiresAt: new Date('2026-12-14T03:00:00.000Z') },
    })
  })
})
