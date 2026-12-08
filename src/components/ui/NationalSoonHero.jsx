import { useCallback, useMemo, useRef } from 'react'
import { ArrowDown } from 'lucide-react'
import { m, useScroll, useTransform } from 'motion/react'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { MOTION_DURATION, MOTION_EASE, MOTION_STAGGER_BY_TIER } from '../../motion/tokens.ts'
import { heroSequenceItem } from '../../motion/variants.ts'
import AnthemPlayer from './AnthemPlayer.jsx'
import NationalFlag from './NationalFlag.jsx'

// El titular sube desde una máscara: cada línea aparece "cortada" por su borde inferior.
const maskedLine = {
  hidden: { y: '108%' },
  visible: {
    y: '0%',
    transition: { duration: MOTION_DURATION.cinematic, ease: MOTION_EASE.cinematic },
  },
}

const growRule = {
  hidden: { scaleX: 0 },
  visible: {
    scaleX: 1,
    transition: { duration: MOTION_DURATION.cinematic, ease: MOTION_EASE.cinematic },
  },
}

/** "Campeonato Nacional" → ["Campeonato", "Nacional"]: la última palabra es la monumental. */
function splitTitle(title) {
  const cut = title.lastIndexOf(' ')
  return cut < 0 ? ['', title] : [title.slice(0, cut), title.slice(cut + 1)]
}

/** Discos de powerlifting en trazo fino: aros, cuello y buje. Decorativo. */
function Plates() {
  return (
    <svg className="national-soon__plates-art" viewBox="0 0 200 200" focusable="false">
      <circle cx="100" cy="100" r="98" />
      <circle cx="100" cy="100" r="91" />
      <circle cx="100" cy="100" r="64" />
      <circle cx="100" cy="100" r="57" />
      <circle cx="100" cy="100" r="30" />
      <circle cx="100" cy="100" r="11" />
    </svg>
  )
}

/**
 * Portada "Próximamente" del Campeonato Nacional.
 *
 * Capas, de fondo a frente: obsidiana, luz celeste, discos, la bandera (tela en
 * vivo o cuadro quieto), un velo que protege la lectura del texto, el año en
 * gran escala (por encima del velo, para que no se apague) y grano. El himno
 * vive en la misma composición: mientras suena, su nivel real enciende la luz
 * ambiental y sus graves hacen flamear la bandera y brillar el Sol de Mayo.
 * En pausa todo vuelve a reposo; con "reducir movimiento" nada reacciona.
 */
export default function NationalSoonHero({
  eyebrow,
  title,
  status,
  lead,
  year,
  anthemSrc,
  anthemPeaks,
  anthemCopy,
  moreLabel,
  onMore,
}) {
  const { reducedMotion, tier } = useMotionConfig()
  const heroRef = useRef(null)
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ['start start', 'end start'] })
  const yearY = useTransform(scrollYProgress, [0, 1], ['0%', '9%'])
  const platesY = useTransform(scrollYProgress, [0, 1], ['0%', '5%'])
  const flagY = useTransform(scrollYProgress, [0, 1], ['0%', '3%'])

  const heroStagger = useMemo(() => {
    const { step, delayChildren } = MOTION_STAGGER_BY_TIER[tier]
    return { hidden: {}, visible: { transition: { staggerChildren: step, delayChildren } } }
  }, [tier])

  // Nivel real del audio → variables CSS y la escena de la bandera. Sin estado
  // de React: no re-renderiza por frame.
  const audioRef = useRef({ level: 0, bass: 0 })
  const onLevel = useCallback((level, bass = 0) => {
    audioRef.current.level = level
    audioRef.current.bass = bass
    heroRef.current?.style.setProperty('--anthem-level', level.toFixed(3))
    heroRef.current?.style.setProperty('--anthem-bass', bass.toFixed(3))
  }, [])

  const Layer = reducedMotion ? 'div' : m.div
  const Copy = reducedMotion ? 'div' : m.div
  const Title = reducedMotion ? 'h1' : m.h1
  const Line = reducedMotion ? 'span' : m.span
  const Item = reducedMotion ? 'p' : m.p
  const Rule = reducedMotion ? 'span' : m.span
  const Actions = reducedMotion ? 'div' : m.div
  const motionOf = (variants) => (reducedMotion ? {} : { variants })
  const layerStyle = (y) => (reducedMotion ? undefined : { y })
  const copyProps = reducedMotion
    ? {}
    : { initial: 'hidden', animate: 'visible', variants: heroStagger }

  const [lead1, word] = splitTitle(title)
  const statusText = status.replace(/\.$/, '')

  return (
    <header
      ref={heroRef}
      className="national-hero national-soon surface-dark-island bg-surface bg-surface--grain"
    >
      <div className="national-soon__stage" aria-hidden>
        <span className="national-soon__light" />
        <span className="national-soon__pulse" />
        <Layer className="national-soon__plates" style={layerStyle(platesY)}>
          <Plates />
        </Layer>
        <Layer className="national-soon__flag" style={layerStyle(flagY)}>
          <NationalFlag audioRef={audioRef} />
        </Layer>
        <span className="national-soon__scrim" />
        <Layer className="national-soon__year" style={layerStyle(yearY)}>
          {year}
        </Layer>
      </div>

      <div className="national-hero__inner">
        <Copy className="national-hero__copy national-soon__copy" {...copyProps}>
          <Item className="national-hero__eyebrow" {...motionOf(heroSequenceItem)}>
            {eyebrow}
          </Item>
          <Rule
            className="national-rule national-hero__rule national-soon__rule"
            aria-hidden
            {...motionOf(growRule)}
          />
          <Title
            className="national-soon__title"
            style={{ '--word-length': word.length }}
            {...(reducedMotion ? {} : { variants: heroStagger })}
          >
            {lead1 ? (
              <span className="national-soon__mask">
                <Line className="national-soon__eyebrow-word" {...motionOf(maskedLine)}>
                  {lead1}
                </Line>
              </span>
            ) : null}{' '}
            <span className="national-soon__mask">
              <Line className="national-soon__word" {...motionOf(maskedLine)}>
                {word}
                <span className="national-soon__stop">.</span>
              </Line>
            </span>
          </Title>
          <Item className="national-soon__status" {...motionOf(heroSequenceItem)}>
            <span className="national-soon__status-rule" aria-hidden />
            {statusText}
          </Item>
          <Item className="national-hero__lead national-soon__lead" {...motionOf(heroSequenceItem)}>
            {lead}
          </Item>
          <Actions className="national-soon__anthem" {...motionOf(heroSequenceItem)}>
            <AnthemPlayer src={anthemSrc} peaks={anthemPeaks} onLevel={onLevel} {...anthemCopy} />
          </Actions>
          {moreLabel && onMore ? (
            <Item className="national-soon__more" {...motionOf(heroSequenceItem)}>
              <button type="button" className="national-hero__link motion-icon-shift" onClick={onMore}>
                {moreLabel}
                <ArrowDown size={14} aria-hidden className="motion-icon-shift__target" />
              </button>
            </Item>
          ) : null}
        </Copy>
      </div>
    </header>
  )
}
