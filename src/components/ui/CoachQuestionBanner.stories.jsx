import { fn } from 'storybook/test'
import '../../styles/pages/account.css'
import CoachQuestionBanner from './CoachQuestionBanner.jsx'

const people = [
  { id: 'c1', fullName: 'Emanuel Castelli', gym: 'Fuerza Sur', city: 'CABA', coachedCount: 12 },
  { id: 'c2', fullName: 'Emilia Zarzuela', gym: null, city: 'Rosario', coachedCount: 0 },
]

/**
 * Aviso de Mi cuenta: "¿Quién es tu entrenador/a?". Le aparece a todo atleta
 * que no respondió; se responde ahí mismo.
 */
export default {
  title: 'Pages/Account/CoachQuestionBanner',
  component: CoachQuestionBanner,
  parameters: { layout: 'fullscreen' },
  args: {
    athlete: { id: 'a1', coachQuestionEnabled: true, coachAnsweredAt: null, coachName: '' },
    onSave: fn(async () => ({ coach: {} })),
    onSearch: fn(async (query) =>
      people.filter((person) =>
        person.fullName.toLowerCase().includes(query.toLowerCase().slice(0, 2)),
      ),
    ),
  },
  decorators: [
    (Story) => (
      <div className="page page--design account-page--design">
        <div className="account-main">
          <Story />
        </div>
      </div>
    ),
  ],
}

export const SinResponder = {}
