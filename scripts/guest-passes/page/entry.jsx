// Página que monta `scripts/guest-passes/render.mjs` en un Chromium sin
// ventana: arma los PDF de invitados con el MISMO código que el panel
// (TicketPdfSheet + buildTicketsPdf), así la hoja es idéntica a la que baja
// Eventos → Invitados. No es parte de la app ni entra al build.
import '../../../src/styles/index.css'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { I18nProvider } from '../../../src/i18n/I18nProvider.jsx'
import TicketPdfSheet from '../../../src/components/ui/TicketPdfSheet.jsx'
import { guestPassPdfItem } from '../../../src/lib/guestPassPdf.js'
import {
  buildTicketImage,
  buildTicketsPdf,
  prepareTicketPdfHero,
  sheetEntries,
  waitForSheetsReady,
} from '../../../src/services/ticketPdfService.js'

const root = createRoot(document.getElementById('root'))

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

window.renderGuestPdfs = async ({ appUrl, event, passes }) => {
  const items = passes.map((pass) => {
    const item = guestPassPdfItem(pass, event, 'es')
    // El QR lleva el dominio de producción, no el de este servidor local:
    // escaneado con la cámara del teléfono tiene que abrir el sitio real.
    if (appUrl) item.qrText = item.qrText.replace(window.location.origin, appUrl)
    return item
  })
  const heroSrc = await prepareTicketPdfHero(event.heroImageUrl)
  flushSync(() =>
    root.render(
      <I18nProvider>
        <div className="ticket-pdf-stage" id="stage">
          {items.map((item) => (
            <TicketPdfSheet key={item.ticket.id} {...item.props} heroSrc={heroSrc} />
          ))}
        </div>
      </I18nProvider>,
    ),
  )
  const stage = document.getElementById('stage')
  await waitForSheetsReady(stage)
  const entries = sheetEntries(stage, items)
  const out = []
  for (const [index, entry] of entries.entries()) {
    const blob = await buildTicketsPdf([entry], { title: event.title })
    // La misma hoja en imagen, para quien no abre un PDF en el teléfono.
    const image = await buildTicketImage(entry)
    out.push({
      imageBase64: await blobToBase64(image),
      filename: items[index].filename,
      qrText: items[index].qrText,
      props: items[index].props,
      base64: await blobToBase64(blob),
    })
  }
  return out
}
window.guestPdfReady = true
