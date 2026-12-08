import { useEffect, useRef } from 'react'
import QRCode from 'qrcode'
import CredentialPdfSheet from './CredentialPdfSheet.jsx'

/**
 * La credencial de atleta en A4 tal como se rasteriza para el PDF. Como en la
 * hoja de la entrada, el QR real lo estampa `ticketPdfService.js` sobre
 * `[data-ticket-qr]`; acá se dibuja en ese hueco solo para ver la composición.
 * Persona y códigos ficticios.
 */

function WithQr(args) {
  const ref = useRef(null)
  useEffect(() => {
    const slot = ref.current?.querySelector('[data-ticket-qr]')
    if (!slot) return
    QRCode.toDataURL('https://www.pluarg.com/verificar/a1111111-1111-4111-8111-111111111111', {
      margin: 4,
      width: 600,
      errorCorrectionLevel: 'M',
    }).then((url) => {
      slot.style.backgroundImage = `url(${url})`
      slot.style.backgroundSize = '100% 100%'
    })
  }, [])
  return (
    <div ref={ref} style={{ width: 794 }}>
      <CredentialPdfSheet {...args} />
    </div>
  )
}

export default {
  title: 'UI/CredentialPdfSheet',
  component: CredentialPdfSheet,
  parameters: { layout: 'fullscreen' },
  tags: ['!autodocs'],
  render: (args) => <WithQr {...args} />,
  args: {
    name: 'Lucía Ferraro',
    season: '2026',
    memberCode: 'PLU-ARG-0000',
    spokenCode: 'K4M-7QP',
    spokenKind: 'door',
    status: 'Habilitada',
    validUntil: '31/12/2026',
    eventTitle: 'Pitbull Classic 2026',
    division: 'Open',
    categories: '-63 kg · Powerlifting',
    schedule: 'Día 1 · sáb 12 dic · Ronda 3.A',
    sessionDetail: 'Inicio 14:00 · Plataforma 1',
    slots: [
      { key: 'day', label: 'Día', value: '1', note: 'sáb 12 dic' },
      { key: 'session', label: 'Ronda', value: '3.A', note: '' },
      { key: 'starts', label: 'Inicio', value: '14:00', note: '' },
      { key: 'platform', label: 'Plataforma', value: '1', note: '' },
    ],
  },
}

/** Con tanda asignada: cuándo compite va primero en los datos. */
export const ConTanda = {}

/** Tanda con pesaje y un nombre que no es "Ronda N": el rótulo genérico. */
export const ConPesaje = {
  args: {
    eventTitle: 'Campeonato Nacional de Powerlifting 2026',
    slots: [
      { key: 'day', label: 'Día', value: '2', note: 'dom 13 dic' },
      { key: 'session', label: 'Tanda', value: 'B', note: '' },
      { key: 'starts', label: 'Inicio', value: '17:15', note: 'Pesaje 15:15' },
      { key: 'platform', label: 'Plataforma', value: '2', note: '' },
    ],
  },
}

/** Con día pero sin tanda todavía: un solo casillero. */
export const SoloDia = {
  args: { slots: [{ key: 'day', label: 'Día', value: '1', note: 'sáb 12 dic' }] },
}

/** Inscripta sin día todavía: dice "A confirmar". */
export const TandaAConfirmar = {
  args: { schedule: '', sessionDetail: '', slots: [] },
}

/** Sin torneo por delante: solo la credencial, sin día ni tanda. */
export const SinTorneo = {
  args: {
    eventTitle: '',
    division: '',
    categories: '',
    schedule: '',
    sessionDetail: '',
    slots: [],
  },
}
