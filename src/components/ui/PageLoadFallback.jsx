import { useEffect } from 'react'
import PageSkeleton from './PageSkeleton.jsx'
import { finishRouteProgress, startRouteProgress } from '../../lib/routeProgress.js'
import '../../styles/components/route-progress.css'

/**
 * Fallback de Suspense de cada sección: el esqueleto con la forma de lo que
 * llega (`variant`: public, account o admin) y la barra de progreso arriba.
 */
export default function PageLoadFallback({ variant = 'public' }) {
  useEffect(() => {
    startRouteProgress()
    return finishRouteProgress
  }, [])

  return <PageSkeleton variant={variant} />
}
