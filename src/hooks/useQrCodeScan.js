import { useEffect, useRef, useState } from 'react'
import { createNativeQrDetector } from '../lib/nativeQrDetector.js'
import { qrScanInversion, qrScanRegion } from '../lib/qrScanRegion.js'

const SCAN_COOLDOWN_MS = 1500
// Mismo ritmo que el puesto (AdminQrScanner): una lectura cada ~80 ms de
// comienzo a comienzo, con un respiro para la pantalla. Antes se decodificaba
// en cada cuadro de animación (60 por segundo) en el hilo principal.
const DECODE_INTERVAL_MS = 80
const DECODE_REST_MS = 16
// Un detector nativo que falla seguido (Android sin el modelo de QR) se
// reemplaza por jsQR, como en el puesto.
const NATIVE_DETECTOR_MAX_FAILURES = 20

/**
 * Cámara + decoder de QR reutilizable, generalizado a partir de
 * AdminQrScanner (que sigue con su propia copia: ese componente ya está
 * probado contra el flujo de acreditación y no vale la pena arriesgarlo por
 * una unificación). Este hook no decide cuándo cerrar — sigue escaneando
 * mientras `active` sea true, con el mismo cooldown entre lecturas, y es el
 * llamador el que decide qué hacer con cada valor leído (cerrar, mostrar un
 * error y seguir escaneando, etc).
 *
 * Comparte con el puesto lo que lo hace eficiente: jsQR en un worker
 * (lib/qrDecodeClient.js), el ciclo de pasadas de qrScanRegion y la cámara a
 * 720p con enfoque continuo.
 */
export function useQrCodeScan({ active, onDecode }) {
  const videoRef = useRef(null)
  const onDecodeRef = useRef(onDecode)
  onDecodeRef.current = onDecode
  const [status, setStatus] = useState('starting')
  const [errorReason, setErrorReason] = useState(null)

  useEffect(() => {
    if (!active) {
      setStatus('starting')
      setErrorReason(null)
      return undefined
    }

    let stream
    let timer = 0
    let detector
    let decoder
    let detectorFailures = 0
    let cancelled = false
    let cooldown = false
    let canvas
    let ctx

    let fallbackPass = 0

    async function loadDecoder() {
      // jsQR (~48kB gzip) y su worker se piden recién acá: cada pantalla con
      // un botón de escaneo los cargaría aunque nadie abra la cámara, y en
      // Chrome (con BarcodeDetector) no hacen falta nunca.
      const { createQrDecoder } = await import('../lib/qrDecodeClient.js')
      return createQrDecoder()
    }

    async function scanFrameWithFallback(video) {
      decoder ??= await loadDecoder()
      if (cancelled) return null
      if (!canvas) {
        canvas = document.createElement('canvas')
        ctx = canvas.getContext('2d', { willReadFrequently: true })
      }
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

    function emit(value) {
      cooldown = true
      onDecodeRef.current?.(value)
      window.setTimeout(() => {
        cooldown = false
      }, SCAN_COOLDOWN_MS)
    }

    function schedule(startedAt) {
      const spent = performance.now() - startedAt
      timer = window.setTimeout(() => {
        void scanLoop()
      }, Math.max(DECODE_REST_MS, DECODE_INTERVAL_MS - spent))
    }

    async function scanLoop() {
      if (cancelled) return
      const startedAt = performance.now()
      const video = videoRef.current
      if (!cooldown && video && video.readyState >= 2 && document.visibilityState !== 'hidden') {
        try {
          if (detector) {
            let codes = []
            try {
              codes = await detector.detect(video)
              detectorFailures = 0
            } catch (error) {
              detectorFailures += 1
              if (detectorFailures >= NATIVE_DETECTOR_MAX_FAILURES) detector = undefined
              throw error
            }
            if (!cancelled && codes.length > 0) emit(codes[0].rawValue)
          } else {
            const data = await scanFrameWithFallback(video)
            if (data && !cancelled && !cooldown) emit(data)
          }
        } catch {
          // Frame inválido — seguimos en el próximo intento.
        }
      }

      if (!cancelled) schedule(startedAt)
    }

    async function startCamera() {
      setErrorReason(null)
      setStatus('starting')

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setErrorReason('unsupported')
        setStatus('error')
        return
      }

      // BarcodeDetector nativo sólo si declara QR (algunos Android lo exponen
      // sin el formato); si no (ej. Safari/iOS), jsQR en el worker.
      detector = await createNativeQrDetector()
      if (cancelled) return

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // 720p alcanza para un QR a distancia de mano; sin tope algunos
          // teléfonos entregan 4K y cada lectura procesa de más.
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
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
        // Enfoque continuo donde la cámara lo ofrece (Android).
        const [track] = stream.getVideoTracks()
        if (track?.getCapabilities?.().focusMode?.includes?.('continuous')) {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {})
        }
        setStatus('ready')
        scanLoop()
      } catch {
        setErrorReason('permission')
        setStatus('error')
      }
    }

    startCamera()

    const currentVideo = videoRef.current
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      decoder?.dispose()
      stream?.getTracks().forEach((track) => track.stop())
      if (currentVideo) currentVideo.srcObject = null
    }
  }, [active])

  return { videoRef, status, errorReason }
}
