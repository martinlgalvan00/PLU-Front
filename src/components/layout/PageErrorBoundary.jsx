import { Component } from 'react'
import PageErrorState from '../ui/PageErrorState.jsx'
import { isChunkLoadError } from '../../lib/lazyWithRetry.js'
import { reportClientError } from '../../lib/clientErrorReporter.js'
import {
  isStaleChunkReloadPending,
  reloadForStaleChunk,
  shouldReloadForStaleChunk,
} from '../../lib/staleChunkReload.js'

/**
 * Aísla el fallo de render de una vista.
 *
 * Sin esto, cualquier excepción de una página (p. ej. una referencia rota
 * durante un HMR) desmonta el árbol entero y deja pantalla en blanco, sin
 * navbar ni forma de salir. Acá el error queda contenido en el área de
 * contenido: el shell sigue operativo y la vista ofrece reintentar o volver.
 *
 * `resetKey` es la vista activa: al navegar a otra pantalla el boundary se
 * limpia solo, así el error no se queda pegado después de salir de la ruta.
 */
export default class PageErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null, resetKey: props.resetKey }
    this.handleRetry = this.handleRetry.bind(this)
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  static getDerivedStateFromProps(props, state) {
    if (props.resetKey === state.resetKey) return null
    return { error: null, resetKey: props.resetKey }
  }

  componentDidCatch(error, info) {
    // La página ya se está recargando por un chunk viejo: el error es eco de eso.
    if (isStaleChunkReloadPending()) return
    console.error(
      `[PLU] Fallo de render en la vista "${this.props.resetKey}"`,
      error,
      info?.componentStack,
    )
    reportClientError(error, {
      kind: isChunkLoadError(error) ? 'chunk' : 'render',
      view: this.props.resetKey,
    })
    // Una sección que no bajó tras un deploy (el chunk viejo ya no existe):
    // lo que había debajo del boundary ya se desmontó, así que recargar no
    // pierde nada más y trae la versión nueva. Con algo cargado en la página
    // staleChunkReload.js no recarga al precargar; acá sí, porque el usuario
    // ya dejó esa vista. El enfriamiento evita un bucle si el chunk falla por
    // otra razón: en ese caso queda la pantalla de error.
    if (
      isChunkLoadError(error) &&
      shouldReloadForStaleChunk({
        storage: window.sessionStorage,
        online: navigator.onLine !== false,
      })
    ) {
      reloadForStaleChunk()
    }
  }

  handleRetry() {
    // `lazy` conserva la promesa rechazada: limpiar el estado volvería a tirar
    // el mismo error. Un fallo de carga de módulo sólo se salva recargando.
    if (isChunkLoadError(this.state.error)) {
      window.location.reload()
      return
    }
    this.setState({ error: null })
  }

  render() {
    // Sin pantalla de error por un instante antes de que la recarga se la lleve.
    if (this.state.error && isStaleChunkReloadPending()) return null
    if (this.state.error) {
      return (
        <PageErrorState
          error={this.state.error}
          onGoHome={this.props.onGoHome}
          onRetry={this.handleRetry}
        />
      )
    }

    return this.props.children
  }
}
