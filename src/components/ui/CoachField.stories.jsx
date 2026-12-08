import { useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import '../../styles/pages/account.css'
import CoachField from './CoachField.jsx'

// Lo que devuelve el buscador del perfil: solo quienes activaron
// "Soy entrenador/a" (20280112120000).
const coaches = [
  { id: 'c1', fullName: 'Emanuel Castelli', gym: 'Fuerza Sur', city: 'CABA', coachedCount: 12 },
  { id: 'c2', fullName: 'Emilia Zarzuela', gym: null, city: 'Rosario', coachedCount: 0 },
  {
    id: 'c3',
    fullName: 'Gema Ramírez',
    gym: 'Maximal Strength Club',
    city: 'Banfield',
    coachedCount: 1,
  },
]

function search(query) {
  const needle = query.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  return new Promise((resolve) => {
    setTimeout(
      () =>
        resolve(
          coaches.filter((person) =>
            person.fullName.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().includes(needle),
          ),
        ),
      120,
    )
  })
}

function Interactive({ initial }) {
  const [value, setValue] = useState(initial)
  return (
    <div style={{ maxWidth: 420 }}>
      <CoachField
        label="Tu entrenador/a *"
        placeholder="Buscalo por nombre o escribilo"
        linkedNote="Vinculado a su perfil en PLU."
        verifyNote="Lo validamos con vos en el pesaje de cada torneo."
        selfCoachedLabel="Me entreno solo/a"
        coachedLabel={(count) =>
          count === 1 ? 'entrena a 1 atleta' : `entrena a ${count} atletas`
        }
        value={value}
        onChange={setValue}
        onSearch={search}
      />
    </div>
  )
}

/**
 * "Tu entrenador/a": busca entre quienes activaron "Soy entrenador/a" y
 * acepta texto libre si no aparece.
 */
export default {
  title: 'Cuenta/CoachField',
  component: CoachField,
  decorators: [
    (Story) => (
      <div
        className="page page--design account-page--design"
        style={{ padding: 24, minHeight: 520 }}
      >
        <Story />
      </div>
    ),
  ],
}

export const Vacio = {
  render: () => <Interactive initial={{ athleteId: null, name: '', selfCoached: false }} />,
}

/** Tipeado "em": las coincidencias con lo tipeado resaltado. */
export const ConResultados = {
  render: () => <Interactive initial={{ athleteId: null, name: '', selfCoached: false }} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(canvas.getByRole('combobox'), 'ema')
    await waitFor(() => expect(canvas.getAllByRole('option').length).toBeGreaterThan(0))
  },
}

export const SinCoincidencias = {
  render: () => <Interactive initial={{ athleteId: null, name: '', selfCoached: false }} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(canvas.getByRole('combobox'), 'Juan Pérez')
    await waitFor(() =>
      expect(canvasElement.querySelector('.coach-field__status')).toHaveTextContent(/No aparece/),
    )
  },
}

export const Vinculado = {
  render: () => (
    <Interactive initial={{ athleteId: 'c1', name: 'Emanuel Castelli', selfCoached: false }} />
  ),
}
