import '../../styles/components/credential-door-pass.css'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { competitorFacts } from '../../lib/doorPass.js'

/**
 * Lo que dice la inscripción de quien compite: división, categoría, peso,
 * modalidad y día/tanda. Una sola pieza para el modo puerta, la vista previa
 * de la credencial y la lista de accesos: las tres tienen que decir lo mismo.
 */
export default function CompetitorFacts({ registration, className = '', omit = [] }) {
  const { locale, t } = useI18n()
  const facts = competitorFacts(registration, {
    locale,
    labels: { weighIn: t('account.qr.door.weighIn'), starts: t('account.qr.door.starts') },
  })
  if (!facts) return null

  const modalities = facts.modalities.map((key) => t(`account.qr.door.modality.${key}`))
  const rows = [
    {
      key: 'division',
      label: t('account.qr.door.facts.division'),
      value: [facts.division, facts.secondaryDivision].filter(Boolean).join(' · '),
    },
    {
      key: 'category',
      label: t('account.qr.door.facts.category'),
      value: facts.categories.join(' · '),
    },
    {
      key: 'weight',
      label: t('account.qr.door.facts.weight'),
      value: facts.weightClass?.label ?? '',
      note: facts.weightClass
        ? [
            facts.weightClass.official
              ? t('account.qr.door.weightOfficial')
              : t('account.qr.door.weightDeclared'),
            facts.weighedInKg != null
              ? t('account.qr.door.weighedIn', { kg: String(facts.weighedInKg).replace('.', ',') })
              : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : '',
    },
    {
      key: 'modality',
      label: t('account.qr.door.facts.modality'),
      value: modalities.join(' · '),
    },
    {
      key: 'schedule',
      label: t('account.qr.door.facts.schedule'),
      value: facts.schedule || t('account.qr.door.scheduleTbd'),
      note: facts.sessionDetail,
      wide: true,
    },
  ].filter((row) => row.value && !omit.includes(row.key))

  return (
    <dl className={['competitor-facts', className].filter(Boolean).join(' ')}>
      {rows.map((row) => (
        <div key={row.key} className={row.wide ? 'competitor-facts__wide' : undefined}>
          <dt>{row.label}</dt>
          <dd>
            {row.value}
            {row.note ? <small>{row.note}</small> : null}
          </dd>
        </div>
      ))}
    </dl>
  )
}
