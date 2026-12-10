import { describe, expect, it } from 'vitest'
import {
  athleteNameParts,
  buildAthleteIdentity,
  buildHeroStates,
  buildSignatureStates,
  fitLine,
  signatureBand,
  signaturePlan,
  signatureStateAt,
  signatureStyle,
} from '../src/services/storyDesigns/athleteIdentity.js'

describe('Firma del atleta: nombre y apellido', () => {
  it.each([
    ['Leo Paz', 'LEO', 'PAZ'],
    ['Agustín Di Santo', 'AGUSTÍN', 'DI SANTO'],
    ['María José Rodríguez', 'MARÍA JOSÉ', 'RODRÍGUEZ'],
    ['Juan Ignacio Fernández González', 'JUAN IGNACIO', 'FERNÁNDEZ GONZÁLEZ'],
    ['Agustina Pérez García', 'AGUSTINA', 'PÉREZ GARCÍA'],
    ['María de los Ángeles Pérez del Río', 'MARÍA DE LOS ÁNGELES', 'PÉREZ DEL RÍO'],
    ['Lucía de la Fuente', 'LUCÍA', 'DE LA FUENTE'],
    ['Joaquín Núñez-Ñandú', 'JOAQUÍN', 'NÚÑEZ-ÑANDÚ'],
    // Sin tildes en el perfil: igual reconoce los nombres de pila.
    ['juan ignacio fernandez gonzalez', 'JUAN IGNACIO', 'FERNANDEZ GONZALEZ'],
    // Dos palabras: siempre nombre + apellido, aunque el apellido sea un nombre de pila.
    ['Pablo Martín', 'PABLO', 'MARTÍN'],
  ])('%s → %s / %s', (name, first, last) => {
    expect(athleteNameParts(name)).toEqual({ full: `${first} ${last}`, first, last })
  })

  it('una sola palabra es el apellido; espacios de más no cuentan', () => {
    expect(athleteNameParts('  Ana  ')).toEqual({ full: 'ANA', first: '', last: 'ANA' })
    expect(athleteNameParts('Leo    Paz')).toEqual({ full: 'LEO PAZ', first: 'LEO', last: 'PAZ' })
  })

  it('sin nombre no hay firma', () => {
    expect(athleteNameParts('')).toBeNull()
    expect(athleteNameParts('   ')).toBeNull()
    expect(athleteNameParts(null)).toBeNull()
  })

  it('normaliza las tildes compuestas (NFD) a una sola letra', () => {
    const decomposed = 'Agustín Di Santo'
    expect(Array.from(athleteNameParts(decomposed).first)).toHaveLength(7)
  })
})

describe('Firma del atleta: ajuste del renglón', () => {
  // Un renglón de 16 letras que a 100 px mide 600 px (sin interletrado).
  const line = { chars: Array.from('AGUSTIN DI SANTO'), width: 600 }
  const base = { size: 58, track: 0.34, minTrack: 0.16, min: 34 }

  it('si entra, queda como está', () => {
    expect(fitLine(line, { ...base, maxWidth: 1000 })).toEqual({
      size: 58,
      track: 0.34,
      fits: true,
    })
  })

  it('primero cierra el interletrado, sin achicar', () => {
    const fit = fitLine(line, { ...base, maxWidth: 600 })
    expect(fit.size).toBe(58)
    expect(fit.track).toBeLessThan(0.34)
    expect(fit.track).toBeGreaterThanOrEqual(0.16)
    expect(fit.fits).toBe(true)
  })

  it('después achica el cuerpo, nunca por debajo del mínimo', () => {
    const fit = fitLine(line, { ...base, maxWidth: 420 })
    expect(fit.track).toBe(0.16)
    expect(fit.size).toBeLessThan(58)
    expect(fit.size).toBeGreaterThanOrEqual(34)
    expect(fit.fits).toBe(true)
  })

  it('si ni así entra, avisa (el que llama pasa a dos renglones) y no baja de 28 px', () => {
    const fit = fitLine(line, { ...base, maxWidth: 120 })
    expect(fit.fits).toBe(false)
    expect(fit.size).toBeGreaterThanOrEqual(28)
  })
})

// Los actos del motor para cada duración (start, golpe, fin, tempo), como los
// arma cinematicTimeline: sin atleta ni cuenta en 5 s.
const ACTS = {
  5: {
    intro: { start: 0, impact: 0.85, end: 1.6, tempo: 0.57 },
    finale: { start: 1.6, impact: 2.75, end: 4.967, tempo: 0.61 },
  },
  7: {
    intro: { start: 0, impact: 0.7, end: 1.3, tempo: 0.46 },
    athlete: { start: 1.3, impact: 1.9, end: 3, tempo: 0.45 },
    count: { start: 3, impact: 3.5, end: 4.4, tempo: 0.5 },
    finale: { start: 4.4, impact: 5.4, end: 6.967, tempo: 0.46 },
  },
  15: {
    intro: { start: 0, impact: 1.5, end: 2.8, tempo: 1 },
    athlete: { start: 2.8, impact: 4.05, end: 6.6, tempo: 1 },
    count: { start: 6.6, impact: 7.35, end: 9.4, tempo: 1 },
    finale: { start: 9.4, impact: 11.15, end: 14.967, tempo: 1 },
  },
  20: {
    intro: { start: 0, impact: 2.1, end: 3.8, tempo: 1.15 },
    athlete: { start: 3.8, impact: 5.3, end: 8.6, tempo: 1.15 },
    count: { start: 8.6, impact: 9.6, end: 12.5, tempo: 1.15 },
    finale: { start: 12.5, impact: 14.8, end: 19.967, tempo: 1.15 },
  },
}

