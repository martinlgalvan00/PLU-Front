import { doorShortCode } from '../../../src/lib/ticketDoorCode.js'
import { isPendingInviteEmail } from '../../../src/lib/staffInvitationRoute.js'

/**
 * Mail a los Administradores de Seguridad del evento cuando un comprador sube
 * la foto de su transferencia: el aviso que suena con el teléfono bloqueado,
 * donde el timbre de «Aprobar QRs» no llega (12/12, Pitbull: fotos esperando
 * horas sin que nadie las abriera).
 *
 * Destinatarios: cuentas activas con rol coordinador_seguridad, o Administrador
 * general que figura en el equipo de Seguridad de ESE evento (UserEventAccess).
 * Un mail por compra y por persona (la clave de idempotencia lleva los dos): si
 * el comprador vuelve a subir la foto no se repite.
 */
const ALERT_ROLES = ['coordinador_seguridad', 'admin_plu_arg']

function money(amount, currency) {
  const value = Number(amount)
  if (!Number.isFinite(value)) return ''
  return `$${value.toLocaleString('es-AR', { maximumFractionDigits: 0 })}${currency && currency !== 'ARS' ? ` ${currency}` : ''}`
}

export async function listDoorProofRecipients(prisma, eventId) {
  if (!eventId || typeof prisma?.user?.findMany !== 'function') return []
  const users = await prisma.user.findMany({
    where: {
      status: 'active',
      accessRole: { key: { in: ALERT_ROLES } },
      eventAccess: { some: { eventId } },
    },
    select: { id: true, email: true, profile: { select: { firstName: true } } },
  })
  return users.filter((user) => user.email && !isPendingInviteEmail(user.email))
}

/**
 * @param {{ prisma: object, send: (type: string, input: object) => Promise<unknown>, appUrl: string }} deps
 * @param {{ id: string, reference: string, status: string, manual_payment_channel?: string,
 *   buyer_name?: string, amount?: number, currency?: string,
 *   event?: { id?: string, title?: string, slug?: string }, event_id?: string }} order
 * @returns {Promise<number>} mails pedidos
 */
export async function sendDoorProofAlert({ prisma, send, appUrl }, order) {
  if (!order || order.status === 'aprobado') return 0
  if (order.manual_payment_channel !== 'bank_transfer') return 0
  const eventId = order.event?.id ?? order.event_id
  const recipients = await listDoorProofRecipients(prisma, eventId)
  if (recipients.length === 0) return 0

  const code = doorShortCode(order.reference)
  const buyer = String(order.buyer_name ?? '').trim() || 'Un comprador'
  const amount = money(order.amount, order.currency)
  const eventTitle = order.event?.title ?? 'el evento'
  const slug = order.event?.slug
  const message = [
    `${buyer} subió la foto de su transferencia${amount ? ` por ${amount}` : ''} para ${eventTitle}.`,
    code
      ? `Código de compra: ${code}. Tipealo en «Código» del puesto o buscalo en «Aprobar QRs».`
      : '',
    'Revisá la foto y aprobala: el QR le llega por mail en el momento.',
  ]
    .filter(Boolean)
    .join('\n')

  await Promise.all(
    recipients.map((user) =>
      send('admin_notification', {
        to: user.email,
        entityType: 'ticket_order',
        entityId: order.id,
        idempotencyKey: `email:door-proof-alert:${order.id}:${user.id}`,
        params: {
          subject: `Transferencia para aprobar · ${buyer}`,
          message,
          source: 'Puerta · Aprobar QRs',
          entityLabel: code ? `Compra ${code}` : order.reference,
          severity: 'Esperando aprobación',
          actionUrl:
            slug && appUrl ? `${appUrl}/evento/${encodeURIComponent(slug)}/seguridad` : undefined,
        },
        subject: `Transferencia para aprobar · ${buyer}`,
      }),
    ),
  )
  return recipients.length
}
