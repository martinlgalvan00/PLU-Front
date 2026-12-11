import { expect, waitFor, within } from 'storybook/test'
import jsQR from 'jsqr'
import { buildAthleteCredentialUrl, generateCredentialQr } from '../../lib/credentialQr.js'
import { QR_SCAN_CYCLE, qrScanRegion } from '../../lib/qrScanRegion.js'
import CredentialDoorPass from './CredentialDoorPass.jsx'

/**
 * Modo puerta de la credencial: lo que el atleta le muestra a Seguridad.
 * El QR es el real (con la marca al centro), generado por el mismo helper que
 * usa la cuenta. Persona ficticia.
 */

const TOKEN = 'd4444444-4444-4444-8444-444444444444'
const URL = buildAthleteCredentialUrl(TOKEN)

const REGISTRATION = {
  id: 'reg-1',
  event: 'Pitbull Classic 2026',
  eventSlug: 'pitbull-classic-2026',
  eventStartsAt: '2026-12-12T12:00:00.000Z',
  division: 'Open',
  category: 'Raw',
  declaredWeightClass: '75',
}

/**
 * Lee el QR como el puesto en un iPhone (sin BarcodeDetector): el QR de lado
 * `size` dentro de un cuadro de cámara de 1280x720, con el ciclo de pasadas
 * de `qrScanRegion` (cuadro entero y centro, a dos escalas cada uno).
 */
function decodesLikeStation(img, size) {
  const frame = document.createElement('canvas')
  frame.width = 1280
  frame.height = 720
  const fctx = frame.getContext('2d')
  fctx.fillStyle = '#7a7a7a'
  fctx.fillRect(0, 0, 1280, 720)
  fctx.drawImage(img, (1280 - size) / 2, (720 - size) / 2, size, size)
  for (let pass = 0; pass < QR_SCAN_CYCLE; pass += 1) {
    const r = qrScanRegion(1280, 720, pass)
    const c = document.createElement('canvas')
    c.width = r.dw
    c.height = r.dh
    c.getContext('2d').drawImage(frame, r.sx, r.sy, r.sw, r.sh, 0, 0, r.dw, r.dh)
    const data = c.getContext('2d').getImageData(0, 0, r.dw, r.dh)
    if (jsQR(data.data, r.dw, r.dh, { inversionAttempts: 'dontInvert' })?.data === URL) return true
  }
  return false
}

export default {
  title: 'UI/CredentialDoorPass',
  component: CredentialDoorPass,
  parameters: { layout: 'fullscreen' },
  loaders: [async () => ({ qrSrc: await generateCredentialQr(URL) })],
  render: (args, { loaded }) => <CredentialDoorPass {...args} qrSrc={loaded.qrSrc} />,
  args: {
    open: true,
    onClose: () => {},
    athlete: { fullName: 'Martina Rivas' },
    memberCode: 'PLU-00421',
    membershipCurrent: true,
    passes: [{ registration: REGISTRATION, state: 'ready' }],
    spokenCode: { display: 'K4M-7QP' },
    validUntil: '31/12/2026',
  },
}

/**
 * Listo para la puerta: el QR con la marca se lee, y la hora con segundos
 * corre (una captura reenviada queda congelada).
 */
export const Listo = {
  play: async () => {
    // El pase se monta en un portal: se busca en el documento.
    const page = within(document.body)
    const img = await page.findByAltText(/QR/i, {}, { timeout: 15000 })
    await img.decode?.().catch(() => {})
    // Del brazo extendido (160 px en el cuadro) al teléfono pegado a la cámara (700 px).
    const missed = []
    for (let size = 160; size <= 700; size += 20) {
      if (!decodesLikeStation(img, size)) missed.push(size)
    }
    await expect(missed).toEqual([])

    const clock = document.querySelector('.door-pass__live-time')
    await expect(clock).toBeTruthy()
    const first = clock.textContent
    await waitFor(() => expect(clock.textContent).not.toBe(first), { timeout: 3000 })
  },
}

/** Sin QR (no se pudo dibujar): no hay reloj en vivo; queda el código para dictar. */
export const SinQr = {
  loaders: [async () => ({ qrSrc: null })],
  args: { qrFailed: true },
  play: async () => {
    const page = within(document.body)
    await expect(await page.findByText('K4M-7QP')).toBeInTheDocument()
    await expect(document.querySelector('.door-pass__live')).toBeNull()
  },
}

/**
 * Dos eventos: al cambiar, sólo se renueva lo que cambió (veredicto y datos
 * de la inscripción). El QR es el mismo —identifica a la persona— y no se
 * mueve.
 */
export const DosEventos = {
  args: {
    passes: [
      { registration: REGISTRATION, state: 'ready' },
      {
        registration: {
          ...REGISTRATION,
          id: 'reg-2',
          event: 'Copa Otoño 2027',
          eventSlug: 'copa-otono-2027',
          eventStartsAt: '2027-04-17T12:00:00.000Z',
          category: 'Equipado',
          declaredWeightClass: '82.5',
        },
        state: 'payment_pending',
      },
    ],
  },
  play: async () => {
    const page = within(document.body)
    const img = await page.findByAltText(/QR/i, {}, { timeout: 15000 })
    await expect(await page.findByText('Habilitado para ingresar')).toBeInTheDocument()
    ;(await page.findByRole('button', { name: 'Copa Otoño 2027' })).click()
    await expect(await page.findByText('Pago pendiente')).toBeInTheDocument()
    // Mismo nodo de imagen: el QR no se vuelve a montar al cambiar de evento.
    await expect(page.getByAltText(/QR/i)).toBe(img)
  },
}
