import { Fragment } from 'react'

/**
 * Titular de portada partido en palabras para la entrada escalonada de
 * `hero-motion.css`. El texto no cambia: los espacios quedan como texto entre
 * los spans, así que el nombre accesible del heading y `innerText` siguen
 * siendo la frase entera. Si el título no es un string, se devuelve tal cual.
 */
export default function HeroTitleWords({ children }) {
  if (typeof children !== 'string') return children
  const words = children.trim().split(/\s+/)
  return words.map((word, index) => (
    <Fragment key={`${index}-${word}`}>
      {index > 0 ? ' ' : null}
      <span className="hero-word" style={{ '--word': index }}>
        {word}
      </span>
    </Fragment>
  ))
}
