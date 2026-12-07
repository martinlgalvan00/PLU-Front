import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { createZipBytes, uniqueZipNames } from '../src/lib/zipFiles.js'

/** Lee un ZIP "store" con el directorio central, como lo haría un descompresor. */
function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = bytes.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  const count = view.getUint16(end + 10, true)
  let cursor = view.getUint32(end + 16, true)
  const decoder = new TextDecoder()
  const files = []
  for (let i = 0; i < count; i += 1) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50)
    const crc = view.getUint32(cursor + 16, true)
    const size = view.getUint32(cursor + 20, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const localOffset = view.getUint32(cursor + 42, true)
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    expect(view.getUint32(localOffset, true)).toBe(0x04034b50)
    const localName = view.getUint16(localOffset + 26, true)
    const start = localOffset + 30 + localName
    files.push({ name, crc, data: bytes.subarray(start, start + size) })
    cursor += 46 + nameLength
  }
  return files
}

describe('createZipBytes', () => {
  it('empaqueta cada PDF intacto, con su CRC y el nombre con tildes', () => {
    const a = new TextEncoder().encode('%PDF-1.4 entrada de Ana')
    const b = new TextEncoder().encode('%PDF-1.4 entrada de Bruno, un poco más larga')
    const files = readZip(
      createZipBytes([
        { name: 'entrada-pitbull-ana-pérez.pdf', data: a },
        { name: 'entrada-pitbull-bruno-díaz.pdf', data: b },
      ]),
    )
    expect(files.map((file) => file.name)).toEqual([
      'entrada-pitbull-ana-pérez.pdf',
      'entrada-pitbull-bruno-díaz.pdf',
    ])
    expect([...files[0].data]).toEqual([...a])
    expect([...files[1].data]).toEqual([...b])
    expect(files[0].crc).toBe(crc32(a))
    expect(files[1].crc).toBe(crc32(b))
  })
})

describe('uniqueZipNames', () => {
  it('dos invitados con el mismo nombre no se pisan el archivo', () => {
    expect(uniqueZipNames(['entrada-a.pdf', 'entrada-a.pdf', 'entrada-b.pdf', 'entrada-a.pdf'])).toEqual([
      'entrada-a.pdf',
      'entrada-a-2.pdf',
      'entrada-b.pdf',
      'entrada-a-3.pdf',
    ])
  })
})
