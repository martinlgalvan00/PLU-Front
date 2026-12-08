import {
  STORY_SIZE,
  STORY_TIMELINE,
  drawStoryFrame,
  prepareStoryScene,
} from './storyCardService.js'

// Tasa fija: con "calidad muy alta" el codificador por hardware llegaba a
// 16 MB por historia (pesado para mandar por WhatsApp o subir con datos).
// 7 Mbps sostiene el grano fino en 1080×1920 y deja el archivo en ~5 MB.
const VIDEO_BITRATE = 7_000_000

/**
 * Historia en video — PLU ARG
 *
 * La misma escena que el PNG (storyCardService), recorrida cuadro a cuadro en
 * 7 s: el sello PLU (y el del torneo) se enciende y vuela al encabezado, el
 * cartel se arma, el magnesio fluye todo el video y el último cuadro es la
 * imagen fija.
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
 * @param {{ onProgress?: (ratio: number) => void, signal?: AbortSignal }} [options]
 * @returns {Promise<{ blob: Blob, extension: string }>}
 */
export async function renderStoryVideo(data, { onProgress, signal } = {}) {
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
  const { fps, duration } = STORY_TIMELINE
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9'], {
    width,
    height,
    bitrate: VIDEO_BITRATE,
  })
  if (!codec) throw new Error('story_video_unsupported')
  if (signal?.aborted) throw abortError()

  const scene = await prepareStoryScene(data)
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
  try {
    for (let frame = 0; frame < total; frame += 1) {
      if (signal?.aborted) throw abortError()
      const time = frame / fps
      drawStoryFrame(ctx, scene, time)
      await source.add(time, 1 / fps)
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
