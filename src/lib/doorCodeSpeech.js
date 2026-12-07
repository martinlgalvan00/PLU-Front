import { gateCodeUtterance } from './doorSpokenCode.js'

function synthesis() {
  if (typeof window === 'undefined') return null
  return window.speechSynthesis ?? null
}

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function speak(text, { locale = 'es', force = false } = {}) {
  const synth = synthesis()
  const phrase = String(text ?? '').trim()
  if (!synth || !phrase) return false
  if (!force && prefersReducedMotion()) return false
  synth.cancel()
  const utterance = new SpeechSynthesisUtterance(phrase)
  utterance.lang = String(locale).toLowerCase().startsWith('en') ? 'en-US' : 'es-AR'
  utterance.rate = 0.96
  synth.speak(utterance)
  return true
}

/** Canta el XXX-XXX. Es un gesto explícito. */
export function speakDoorCode(code) {
  return speak(gateCodeUtterance(code), { locale: 'es', force: true })
}

export function speechInputSupported() {
  if (typeof window === 'undefined') return false
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
}

export function listenForDoorUtterance({ onUtterance, onEnd, onError }) {
  if (typeof window === 'undefined') return null
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition
  if (!Ctor) return null
  const recognition = new Ctor()
  recognition.lang = 'es-AR'
  recognition.interimResults = true
  recognition.continuous = false
  recognition.maxAlternatives = 3
  recognition.onresult = (event) => {
    const transcripts = []
    const segments = []
    for (let index = 0; index < event.results.length; index += 1) {
      const row = event.results[index]
      const alternatives = []
      for (let alt = 0; alt < row.length; alt += 1) {
        const text = String(row[alt]?.transcript ?? '').trim()
        if (text) alternatives.push(text)
      }
      if (alternatives[0]) segments.push(alternatives[0])
      transcripts.push(...alternatives)
    }
    if (segments.length > 1) transcripts.unshift(segments.join(' '))
    const last = event.results[event.results.length - 1]
    onUtterance?.(transcripts, Boolean(last?.isFinal))
  }
  recognition.onerror = (event) => onError?.(event?.error ?? 'unknown')
  recognition.onend = () => onEnd?.()
  return {
    start() {
      recognition.start()
    },
    stop() {
      recognition.stop()
    },
  }
}
