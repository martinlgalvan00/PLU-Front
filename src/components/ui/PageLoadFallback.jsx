import { useEffect } from 'react'
import LoadingState from './LoadingState.jsx'
import { finishRouteProgress, startRouteProgress } from '../../lib/routeProgress.js'
import '../../styles/components/route-progress.css'

/** Fallback de Suspense de cada sección: el estado en página y la barra arriba. */
export default function PageLoadFallback() {
  useEffect(() => {
    startRouteProgress()
    return finishRouteProgress
  }, [])

  return <LoadingState variant="page" />
}
