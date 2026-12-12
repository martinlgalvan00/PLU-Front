import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createNativeQrDetector } from '../../lib/nativeQrDetector.js'
import {
  CameraOff,
  Expand,
  Flashlight,
  FlashlightOff,
  Mic,
  RefreshCw,
  ScanLine,
  Shrink,
  Smartphone,
  SwitchCamera,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import SegmentedSwitch from '../ui/SegmentedSwitch.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { scanHoldActive, shouldAcceptScan } from '../../lib/checkinScanCooldown.js'
import { classifyCameraError, isCameraErrorRetryable } from '../../lib/cameraError.js'
import { createDoorDictation } from '../../lib/doorDictation.js'
import { formatManualScanInput, prepareCheckinScan } from '../../lib/doorSpokenCode.js'
import { createQrDecoder } from '../../lib/qrDecodeClient.js'
import { qrScanInversion, qrScanRegion } from '../../lib/qrScanRegion.js'
import { hasFinePointer } from '../../motion/useReducedMotion.ts'
import {
  doorCameraConstraints,
  doorZoomRange,
  readDoorZoomPref,
  writeDoorZoomPref,
  CAMERA_AUTO_RETRY_MS,
  CAMERA_STALL_MS,
} from '../../lib/cameraTuning.js'
import { DOOR_CODE_LENGTH, doorCodeProgress } from '../../lib/doorCodeField.js'
import { buildStationDniCode, formatDni, normalizeDni } from '../../../shared/stationDniCode.js'

// Tras tantas lecturas fallidas seguidas del detector nativo se pasa a jsQR
// (a ~12 lecturas por segundo, menos de 2 s).
const NATIVE_DETECTOR_MAX_FAILURES = 20

// Qué mira jsQR en cada cuadro (cuatro recortes que se alternan, ninguno de
// más de 640 px de lado largo): lib/qrScanRegion.js.

// Un QR quieto no necesita 60 decodificaciones por segundo. Se apunta a una
// lectura cada 80 ms (~12 Hz) contada de comienzo a comienzo: si la pasada
// tardó, la siguiente sale enseguida en vez de esperar 110 ms más como antes.
// Entre pasadas el hilo siempre descansa un poco (dibujar el veredicto, el
// sonido). Con jsQR en el worker, una pasada lenta ya no traba la pantalla.
const DECODE_INTERVAL_MS = 80
const DECODE_REST_MS = 16

// 720p alcanza para un QR a distancia de puerta. Sin un tope, el celular
// entrega 4K y el detector procesa un frame que no mejora la lectura.
const CAMERA_WIDTH = 1280
const CAMERA_HEIGHT = 720

// Cámara lista y sin leer nada este tiempo: el visor sugiere qué probar
// (alejar, brillo, zoom) y ofrece escribir el código.
const AIM_HELP_DELAY_MS = 5000

const FEEDBACK_STORAGE_KEY = 'plu-checkin-feedback'
const DOOR_OPEN_ATTEMPTS = 3

function readFeedbackPrefs() {
  if (typeof window === 'undefined') {
    return { soundEnabled: true, vibrateEnabled: true }
  }

  try {
    const stored = window.sessionStorage.getItem(FEEDBACK_STORAGE_KEY)
    if (!stored) return { soundEnabled: true, vibrateEnabled: true }
    return JSON.parse(stored)
  } catch {
    return { soundEnabled: true, vibrateEnabled: true }
  }
}

export default function AdminQrScanner({
  busy = false,
  // Frena la lectura como `busy`, pero sin apagar la cámara ni mostrar
  // "Verificando": el puesto lo usa mientras la ficha espera la confirmación.
  // Con la cámara prendida, el mismo QR sigue retenido y no reabre la ficha.
  paused = false,
  compact = false,
  disabled = false,
  feedbackPrefs,
  holdRepeat = false,
  // El resultado en pantalla pide volver a leer el mismo código (escaneo en
  // duda): el QR que sigue quieto en el recuadro se vuelve a leer.
  rescanReady = false,
  // Cada cambio suelta el código retenido: el mismo QR se puede volver a leer
  // enseguida ("Escanear otra" del puesto).
  rescanKey = 0,
  // Botón abajo al centro de la imagen, mientras hay un veredicto en pantalla:
  // un toque lo limpia y la cámara sigue leyendo.
  rescanLabel = '',
  onRescan = null,
  // Texto del botón del código manual cuando enviar no registra (el puesto
  // con confirmación dice "Verificar", no "Registrar").
  manualSubmitLabel,
  onFeedbackPrefsChange,
  onScan,
  privateStation = false,
  // Puesto de Seguridad: suma la pestaña DNI (tercera vía, con el número
  // completo). Lo que se busca sale por `onScan` como `DNI:<número>`.
  dniLookup = false,
  // Al terminar la espera (verificando, ficha abierta) el campo de código o
  // DNI vuelve a tomar el foco: el lector USB o el teclado escriben la
  // siguiente persona sin tocar la pantalla. Ver el efecto de más abajo.
  refocusAfterHold = false,
}) {
  const { t } = useI18n()
  const videoRef = useRef(null)
  const manualInputRef = useRef(null)
  const dniInputRef = useRef(null)
  const lastScanRef = useRef({ value: '', at: 0 })
  const [mode, setMode] = useState('camera')
  const [manualValue, setManualValue] = useState('')
  const [dniValue, setDniValue] = useState('')
  const [listening, setListening] = useState(false)
  const [speechNote, setSpeechNote] = useState('')
  const [cameraError, setCameraError] = useState(null)
  const [cameraReady, setCameraReady] = useState(false)
  // Cambia para volver a pedir la cámara sin recargar la página.
  const [cameraAttempt, setCameraAttempt] = useState(0)
  // El puesto pasó al código porque la cámara no abrió (no porque el guardia
  // lo eligiera): sólo en ese caso la vuelve a probar sola.
  const [cameraFellBack, setCameraFellBack] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  // Cámaras de video del equipo (después del primer permiso: antes el
  // navegador no da los ids). Con más de una se ofrece cambiarla; la elegida
  // se pide por id en la próxima apertura.
  const [cameras, setCameras] = useState([])
  const [cameraId, setCameraId] = useState('')
  const [activeCameraId, setActiveCameraId] = useState('')
  // Cambia en cada lectura de la cámara: las esquinas destellan una vez para
  // avisar "lo vi" antes de que el servidor responda.
  const [detectTick, setDetectTick] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const trackRef = useRef(null)
  // La cámara aceptó el enfoque continuo: se vuelve a pedir con la linterna.
  const focusContinuousRef = useRef(false)
  // Zoom de la puerta (2× donde la cámara lo ofrece): rango útil del track,
  // si está puesto y el valor pedido, que viaja también con la linterna.
  const [zoomRange, setZoomRange] = useState(null)
  const [zoomOn, setZoomOn] = useState(false)
  const zoomValueRef = useRef(undefined)
  const [aimHelp, setAimHelp] = useState(false)
  const [localFeedbackPrefs, setLocalFeedbackPrefs] = useState(readFeedbackPrefs)

  const activeFeedbackPrefs = feedbackPrefs ?? localFeedbackPrefs

  // `busy` cambia en cada escaneo (setScanBusy true/false). Si emitScan
  // dependiera de él directamente, el efecto de cámara de más abajo se
  // desmontaría y volvería a pedir getUserMedia() en cada escaneo -- stream
  // cortado, permiso re-otorgado, viewport en negro un instante, en cada
  // persona que pasa por la puerta. Leer desde refs mantiene a emitScan con
  // identidad estable sin perder el valor actual de busy/disabled/onScan.
  const halted = busy || paused
  const busyRef = useRef(halted)
  const disabledRef = useRef(disabled)
  const onScanRef = useRef(onScan)
  const feedbackRef = useRef(activeFeedbackPrefs)
  const holdRepeatRef = useRef(holdRepeat)
  const rescanReadyRef = useRef(rescanReady)
  useEffect(() => {
    if (privateStation && busyRef.current && !halted && lastScanRef.current.value) {
      lastScanRef.current.at = Date.now()
    }
    busyRef.current = halted
  }, [halted, privateStation])
  useEffect(() => {
    holdRepeatRef.current = holdRepeat
  }, [holdRepeat])
  useEffect(() => {
    rescanReadyRef.current = rescanReady
  }, [rescanReady])

  useEffect(() => {
    if (!rescanKey) return
    lastScanRef.current = { value: '', at: 0 }
  }, [rescanKey])
  useEffect(() => {
    disabledRef.current = disabled
  }, [disabled])
  useEffect(() => {
    onScanRef.current = onScan
  }, [onScan])
  useEffect(() => {
    feedbackRef.current = activeFeedbackPrefs
  }, [activeFeedbackPrefs])

  const modeOptions = useMemo(
    () => [
      ['camera', t('admin.checkin.scanner.modeCamera'), t('admin.checkin.scanner.modeCameraShort')],
      ['manual', t('admin.checkin.scanner.modeManual'), t('admin.checkin.scanner.modeManualShort')],
      ...(dniLookup
        ? [['dni', t('securityGate.station.dni.mode'), t('securityGate.station.dni.modeShort')]]
        : []),
    ],
    [dniLookup, t],
  )

  function updateFeedbackPrefs(next) {
    if (onFeedbackPrefsChange) {
      onFeedbackPrefsChange(next)
      return
    }

    setLocalFeedbackPrefs(next)
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(next))
    }
  }

  function toggleSound() {
    updateFeedbackPrefs({ ...activeFeedbackPrefs, soundEnabled: !activeFeedbackPrefs.soundEnabled })
  }

  function toggleVibrate() {
    updateFeedbackPrefs({
      ...activeFeedbackPrefs,
      vibrateEnabled: !activeFeedbackPrefs.vibrateEnabled,
    })
  }

  const emitScan = useCallback((raw, source = 'camera') => {
    const value = raw?.trim()
    const now = Date.now()
    const last = lastScanRef.current
    const hold = scanHoldActive({
      holdRepeat: holdRepeatRef.current,
      privateStation,
      rescanReady: rescanReadyRef.current,
      now,
      lastAt: last.at,
    })
    if (
      !shouldAcceptScan({
        value,
        disabled: disabledRef.current,
        busy: busyRef.current,
        source,
        lastValue: last.value,
        lastAt: last.at,
        now,
        hold,
      })
    ) {
      // El QR sigue en el recuadro con su resultado abierto: el cooldown corre
      // desde la última vez que se lo vio, no desde que se leyó.
      if (hold && source === 'camera' && value === last.value) {
        lastScanRef.current = { value, at: now }
      }
      return false
    }

    lastScanRef.current = { value, at: now }
    if (source === 'camera') setDetectTick((tick) => tick + 1)
    // El origen viaja con el código: lo tipeado (o dictado) puede ser una
    // búsqueda por DNI; lo que leyó la cámara, nunca.
    onScanRef.current?.(value, feedbackRef.current, { source })
    return true
  }, [privateStation])

  const dictation = useMemo(
    () =>
      createDoorDictation({
        attempts: DOOR_OPEN_ATTEMPTS,
        onAccepted: (display) => emitScan(display, 'manual'),
        onListening: setListening,
        onNote: setSpeechNote,
        onPreview: setManualValue,
      }),
    [emitScan],
  )

  useEffect(() => () => dictation.dispose(), [dictation])

  useEffect(() => {
    if (cameraError === 'unsupported') {
      setMode('manual')
      return
    }
    // Tres intentos adentro de la cámara ya fallaron: el puesto sigue por el código.
    if (cameraError === 'busy' || cameraError === 'unknown') {
      setMode('manual')
      setSpeechNote('camera')
      setCameraFellBack(true)
    }
  }, [cameraError])

  // Vuelve a probar la cámara sola mientras nadie está tipeando. Si abre, el
  // puesto vuelve a escanear; si no, el error la deja otra vez en el código.
  useEffect(() => {
    if (!cameraFellBack || mode !== 'manual' || disabled || halted || manualValue) return undefined
    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'hidden') return
      if (document.activeElement === manualInputRef.current && manualInputRef.current?.value) return
      setMode('camera')
      setCameraAttempt((attempt) => attempt + 1)
    }, CAMERA_AUTO_RETRY_MS)
    return () => window.clearTimeout(timer)
  }, [cameraFellBack, disabled, halted, manualValue, mode])

  // Lo que elige el guardia manda: si pasa al código, la cámara no vuelve sola.
  function chooseMode(next) {
    setCameraFellBack(false)
    setMode(next)
  }

  useEffect(() => {
    if (mode === 'manual' && !disabled) return undefined
    dictation.stop()
    return undefined
  }, [dictation, disabled, mode])

  useEffect(() => {
    if (mode !== 'manual' || disabled) return undefined
    const node = manualInputRef.current
    if (!node) return undefined
    node.focus({ preventScroll: true })
    return undefined
  }, [disabled, mode])

  // Mientras espera, el campo queda deshabilitado y el navegador le saca el
  // foco (y al confirmar, el botón de la ficha desaparece): el código
  // siguiente no caía en ningún lado. Al soltar la espera vuelve al campo,
  // sólo si el foco quedó suelto (nunca se lo saca a otro control) y sólo con
  // mouse y teclado: en el teléfono abriría el teclado encima del veredicto.
  const wasHaltedRef = useRef(halted)
  useEffect(() => {
    const released = wasHaltedRef.current && !halted
    wasHaltedRef.current = halted
    if (!refocusAfterHold || !released || disabled) return
    if (mode !== 'manual' && mode !== 'dni') return
    if (!hasFinePointer()) return
    const active = document.activeElement
    if (active && active !== document.body) return
    const node = mode === 'dni' ? dniInputRef.current : manualInputRef.current
    node?.focus({ preventScroll: true })
  }, [disabled, halted, mode, refocusAfterHold])

  // La pantalla de la puerta no se apaga sola mientras el puesto está abierto,
  // con cámara o por código: si la cámara falla la puerta pasa sola a manual,
  // y ahí la pantalla se apagaba a los 30 s en medio de la fila. El sistema
  // suelta el bloqueo al pasar a segundo plano (y a veces con batería baja):
  // se pide de nuevo al volver a la vista o cuando lo suelta.
  useEffect(() => {
    if (disabled) return undefined
    if (typeof navigator === 'undefined' || !navigator.wakeLock?.request) return undefined
    let sentinel = null
    let released = false

    async function acquire() {
      if (released || document.visibilityState !== 'visible') return
      if (sentinel && !sentinel.released) return
      try {
        sentinel = await navigator.wakeLock.request('screen')
        if (released) {
          void sentinel.release().catch(() => {})
          return
        }
        sentinel.addEventListener?.('release', handleVisibility)
      } catch {
        // Batería baja o permiso denegado: la puerta sigue igual.
      }
    }

    function handleVisibility() {
      void acquire()
    }

    void acquire()
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      released = true
      document.removeEventListener('visibilitychange', handleVisibility)
      sentinel?.removeEventListener?.('release', handleVisibility)
      if (sentinel && !sentinel.released) void sentinel.release().catch(() => {})
    }
  }, [disabled])

  useEffect(() => {
    if (mode !== 'camera' || disabled) {
      setCameraReady(false)
      setTorchSupported(false)
      setTorchOn(false)
      return undefined
    }

    let stream
    let decodeTimer = 0
    let detector
    let cancelled = false
    // El canvas y el worker del respaldo (jsQR) se crean recién si el
    // navegador no tiene BarcodeDetector. Con el detector nativo no hacen falta.
    let canvas
    let ctx
    let decoder
    let fallbackPass = 0
    // Fallos seguidos del detector nativo. Hay Android que lo declaran pero
    // tiran en cada `detect()` (sin modelo de QR instalado): sin este corte la
    // cámara quedaba abierta sin leer nada y la puerta pasaba a mano.
    let detectorFailures = 0
    // Visor congelado: cuándo avanzó el video por última vez. Sólo se vigila
    // después de verlo avanzar una vez, así un navegador que no mueve el reloj
    // del video nunca entra en un bucle de reinicios.
    let lastVideoTime = -1
    let videoAdvancedAt = 0
    let videoEverAdvanced = false

    function scheduleDecode(startedAt = 0) {
      const spent = startedAt ? performance.now() - startedAt : 0
      decodeTimer = window.setTimeout(() => {
        void scanLoop()
      }, Math.max(DECODE_REST_MS, DECODE_INTERVAL_MS - spent))
    }

    // En el hilo principal sólo se copia el cuadro (recorte y reducción con
    // drawImage); jsQR corre en el worker (lib/qrDecodeClient.js).
    function scanFrameWithFallback(video) {
      if (!canvas) {
        canvas = document.createElement('canvas')
        ctx = canvas.getContext('2d', { willReadFrequently: true })
      }
      decoder ??= createQrDecoder()
      const pass = fallbackPass++
      const region = qrScanRegion(video.videoWidth, video.videoHeight, pass)
      if (canvas.width !== region.dw || canvas.height !== region.dh) {
        canvas.width = region.dw
        canvas.height = region.dh
      }
      ctx.drawImage(video, region.sx, region.sy, region.sw, region.sh, 0, 0, region.dw, region.dh)
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
      return decoder.decode(frame, qrScanInversion(pass))
    }

    async function scanLoop() {
      if (cancelled) return
      const startedAt = performance.now()
      // Mientras se valida un ingreso no se decodifica: el celular de la
      // puerta no puede gastar la CPU en frames que igual se van a descartar.
      if (busyRef.current || document.visibilityState === 'hidden' ||
          !videoRef.current || videoRef.current.readyState < 2) {
        // Pausa legítima (validando, en segundo plano): no cuenta como congelado.
        videoAdvancedAt = performance.now()
        scheduleDecode()
        return
      }

      const videoTime = videoRef.current.currentTime
      if (videoTime !== lastVideoTime) {
        if (lastVideoTime !== -1) videoEverAdvanced = true
        lastVideoTime = videoTime
        videoAdvancedAt = performance.now()
      } else if (videoEverAdvanced && performance.now() - videoAdvancedAt > CAMERA_STALL_MS) {
        restartCamera()
        return
      }

      try {
        if (detector) {
          let codes = []
          try {
            codes = await detector.detect(videoRef.current)
            detectorFailures = 0
          } catch (error) {
            detectorFailures += 1
            if (detectorFailures >= NATIVE_DETECTOR_MAX_FAILURES) detector = undefined
            throw error
          }
          if (!cancelled && codes.length > 0) emitScan(codes[0].rawValue)
        } else {
          const data = await scanFrameWithFallback(videoRef.current)
          // emitScan descarta solo lo que llega con la puerta ocupada (y con
          // eso sostiene la retención del QR que sigue en el recuadro).
          if (data && !cancelled) emitScan(data)
        }
      } catch {
        // Frame inválido — seguimos en el próximo intento.
      }

      if (!cancelled) scheduleDecode(startedAt)
    }

    async function startCamera() {
      setCameraError(null)
      setCameraReady(false)
      setTorchSupported(false)
      setTorchOn(false)

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('unsupported')
        return
      }

      // BarcodeDetector nativo cuando está disponible (más liviano, usa
      // aceleración del navegador); si no (ej. Safari/iOS), jsQR en JS puro
      // cubre el resto de los navegadores en vez de forzar el modo manual.
      // Sólo si declara QR entre sus formatos: algunos lo exponen sin ese
      // formato y el constructor o cada lectura fallan en silencio.
      detector = await createNativeQrDetector()
      if (cancelled) return

      for (let attempt = 1; attempt <= DOOR_OPEN_ATTEMPTS; attempt += 1) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              ...(cameraId ? { deviceId: { exact: cameraId } } : { facingMode: { ideal: 'environment' } }),
              width: { ideal: CAMERA_WIDTH },
              height: { ideal: CAMERA_HEIGHT },
            },
            audio: false,
          })
          if (cancelled) {
            stream.getTracks().forEach((track) => track.stop())
            return
          }

          const video = videoRef.current
          if (!video) return

          video.srcObject = stream
          await video.play()
          if (cancelled) return
          // La linterna sólo existe en algunas cámaras traseras; se ofrece si el
          // track la declara. En la puerta de noche decide si el QR se lee.
          const [track] = stream.getVideoTracks()
          trackRef.current = track ?? null
          // El sistema puede cortar la cámara (otra app, llamada, bloqueo):
          // se vuelve a pedir sin que el operador toque Reintentar.
          track?.addEventListener?.('ended', restartCamera)
          const capabilities = track?.getCapabilities?.() ?? {}
          setTorchSupported(Boolean(capabilities.torch))
          // Enfoque continuo donde la cámara lo ofrece (Android): algunas
          // traseras arrancan con foco fijo y el QR a un palmo sale borroso.
          // El banco del puesto: con desenfoque leve jsQR lee 2 de 8.
          if (capabilities.focusMode?.includes?.('continuous')) {
            focusContinuousRef.current = true
            track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {
              focusContinuousRef.current = false
            })
          }
          // Zoom: el botón aparece si la cámara llega a 1,25× o más; el 2×
          // elegido en este equipo se vuelve a poner al abrir la cámara.
          const zoom = doorZoomRange(capabilities)
          setZoomRange(zoom)
          zoomValueRef.current = undefined
          setZoomOn(false)
          if (zoom && readDoorZoomPref()) {
            track
              .applyConstraints({
                advanced: doorCameraConstraints({
                  focusContinuous: focusContinuousRef.current,
                  zoom: zoom.target,
                }),
              })
              .then(() => {
                if (cancelled) return
                zoomValueRef.current = zoom.target
                setZoomOn(true)
              })
              .catch(() => {})
          }
          setActiveCameraId(track?.getSettings?.().deviceId ?? '')
          setCameraReady(true)
          scanLoop()
          // Con el permiso dado el navegador ya lista las cámaras con su id.
          navigator.mediaDevices
            .enumerateDevices?.()
            .then((devices) => {
              if (cancelled) return
              setCameras(devices.filter((device) => device.kind === 'videoinput' && device.deviceId))
            })
            .catch(() => {})
          return
        } catch (error) {
          stream?.getTracks().forEach((track) => track.stop())
          stream = undefined
          // La cámara elegida ya no está (se desenchufó): vuelve a la trasera.
          if (cameraId && error?.name === 'OverconstrainedError') {
            if (!cancelled) setCameraId('')
            return
          }
          const kind = classifyCameraError(error)
          const retry = isCameraErrorRetryable(kind) && attempt < DOOR_OPEN_ATTEMPTS
          if (cancelled || !retry) {
            if (!cancelled) setCameraError(kind)
            return
          }
          await new Promise((resolve) => window.setTimeout(resolve, 400))
          if (cancelled) return
        }
      }
    }

    function restartCamera() {
      if (cancelled) return
      cancelled = true
      setCameraAttempt((attempt) => attempt + 1)
    }

    // Al volver de segundo plano el track puede haber terminado o el video
    // quedar en pausa: la puerta no puede seguir con el visor congelado.
    function handleVisibility() {
      if (cancelled || document.visibilityState !== 'visible') return
      const track = trackRef.current
      const video = videoRef.current
      if (!track && !video?.srcObject) return
      if (track?.readyState === 'ended') {
        restartCamera()
        return
      }
      if (video?.paused) {
        video.play().catch(() => restartCamera())
      }
    }

    startCamera()
    document.addEventListener('visibilitychange', handleVisibility)
    // Volver a la pestaña desde la caché del navegador no siempre dispara
    // visibilitychange: el visor quedaba negro hasta tocar «Reintentar».
    window.addEventListener('pageshow', handleVisibility)

    const currentVideo = videoRef.current
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('pageshow', handleVisibility)
      window.clearTimeout(decodeTimer)
      decoder?.dispose()
      focusContinuousRef.current = false
      zoomValueRef.current = undefined
      trackRef.current?.removeEventListener?.('ended', restartCamera)
      trackRef.current = null
      stream?.getTracks().forEach((track) => track.stop())
      if (currentVideo) {
        currentVideo.srcObject = null
      }
    }
  }, [cameraAttempt, cameraId, disabled, emitScan, mode])

  // Permiso bloqueado: pedirlo de nuevo no muestra ningún cartel, el navegador
  // lo niega solo. Se escucha el cambio del permiso y, cuando la persona lo
  // habilita desde la configuración, la cámara arranca sin tocar nada más.
  useEffect(() => {
    if (cameraError !== 'permission' || !navigator.permissions?.query) return undefined
    let status = null
    let active = true
    function handleChange() {
      if (status?.state === 'granted') setCameraAttempt((attempt) => attempt + 1)
    }
    navigator.permissions
      .query({ name: 'camera' })
      .then((result) => {
        if (!active) return
        status = result
        status.addEventListener?.('change', handleChange)
      })
      .catch(() => {})
    return () => {
      active = false
      status?.removeEventListener?.('change', handleChange)
    }
  }, [cameraError])

  const canFullscreen = typeof document !== 'undefined' && Boolean(document.fullscreenEnabled)
  useEffect(() => {
    if (!canFullscreen) return undefined
    function handleChange() {
      setFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', handleChange)
    return () => document.removeEventListener('fullscreenchange', handleChange)
  }, [canFullscreen])

  // Pantalla completa de toda la puerta (resultado incluido), no del video:
  // el veredicto tiene que seguir a la vista. Esc o el mismo botón salen.
  function toggleFullscreen(event) {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {})
      return
    }
    const root = event.currentTarget.closest('.checkin-app') ?? document.documentElement
    void root.requestFullscreen?.().catch(() => {})
  }

  function switchCamera() {
    if (cameras.length < 2) return
    const current = cameras.findIndex((device) => device.deviceId === (activeCameraId || cameraId))
    const next = cameras[(current + 1) % cameras.length]
    setCameraId(next.deviceId)
  }

  function retryCamera() {
    setSpeechNote('')
    setMode('camera')
    setCameraAttempt((attempt) => attempt + 1)
  }

  async function toggleTorch() {
    const track = trackRef.current
    if (!track) return
    const next = !torchOn
    try {
      // applyConstraints reemplaza lo pedido antes: el enfoque continuo y el
      // zoom viajan cada uno en su conjunto para no perderlos con la linterna.
      await track.applyConstraints({
        advanced: doorCameraConstraints({
          torch: next,
          focusContinuous: focusContinuousRef.current,
          zoom: zoomValueRef.current,
        }),
      })
      setTorchOn(next)
    } catch {
      // El navegador la declaró y la rechazó: se oculta el botón en vez de
      // dejar uno que no hace nada.
      setTorchSupported(false)
      setTorchOn(false)
    }
  }

  async function toggleZoom() {
    const track = trackRef.current
    if (!track || !zoomRange) return
    const next = !zoomOn
    const value = next ? zoomRange.target : zoomRange.min
    try {
      await track.applyConstraints({
        advanced: doorCameraConstraints({
          torch: torchSupported ? torchOn : undefined,
          focusContinuous: focusContinuousRef.current,
          zoom: value,
        }),
      })
      zoomValueRef.current = value
      setZoomOn(next)
      writeDoorZoomPref(next)
    } catch {
      // Declarado y rechazado: sin botón, como la linterna.
      setZoomRange(null)
      setZoomOn(false)
    }
  }

  function clearManualValue() {
    setManualValue('')
    setSpeechNote('')
    manualInputRef.current?.focus({ preventScroll: true })
  }

  function handleManualSubmit(event) {
    event.preventDefault()
    const prepared = prepareCheckinScan(manualValue)
    const value = prepared.kind === 'door' ? prepared.display : manualValue
    if (emitScan(value, 'manual')) {
      setManualValue('')
      setSpeechNote('')
    }
  }

  function handleDniSubmit(event) {
    event.preventDefault()
    const code = buildStationDniCode(dniValue)
    if (code && emitScan(code, 'manual')) setDniValue('')
  }

  const dniReady = Boolean(normalizeDni(dniValue))
  // "¿No lee?": la cámara mira hace un rato sin leer nada. Cada lectura, cada
  // espera (verificando, ficha abierta) y cada reapertura vuelven a contar.
  const watchingForQr = mode === 'camera' && cameraReady && !halted && !disabled && !cameraError
  useEffect(() => {
    if (!watchingForQr) return undefined
    const timer = window.setTimeout(() => setAimHelp(true), AIM_HELP_DELAY_MS)
    return () => {
      window.clearTimeout(timer)
      setAimHelp(false)
    }
  }, [watchingForQr, detectTick, cameraAttempt])
  const showAimHelp = watchingForQr && aimHelp
  const codeProgress = doorCodeProgress(manualValue)

  const cameraBlocked = mode === 'camera' && Boolean(cameraError) && cameraError !== 'unsupported'
  const cameraErrorKind = ['missing', 'busy', 'unknown'].includes(cameraError) ? cameraError : 'permission'
  const cameraMessageKey = cameraErrorKind === 'permission'
    ? 'admin.checkin.scanner.permission'
    : `admin.checkin.scanner.camera.${cameraErrorKind}`
  const cameraState = cameraBlocked ? 'blocked' : busy ? 'verifying' : cameraReady ? 'ready' : 'starting'
  const showUnsupportedNote = cameraError === 'unsupported' && mode === 'manual'
  const canListen = !privateStation && dictation.supported

  return (
    <section
      className={`admin-checkin-scanner${compact ? ' admin-checkin-scanner--compact' : ''}${dniLookup ? ' admin-checkin-scanner--dni' : ''}`}
      aria-label={t('admin.checkin.scanner.title')}
    >
      <div className="admin-checkin-scanner__top">
        {compact ? null : (
          <div className="admin-checkin-scanner__intro">
            <h2 className="admin-checkin-scanner__title">{t('admin.checkin.scanner.title')}</h2>
            <p className="admin-checkin-scanner__hint">{t('admin.checkin.scanner.hint')}</p>
          </div>
        )}

        <div className="admin-checkin-scanner__toolbar">
          <div className="admin-checkin-scanner__mode-switch">
            <SegmentedSwitch
              active={mode}
              ariaLabel={t('admin.checkin.scanner.modeLabel')}
              className="segmented-switch--checkin"
              onChange={chooseMode}
              options={modeOptions}
            />
          </div>

          <div
            className="admin-checkin-scanner__feedback"
            aria-label={t('admin.checkin.scanner.feedbackLabel')}
          >
            <button
              type="button"
              className={`admin-checkin-scanner__feedback-btn${activeFeedbackPrefs.soundEnabled ? ' is-active' : ''}`}
              aria-pressed={activeFeedbackPrefs.soundEnabled}
              aria-label={t('admin.checkin.scanner.soundToggle')}
              title={t('admin.checkin.scanner.soundToggle')}
              onClick={toggleSound}
            >
              {activeFeedbackPrefs.soundEnabled ? (
                <Volume2 size={14} aria-hidden />
              ) : (
                <VolumeX size={14} aria-hidden />
              )}
              <span className="admin-checkin-scanner__feedback-label" aria-hidden>
                {t('admin.checkin.scanner.soundShort')}
              </span>
            </button>
            <button
              type="button"
              className={`admin-checkin-scanner__feedback-btn${activeFeedbackPrefs.vibrateEnabled ? ' is-active' : ''}`}
              aria-pressed={activeFeedbackPrefs.vibrateEnabled}
              aria-label={t('admin.checkin.scanner.vibrateToggle')}
              title={t('admin.checkin.scanner.vibrateToggle')}
              onClick={toggleVibrate}
            >
              <Smartphone size={14} aria-hidden />
              <span className="admin-checkin-scanner__feedback-label" aria-hidden>
                {t('admin.checkin.scanner.vibrateShort')}
              </span>
            </button>
          </div>
        </div>
      </div>

      {showUnsupportedNote ? (
        <p className="admin-checkin-scanner__note" role="status">
          {t('admin.checkin.scanner.unsupported')}
        </p>
      ) : null}

      {mode === 'camera' ? (
        <div className="admin-checkin-scanner__viewport-wrap">
          <div
            className={`admin-checkin-scanner__viewport${cameraBlocked ? ' admin-checkin-scanner__viewport--error' : ''}`}
            data-camera={cameraState}
          >
            {!cameraBlocked && (
              <video
                ref={videoRef}
                className="admin-checkin-scanner__video"
                muted
                playsInline
                aria-hidden
              />
            )}

            {/* Las esquinas, la línea y los controles van encima del <video>:
                el detector lee el video, nunca esta capa. */}
            {!cameraBlocked && (
              <div className="admin-checkin-scanner__reticle" aria-hidden>
                <span key={detectTick} className={detectTick ? 'is-detected' : undefined}>
                  {cameraReady && !halted ? <i className="admin-checkin-scanner__sweep" /> : null}
                </span>
              </div>
            )}

            {!cameraBlocked && onRescan && rescanLabel ? (
              <button type="button" className="admin-checkin-scanner__rescan" onClick={onRescan}>
                <ScanLine size={18} aria-hidden />
                {rescanLabel}
              </button>
            ) : null}

            {!cameraBlocked && !cameraReady && (
              <div className="admin-checkin-scanner__starting" aria-hidden>
                <span className="plu-spinner" />
              </div>
            )}

            {!cameraBlocked && (cameraReady || canFullscreen) && (
              <div className="admin-checkin-scanner__float">
                {cameraReady && cameras.length > 1 ? (
                  <button
                    type="button"
                    className="admin-checkin-scanner__float-btn"
                    aria-label={t('admin.checkin.scanner.switchCamera')}
                    title={t('admin.checkin.scanner.switchCamera')}
                    onClick={switchCamera}
                  >
                    <SwitchCamera size={18} aria-hidden />
                  </button>
                ) : null}
                {canFullscreen ? (
                  <button
                    type="button"
                    className={`admin-checkin-scanner__float-btn${fullscreen ? ' is-active' : ''}`}
                    aria-pressed={fullscreen}
                    aria-label={t('admin.checkin.scanner.fullscreen')}
                    title={t('admin.checkin.scanner.fullscreen')}
                    onClick={toggleFullscreen}
                  >
                    {fullscreen ? <Shrink size={18} aria-hidden /> : <Expand size={18} aria-hidden />}
                  </button>
                ) : null}
              </div>
            )}

            {/* Linterna y zoom abajo al centro, como en la cámara del teléfono:
                en la columna de la derecha el 2× pisaba la esquina del recuadro. */}
            {!cameraBlocked && cameraReady && (torchSupported || zoomRange) ? (
              <div className="admin-checkin-scanner__lens">
              {cameraReady && torchSupported ? (
                <button
                  type="button"
                  className={`admin-checkin-scanner__float-btn${torchOn ? ' is-active' : ''}`}
                  aria-pressed={torchOn}
                  aria-label={t('admin.checkin.scanner.torchToggle')}
                  title={t('admin.checkin.scanner.torchToggle')}
                  onClick={toggleTorch}
                >
                  {torchOn ? <Flashlight size={18} aria-hidden /> : <FlashlightOff size={18} aria-hidden />}
                </button>
              ) : null}
              {cameraReady && zoomRange ? (
                <button
                  type="button"
                  className={`admin-checkin-scanner__float-btn admin-checkin-scanner__float-btn--zoom${
                    zoomOn ? ' is-active' : ''
                  }`}
                  aria-pressed={zoomOn}
                  aria-label={t('admin.checkin.scanner.zoomToggle')}
                  title={t('admin.checkin.scanner.zoomToggle')}
                  onClick={toggleZoom}
                >
                  <span aria-hidden>2×</span>
                </button>
              ) : null}
              </div>
            ) : null}

            {cameraBlocked && (
              <div className="admin-checkin-scanner__camera-fallback" data-kind={cameraErrorKind}>
                <span className="admin-checkin-scanner__fallback-icon" aria-hidden>
                  <CameraOff size={22} />
                </span>
                <div role="alert" className="admin-checkin-scanner__fallback-copy">
                  <strong>{t(`admin.checkin.scanner.cameraTitle.${cameraErrorKind}`)}</strong>
                  <p>{t(cameraMessageKey)}</p>
                  {cameraErrorKind === 'permission' ? (
                    <ol className="admin-checkin-scanner__fallback-steps">
                      <li>{t('admin.checkin.scanner.permissionSteps.lock')}</li>
                      <li>{t('admin.checkin.scanner.permissionSteps.allow')}</li>
                      <li>{t('admin.checkin.scanner.permissionSteps.back')}</li>
                    </ol>
                  ) : null}
                </div>
                <div className="admin-checkin-scanner__fallback-actions">
                  <button
                    type="button"
                    className="admin-checkin-scanner__fallback-link admin-checkin-scanner__fallback-link--primary"
                    onClick={() => chooseMode('manual')}
                  >
                    {t(privateStation ? 'securityGate.station.useManual' : 'admin.checkin.scanner.useManual')}
                  </button>
                  <button
                    type="button"
                    className="admin-checkin-scanner__fallback-link"
                    onClick={() => setCameraAttempt((attempt) => attempt + 1)}
                  >
                    <RefreshCw size={14} aria-hidden />
                    {t(
                      cameraErrorKind === 'permission'
                        ? 'admin.checkin.scanner.retryAllowed'
                        : 'admin.checkin.scanner.retry',
                    )}
                  </button>
                </div>
              </div>
            )}

            {busy && (
              <div className="admin-checkin-scanner__busy" aria-live="polite">
                <span className="plu-spinner plu-spinner--lg" aria-hidden="true" />
                <span>{t('admin.checkin.scanner.verifying')}</span>
              </div>
            )}
          </div>

          {showAimHelp ? (
            <div className="admin-checkin-scanner__aim" role="status">
            {/* Debajo de la cámara, no encima: sobre la imagen tapaba el
                recuadro justo cuando hay que acomodar el QR. */}
              <p>
                <strong>{t('admin.checkin.scanner.aimTitle')}</strong>{' '}
                {t(zoomRange && !zoomOn ? 'admin.checkin.scanner.aimTipZoom' : 'admin.checkin.scanner.aimTip')}
              </p>
              <button
                type="button"
                className="admin-checkin-scanner__aim-action"
                onClick={() => chooseMode('manual')}
              >
                {t('admin.checkin.scanner.aimManual')}
              </button>
            </div>
          ) : null}

          {!cameraBlocked && (
            <p className="admin-checkin-scanner__status" data-camera={cameraState} aria-live="polite">
              {cameraReady ? t('admin.checkin.scanner.ready') : t('admin.checkin.scanner.starting')}
            </p>
          )}
        </div>
      ) : mode === 'dni' ? (
        <form className="admin-checkin-scanner__manual admin-checkin-scanner__manual--dni" onSubmit={handleDniSubmit}>
          <label className="admin-checkin-scanner__manual-label" htmlFor="admin-checkin-dni">
            {t('securityGate.station.dni.label')}
          </label>
          <div className="admin-checkin-scanner__manual-row">
            <input
              id="admin-checkin-dni"
              ref={dniInputRef}
              className="admin-checkin-scanner__manual-input"
              autoComplete="off"
              disabled={disabled || halted}
              enterKeyHint="search"
              inputMode="numeric"
              maxLength={10}
              name="checkin-dni"
              placeholder="30.123.456"
              aria-describedby="admin-checkin-dni-hint"
              spellCheck={false}
              value={dniValue}
              onChange={(event) => setDniValue(formatDni(event.target.value))}
            />
            <div className="admin-checkin-scanner__manual-actions">
              <button
                type="submit"
                className="btn btn--primary btn--sm"
                disabled={disabled || halted || !dniReady}
              >
                {t('securityGate.station.dni.submit')}
              </button>
            </div>
          </div>
          <p id="admin-checkin-dni-hint" className="admin-checkin-scanner__manual-hint">
            {t('securityGate.station.dni.hint')}
          </p>
        </form>
      ) : (
        <form className="admin-checkin-scanner__manual" onSubmit={handleManualSubmit}>
          <label className="admin-checkin-scanner__manual-label" htmlFor="admin-checkin-manual">
            {t(privateStation ? 'securityGate.station.manualLabel' : 'admin.checkin.scanner.manualLabel')}
          </label>
          <div className="admin-checkin-scanner__manual-row">
            <div
              className={`admin-checkin-scanner__code-field${codeProgress.codeLike ? ' is-code' : ''}${
                codeProgress.complete ? ' is-complete' : ''
              }`}
            >
            <input
              id="admin-checkin-manual"
              ref={manualInputRef}
              className="admin-checkin-scanner__manual-input"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              disabled={disabled || halted}
              enterKeyHint="go"
              inputMode="text"
              name="checkin-manual"
              placeholder={privateStation ? 'AB2-K4M' : t('admin.checkin.scanner.manualPlaceholder')}
              aria-describedby="admin-checkin-manual-hint"
              spellCheck={false}
              value={manualValue}
              onChange={(event) => {
                setSpeechNote('')
                setManualValue(formatManualScanInput(event.target.value, manualValue))
              }}
            />
              {manualValue ? (
                <button
                  type="button"
                  className="admin-checkin-scanner__code-clear"
                  aria-label={t('admin.checkin.scanner.clearCode')}
                  title={t('admin.checkin.scanner.clearCode')}
                  disabled={disabled || halted}
                  onClick={clearManualValue}
                >
                  <X size={18} aria-hidden />
                </button>
              ) : null}
              {/* Seis marcas, de a tres como se dicta el código: cuántos
                  caracteres van. Sólo con forma de código; DNI, número de
                  compra o enlace no tienen ese largo. */}
              {codeProgress.codeLike ? (
                <span className="admin-checkin-scanner__code-slots" aria-hidden>
                  {Array.from({ length: DOOR_CODE_LENGTH }, (_, index) => (
                    <i key={index} className={index < codeProgress.filled ? 'is-filled' : undefined} />
                  ))}
                </span>
              ) : null}
            </div>
            <div className="admin-checkin-scanner__manual-actions">
              {canListen ? (
                <button
                  type="button"
                  className={`btn btn--ghost admin-checkin-scanner__mic${listening ? ' is-listening' : ''}`}
                  aria-pressed={listening}
                  aria-label={t('admin.checkin.scanner.speakToggle')}
                  disabled={disabled || halted}
                  onClick={() => dictation.toggle()}
                >
                  <Mic size={16} aria-hidden />
                  <span aria-hidden>{t('admin.checkin.scanner.speakShort')}</span>
                </button>
              ) : null}
              <button
                type="submit"
                className="btn btn--primary btn--sm"
                disabled={disabled || halted || !manualValue.trim()}
              >
                {manualSubmitLabel ??
                  t(privateStation ? 'securityGate.station.admit' : 'admin.checkin.scanner.verify')}
              </button>
            </div>
          </div>
          <p id="admin-checkin-manual-hint" className="admin-checkin-scanner__manual-hint">
            {t(privateStation ? 'securityGate.station.manualHint' : 'admin.checkin.scanner.manualHint')}
          </p>
          {listening ? (
            <p className="admin-checkin-scanner__note" role="status">
              {t('admin.checkin.scanner.speakListening')}
            </p>
          ) : null}
          {speechNote === 'camera' ? (
            <div className="admin-checkin-scanner__note admin-checkin-scanner__note--camera" role="status">
              <CameraOff size={16} aria-hidden />
              <span>{t('admin.checkin.scanner.cameraFallback')}</span>
              <button type="button" className="admin-checkin-scanner__note-action" onClick={retryCamera}>
                <RefreshCw size={14} aria-hidden />
                {t('admin.checkin.scanner.retryCamera')}
              </button>
            </div>
          ) : speechNote ? (
            <p
              className="admin-checkin-scanner__note"
              role={speechNote === 'ready' ? 'status' : 'alert'}
            >
              {t(
                speechNote === 'ready'
                  ? 'admin.checkin.scanner.speechHeard'
                  : speechNote === 'ambiguous'
                      ? 'admin.checkin.scanner.speechAmbiguous'
                      : speechNote === 'denied'
                        ? 'admin.checkin.scanner.speechDenied'
                        : speechNote === 'unavailable'
                          ? 'admin.checkin.scanner.speechUnavailable'
                          : speechNote === 'missed'
                            ? 'admin.checkin.scanner.speechMissed'
                            : 'admin.checkin.scanner.speechLength',
                speechNote === 'ready' ? { code: manualValue } : undefined,
              )}
            </p>
          ) : null}
        </form>
      )}
    </section>
  )
}
