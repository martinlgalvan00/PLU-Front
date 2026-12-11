// Primer import de main.jsx: la consulta de movimiento reducido tiene que
// responder la preferencia de la persona antes de que la lea cualquier
// componente o la librería `motion` (que la lee una vez y se suscribe).
import { applyMotionPreferenceAttribute, installMotionPreferenceMedia } from './motionPreference.js'

installMotionPreferenceMedia()
applyMotionPreferenceAttribute()
