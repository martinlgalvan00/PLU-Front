import AthleteDetailSection from './AthleteDetailSection.jsx'
import { AppConfigProvider } from '../../providers/AppConfigProvider.jsx'
import { derivePaymentProgress } from '../../lib/paymentProgress.js'
import { expect, userEvent, waitFor, within } from 'storybook/test'
// Las dos hojas, en este orden, igual que el resto de las stories del panel:
// `admin.css` trae el detalle del atleta y `admin-minimal.css` pisa la densidad
// de tablas. Con una sola, la ficha se ve sin estilos y la QA visual no mide
// nada.
import '../../styles/pages/admin.css'
import '../../styles/pages/admin-minimal.css'

/**
 * Ficha del atleta en el panel, con los estados que se reportaron como
 * contradictorios: afiliación "Activa" y, dos tabs más allá, el pago de esa
 * misma afiliación en "Cancelado".
 *
 * Los datos son los de la fila real (Michelle Sofía Correa, orden 321e2026): la
 * orden de Mercado Pago venció sin un solo intento de cobro y un operador activó
 * la afiliación a mano cuatro horas después, porque la plata había llegado por
 * transferencia. Las dos cosas son ciertas; lo que faltaba era el hecho que las
 * une.
 *
 * Las tres variantes cubren lo que cambia la lectura de la pantalla: la
 * divergencia explicada, la que nadie explicó (el pendiente real), y el caso
 * sano donde el cobro respalda al derecho y no hay aviso que mostrar.
 */

const ORDER_ID = '321e2026-0db4-4968-9f7e-a57d874cf3cc'

const athlete = {
  id: '734ce483-038a-47cb-8016-93a8df5e8597',
  fullName: 'Michelle Sofía Correa',
  documentId: '41575917',
  email: 'michelle@example.com',
  phone: '1130975160',
  city: 'Berazategui',
  province: 'Buenos Aires',
  gym: 'Strength',
  division: 'Open',
  category: 'Raw',
  estimatedWeight: 67.5,
  birthDate: '1996-05-14',
  status: 'afiliado_activo',
  documents: [
    {
      kind: 'dni_front',
      contentType: 'image/jpeg',
      originalName: 'dni-frente.jpg',
      uploadedAt: '2026-08-20T18:04:00.000Z',
    },
    {
      kind: 'dni_back',
      contentType: 'application/pdf',
      originalName: 'dni-dorso.pdf',
      uploadedAt: '2026-08-20T18:05:00.000Z',
    },
  ],
}

const EXPLAINED_OVERRIDE = {
  status: 'activa',
  channel: 'bank_transfer',
  reason: 'Pagó por transferencia el 20/08, comprobante en el grupo de Finanzas.',
  by: 'cmss0uv370000ib04nfhrk133:maximalstrengthcorp@gmail.com',
  at: '2026-08-20T23:35:55.487078+00:00',
}

const PLACEHOLDER_OVERRIDE = {
  ...EXPLAINED_OVERRIDE,
  channel: null,
  reason: 'Sin motivo registrado (anterior a 20260910100000).',
}

function buildDetail({ override, orderStatus = 'cancelado', cancellationCode }) {
  const order = {
    status: orderStatus,
    method: 'mercado_pago',
    expiresAt: '2026-08-20T19:36:32.131105+00:00',
    updatedAt: '2026-08-20T19:39:00.100422+00:00',
    cancellationCode,
    cancellationReason: null,
  }

  const membership = {
    id: 'd5fe8171-fd58-4906-a3bd-2d08f5c66073',
    year: '2026',
    status: 'activa',
    memberCode: 'PLU-ARG-2026-00000792',
    startDate: '2026-08-20',
    expirationDate: '2027-08-20',
    paymentOrderId: ORDER_ID,
    manualOverride: override,
  }

  return {
    athlete,
    memberships: [membership],
    registrations: [
      {
        id: 'd91ff8a2-4309-4feb-a6a3-bc749f53b3b5',
        event: 'Pitbull Classic',
        division: 'Open',
        category: 'Raw',
        status: 'cancelada',
        paymentOrderId: 'order-registration',
      },
    ],
    payments: [
      {
        id: ORDER_ID,
        concept: 'Afiliación anual 2026',
        conceptType: 'membership',
        amount: 85000,
        method: 'mercado_pago',
        status: orderStatus,
        reference: 'MORD-c943ca6cde2df28c',
        createdAt: '2026-08-20T19:06:32.131105+00:00',
        cancellationCode,
        progress: derivePaymentProgress({
          order,
          attempts: [],
          outcome: { kind: 'membership', status: 'activa', manualOverride: override },
        }),
      },
      {
        id: 'order-registration',
        concept: 'Inscripción Pitbull Classic',
        conceptType: 'registration',
        amount: 85000,
        method: 'mercado_pago',
        status: 'cancelado',
        reference: 'RORD-ffd5097a3c1399eb',
        createdAt: '2026-08-20T19:02:54.160519+00:00',
        cancellationCode: 'expired_without_payment',
        progress: derivePaymentProgress({
          order: {
            status: 'cancelado',
            method: 'mercado_pago',
            expiresAt: '2026-08-20T19:32:54.160519+00:00',
            updatedAt: '2026-08-20T19:33:00.100236+00:00',
            cancellationCode: 'expired_without_payment',
          },
          attempts: [],
          outcome: { kind: 'registration', status: 'cancelada' },
        }),
      },
    ],
  }
}

