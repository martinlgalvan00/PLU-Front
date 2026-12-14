import { doorShortCode } from '../../../src/lib/ticketDoorCode.js'
import { isPendingInviteEmail } from '../../../src/lib/staffInvitationRoute.js'

/**
 * Mail a quien aprueba cuando un comprador sube la foto de su transferencia:
 * el aviso que suena con el teléfono bloqueado, donde el timbre de «Aprobar
 * QRs» no llega (12/12, Pitbull: fotos esperando horas sin que nadie las
 * abriera; el 13/12, más de 5 h).
 *
 * Destinatarios:
 *  - el equipo de Seguridad de ESE evento que aprueba en la puerta: rol
 *    coordinador_seguridad o Administrador general que figura en el equipo
 *    (UserEventAccess). Su link abre el puesto.
 *  - quien aprueba cobros desde el panel (13/12): cuentas activas de alcance
 *    global con `admin.payments.approve` (finanzas) o Administrador general.
 *    Su link abre el panel (Cobros → Entradas).
 *
 * Dos avisos por compra, cada uno una sola vez por persona (la clave de
 * idempotencia lleva la compra, la persona y el aviso): `new` cuando llega la
 * foto y `reminder` si a los 30 min sigue sin aprobar (ticketProofReminderJob).
 * Si el comprador vuelve a subir la foto no se repite ninguno.
 */
const TEAM_ROLES = ['coordinador_seguridad', 'admin_plu_arg']
const PANEL_ADMIN_ROLES = ['admin_maximal', 'admin_plu_arg']
const APPROVE_PERMISSION = 'admin.payments.approve'

export const PROOF_REMINDER_AFTER_MINUTES = 30

const KIND_KEYS = { new: 'door-proof-alert', reminder: 'door-proof-reminder' }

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
      OR: [
        { accessRole: { key: { in: TEAM_ROLES } }, eventAccess: { some: { eventId } } },
        {
          accessRole: {
            active: true,
            scope: 'global',
            OR: [
              { key: { in: PANEL_ADMIN_ROLES } },
              { permissions: { some: { permissionKey: APPROVE_PERMISSION } } },
            ],
          },
        },
      ],
    },
    select: {
      id: true,
      email: true,
      profile: { select: { firstName: true } },
      eventAccess: { where: { eventId }, select: { id: true } },
    },
  })
  const seen = new Set()
  return users
    .filter((user) => user.email && !isPendingInviteEmail(user.email))
    .filter((user) => (seen.has(user.id) ? false : seen.add(user.id)))
    // Sin la lectura de eventAccess (base o doble viejo) se trata como equipo:
    // es lo que había antes de sumar al panel.
    .map(({ eventAccess, ...user }) => ({
      ...user,
      onEventTeam: !Array.isArray(eventAccess) || eventAccess.length > 0,
    }))
}

function minutesSince(iso, now) {
  const at = iso ? new Date(iso).getTime() : Number.NaN
  return Number.isFinite(at) ? Math.max(0, Math.round((now.getTime() - at) / 60_000)) : null
}

/**
 * @param {{ prisma: object, send: (type: string, input: object) => Promise<unknown>, appUrl: string }} deps
 * @param {{ id: string, reference: string, status: string, manual_payment_channel?: string,
 *   buyer_name?: string, amount?: number, currency?: string, payment_proof_uploaded_at?: string,
 *   event?: { id?: string, title?: string, slug?: string }, event_id?: string }} order
 * @param {{ kind?: 'new' | 'reminder', now?: Date, recipients?: Array<object> }} [options]
 *   `recipients` evita volver a consultarlos por cada compra del mismo evento.
 * @returns {Promise<number>} mails pedidos
 */
export async function sendDoorProofAlert({ prisma, send, appUrl }, order, { kind = 'new', now = new Date(), recipients = null } = {}) {
  if (!order || order.status === 'aprobado') return 0
  if (order.manual_payment_channel !== 'bank_transfer') return 0
  const eventId = order.event?.id ?? order.event_id
  const people = recipients ?? (await listDoorProofRecipients(prisma, eventId))
  if (people.length === 0) return 0

  const reminder = kind === 'reminder'
  const code = doorShortCode(order.reference)
  const buyer = String(order.buyer_name ?? '').trim() || 'Un comprador'
  const amount = money(order.amount, order.currency)
  const eventTitle = order.event?.title ?? 'el evento'
  const slug = order.event?.slug
  const waited = reminder ? minutesSince(order.payment_proof_uploaded_at, now) : null
  const subject = reminder
    ? `Sigue sin aprobar · Transferencia de ${buyer}${waited != null ? ` (hace ${waited} min)` : ''}`
    : `Transferencia para aprobar · ${buyer}`
  const message = [
    reminder
      ? `La foto de la transferencia de ${buyer}${amount ? ` por ${amount}` : ''} para ${eventTitle} sigue sin aprobar${waited != null ? ` desde hace ${waited} min` : ''}. Mientras tanto, la persona no tiene su QR.`
      : `${buyer} subió la foto de su transferencia${amount ? ` por ${amount}` : ''} para ${eventTitle}.`,
    code
      ? `Código de compra: ${code}. Tipealo en «Código» del puesto o buscalo en «Aprobar QRs» (también está en Cobros → Entradas).`
      : '',
    'Revisá la foto y aprobala: el QR le llega por mail en el momento.',
  ]
    .filter(Boolean)
    .join('\n')
  const stationUrl = slug && appUrl ? `${appUrl}/evento/${encodeURIComponent(slug)}/seguridad` : undefined
  // El panel no tiene ruta propia: se entra por el acceso y abre solo.
  const panelUrl = appUrl ? `${appUrl}/acceder` : undefined

  await Promise.all(
    people.map((user) =>
      send('admin_notification', {
        to: user.email,
        entityType: 'ticket_order',
        entityId: order.id,
        idempotencyKey: `email:${KIND_KEYS[kind] ?? KIND_KEYS.new}:${order.id}:${user.id}`,
        params: {
          subject,
          message,
          source: user.onEventTeam === false ? 'Cobros · Entradas' : 'Puerta · Aprobar QRs',
          entityLabel: code ? `Compra ${code}` : order.reference,
          severity: reminder ? 'Sigue esperando' : 'Esperando aprobación',
          actionUrl: user.onEventTeam === false ? panelUrl : stationUrl,
        },
        subject,
      }),
    ),
  )
  return people.length
}
