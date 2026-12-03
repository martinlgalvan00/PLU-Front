import { useState } from 'react'
import { fn } from 'storybook/test'
import '../../styles/layout/admin-shell.css'
import '../../styles/pages/admin.css'
import '../../styles/pages/admin-minimal.css'
import WeighInCoachesPicker from './WeighInCoachesPicker.jsx'

const people = [
  { id: 'a-ema', fullName: 'Emanuel Castelli', gym: 'Fuerza Sur', city: 'CABA', coachedCount: 12, registrationId: 'r-ema' },
  { id: 'a-emilia', fullName: 'Emilia Zarzuela', gym: null, city: 'Rosario', coachedCount: 0, registrationId: null },
  { id: 'a-marta', fullName: 'Marta Díaz', gym: 'Barra Libre', city: 'La Plata', coachedCount: 3, registrationId: null },
]

/**
 * "¿Quién es tu entrenador actual?" en el pesaje. Se busca en toda la base;
 * cada persona dice si está inscripta en el torneo (= su credencial abre calor).
 */
export default {
  title: 'Admin/WeighInCoachesPicker',
  component: WeighInCoachesPicker,
  parameters: { layout: 'fullscreen' },
  args: {
    onSearch: fn(async () => people),
  },
  decorators: [
    (Story) => (
      <div className="admin-shell" style={{ display: 'block' }}>
        <div style={{ padding: 20, maxWidth: 480 }}>
          <Story />
        </div>
      </div>
    ),
  ],
  render: function Render(args) {
    const [value, setValue] = useState(args.value ?? { coaches: [], none: false })
    return <WeighInCoachesPicker {...args} value={value} onChange={setValue} />
  },
}

/** Sin responder; en el perfil puso a alguien de la base. */
export const DeclaradoEnElPerfil = {
  args: {
    suggestion: {
      coachName: 'Emanuel Castelli',
      coachAthleteId: 'a-ema',
      coachLinked: true,
      coachRegistrationId: 'r-ema',
    },
  },
}

/** En el perfil escribió un apodo a mano. */
export const DeclaradoATexto = {
  args: { suggestion: { coachName: 'Emma', coachAthleteId: null, coachLinked: false } },
}

/** Ya validado: uno inscripto (abre calor) y otro que no. */
export const Validado = {
  args: {
    value: {
      coaches: [
        { athleteId: 'a-ema', name: 'Emanuel Castelli', gym: 'Fuerza Sur', registrationId: 'r-ema' },
        { athleteId: 'a-marta', name: 'Marta Díaz', gym: 'Barra Libre', registrationId: null },
      ],
      none: false,
    },
  },
}

export const SinEntrenador = {
  args: { value: { coaches: [], none: true } },
}

export const FaltaResponder = {
  args: { error: 'Respondé quién lo entrena, o marcá “Sin entrenador”.' },
}