describe('Firma del atleta: el plan de estados', () => {
  for (const [duration, acts] of Object.entries(ACTS)) {
    for (const style of ['luxury', 'bold', 'editorial']) {
      it(`${duration} s, ${style}: arranca en la apertura, termina asentada en el cierre y nunca se superpone`, () => {
        const plan = signaturePlan(acts, style)
        expect(signatureStateAt(plan, 0)).toBe('opening')
        expect(signatureStateAt(plan, acts.finale.end)).toBe('finale')
        for (let index = 1; index < plan.length; index += 1) {
          const previous = plan[index - 1]
          expect(plan[index].from).toBe(previous.to)
          expect(plan[index].at).toBeGreaterThanOrEqual(previous.at + previous.duration - 1e-9)
        }
        // Todo queda quieto bastante antes del último cuadro (que es la imagen fija).
        const last = plan[plan.length - 1]
        expect(last.at + last.duration).toBeLessThanOrEqual(acts.finale.end - 0.6)
      })
    }
  }

  it('con atleta: el apellido pega en el golpe del Acto II y vuelve a la firma para la cuenta', () => {
    const acts = ACTS[15]
    const plan = signaturePlan(acts)
    const impact = plan.find((move) => move.kind === 'impact')
    expect(impact.to).toBe('hero')
    expect(impact.at).toBeLessThanOrEqual(acts.athlete.impact)
    expect(impact.at + impact.duration).toBeGreaterThan(acts.athlete.impact)
    expect(signatureStateAt(plan, acts.athlete.impact + 1)).toBe('hero')
    expect(signatureStateAt(plan, acts.count.impact)).toBe('countdown')
  })

  it('sin Acto II (5 s) no pasa por el héroe', () => {
    const plan = signaturePlan(ACTS[5])
    expect(plan.map((move) => move.to)).toEqual(['finale'])
  })

  it('un estilo desconocido usa el de lujo', () => {
    expect(signatureStyle('neon')).toBe('luxury')
    expect(signatureStyle('editorial')).toBe('editorial')
  })
})

describe('Firma del atleta: la capa', () => {
  const scene = (athlete, show = {}) => ({
    texts: { athlete },
    options: { show: { athlete: true, ...show } },
    timeline: { acts: ACTS[15] },
  })

  it('sin nombre o con el atleta oculto no hay capa', () => {
    expect(buildAthleteIdentity(scene(''), null)).toBeNull()
    expect(buildAthleteIdentity(scene('AGUSTÍN DI SANTO', { athlete: false }), null)).toBeNull()
  })

  it('la franja reservada por defecto es la de arriba, debajo de la zona segura', () => {
    expect(signatureBand({})).toEqual({ top: 250, bottom: 420 })
    expect(signatureBand({ identity: { band: { top: 250, bottom: 407 } } })).toEqual({
      top: 250,
      bottom: 407,
    })
  })
})

describe('Firma del atleta: el apellido monumental del Acto II', () => {
  // Una medida sin canvas: cada letra mide 56 px a 100 px de cuerpo.
  const measure = { font: '', measureText: (text) => ({ width: Array.from(text).length * 56 }) }
  const layout = (name, { photo = false } = {}) => {
    const parts = athleteNameParts(name)
    const sig = buildSignatureStates(measure, parts, 'luxury', 'Barlow')
    const hero = buildHeroStates(measure, parts, 'luxury', 'Barlow', { sports: false, sig, photo })
    return { parts, sig, hero }
  }

  it.each(['Ana Paz', 'Agustín Di Santo', 'Juan Ignacio Fernández González'])(
    'sin foto, %s queda en el centro óptico del cuadro',
    (name) => {
      const { info } = layout(name).hero
      const center = (info.firstBase - info.firstSize * 0.72 + info.surnameBase) / 2
      expect(Math.abs(center - 0.47 * 1920)).toBeLessThan(60)
    },
  )

  it('con foto queda abajo: la parte de arriba es de la cara', () => {
    expect(layout('Agustín Di Santo', { photo: true }).hero.info.surnameBase).toBe(1480)
  })

  it('si la firma corta dentro del apellido, el monumental corta en el mismo lugar', () => {
    const { parts, sig, hero } = layout('Juan Ignacio Fernández González de la Torre Echeverría')
    // La condición del caso: la firma va en dos renglones y el corte cae en el apellido.
    expect(sig.cut).toBeGreaterThan(sig.firstUnits)
    const firstLetters = Array.from(parts.first.replace(/ /g, '')).length
    const rows = sig.slots('countdown').map((slot) => slot.y)
    const top = Math.min(...rows)
    const hero2 = hero.hero
    const above = []
    const below = []
    rows.forEach((y, index) => {
      if (index < firstLetters) return
      ;(y === top ? above : below).push(hero2[index].y)
    })
    expect(above.length).toBeGreaterThan(0)
    expect(Math.max(...above)).toBeLessThan(Math.min(...below))
  })
})
