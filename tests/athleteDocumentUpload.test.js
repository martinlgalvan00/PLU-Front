import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prepareAthleteDocumentFile, uploadAthleteDocument } from '../src/services/athleteDocumentService.js'

const { apiPost, put, from } = vi.hoisted(() => ({
  apiPost: vi.fn(),
  put: vi.fn(),
  from: vi.fn(),
}))

vi.mock('../src/lib/api.js', async (original) => ({ ...(await original()), apiPost }))
vi.mock('../src/lib/supabaseClient.js', () => ({
  isSupabaseConfigured: true,
  getSupabaseClient: async () => ({ storage: { from } }),
}))

const upload = { path: 'cuenta/dni_front/123-archivo.pdf', token: 'prueba' }
const file = new File(['%PDF-1.4'], 'DNI..2026.pdf', { type: 'application/pdf' })

beforeEach(() => {
  vi.resetAllMocks()
  from.mockReturnValue({ uploadToSignedUrl: put })
  apiPost.mockResolvedValueOnce(upload)
})

describe('carga del DNI con URL firmada', () => {
  it('registra el tamaño y tipo de la vista previa sólo después de guardar el archivo', async () => {
    const prepared = await prepareAthleteDocumentFile(file)
    put.mockResolvedValue({ error: null })
    apiPost.mockResolvedValueOnce({ document: { kind: 'dni_front' } })
    const saved = await uploadAthleteDocument('dni_front', prepared.file)
    expect(saved.document.kind).toBe('dni_front')
    expect(from).toHaveBeenCalledWith('athlete-documents')
    expect(apiPost).toHaveBeenNthCalledWith(1, '/api/athletes/me/documents/upload-url', {
      kind: 'dni_front', fileName: 'archivo.pdf', contentType: file.type, size: file.size,
    })
    expect(put).toHaveBeenCalledWith(upload.path, upload.token, file, expect.any(Object))
    expect(apiPost).toHaveBeenNthCalledWith(2, '/api/athletes/me/documents', {
      kind: 'dni_front', storagePath: upload.path, contentType: file.type,
      sizeBytes: file.size, originalName: file.name,
    })
  })

  it('si Storage falla, no registra un documento inexistente y admite reintentar', async () => {
    put.mockResolvedValueOnce({ error: { message: 'Sin conexión' } })
    await expect(uploadAthleteDocument('dni_front', file)).rejects.toThrow('Sin conexión')
    expect(apiPost).toHaveBeenCalledTimes(1)
    apiPost.mockResolvedValueOnce(upload).mockResolvedValueOnce({ document: { kind: 'dni_front' } })
    put.mockResolvedValueOnce({ error: null })
    await expect(uploadAthleteDocument('dni_front', file)).resolves.toMatchObject({ storagePath: upload.path })
    expect(put).toHaveBeenCalledTimes(2)
  })
})
