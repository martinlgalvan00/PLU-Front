import { useEffect, useRef } from 'react'
import QRCode from 'qrcode'
import TicketPdfSheet from './TicketPdfSheet.jsx'

/**
 * La hoja A4 de una entrada tal como se rasteriza para el PDF. El QR real lo
 * estampa `ticketPdfService.js` como vectores sobre `[data-ticket-qr]`; acá se
 * dibuja en ese hueco solo para ver la composición completa. Persona ficticia.
 */

function WithQr(args) {
  const ref = useRef(null)
  useEffect(() => {
    const slot = ref.current?.querySelector('[data-ticket-qr]')
    if (!slot) return
    QRCode.toDataURL('https://www.pluarg.com/?entrada=b2222222-2222-4222-8222-222222222222', {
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
      <TicketPdfSheet {...args} />
    </div>
  )
}

export default {
  title: 'UI/TicketPdfSheet',
  component: TicketPdfSheet,
  parameters: { layout: 'fullscreen' },
  tags: ['!autodocs'],
  render: (args) => <WithQr {...args} />,
  args: {
    eventTitle: 'Pitbull Classic 2026',
    date: 'Sábado 12 de diciembre',
    venue: 'La Troupe Multiespacio',
    dayLabel: 'Día 1 · sáb 12 dic',
    accessTitle: 'Público general',
    zones: '',
    holder: 'Lucía Ferraro',
    holderDocument: '••••5980',
    gateCode: 'R8T-2WX',
    ticketCode: 'TCK-00012',
  },
}

export const Publico = {}

/** Entrenador: abre la entrada en calor; segunda de dos del mismo PDF. */
export const Entrenador = {
  args: {
    accessTitle: 'Entrenador',
    zones: 'Puerta general · Entrada en calor',
    holder: 'Coach Gómez',
    gateCode: 'K4M-7QP',
    ticketCode: 'TCK-00013',
    position: { index: 2, total: 2 },
  },
}

/**
 * El peor caso de alto: nombre de evento largo (el título baja de cuerpo) y
 * entrada de entrenador con zonas. Todo tiene que entrar en la tarjeta.
 */
export const TituloLargo = {
  args: {
    eventTitle: 'Campeonato Nacional de Powerlifting Equipado 2027',
    accessTitle: 'Entrenador',
    zones: 'Puerta general · Entrada en calor',
    position: { index: 2, total: 2 },
  },
}

/**
 * Cortesía emitida desde el panel: el rótulo va en el sello (en oro) y el
 * pase de dos días lista cada jornada en su renglón.
 */
export const Cortesia = {
  args: {
    eventTitle: 'Pitbull Classic 2026',
    date: 'Sáb 12 y dom 13 dic 2026',
    seal: 'Invitado especial',
    accessTitle: 'Público general 2 días',
    dayLines: ['Día 1 · sáb, 12 dic', 'Día 2 · dom, 13 dic'],
    holder: 'Persona de Ejemplo',
  },
}
