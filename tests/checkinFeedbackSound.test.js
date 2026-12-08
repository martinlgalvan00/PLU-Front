import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * La puerta no habla: suena. Estos tests fijan dos cosas que no se ven en la
 * pantalla: que el audio se despierta solo después de una interrupción de iOS
 * y que lo que deja pasar sube mientras lo que frena baja.
 */

let contexts

class FakeAudioContext {
  constructor() {
    this.state = 'suspended'
    this.currentTime = 0
    this.destination = {}
    this.tones = []
    this.resume = vi.fn(() => {
      this.state = 'running'
      return Promise.resolve()
    })
    contexts.push(this)
  }

  createOscillator() {
    const tone = { start: 0, frequencies: [] }
    this.tones.push(tone)
    return {
      type: 'sine',
      frequency: {
        setValueAtTime: (value, at) => {
          tone.start = at
          tone.frequencies.push(value)
        },
        exponentialRampToValueAtTime: (value) => tone.frequencies.push(value),
      },
      connect() {},
      start() {},
      stop() {},
    }
  }

  createGain() {
    return {
      gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
    }
  }

  createBuffer() {
    return {}
  }

  createBufferSource() {
    return { connect() {}, start() {} }
  }
}

async function loadFeedback() {
  vi.resetModules()
  return import('../src/lib/checkinFeedback.js')
}

// Altura de cada nota en el orden en que suena.
const melody = (ctx) =>
  [...ctx.tones].sort((a, b) => a.start - b.start).flatMap((tone) => tone.frequencies)

beforeEach(() => {
  contexts = []
  vi.stubGlobal('AudioContext', FakeAudioContext)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sonido de la puerta', () => {
  it('reanuda el audio también cuando iOS lo dejó interrumpido', async () => {
    const { playCheckinFeedback } = await loadFeedback()
    playCheckinFeedback('ready', { vibrateEnabled: false })
    const [ctx] = contexts
    ctx.state = 'interrupted'
    ctx.resume.mockClear()

    playCheckinFeedback('ready', { vibrateEnabled: false })

    expect(ctx.resume).toHaveBeenCalledTimes(1)
  })

  it('el desbloqueo queda instalado: un toque o volver a la pantalla lo despiertan otra vez', async () => {
    const { installCheckinAudioUnlock } = await loadFeedback()
    installCheckinAudioUnlock()
    window.dispatchEvent(new Event('pointerdown'))
    const [ctx] = contexts
    expect(ctx.state).toBe('running')

    ctx.state = 'interrupted'
    window.dispatchEvent(new Event('pointerdown'))
    expect(ctx.state).toBe('running')

    ctx.state = 'interrupted'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(ctx.state).toBe('running')
    expect(ctx.resume).toHaveBeenCalledTimes(3)
  })

  it('si ya suena, un toque no hace nada', async () => {
    const { installCheckinAudioUnlock } = await loadFeedback()
    installCheckinAudioUnlock()
    window.dispatchEvent(new Event('pointerdown'))
    const [ctx] = contexts
    ctx.resume.mockClear()

    window.dispatchEvent(new Event('pointerdown'))

    expect(ctx.resume).not.toHaveBeenCalled()
  })

  it.each([
    ['ready', 'up'],
    ['checkin_ok', 'up'],
    ['queued_offline', 'up'],
    ['not_ready', 'down'],
    ['not_found', 'down'],
    ['already_used', 'down'],
    ['expired', 'down'],
  ])('%s: lo que deja pasar sube, lo que frena baja (%s)', async (outcome, direction) => {
    const { playCheckinFeedback } = await loadFeedback()
    playCheckinFeedback(outcome, { vibrateEnabled: false })
    const notes = melody(contexts[0])

    expect(notes.length).toBeGreaterThan(1)
    if (direction === 'up') expect(notes.at(-1)).toBeGreaterThan(notes[0])
    else expect(notes.at(-1)).toBeLessThan(notes[0])
  })

  it('la ficha del puesto (identified) no suena como "puede entrar"', async () => {
    const { playCheckinFeedback } = await loadFeedback()
    playCheckinFeedback('identified', { vibrateEnabled: false })
    const identified = melody(contexts[0])
    // Una sola nota: ni sube como el éxito ni baja como un rechazo, y no
    // arranca en la nota del "puede entrar" (la, 880 Hz).
    expect(identified).toHaveLength(1)
    expect(identified[0]).not.toBe(880)
  })

  it('con el sonido apagado no toca el audio', async () => {
    const { playCheckinFeedback } = await loadFeedback()
    playCheckinFeedback('ready', { soundEnabled: false, vibrateEnabled: false })
    expect(contexts).toHaveLength(0)
  })
})
