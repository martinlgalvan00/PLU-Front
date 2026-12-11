/* eslint-disable react-refresh/only-export-components */
import { LazyMotion, domAnimation } from 'motion/react'
import type { ReactNode } from 'react'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import {
  getDeviceTier,
  getLowerMotionTier,
  observeRuntimeMotionTier,
  type MotionTier,
} from './deviceTier'
import { MOTION_DEFAULT_TRANSITION } from './tokens'
import { useReducedMotion } from './useReducedMotion'
import { useMotionPreference } from '../hooks/useMotionPreference.js'

type MotionConfig = {
  reducedMotion: boolean
  tier: MotionTier
  defaultTransition: typeof MOTION_DEFAULT_TRANSITION
}

const MotionConfigContext = createContext<MotionConfig>({
  reducedMotion: false,
  tier: 'high',
  defaultTransition: MOTION_DEFAULT_TRANSITION,
})

export function useMotionConfig(): MotionConfig {
  return useContext(MotionConfigContext)
}

type MotionProviderProps = {
  children: ReactNode
}

export default function MotionProvider({ children }: MotionProviderProps) {
  // `reducedMotion` ya refleja la preferencia de la persona: la consulta de
  // movimiento reducido responde según lib/motionPreference.js.
  const reducedMotion = useReducedMotion()
  const [preference] = useMotionPreference()
  const [measuredTier, setMeasuredTier] = useState(getDeviceTier)

  // En "Rendimiento" y "Estética" la persona eligió: el sitio no mide ni baja
  // de nivel por su cuenta. En "Automático", como siempre.
  useEffect(() => {
    if (preference !== 'auto') return undefined
    return observeRuntimeMotionTier((sample) => {
      setMeasuredTier((current) => getLowerMotionTier(current, sample))
    })
  }, [preference])

  const tier: MotionTier =
    preference === 'performance' ? 'low' : preference === 'aesthetic' ? 'high' : measuredTier

  useEffect(() => {
    document.documentElement.setAttribute('data-motion-tier', tier)
  }, [tier])

  const value = useMemo(
    () => ({
      reducedMotion,
      tier,
      defaultTransition: MOTION_DEFAULT_TRANSITION,
    }),
    [reducedMotion, tier],
  )

  return (
    <MotionConfigContext.Provider value={value}>
      <LazyMotion features={domAnimation} strict>
        {children}
      </LazyMotion>
    </MotionConfigContext.Provider>
  )
}
