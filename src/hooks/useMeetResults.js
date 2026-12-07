import { useEffect, useState } from 'react'
import { getPublicMeetSheet } from '../services/publicResultsService.js'
import { getEventResults } from '../services/resultsService.js'

/**
 * Resultados de un meet del archivo: la planilla publicada por el staff
 * (`resultsSource: 'sheet'`) o la muestra estática del repo.
 * `phase`: 'ready' | 'loading' | 'error'.
 */
export default function useMeetResults(entry) {
  const slug = entry?.slug
  const sample = slug ? getEventResults(slug) : null
  const wantsSheet = entry?.resultsSource === 'sheet'
  const [sheet, setSheet] = useState(null)
  const [phase, setPhase] = useState(wantsSheet && !sample ? 'loading' : 'ready')

  useEffect(() => {
    if (!wantsSheet || !slug) {
      setSheet(null)
      setPhase('ready')
      return undefined
    }

    let cancelled = false
    setSheet(null)
    setPhase(sample ? 'ready' : 'loading')
    getPublicMeetSheet(slug)
      .then((data) => {
        if (cancelled) return
        setSheet(data)
        setPhase('ready')
      })
      .catch(() => {
        if (cancelled) return
        setPhase(sample ? 'ready' : 'error')
      })

    return () => {
      cancelled = true
    }
  }, [slug, sample, wantsSheet])

  return { results: sheet ?? sample, phase }
}
