import { expect, screen, userEvent, waitFor } from 'storybook/test'
import ManualMembershipDialog from './ManualMembershipDialog.jsx'
import ManualRegistrationDialog from './ManualRegistrationDialog.jsx'
import { AdminPreviewShell } from '../../pages/admin/adminPreviewShell.jsx'
import { clearMembershipPlansCache } from '../../services/paymentService.js'

/**
 * Altas manuales del panel: afiliación e inscripción cobradas en mano.
 *
 * La API se simula: atletas, planes, torneo y montos son ficticios.
 */

export default {
  title: 'Admin/Altas manuales',
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <AdminPreviewShell section="people">
        <div style={{ minHeight: '100vh' }} />
        <Story />
      </AdminPreviewShell>
    ),
  ],
}

const ATHLETES = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    full_name: 'Persona de Ejemplo',
    document_id: '30111222',
    email: 'persona@example.com',
    gym: 'Gimnasio de ejemplo',
    sex: 'Femenino',
    // 30 años: Open en la fecha del torneo, corra cuando corra.
    birth_date: `${new Date().getFullYear() - 30}-01-15`,
    status: 'active',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    full_name: 'Persona de Prueba',
    document_id: '28444555',
    email: 'prueba@example.com',
    gym: 'Club de prueba',
    sex: 'Masculino',
    birth_date: '1978-11-02',
    status: 'active',
  },
]

const PLANS = [
  {
    id: 'plan-anual',
    code: 'anual-2027',
    name: 'Afiliación anual',
    description: 'Vigente por doce meses desde la acreditación.',
    price: 45000,
    manualPrice: 40000,
    currency: 'ARS',
    collectionMode: 'one_time',
  },
  {
    id: 'plan-mensual',
    code: 'mensual-debito',
    name: 'Afiliación mensual',
    price: 6000,
    manualPrice: null,
    currency: 'ARS',
    collectionMode: 'recurring',
  },
]

const EVENTS = [
  {
    slug: 'torneo-de-ejemplo',
    title: 'Torneo de ejemplo',
    startsAt: new Date(Date.now() + 60 * 86_400_000).toISOString(),
    endsAt: new Date(Date.now() + 61 * 86_400_000).toISOString(),
    status: 'publicado',
    price: 60000,
    manualPrice: 54000,
    salesIntent: 'charge',
    rosterFrozenAt: null,
  },
]

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mockApi({ approved = true } = {}) {
  const original = globalThis.fetch
  clearMembershipPlansCache()
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
    if (url.includes('/api/athletes/admin/lookup')) {
      const q = new URL(url, 'http://localhost').searchParams.get('q')?.toLowerCase() ?? ''
      return json({
        athletes: ATHLETES.filter(
          (athlete) =>
            athlete.full_name.toLowerCase().includes(q) || athlete.document_id.includes(q),
        ),
      })
    }
    if (url.includes('/api/payments/plans')) return json({ plans: PLANS })
    if (url.includes('/api/athletes/admin/manual-memberships')) {
      return json(
        {
          approved,
          order: { id: 'ord-demo-1', amount: 40000, status: approved ? 'aprobado' : 'pendiente' },
          membership: null,
        },
        201,
      )
    }
    if (url.includes('/api/athletes/admin/manual-registrations')) {
      return json(
        {
          approved,
          order: { id: 'ord-demo-2', amount: 54000, status: approved ? 'aprobado' : 'pendiente' },
          registration: null,
        },
        201,
      )
    }
    return original(input, init)
  }
  return () => {
    globalThis.fetch = original
  }
}

async function chooseAthlete(query = 'Ejemplo') {
  await userEvent.type(await screen.findByRole('combobox', { name: 'Atleta' }), query)
  await userEvent.click(await screen.findByRole('option', { name: /Persona de Ejemplo/ }))
}

const noop = () => {}

export const Afiliacion = {
  render: () => <ManualMembershipDialog canSettle onClose={noop} />,
  beforeEach: () => mockApi(),
  play: async () => {
    // Solo planes de pago único: el débito mensual no se cobra en mano.
    await expect(await screen.findByRole('radio', { name: /Afiliación anual/ })).toBeChecked()
    await expect(screen.queryByRole('radio', { name: /Afiliación mensual/ })).toBeNull()
  },
}

export const AfiliacionCompleta = {
  render: () => <ManualMembershipDialog canSettle onClose={noop} />,
  beforeEach: () => mockApi(),
  play: async () => {
    await chooseAthlete()
    await expect(await screen.findByText('DNI 30111222 · Gimnasio de ejemplo · persona@example.com')).toBeVisible()
    await userEvent.click(screen.getByRole('radio', { name: /Transferencia recibida/ }))
    await userEvent.type(screen.getByLabelText('Motivo'), 'Pagó por transferencia el viernes')
  },
}

