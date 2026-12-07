import { useI18n } from '../../i18n/I18nProvider.jsx'

/** Capturas reales (stories) que graba `scripts/record-station-tutorial.mjs`. */
const CREDENTIALS = Object.freeze([
  { id: 'athlete', src: '/tutorials/seguridad/credencial-atleta.jpg', width: 390, height: 760 },
  { id: 'ticket', src: '/tutorials/seguridad/credencial-entrada.jpg', width: 390, height: 760 },
])

/**
 * Lo que la gente muestra en la fila del puesto, con lo que hay que mirar en
 * cada credencial. Las imágenes son la pantalla real con personas ficticias.
 */
export default function StationCredentialGuide() {
  const { t, messages } = useI18n()
  const items = messages?.securityGate?.station?.guide?.credentials ?? {}

  return (
    <section className="station-credentials" aria-labelledby="station-credentials-title">
      <h2 id="station-credentials-title">{t('securityGate.station.guide.credentialsTitle')}</h2>
      <p className="station-credentials__lead">{t('securityGate.station.guide.credentialsLead')}</p>
      <div className="station-credentials__grid">
        {CREDENTIALS.map(({ id, src, width, height }) => (
          <figure key={id} className="station-credentials__item">
            <img
              src={src}
              alt={items[id]?.alt ?? ''}
              width={width}
              height={height}
              loading="lazy"
              decoding="async"
            />
            <figcaption>
              <strong>{items[id]?.title}</strong>
              <ul>
                {(items[id]?.checks ?? []).map((check) => (
                  <li key={check}>{check}</li>
                ))}
              </ul>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  )
}
