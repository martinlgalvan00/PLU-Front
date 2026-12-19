import { Component } from 'react'
import { announceAppUpdate } from '../../lib/appUpdateNotice.js'
import { isChunkLoadError } from '../../lib/lazyWithRetry.js'
import { reportClientError } from '../../lib/clientErrorReporter.js'
import { isStaleChunkReloadPending } from '../../lib/staleChunkReload.js'

/**
 * Para piezas diferidas que no son la vista (panel de ayuda, barra del modo
 * simple). Si su chunk no baja —el caso típico: quedó de un deploy anterior—
 * no se muestran, en vez de que el error suba al boundary raíz y desmonte la
 * app entera con lo que el usuario estaba cargando. Avisa la versión nueva.
 */
export default class OptionalChunkBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { failed: false }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error) {
    if (isStaleChunkReloadPending()) return
    if (isChunkLoadError(error)) announceAppUpdate()
    reportClientError(error, {
      kind: isChunkLoadError(error) ? 'chunk' : 'render',
      view: 'optional',
    })
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}
