import HomeAthleteJourney from './HomeAthleteJourney.jsx'

export default {
  title: 'UI/HomeAthleteJourney',
  component: HomeAthleteJourney,
  tags: ['autodocs'],
  args: {
    onNavigate: () => {},
  },
}

/** Cuatro etapas con riel; en desktop, la credencial demo queda fija y cambia de contexto por etapa. */
export const Default = {}

/** Sin `onNavigate` las etapas son solo lectura (sin links). */
export const ReadOnly = {
  args: { onNavigate: undefined },
}
