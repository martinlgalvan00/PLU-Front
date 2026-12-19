const FEEDBACK_BY_OUTCOME = {
  ready: 'success',
  // Puesto de Seguridad: la ficha "Cotejá y confirmá" está en pantalla y
  // todavía NO entró nadie. No puede sonar como "puede entrar": con la fila
  // apurada, el pitido de éxito hacía pasar a la persona antes del Confirmar.
  identified: 'notice',
  // Ya ingresó es un rechazo: no puede sonar igual que "sin señal" o
  // "todavía no vale", que son esperas.
  already_used: 'error',
  not_ready: 'warning',
  no_registration: 'warning',
  not_found: 'error',
  invalid: 'error',
  checkin_ok: 'checkin_ok',
  // Control de ingreso (segunda puerta): ya entró hoy por otra puerta y pasa.
  entry_verified: 'checkin_ok',
  // Validado contra la lista descargada, sin conexión -- distinto de
  // checkin_ok (confirmado por el servidor) para que el operador note
  // auditivamente que todavía falta sincronizar este ingreso.
  queued_offline: 'offline',
  wrong_zone: 'warning',
  // Ingreso de antes reconocido en el reintento: hay que cotejar a la persona.
  replayed_admission: 'warning',
  // Ya entró hoy por la puerta: hay que cotejar y tocar «Dejar reingresar».
  reentry: 'warning',
  // Reingreso registrado: pasa (sin sumar otro ingreso).
  reentered: 'checkin_ok',
  other_event: 'error',
  // Antes caían al 'warning' por defecto -- el mismo pitido que "ya usada" o
  // "sin pago". Un QR vencido tiene que sonar distinto de un simple "todavía
  // no": es un rechazo definitivo, no un "esperá".
  expired: 'error',
  not_yet_valid: 'warning',
  service_unavailable: 'warning',
  session_expired: 'error',
  // Búsqueda manual con una cuenta sin permiso para el evento: no se arregla
  // esperando, como session_expired.
  no_event_access: 'error',
  door_malformed: 'warning',
  rate_limited: 'warning',
  needs_online: 'warning',
  multiple_matches: 'warning',
  // Puesto: el DNI es de credenciales de personas distintas; va a la mesa.
  dni_ambiguous: 'warning',
  // El ingreso no quedó guardado en ningún lado: es un error, no una espera.
  storage_failed: 'error',
  // «Aprobar QRs»: no es un escaneo, una foto de transferencia espera hace rato.
  door_queue_reminder: 'reminder',
  // «Aprobar QRs»: llegó una foto nueva. El mismo timbre de la fila, una vez.
  door_queue_new_proof: 'reminder',
}

const VIBRATION_PATTERNS = {
  success: [35, 25, 35],
  notice: [30],
  checkin_ok: [70, 35, 70, 35, 100],
  warning: [90],
  error: [180, 80, 180],
  offline: [40, 60, 40],
  reminder: [60, 90, 60, 90, 60],
}

/*
 * El sonido reemplaza a la voz: se tiene que entender en una puerta ruidosa y
 * en menos de medio segundo. Lo positivo sube, lo negativo baja.
 * El parlante de un teléfono casi no reproduce debajo de ~300 Hz: lo positivo
 * vive entre 500 Hz y 1,4 kHz, y el "no entra", que es grave a propósito, usa
 * onda cuadrada, cuyos armónicos se oyen aunque el parlante sea chico.
 */
const SOUND_SEQUENCES = {
  // Puede entrar: dos notas limpias que suben (la–mi).
  success: [
    { frequency: 880, duration: 110, type: 'sine', volume: 0.32 },
    { frequency: 1318.5, duration: 190, type: 'sine', volume: 0.3, delay: 105 },
  ],
  // Ingreso registrado: el mismo gesto, completo en tres notas.
  checkin_ok: [
    { frequency: 880, duration: 90, type: 'triangle', volume: 0.34 },
    { frequency: 1108.7, duration: 90, type: 'triangle', volume: 0.34, delay: 90 },
    { frequency: 1318.5, duration: 230, type: 'triangle', volume: 0.32, delay: 180 },
  ],
  // Revisá la pantalla: dos notas que bajan ("uh-oh"), sin zumbido.
  warning: [
    { frequency: 659.3, duration: 150, type: 'triangle', volume: 0.34 },
    { frequency: 493.9, duration: 220, type: 'triangle', volume: 0.32, delay: 170 },
  ],
  // No entra: zumbido grave que cae, dos veces. No se confunde con nada.
  error: [
    { frequency: 370, to: 311, duration: 170, type: 'square', volume: 0.2 },
    { frequency: 330, to: 262, duration: 280, type: 'square', volume: 0.2, delay: 210 },
  ],
  // Ficha en pantalla, falta confirmar: una sola nota media, corta y plana. Ni
  // sube (éxito) ni baja (rechazo): "mirá la pantalla".
  notice: [{ frequency: 740, duration: 120, type: 'sine', volume: 0.26 }],
  // «Aprobar QRs»: una foto de transferencia espera hace rato. Timbre de dos
  // golpes en la misma nota aguda, que ni sube ni baja: no es el resultado de
  // ningún escaneo.
  reminder: [
    { frequency: 1568, duration: 140, type: 'sine', volume: 0.24 },
    { frequency: 1568, duration: 220, type: 'sine', volume: 0.22, delay: 260 },
  ],
  // Guardado en el teléfono, falta señal: sube como un ingreso, pero más corto.
  offline: [
    { frequency: 880, duration: 90, type: 'triangle', volume: 0.28 },
    { frequency: 1108.7, duration: 160, type: 'triangle', volume: 0.26, delay: 100 },
  ],
}

