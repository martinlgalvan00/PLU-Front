import { expect, userEvent, waitFor, within } from 'storybook/test'
import AdminQrScanner from './AdminQrScanner.jsx'
import '../../styles/pages/admin.css'
import '../../styles/pages/checkin-app.css'

export default {
  title: 'Admin/AdminQrScanner',
  component: AdminQrScanner,
  tags: ['autodocs'],
  args: {
    onScan: (value) => console.log('scan:', value),
  },
}

export const Default = {}

export const Busy = {
  args: { busy: true },
}

export const Manual = {
  args: {},
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('tab', { name: /manual|código/i }))
    await waitFor(() => expect(canvas.getByLabelText(/código de puerta, número de compra o dni/i)).toBeVisible())
  },
}

export const Compact = {
  args: { compact: true },
}

export const CompactManual = {
  args: { compact: true },
  decorators: [
    (Story) => (
      <div className="checkin-app">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('tab', { name: /manual|código/i }))
    const input = await waitFor(() => canvas.getByLabelText(/código de puerta, número de compra o dni/i))
    expect(input).toHaveFocus()
    expect(Number.parseFloat(getComputedStyle(input).fontSize)).toBeGreaterThanOrEqual(16)
    expect(Number.parseFloat(getComputedStyle(input).minHeight)).toBeGreaterThanOrEqual(48)
  },
}

/**
 * El navegador rechaza la cámara con `name` (como un teléfono real). Se pisa
 * getUserMedia sólo durante la story y se restaura al desmontar.
 */
function cameraFails(name) {
  return (Story) => {
    const media = navigator.mediaDevices
    const original = media?.getUserMedia
    if (media) {
      media.getUserMedia = () => Promise.reject(Object.assign(new Error(name), { name }))
    }
    queueMicrotask(() => {
      window.addEventListener('pagehide', () => {
        if (media && original) media.getUserMedia = original
      }, { once: true })
    })
    return (
      <div className="checkin-app" style={{ maxWidth: 420 }}>
        <Story />
      </div>
    )
  }
}

/** Permiso denegado: pasos para habilitarla y la salida por código. */
export const CamaraBloqueada = {
  args: { compact: true },
  decorators: [cameraFails('NotAllowedError')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const alert = await canvas.findByRole('alert')
    expect(alert.textContent).toMatch(/bloqueada/i)
    expect(canvas.getByRole('button', { name: /ya la permití/i })).toBeVisible()
    expect(canvas.getByRole('button', { name: /escribir código/i })).toBeVisible()
  },
}

/** Equipo sin cámara: lo dice con todas las letras y ofrece el código. */
export const SinCamara = {
  args: { compact: true },
  decorators: [cameraFails('NotFoundError')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const alert = await canvas.findByRole('alert')
    expect(alert.textContent).toMatch(/no hay una cámara/i)
  },
}

/** Ocupada tres veces: pasa sola a código y deja volver a probar la cámara. */
export const CamaraOcupada = {
  args: { compact: true },
  decorators: [cameraFails('NotReadableError')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const retry = await canvas.findByRole('button', { name: /probar la cámara/i }, { timeout: 4000 })
    expect(retry).toBeVisible()
  },
}
