import { useCallback, useEffect, useRef, useState } from 'react'
import {
  buildTicketImage,
  buildTicketsPdf,
  prepareTicketPdfHero,
  saveTicketPdfFiles,
  saveTicketsPdf,
  shareTicketPdfFiles,
  shareTicketsPdf,
  sheetEntries,
  waitForSheetsReady,
} from '../services/ticketPdfService.js'
import { reportClientError } from '../lib/clientErrorReporter.js'
import { isStaleChunkReloadPending } from '../lib/staleChunkReload.js'
import { createZipBytes, uniqueZipNames } from '../lib/zipFiles.js'

/**
 * Orquesta la exportación a PDF de una o varias entradas.
 *
 * Las hojas necesitan estar en el DOM para rasterizarse, y deben vivir bajo el
 * contexto de i18n de la app: por eso no se arman acá sino en el componente,
 * que las pinta mientras `job` existe dentro de un contenedor fuera de pantalla
 * (`stageRef`). El hook sólo decide cuándo capturar y qué hacer con el archivo.
 *
 * @returns {{
 *   job: null | { items: { ticket: object, props: object, qrText: string }[], heroSrc: string | null },
 *   stageRef: import('react').RefObject<HTMLElement>,
 *   busy: boolean,
 *   failed: boolean,
 *   run: (request: {
 *     items: { ticket: object, props: object, qrText: string }[],
 *     heroUrl?: string | null,
 *     filename: string,
 *     title?: string,
 *     share?: boolean,
 *     separate?: boolean,
 *     zipName?: string,
 *     format?: 'pdf' | 'png',
 *   }) => Promise<void>,
 * }}
 */
/** `entrada-x.pdf` → `entrada-x.png`. */
function pngName(filename) {
  const base = String(filename || 'entrada').replace(/\.pdf$/i, '')
  return `${base}.png`
}

export function useTicketPdfExport() {
  const stageRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [job, setJob] = useState(null)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // Con las hojas ya montadas: esperar tipografías e imágenes, armar el PDF y
  // entregarlo (compartir si se pidió y se puede; si no, descargar).
  useEffect(() => {
    if (!job) return undefined
    let cancelled = false
    async function finish() {
      try {
        const stage = stageRef.current
        if (!stage) throw new Error('useTicketPdfExport: sin contenedor de hojas.')
        await waitForSheetsReady(stage)
        const entries = sheetEntries(stage, job.items)
        if (job.prepare) {
          // Armar y devolver, un archivo por entrada: quien llamó lo comparte
          // con un toque nuevo (el teléfono exige el gesto al compartir).
          const files = []
          for (const [index, entry] of entries.entries()) {
            const blob =
              job.format === 'png'
                ? await buildTicketImage(entry)
                : await buildTicketsPdf([entry], { title: job.title })
            if (cancelled) return
            const filename =
              job.format === 'png' ? pngName(job.items[index].filename) : job.items[index].filename
            files.push({ blob, filename })
          }
          job.prepare.resolve(files)
          return
        }
        if (job.format === 'png') {
          // Una imagen por entrada; varias, en un ZIP.
          const files = []
          for (const [index, entry] of entries.entries()) {
            const blob = await buildTicketImage(entry)
            if (cancelled) return
            files.push({ blob, filename: pngName(job.items[index].filename) })
          }
          if (files.length > 1) {
            const names = uniqueZipNames(files.map((file) => file.filename))
            const zipped = []
            for (const [index, file] of files.entries()) {
              zipped.push({ name: names[index], data: new Uint8Array(await file.blob.arrayBuffer()) })
            }
            if (cancelled) return
            saveTicketsPdf(
              new Blob([createZipBytes(zipped)], { type: 'application/zip' }),
              (job.zipName || 'entradas.zip').replace(/\.zip$/i, '-imagenes.zip'),
            )
            return
          }
          saveTicketsPdf(files[0].blob, files[0].filename)
          return
        }
        if (job.separate) {
          // Un archivo por entrada: cada PDF es una sola entrada para una persona.
          const files = []
          for (const [index, entry] of entries.entries()) {
            const blob = await buildTicketsPdf([entry], { title: job.title })
            if (cancelled) return
            files.push({ blob, filename: job.items[index].filename })
          }
          if (job.zipName && files.length > 1) {
            // Muchas entradas: un ZIP en vez de una descarga por archivo, que
            // el navegador frena o pide permiso a partir de la segunda.
            const names = uniqueZipNames(files.map((file) => file.filename))
            const entries = []
            for (const [index, file] of files.entries()) {
              entries.push({ name: names[index], data: new Uint8Array(await file.blob.arrayBuffer()) })
            }
            if (cancelled) return
            saveTicketsPdf(new Blob([createZipBytes(entries)], { type: 'application/zip' }), job.zipName)
            return
          }
          const shared = job.share ? await shareTicketPdfFiles(files, { title: job.title }) : false
          if (!shared) await saveTicketPdfFiles(files)
          return
        }
        const blob = await buildTicketsPdf(entries, { title: job.title })
        if (cancelled) return
        const shared = job.share ? await shareTicketsPdf(blob, job.filename, { title: job.title }) : false
        if (!shared) saveTicketsPdf(blob, job.filename)
      } catch (error) {
        // Recargando por un chunk viejo (staleChunkReload.js): no es una falla
        // del PDF y la página se va en un instante.
        if (isStaleChunkReloadPending()) return
        console.error('useTicketPdfExport: no se pudo armar el PDF', error)
        reportClientError(error, { action: 'ticket-pdf' })
        if (job.prepare) {
          if (!cancelled) job.prepare.reject(error)
          return
        }
        if (!cancelled && aliveRef.current) setFailed(true)
      } finally {
        if (aliveRef.current) {
          setJob(null)
          setBusy(false)
        }
      }
    }
    finish()
    return () => {
      cancelled = true
    }
  }, [job])

  const run = useCallback(
    async ({
      items,
      heroUrl = null,
      filename,
      title = '',
      share = false,
      separate = false,
      zipName = '',
      format = 'pdf',
      prepare = false,
    }) => {
      if (busy || items.length === 0) return prepare ? [] : undefined
      setBusy(true)
      setFailed(false)
      // La portada se baja antes de armar las hojas: una URL de otro origen
      // sin CORS dejaría un hueco negro en el PDF. Si falla, va sin foto.
      const heroSrc = await prepareTicketPdfHero(heroUrl)
      if (!aliveRef.current) return prepare ? [] : undefined
      if (prepare) {
        // `prepare`: no descarga ni comparte; devuelve los archivos armados.
        return new Promise((resolve, reject) => {
          setJob({ items, heroSrc, filename, title, share, separate, zipName, format, prepare: { resolve, reject } })
        })
      }
      setJob({ items, heroSrc, filename, title, share, separate, zipName, format })
    },
    [busy],
  )

  return { job, stageRef, busy, failed, run }
}
