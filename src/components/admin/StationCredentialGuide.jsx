import { FileDown } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/** Hoja de QR de práctica (`scripts/generate-practice-qr-sheet.mjs`). */
const PRACTICE_SHEET = '/tutorials/seguridad/hoja-practica-qr.pdf'

/** Capturas reales (stories) que graba `scripts/record-station-tutorial.mjs`. */
const CREDENTIALS = Object.freeze([
  { id: 'athlete', src: '/tutorials/seguridad/credencial-atleta.webp', width: 390, height: 760 },
  { id: 'coach', src: '/tutorials/seguridad/credencial-entrenador.webp', width: 390, height: 760 },
  { id: 'spectator', src: '/tutorials/seguridad/credencial-espectador.webp', width: 390, height: 760 },
])

/**
 * Los tres QR que la gente muestra en la fila del puesto, lado a lado: cómo
 * se ve cada uno, qué puerta abre y qué hay que mirar. Las imágenes son la
 * pantalla real con personas ficticias.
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
              <h3>{items[id]?.title}</h3>
              <dl className="station-credentials__opens">
                <dt>{t('securityGate.station.guide.opensLabel')}</dt>
                <dd>{items[id]?.opens}</dd>
              </dl>
              <ul aria-label={t('securityGate.station.guide.checksLabel')}>
                {(items[id]?.checks ?? []).map((check) => (
                  <li key={check}>{check}</li>
                ))}
              </ul>
            </figcaption>
          </figure>
        ))}
      </div>
      {/* Antes del torneo: los mismos tres tipos impresos, para escanear en el puesto real. */}
      <div className="station-credentials__practice">
        <div>
          <h3>{t('securityGate.station.guide.practice.title')}</h3>
          <p>{t('securityGate.station.guide.practice.body')}</p>
        </div>
        <a className="btn btn--ghost" href={PRACTICE_SHEET} download target="_blank" rel="noreferrer">
          <FileDown size={18} aria-hidden />
          {t('securityGate.station.guide.practice.download')}
        </a>
      </div>
    </section>
  )
}