export const AfiliacionAcreditada = {
  render: () => <ManualMembershipDialog canSettle onClose={noop} />,
  beforeEach: () => mockApi(),
  play: async () => {
    await chooseAthlete()
    // Antes de enviar, la ficha del atleta y el plan tienen que estar cargados:
    // sin esperarlos, "Dar de alta" a veces salía con el formulario a medias.
    // La hoja entra con una animación: se espera a que cada parte se vea.
    const athleteCard = await screen.findByText('DNI 30111222 · Gimnasio de ejemplo · persona@example.com')
    await waitFor(() => expect(athleteCard).toBeVisible())
    await expect(await screen.findByRole('radio', { name: /Afiliación anual/ })).toBeChecked()
    await userEvent.type(screen.getByLabelText('Motivo'), 'Pagó en la mesa')
    await userEvent.click(screen.getByRole('button', { name: 'Dar de alta' }))
    const done = await screen.findByRole('heading', { name: 'Afiliación activa' })
    await waitFor(() => expect(done).toBeVisible())
  },
}

export const AfiliacionSinPermisoDeAcreditar = {
  render: () => <ManualMembershipDialog onClose={noop} />,
  beforeEach: () => mockApi({ approved: false }),
  play: async () => {
    await expect(await screen.findByRole('radio', { name: /Transferencia a validar/ })).toBeChecked()
    await expect(screen.getByRole('radio', { name: /Efectivo, cobrado/ })).toBeDisabled()
    await expect(screen.getByRole('button', { name: 'Registrar para validar' })).toBeEnabled()
  },
}

export const AfiliacionFaltanDatos = {
  render: () => <ManualMembershipDialog canSettle onClose={noop} />,
  beforeEach: () => mockApi(),
  play: async () => {
    await screen.findByRole('radio', { name: /Afiliación anual/ })
    await userEvent.click(screen.getByRole('button', { name: 'Dar de alta' }))
    // Se vuelve a buscar en cada intento: si la story se monta de nuevo, el
    // nodo que encontró `findByText` queda fuera del documento y no es visible.
    await waitFor(() => expect(screen.getByText('Elegí un atleta.')).toBeVisible())
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Atleta' })).toHaveFocus())
  },
}

export const Inscripcion = {
  render: () => <ManualRegistrationDialog events={EVENTS} canSettle onClose={noop} />,
  beforeEach: () => mockApi(),
  play: async () => {
    await chooseAthlete()
    // División por edad, clase sugerida por el peso.
    await waitFor(() => expect(screen.getByLabelText('División')).toHaveValue('Open'))
    await userEvent.type(screen.getByLabelText('Peso corporal (kg)'), '61.4')
    await expect(screen.getByLabelText('Clase de peso')).toHaveValue('67,5')
    await userEvent.type(screen.getByLabelText('Mejor total en competencia (kg)'), '310')
    await userEvent.type(screen.getByLabelText('Motivo'), 'Se anotó en la sede')
  },
}

export const InscripcionConfirmada = {
  render: () => <ManualRegistrationDialog events={EVENTS} canSettle onClose={noop} />,
  beforeEach: () => mockApi(),
  play: async () => {
    await chooseAthlete()
    // Como en la afiliación: la ficha cargada antes de completar y enviar.
    await expect(await screen.findByText('DNI 30111222 · Gimnasio de ejemplo · persona@example.com')).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText('División')).toHaveValue('Open'))
    await userEvent.type(screen.getByLabelText('Peso corporal (kg)'), '61.4')
    await userEvent.type(screen.getByLabelText('Mejor total en competencia (kg)'), '310')
    await userEvent.type(screen.getByLabelText('Motivo'), 'Se anotó en la sede')
    await userEvent.click(screen.getByRole('button', { name: 'Inscribir' }))
    await expect(await screen.findByRole('heading', { name: 'Inscripción confirmada' })).toBeVisible()
  },
}

export const InscripcionSinTorneos = {
  render: () => <ManualRegistrationDialog events={[]} canSettle onClose={noop} />,
  beforeEach: () => mockApi(),
  play: async () => {
    // La hoja entra con opacity 0: el mensaje existe antes de verse.
    const empty = await screen.findByText('No hay torneos con la lista abierta para anotar.')
    await waitFor(() => expect(empty).toBeVisible())
  },
}
