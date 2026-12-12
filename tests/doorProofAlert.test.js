import { describe, expect, it, vi } from 'vitest'
import {
  listDoorProofRecipients,
  sendDoorProofAlert,
} from '../server/modules/notifications/doorProofAlert.js'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'

const ORDER = {
  id: 'order-1',
  event_id: EVENT_ID,
  status: 'pendiente',
  reference: 'TORD-d18ff269cb20509e',
  buyer_name: 'Nayla Pérez',
  amount: 20000,
  currency: 'ARS',
  manual_payment_channel: 'bank_transfer',
  event: { id: EVENT_ID, title: 'Pitbull Classic 2026', slug: 'pitbull-classic-2026' },
}

function prismaWith(users) {
  return { user: { findMany: vi.fn(async () => users) } }
}

const EMA = { id: 'u-ema', email: 'ema@plu.test', profile: { firstName: 'Ema' } }

describe('aviso a Seguridad cuando llega una foto de transferencia', () => {
  it('busca a los Administradores de Seguridad activos de ese evento', async () => {
    const prisma = prismaWith([EMA])
    await listDoorProofRecipients(prisma, EVENT_ID)
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'active',
          accessRole: { key: { in: ['coordinador_seguridad', 'admin_plu_arg'] } },
          eventAccess: { some: { eventId: EVENT_ID } },
        },
      }),
    )
  })

  it('deja afuera las invitaciones sin mail todavía', async () => {
    const pending = { id: 'u-p', email: 'pendiente+abc@invitacion.plu-arg.invalid', profile: null }
    const { isPendingInviteEmail } = await import('../src/lib/staffInvitationRoute.js')
    const recipients = await listDoorProofRecipients(prismaWith([EMA, pending]), EVENT_ID)
    expect(recipients.map((user) => user.id)).toEqual(
      isPendingInviteEmail(pending.email) ? ['u-ema'] : ['u-ema', 'u-p'],
    )
  })

  it('manda un mail por persona con el código de compra y el link al puesto', async () => {
    const send = vi.fn(async () => ({ status: 'sent' }))
    const count = await sendDoorProofAlert(
      {
        prisma: prismaWith([EMA, { id: 'u-2', email: 'coord@plu.test' }]),
        send,
        appUrl: 'https://plu.test',
      },
      ORDER,
    )
    expect(count).toBe(2)
    expect(send).toHaveBeenCalledTimes(2)
    const [type, input] = send.mock.calls[0]
    expect(type).toBe('admin_notification')
    expect(input.to).toBe('ema@plu.test')
    expect(input.idempotencyKey).toBe('email:door-proof-alert:order-1:u-ema')
    expect(input.params.subject).toBe('Transferencia para aprobar · Nayla Pérez')
    expect(input.params.message).toContain(
      'Nayla Pérez subió la foto de su transferencia por $20.000',
    )
    expect(input.params.message).toContain('Código de compra: 20509E')
    expect(input.params.actionUrl).toBe('https://plu.test/evento/pitbull-classic-2026/seguridad')
    expect(send.mock.calls[1][1].idempotencyKey).toBe('email:door-proof-alert:order-1:u-2')
  })

  it.each([
    ['una compra ya aprobada', { status: 'aprobado' }],
    ['efectivo (la persona ya está en la puerta)', { manual_payment_channel: 'cash_pitbull' }],
    ['Mercado Pago', { manual_payment_channel: null }],
  ])('no avisa por %s', async (_label, patch) => {
    const send = vi.fn()
    const prisma = prismaWith([EMA])
    const count = await sendDoorProofAlert(
      { prisma, send, appUrl: 'https://plu.test' },
      { ...ORDER, ...patch },
    )
    expect(count).toBe(0)
    expect(send).not.toHaveBeenCalled()
  })

  it('sin nadie a cargo de Seguridad no manda nada', async () => {
    const send = vi.fn()
    expect(await sendDoorProofAlert({ prisma: prismaWith([]), send, appUrl: '' }, ORDER)).toBe(0)
    expect(send).not.toHaveBeenCalled()
  })
})
