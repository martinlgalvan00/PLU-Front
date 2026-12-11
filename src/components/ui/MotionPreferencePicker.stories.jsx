import { useEffect } from 'react'
import '../../styles/pages/account.css'
import { writeMotionPreference } from '../../lib/motionPreference.js'
import MotionPreferencePicker from './MotionPreferencePicker.jsx'

/** Fija la preferencia de la story y la devuelve a Automático al salir. */
function WithPreference({ value, children }) {
  useEffect(() => {
    writeMotionPreference(value)
    return () => writeMotionPreference('auto')
  }, [value])
  return children
}

export default {
  title: 'UI/MotionPreferencePicker',
  component: MotionPreferencePicker,
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 880, padding: 24 }}>
        <Story />
      </div>
    ),
  ],
}

export const Automatico = {}

export const Rendimiento = {
  decorators: [(Story) => <WithPreference value="performance"><Story /></WithPreference>],
}

export const Estetica = {
  decorators: [(Story) => <WithPreference value="aesthetic"><Story /></WithPreference>],
}

export const Mobile = {
  parameters: { viewport: { defaultViewport: 'mobile1' } },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 360 }}>
        <Story />
      </div>
    ),
  ],
}
