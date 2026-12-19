// Primero: la preferencia de animaciones decide antes que cualquier módulo.
import './lib/installMotionPreference.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import AppProviders from './providers/AppProviders.jsx'
import PageErrorBoundary from './components/layout/PageErrorBoundary.jsx'
import AppUpdateNotice from './components/ui/AppUpdateNotice.jsx'
import { registerCheckinServiceWorker } from './lib/registerCheckinServiceWorker.js'
import { startAppVersionWatch } from './lib/appVersionWatch.js'
import { reloadOnStaleChunks } from './lib/staleChunkReload.js'
import { installClientErrorReporter } from './lib/clientErrorReporter.js'
import { initTheme } from './lib/theme.js'
import { startBootReveal } from './lib/bootReveal.js'
import { purgeLegacyCreatedOrder } from './services/storageService.js'
import { captureTicketClaimFromUrl } from './lib/ticketClaimParam.js'
import './styles/index.css'

initTheme()
document.documentElement.lang = localStorage.getItem('plu-arg-locale') === 'en' ? 'en' : 'es-AR'
// La orden en curso pasó a `sessionStorage` porque lleva el token de acceso a
// una orden de pago. Esto borra la copia que las versiones anteriores dejaron
// escrita en `localStorage`, que de otro modo se queda ahí para siempre en el
// navegador de cualquiera que ya pasó por el checkout.
purgeLegacyCreatedOrder()
// Enlace "pasar mis entradas a mi cuenta": se guarda antes de que el login
// o el router toquen la URL (ticketClaimParam.js).
captureTicketClaimFromUrl()
registerCheckinServiceWorker()
// Un deploy a main llega a los teléfonos abiertos en minutos, no en una hora.
startAppVersionWatch()
// Antes que reloadOnStaleChunks. Un módulo que no bajó solo se reporta si la
// pestaña corre la versión en el aire y no se está recargando por eso: el
// desfasaje normal tras un deploy no ensucia client.error.
installClientErrorReporter()
reloadOnStaleChunks()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppProviders>
      {/* Red de seguridad para las vistas que se devuelven antes de los shells
          (admin, check-in, security gate): sin esto un error de render deja
          pantalla en blanco. Va dentro de AppProviders para que el fallback
          tenga i18n y tema. */}
      <PageErrorBoundary onGoHome={() => window.location.assign('/')}>
        <App />
      </PageErrorBoundary>
      {/* Fuera de App: también lo ven el panel y las vistas que App devuelve
          antes de sus shells. */}
      <AppUpdateNotice />
    </AppProviders>
  </StrictMode>,
)

// Del escudo de index.html al sitio, cuando la primera página tiene contenido.
startBootReveal()
