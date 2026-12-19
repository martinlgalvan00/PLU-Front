import { useCallback, useRef, useState } from 'react'
import NationalPrimeStage from './NationalPrimeStage.jsx'
import { usePrimeStageEnabled } from './usePrimeStageEnabled.js'
import Reveal from './Reveal.jsx'

function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '')
}

/**
 * Tramo de la línea de selección: une un nivel con su filtro (`out` = del
 * filtro al nivel siguiente). El trazo y el nodo de la punta se mueven solo
 * con CSS atado al scroll (ver national.css); es decoración, no contenido.
 */
function PrimeLink({ out = false }) {
  return (
    <span className={`national-prime__link${out ? ' national-prime__link--out' : ''}`} aria-hidden="true">
      <span className="national-prime__link-fill" />
    </span>
  )
}

/**
 * Prime Time del Campeonato Nacional: qué es, cómo se llega (escalera de
 * selección con los dos filtros), qué cambia y qué no, y por qué existe.
 *
 * Todo es información oficial confirmada; lo que depende de la edición (el
 * cupo) sale de `edition` y, sin dato, se muestra como pendiente. Se usa en la
 * página completa y debajo de la portada "Próximamente": en ese caso `sources`
 * cita la publicación oficial, porque la tabla de datos no está a la vista.
 */
export default function NationalPrimeTime({ copy, edition, sources = [] }) {
  const prime = copy.primeTime
  const pending = copy.meta.pending
  const stageEnabled = usePrimeStageEnabled()
  const selectionRef = useRef(null)
  const [stageLive, setStageLive] = useState(false)
  const onStageLive = useCallback((live) => setStageLive(live), [])

  return (
    <section
      className="national-prime surface-dark-island bg-surface bg-surface--steel"
      id="prime-time"
      aria-labelledby="national-prime-title"
    >
      <div className="national-prime__inner">
        <Reveal className="national-prime__head" variant="up">
          <div className="national-prime__head-title">
            <p className="national-eyebrow">{fill(copy.meta.edition, { year: edition?.year ?? '' })}</p>
            <h2 id="national-prime-title" className="national-prime__title">
              {prime.title}
            </h2>
            <p className="national-prime__lead">{prime.lead}</p>
          </div>
          <p className="national-prime__what">{prime.what}</p>
        </Reveal>

        {/* Escalera de selección: cada nivel se angosta y entre nivel y
            nivel va el filtro que lo separa. Sin números inventados. */}
        {/* Con la escena 3D en vivo, la escalera se lee a la izquierda y al
            costado la selección se cuenta con el scroll. Sin ella (teléfono,
            "reducir movimiento", sin WebGL), la escalera queda como siempre. */}
        <div
          ref={selectionRef}
          className="national-prime__selection"
          data-stage={stageLive ? 'live' : undefined}
        >
          {stageEnabled ? <NationalPrimeStage trackRef={selectionRef} onLive={onStageLive} /> : null}
          <Reveal variant="up">
            <h3 className="national-prime__gates-title">{prime.gatesTitle}</h3>
          </Reveal>
          <ol className="national-prime__ladder" aria-label={prime.gatesLabel}>
            {prime.tiers.map((tier, index) => {
              const gate = prime.gates[index]
              const top = index === prime.tiers.length - 1
              return (
                <Reveal
                  as="li"
                  key={tier.id}
                  className={`national-prime__tier national-prime__tier--${index + 1}`}
                  variant="up"
                >
                  <div className="national-prime__bar">
                    <span className="national-prime__tier-label">{tier.label}</span>
                    <span className="national-prime__tier-sub">{tier.sub}</span>
                    {top ? (
                      <span className="national-prime__tier-meta">
                        {prime.slots}:{' '}
                        <strong>
                          {edition?.primeTime?.slots != null ? String(edition.primeTime.slots) : pending}
                        </strong>
                      </span>
                    ) : null}
                  </div>
                  {gate ? (
                    <div className="national-prime__gate">
                      <PrimeLink />
                      <h4 className="national-prime__gate-title">
                        <span>{gate.step}</span> {gate.title}
                      </h4>
                      <p className="national-prime__gate-rule">{gate.rule}</p>
                      <p className="national-prime__gate-text">{gate.text}</p>
                      <PrimeLink out />
                    </div>
                  ) : null}
                </Reveal>
              )
            })}
          </ol>
        </div>

        <Reveal className="national-prime__note" variant="up">
          <div className="national-prime__note-head">
            <p className="national-eyebrow">{prime.note.eyebrow}</p>
            <h3 className="national-prime__note-title">{prime.note.title}</h3>
          </div>
          {[prime.note.keeps, prime.note.changes].map((group, index) => (
            <div
              key={group.label}
              className={`national-prime__note-col${index === 1 ? ' national-prime__note-col--changes' : ''}`}
            >
              <h4 className="national-prime__note-label">{group.label}</h4>
              <ul>
                {group.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </Reveal>

        {/* Por qué: el verbo abre la fila y la frase lo completa. Sin grilla
            de features ni íconos que repitan lo dicho. */}
        <div className="national-prime__why">
          <Reveal className="national-prime__why-head" variant="up">
            <h3 id="national-prime-why" className="national-prime__note-title">
              {prime.why.title}
            </h3>
          </Reveal>
          <ul className="national-prime__reasons" aria-labelledby="national-prime-why">
            {prime.why.reasons.map((reason) => (
              <Reveal as="li" key={reason.verb} className="national-prime__reason" variant="up">
                <strong>{reason.verb}</strong>
                <span>{reason.text}</span>
              </Reveal>
            ))}
          </ul>
        </div>

        {sources.length ? (
          <p className="national-prime__source">
            <span>{copy.meta.updatedLabel}:</span>{' '}
            {sources.map((source, index) => (
              <span key={source.id}>
                {index > 0 ? ' · ' : null}
                <a href={source.url} target="_blank" rel="noreferrer">
                  {source.label}
                </a>
              </span>
            ))}
          </p>
        ) : null}
      </div>
    </section>
  )
}
