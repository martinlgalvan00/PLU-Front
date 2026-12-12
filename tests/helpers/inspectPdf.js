import { inflateSync } from 'node:zlib'

/**
 * Lee un PDF armado por jsPDF sin dependencias extra: comprueba la estructura
 * (cabecera, `startxref` apuntando a la tabla `xref`, `%%EOF`), cuenta las
 * páginas y saca el texto de cada operador `Tj` de los flujos (descomprimidos
 * si vienen con Flate).
 *
 * `garbled` lista los renglones que jsPDF escribió en UTF-16 porque traían un
 * carácter que su fuente estándar no tiene: en el visor salen como basura.
 *
 * @param {ArrayBuffer | Uint8Array} input
 */
export function inspectPdf(input) {
  const bytes = Buffer.from(input instanceof Uint8Array ? input : new Uint8Array(input))
  const raw = bytes.toString('latin1')
  const problems = []
  if (!raw.startsWith('%PDF-')) problems.push('sin cabecera %PDF-')
  if (!/%%EOF\s*$/.test(raw)) problems.push('sin %%EOF al final')
  const startxref = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(raw)?.[1] ?? Number.NaN)
  if (!Number.isFinite(startxref) || raw.slice(startxref, startxref + 4) !== 'xref') {
    problems.push('startxref no apunta a la tabla xref')
  }
  const pages = (raw.match(/\/Type \/Page(?![s\w])/g) ?? []).length
  const declared = Number(/\/Type \/Pages[\s\S]*?\/Count (\d+)/.exec(raw)?.[1] ?? Number.NaN)
  if (pages !== declared) problems.push(`páginas ${pages} ≠ /Count ${declared}`)

  const lines = []
  const marker = /(?<!end)stream\r?\n/g
  let match
  while ((match = marker.exec(raw))) {
    const start = match.index + match[0].length
    const end = raw.indexOf('endstream', start)
    if (end < 0) {
      problems.push('flujo sin endstream')
      break
    }
    const chunk = bytes.subarray(start, end)
    let content
    try {
      content = inflateSync(chunk).toString('latin1')
    } catch {
      content = chunk.toString('latin1')
    }
    for (const found of content.matchAll(/\(((?:\\[\s\S]|[^\\)])*)\)\s*Tj/g)) {
      lines.push(found[1].replace(/\\([()\\])/g, '$1'))
    }
    marker.lastIndex = end + 'endstream'.length
  }
  const garbled = lines.filter((line) => line.includes('\u0000'))
  return { ok: problems.length === 0, problems, pages, lines, text: lines.join('\n'), garbled }
}

/** Bytes de un Blob en jsdom (que no siempre trae `arrayBuffer`). */
export async function blobBytes(blob) {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer())
  return new Uint8Array(
    await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(blob)
    }),
  )
}