function Frame({ detail, ...props }) {
  return (
    <AppConfigProvider>
      <div className="admin-shell" style={{ background: 'var(--admin-canvas)', padding: '24px' }}>
        <AthleteDetailSection detail={detail} canEdit={false} onBack={() => {}} {...props} />
      </div>
    </AppConfigProvider>
  )
}

const ACCESS_ROLES = [
  {
    key: 'admin_maximal',
    name: 'Super Admin',
    canAssign: true,
    active: true,
    hierarchyLevel: 1,
    description: 'Control total del panel, usuarios y roles.',
  },
  {
    key: 'admin_plu_arg',
    name: 'Administrador',
    canAssign: true,
    active: true,
    hierarchyLevel: 2,
    description: 'Gestiona operación, usuarios y tarifas.',
  },
  {
    key: 'plu_arg',
    name: 'PLU',
    canAssign: true,
    active: true,
    hierarchyLevel: 3,
    description: 'Opera atletas, afiliaciones e inscripciones.',
  },
]

export default {
  title: 'Admin/AthleteDetailSection',
  component: AthleteDetailSection,
  tags: ['autodocs'],
}

/** Divergencia explicada: alguien registró canal y motivo al activar a mano. */
export const DivergenciaExplicada = {
  render: () => (
    <Frame
      detail={buildDetail({
        override: EXPLAINED_OVERRIDE,
        cancellationCode: 'resolved_off_platform',
      })}
    />
  ),
}

/** El pendiente real: se activó a mano cuando el panel todavía no pedía motivo. */
export const DivergenciaSinMotivo = {
  render: () => (
    <Frame
      detail={buildDetail({
        override: PLACEHOLDER_OVERRIDE,
        cancellationCode: 'resolved_off_platform',
      })}
    />
  ),
}

/** El cobro respalda al derecho: no hay aviso, y el estado no necesita motivo. */
export const CobroAcreditado = {
  render: () => (
    <Frame
      detail={buildDetail({
        override: null,
        orderStatus: 'aprobado',
        cancellationCode: null,
      })}
    />
  ),
}

/** Atleta sin cuenta del panel: se le elige un rol y se genera su enlace. */
export const SinAccesoAlPanel = {
  render: () => (
    <Frame
      accessRoles={ACCESS_ROLES}
      canGrantAccess
      detail={buildDetail({ override: null, orderStatus: 'aprobado', cancellationCode: null })}
      onCreateUser={async () => ({
        user: { name: athlete.fullName, email: athlete.email },
        emailed: false,
        invitationUrl: 'https://pluarg.com.ar/staff/invitacion?token=ejemplo',
        invitationExpiresAt: '2026-10-20T15:00:00.000Z',
      })}
      users={[]}
    />
  ),
}

/** Ya tiene cuenta del panel (invitada, todavía sin activar). */
export const ConAccesoPendiente = {
  render: () => (
    <Frame
      accessRoles={ACCESS_ROLES}
      canGrantAccess
      detail={buildDetail({ override: null, orderStatus: 'aprobado', cancellationCode: null })}
      onCreateUser={async () => ({})}
      onOpenUsers={() => {}}
      users={[
        {
          id: 'usr-9',
          email: athlete.email,
          role: 'admin_plu_arg',
          roleKey: 'admin_plu_arg',
          roleLabel: 'Administrador',
          status: 'invited',
        },
      ]}
    />
  ),
}

const MONEY_TOTALS = {
  count: 7,
  amounts: { ARS: 340000, USD: 30 },
  byStatus: {
    aprobado: { count: 4, amounts: { ARS: 255000, USD: 30 } },
    validacion_manual: { count: 1, amounts: { ARS: 45000 } },
    reembolsado: { count: 1, amounts: { ARS: 40000 } },
    cancelado: { count: 1, amounts: { ARS: 0 } },
  },
}

/**
 * Haberes en la pestaña Pagos: los suma la base para el atleta. Con más
 * órdenes que las que trae el snapshot, la ficha lo aclara.
 */
export const HaberesDelAtleta = {
  decorators: [
    (Story) => {
      const original = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
        if (url.includes('/api/athletes/admin/payment-orders')) {
          return new Response(JSON.stringify({ orders: [], totals: MONEY_TOTALS }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return original ? original(input, init) : new Response('{}', { status: 200 })
      }
      return <Story />
    },
  ],
  render: () => (
    <Frame detail={buildDetail({ override: null, orderStatus: 'aprobado', cancellationCode: null })} />
  ),
}

/**
 * «Es entrenador/a» desde la ficha: el staff lo marca en la misma edición
 * que el estado y el gimnasio (12/12). Abre con la edición desplegada.
 */
export const MarcarEntrenador = {
  render: () => (
    <Frame
      canEdit
      onUpdate={async () => {}}
      detail={{
        ...buildDetail({ override: null, orderStatus: 'aprobado', cancellationCode: null }),
        athlete: {
          id: 'a0000000-0000-4000-8000-000000000001',
          fullName: 'Persona de prueba',
          documentId: '30111222',
          email: 'persona@example.com',
          gym: 'Gimnasio de prueba',
          status: 'registrado',
          isCoach: false,
          coachAvailabilityEnabled: true,
        },
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /Editar/ }))
    // El panel de edición entra con una animación de opacidad: se espera a que termine.
    const toggle = await canvas.findByRole('switch', { name: 'Es entrenador/a' })
    await waitFor(() => expect(toggle).toBeVisible(), { timeout: 3000 })
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
  },
}
