import { useState } from 'react'
import CoachAvailabilitySwitch from './CoachAvailabilitySwitch.jsx'
import CoachPerson from './CoachPerson.jsx'

/** "Soy entrenador/a" en Datos personales (grupo Deportivo, debajo de Entrenador/a). */
export default {
  title: 'Cuenta/CoachAvailabilitySwitch',
  component: CoachAvailabilitySwitch,
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 640, padding: 16 }}>
        <Story />
      </div>
    ),
  ],
}

function Interactive({ initial }) {
  const [checked, setChecked] = useState(initial)
  return (
    <CoachAvailabilitySwitch
      checked={checked}
      onChange={setChecked}
      label="Soy entrenador/a"
      onHint="Aparecés cuando otros atletas buscan a su entrenador/a. Se ve tu nombre, tu equipo y tu ciudad."
      offHint="Activalo si entrenás a otros atletas: van a poder encontrarte cuando elijan a su entrenador/a."
      previewLabel="Así te ven en el buscador"
      preview={<CoachPerson fullName="Agustín Di Santo" meta="Maximal Strength Club · Banfield" />}
      note={checked !== initial ? 'Se aplica cuando guardes los cambios.' : ''}
    />
  )
}

export const Apagado = { render: () => <Interactive initial={false} /> }
export const Encendido = { render: () => <Interactive initial /> }
