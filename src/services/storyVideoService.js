import {
  STORY_SIZE,
  STORY_TIMELINE,
  drawStoryFrame,
  prepareStoryScene,
  storyDuration,
} from './storyCardService.js'

// Tasa fija: con "calidad muy alta" el codificador por hardware llegaba a
// 16 MB por historia (pesado para mandar por WhatsApp o subir con datos).
// 7 Mbps sostiene el grano fino en 1080×1920: medido (08/12) el de 15 s
// pesa ~13 MB y el cuadro decodificado no muestra bloques en la bruma.
// Instagram lo recomprime igual; subir la tasa solo engorda el archivo.
const VIDEO_BITRATE = 7_000_000

/**
 * Historia en video — PLU ARG
 *
 * La misma escena que el PNG (storyCardService), recorrida cuadro a cuadro en
 * 5, 7, 15 o 20 s (lo elige el atleta; 7 por defecto): el magnesio se junta y explota, el sello
 * vuela al encabezado, el nombre se forma de polvo, la cuenta regresiva cuenta hacia atrás
 * gigante y vuela al cartel, que se arma alrededor, y el fondo no se detiene
 * nunca. El de 20 s se toma más tiempo en el nombre y en el número. El último cuadro es la pieza de la imagen fija.
 *
 * Se codifica offline con WebCodecs (vía Mediabunny, que arma el MP4) y no
 * grabando la pantalla con MediaRecorder: con miles de granos por cuadro un
 * teléfono no llega a 30 fps en tiempo real y la grabación saldría a saltos.
 * Acá cada cuadro tarda lo que tarde y el video sale fluido igual.
 *
 * H.264 en MP4 primero (lo que Instagram y WhatsApp aceptan en todos lados);
 * si el navegador no lo codifica, VP9 en WebM. Sin ninguno de los dos, la
 * pieza sigue disponible como imagen.
 */

/** Sólo se ofrece el video donde existe el codificador de WebCodecs. */
export function canRenderStoryVideo() {
  return typeof window !== 'undefined' && typeof window.VideoEncoder === 'function'
}

export function storyVideoFilename(pngFilename, extension) {
  return String(pngFilename).replace(/\.png$/i, '') + `.${extension}`
}

function abortError() {
  return new DOMException('La generación del video se canceló.', 'AbortError')
}

/** Cede el hilo para que la barra de progreso se pinte entre cuadros. */
function yieldToMain() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * @param {object} data  lo mismo que recibe `renderStoryCard`
 * @param {{ duration?: number, onProgress?: (ratio: number) => void, signal?: AbortSignal }} [options]
 *   `duration`: segundos, uno de STORY_DURATIONS (15 por defecto).
 * @returns {Promise<{ blob: Blob, extension: string }>}
 */
export async function renderStoryVideo(data, { duration: requested, onProgress, signal } = {}) {
  if (!canRenderStoryVideo()) throw new Error('story_video_unsupported')
  const {
    BufferTarget,
    CanvasSource,
    Mp4OutputFormat,
    Output,
    WebMOutputFormat,
    getFirstEncodableVideoCodec,
  } = await import('mediabunny')

  const { width, height } = STORY_SIZE
  const { fps } = STORY_TIMELINE
  const duration = storyDuration(requested)
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9'], {
    width,
    height,
    bitrate: VIDEO_BITRATE,
  })
  if (!codec) throw new Error('story_video_unsupported')
  if (signal?.aborted) throw abortError()

  const scene = await prepareStoryScene(data, { duration })
  if (signal?.aborted) throw abortError()

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas_unavailable')

  const output = new Output({
    format: codec === 'avc' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
    target: new BufferTarget(),
  })
  // Grano fino en movimiento: con poca tasa el códec lo convierte en barro.
  const source = new CanvasSource(canvas, { codec, bitrate: VIDEO_BITRATE, keyFrameInterval: 2 })
  output.addVideoTrack(source, { frameRate: fps })
  await output.start()

  const total = Math.round(fps * duration)
  // Cada golpe del guion (el drop y los encendidos) cambia el cuadro entero de
  // una vez: sin un cuadro clave ahí el códec se queda sin bits y el fondo se
  // rompe en bloques (medido 09/12 en gala: 30 dB contra el original en el drop
  // y 33 dB en el encendido del horario; ~40 dB con el cuadro clave).
  const cuts = new Set(
    [scene.script?.drop, ...(scene.script?.hits ?? [])]
      .filter((value) => Number.isFinite(value))
      .map((value) => Math.round(value * fps)),
  )
  try {
    for (let frame = 0; frame < total; frame += 1) {
      if (signal?.aborted) throw abortError()
      const time = frame / fps
      drawStoryFrame(ctx, scene, time, duration)
      await source.add(time, 1 / fps, cuts.has(frame) ? { keyFrame: true } : undefined)
      onProgress?.((frame + 1) / total)
      if (frame % 3 === 2) await yieldToMain()
    }
    source.close()
    await output.finalize()
  } catch (error) {
    await output.cancel().catch(() => {})
    throw error
  }

  const buffer = output.target.buffer
  if (!buffer) throw new Error('story_video_failed')
  return {
    blob: new Blob([buffer], { type: output.format.mimeType }),
    extension: output.format.fileExtension.replace(/^\./, ''),
  }
}
