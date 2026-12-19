import { expect, userEvent, within } from 'storybook/test'
import AnalyticsSection from './AnalyticsSection.jsx'
import { AdminPreviewShell, installAdminMockApi } from './adminPreviewShell.jsx'

/**
 * Informe de uso del sitio dentro del shell real. Lectura: la cifra que manda
 * (visitantes) con su variación → curva diaria → titulares del período →
 * embudo → calendario → operación. Los endpoints se interceptan a nivel
 * `fetch`; las fechas de la serie son relativas a hoy.
 */

export default {
  title: 'Admin/Analítica',
  parameters: { layout: 'fullscreen' },
  beforeEach: () => installAdminMockApi(),
}

const ATHLETES = [{ id: 'a-1', fullName: 'Camila Ruiz', documentId: '30111222' }]
const EVENTS = [
  { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026', status: 'finalizado' },
  { slug: 'barbell-submission-2027', title: 'Barbell Submission', status: 'inscripcion_abierta' },
]

function Screen(props) {
  return (
    <AdminPreviewShell section="analytics">
      <AnalyticsSection
        athletes={ATHLETES}
        events={EVENTS}
        canViewIdentity
        canViewPaymentFailures
        canViewMeetResults
        onNavigate={() => {}}
        onOpenEvent={() => {}}
        {...props}
      />
    </AdminPreviewShell>
  )
}

export const Resumen = {
  render: () => <Screen />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // "Visitantes únicos" es la cifra del hero y también una pestaña del gráfico.
    await expect((await canvas.findAllByText('Visitantes únicos')).length).toBeGreaterThan(0)
    await expect(await canvas.findByText('Lo que se destaca')).toBeTruthy()
    await expect(await canvas.findByText('Afiliaciones acreditadas')).toBeTruthy()
    await expect(await canvas.findByText('Embudo online')).toBeTruthy()
    await expect(await canvas.findByText('Competencia publicada')).toBeTruthy()
    // El embudo marca su tramo de mayor caída.
    await expect(await canvas.findByText('Mayor caída')).toBeTruthy()
    await expect(
      await canvas.findByText('Formularios que no llegaron a ser una venta'),
    ).toBeTruthy()
    await expect(
      await canvas.findByText('246 personas vieron el formulario y no abrieron el checkout.'),
    ).toBeTruthy()
    // La curva rotula su pico.
    await expect(canvasElement.querySelector('.admin-analytics__traffic-peak')).toBeTruthy()
  },
}

export const SinPermisosDeIdentidad = {
  render: () => <Screen canViewIdentity={false} canViewPaymentFailures={false} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect((await canvas.findAllByText('Visitantes únicos')).length).toBeGreaterThan(0)
    await expect(canvas.queryByRole('tab', { name: 'Atleta' })).toBeNull()
  },
}

export const SemanaCorta = {
  render: () => <Screen />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Últimos 7 días' }))
    await expect((await canvas.findAllByText('Visitantes únicos')).length).toBeGreaterThan(0)
  },
}

export const Evento = {
  render: () => <Screen />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('tab', { name: 'Evento' }))
    await expect(await canvas.findByText('Inscripciones confirmadas')).toBeTruthy()
    await expect(await canvas.findByText('248')).toBeTruthy()
    await expect(await canvas.findByText('Entradas vendidas')).toBeTruthy()
    await expect(await canvas.findByText('Finalizado')).toBeTruthy()
    await expect(await canvas.findByText(/El pico fue el 12 dic/)).toBeTruthy()
    await expect(canvas.queryByText('Coeficiente')).toBeNull()
    await expect(canvas.queryByText('Visitantes únicos')).toBeNull()
  },
}

export const PaginasYMapaDeCalor = {
  render: () => <Screen />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('tab', { name: 'Páginas' }))
    await expect(await canvas.findByText('Páginas más vistas')).toBeTruthy()
  },
}