let audioContext

function getAudioContext() {
  if (typeof window === 'undefined') return null
  const AudioCtx = window.AudioContext ?? window.webkitAudioContext
  if (!AudioCtx) return null
  if (!audioContext) {
    audioContext = new AudioCtx()
  }
  return audioContext
}

function playTone({ frequency, to, duration, type = 'sine', volume = 0.12, delay = 0 }) {
  const ctx = getAudioContext()
  if (!ctx) return

  const startAt = ctx.currentTime + delay / 1000
  const endAt = startAt + duration / 1000
  const oscillator = ctx.createOscillator()
  const gain = ctx.createGain()

  oscillator.type = type
  oscillator.frequency.setValueAtTime(frequency, startAt)
  if (to) oscillator.frequency.exponentialRampToValueAtTime(to, endAt)
  // Ataque de 6 ms: sin él, cada nota arranca con un "clic".
  gain.gain.setValueAtTime(0.0001, startAt)
  gain.gain.linearRampToValueAtTime(volume, startAt + 0.006)
  gain.gain.exponentialRampToValueAtTime(0.001, endAt)

  oscillator.connect(gain)
  gain.connect(ctx.destination)
  oscillator.start(startAt)
  oscillator.stop(startAt + duration / 1000 + 0.02)
}

// 'suspended' (sin gesto todavía) e 'interrupted' (iOS, después de una
// llamada o de bloquear la pantalla) callan igual: se reanuda en cualquiera.
function wakeAudio(ctx) {
  if (ctx.state !== 'running' && typeof ctx.resume === 'function') {
    ctx.resume().catch(() => {})
  }
}

function playSound(category) {
  const ctx = getAudioContext()
  if (!ctx) return

  wakeAudio(ctx)

  const sequence = SOUND_SEQUENCES[category] ?? SOUND_SEQUENCES.warning
  sequence.forEach((tone) => playTone(tone))
}

let unlockInstalled = false

/**
 * iOS no deja sonar un AudioContext que no se creó o reanudó dentro de un
 * gesto del usuario: el primer "ya ingresó" sonaba mudo. Y después de una
 * llamada o de bloquear la pantalla lo vuelve a frenar, así que los escaneos
 * por cámara (que no son gesto) quedaban mudos el resto del turno. Los
 * oyentes quedan instalados: cada toque o tecla, y cada vuelta a la pantalla,
 * lo despiertan si hace falta. Si ya suena, no hacen nada.
 */
export function installCheckinAudioUnlock() {
  if (unlockInstalled || typeof window === 'undefined') return
  unlockInstalled = true
  function unlock() {
    const ctx = getAudioContext()
    if (!ctx || ctx.state === 'running') return
    try {
      const buffer = ctx.createBuffer?.(1, 1, 22050)
      if (buffer) {
        const source = ctx.createBufferSource()
        source.buffer = buffer
        source.connect(ctx.destination)
        source.start(0)
      }
    } catch {
      // Sin sonido vacío igual se intenta reanudar.
    }
    wakeAudio(ctx)
  }
  ;['pointerdown', 'touchend', 'keydown'].forEach((name) =>
    window.addEventListener(name, unlock, { capture: true, passive: true }),
  )
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') unlock()
  })
}

function playVibration(category) {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
  const pattern = VIBRATION_PATTERNS[category] ?? VIBRATION_PATTERNS.warning
  navigator.vibrate(pattern)
}

/**
 * Emite feedback háptico y sonoro según el resultado del escaneo o check-in.
 * @param {string} outcome — ready | already_used | not_found | checkin_ok | …
 * @param {{ soundEnabled?: boolean, vibrateEnabled?: boolean }} options
 */
export function playCheckinFeedback(outcome, { soundEnabled = true, vibrateEnabled = true } = {}) {
  const category = FEEDBACK_BY_OUTCOME[outcome] ?? 'warning'
  if (soundEnabled) playSound(category)
  if (vibrateEnabled) playVibration(category)
}

export function getFeedbackTone(outcome) {
  const category = FEEDBACK_BY_OUTCOME[outcome] ?? 'warning'
  if (category === 'success' || category === 'checkin_ok') return 'success'
  if (category === 'error') return 'danger'
  return 'warning'
}
