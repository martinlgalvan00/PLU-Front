import { useSyncExternalStore } from 'react'
import {
  currentMotionPreference,
  subscribeMotionPreference,
  writeMotionPreference,
} from '../lib/motionPreference.js'

const serverSnapshot = () => 'auto'

/** Preferencia de animaciones de este dispositivo y su setter. */
export function useMotionPreference() {
  const preference = useSyncExternalStore(subscribeMotionPreference, currentMotionPreference, serverSnapshot)
  return [preference, writeMotionPreference]
}
