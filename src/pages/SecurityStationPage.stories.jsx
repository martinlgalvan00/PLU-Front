import { expect, userEvent, waitFor, within } from 'storybook/test'
import SecurityStationPage from './SecurityStationPage.jsx'

/**
 * Puesto de Seguridad en vivo (cuentas `seguridad_plu_arg`). La API del puesto
 * se intercepta a nivel `fetch`: la página recorre su camino real. Personas
 * ficticias.
 */

const json = (body) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

function mockStation(scanResponse) {
  return () => {
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
      const snapshot = { closesAt: '2099-12-07T03:00:00.000Z', serverNow: new Date().toISOString() }
      if (url.includes('/api/tickets/checkin/station/')) return json(snapshot)
      if (url.endsWith('/api/tickets/checkin/station')) return json({ ...scanResponse, ...snapshot })
      return original(input, init)
    }
    return () => {
      globalThis.fetch = original
    }
  }
}

async function scanByCode(canvasElement, code = 'K4M-7QP') {
  const canvas = within(canvasElement)
  const manualTab = await canvas.findByRole('button', { name: /^código$/i }).catch(() => null)
  if (manualTab) await userEvent.click(manualTab)
  await userEvent.type(await canvas.findByLabelText(/código de la credencial/i), code)
  await userEvent.click(canvas.getByRole('button', { name: /^registrar$/i }))
  return canvas
}

export default {
  title: 'Pages/SecurityStationPage',
  component: SecurityStationPage,
  parameters: { layout: 'fullscreen' },
  beforeEach: mockStation({ outcome: 'checked_in' }),
  args: {
    eventSlug: 'pitbull-classic-2026',
    zoneName: 'Entrada en calor',
    onExit: () => {},
  },
}

export const Listo = {}

/** Competidor que compite hoy: veredicto, quién es y la entrada en calor. */
export const EscaneoCompetidor = {
  beforeEach: mockStation({
    outcome: 'checked_in',
    person: {
      kind: 'athlete',
      name: 'Martina Rivas',
      detail: 'Raw · Open',
      warmup: { allowed: true, reason: 'competes' },
      portrait: null,
    },
  }),
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement)
    await waitFor(() => expect(canvas.getByText('Martina Rivas')).toBeInTheDocument())
    await expect(canvas.getByRole('status')).toHaveTextContent('Ingreso registrado')
    await expect(canvas.getByText(/Sí · compite hoy/)).toBeInTheDocument()
  },
}

/** Ingreso repetido: a qué hora y por qué puerta entró la primera vez. */
export const EscaneoYaIngreso = {
  beforeEach: mockStation({
    outcome: 'already_used',
    person: {
      kind: 'ticket',
      name: 'Coach Gómez',
      credential: 'ENTRENADOR',
      detail: 'Entrenadores',
      warmup: { allowed: true, reason: 'credential' },
    },
    previous: { at: '2026-08-15T13:20:00.000Z', gate: 'Puerta principal' },
  }),
  play: async ({ canvasElement }) => {
    const canvas = await scanByCode(canvasElement)
    await waitFor(() =>
      expect(canvas.getByText('Ingresó a las 10:20 por Puerta principal')).toBeInTheDocument(),
    )
    await expect(canvas.getByRole('status')).toHaveTextContent('Ya ingresó')
  },
}
