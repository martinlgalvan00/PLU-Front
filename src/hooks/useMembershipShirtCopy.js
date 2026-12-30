import { useI18n } from '../i18n/I18nProvider.jsx'
import copy from '../i18n/locales/membershipShirt.js'
import { translate } from '../i18n/translate.js'

const translators = Object.fromEntries(
  Object.entries(copy).map(([locale, messages]) => [
    locale,
    (key, vars) => translate(messages, key, vars),
  ]),
)

export function useMembershipShirtCopy() {
  const { locale } = useI18n()
  return { locale, t: translators[locale] ?? translators.es }
}
