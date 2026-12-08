import { useI18n } from '../../i18n/I18nProvider.jsx'
import { translate } from '../../i18n/translate.js'
import es from '../../i18n/locales/gateGuide.es.js'

/**
 * Textos de las guías de ingreso (`gateGuide`, `ticketGuide`, `athleteGuide`).
 * Viajan con las guías, que se cargan en diferido, y no en `es.js`: ese
 * archivo va en el bundle inicial y lo baja cualquier visitante, aunque solo
 * ve las guías quien tiene una entrada o una credencial. El inglés va en
 * `en.js`, que ya se baja aparte y solo para quien elige inglés; mientras
 * llega, la guía se lee en español.
 */
export function useGateGuideCopy() {
  const { locale, messages: loaded } = useI18n()
  const messages = locale === 'en' && loaded.gateGuide ? loaded : es
  return { messages, t: (key, vars) => translate(messages, key, vars) }
}
