// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const compressImageFile = vi.fn()
const apiPost = vi.fn()
const uploadToSignedUrl = vi.fn()

vi.mock('../src/lib/compressImageFile.js', () => ({ compressImageFile: (...args) => compressImageFile(...args) }))
vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  apiPost: (...args) => apiPost(...args),
}))
vi.mock('../src/lib/supabaseClient.js', () => ({
  isSupabaseConfigured: true,
  getSupabaseClient: async () => ({ storage: { from: () => ({ uploadToSignedUrl }) } }),
}))

const { uploadAthletePhoto, validateAthletePhotoFile, validatePreparedAthletePhoto, MAX_PHOTO_SOURCE_BYTES } =
  await import('../src/services/athletePhotoService.js')
const { default: PhotoOrInitials } = await import('../src/components/ui/PhotoOrInitials.jsx')

const MB = 1024 * 1024

function fakeFile(size, type = 'image/jpeg', name = 'IMG_0001.jpg') {
  return { size, type, name }
}

describe('foto de perfil: el tope de 1 MB es del archivo comprimido', () => {
  beforeEach(() => {
    compressImageFile.mockReset()
    apiPost.mockReset()
    uploadToSignedUrl.mockReset()
    apiPost.mockResolvedValue({ path: 'a/b.webp', token: 't' })
    uploadToSignedUrl.mockResolvedValue({ error: null })
  })

  it('acepta una foto de celular de 7 MB (antes se rechazaba antes de comprimir)', () => {
    expect(validateAthletePhotoFile(fakeFile(7 * MB))).toMatchObject({ ok: true })
  })

  it('acepta HEIC o tipo vacío con extensión .jpg para convertir al comprimir y rechaza no-imágenes', () => {
    expect(validateAthletePhotoFile(fakeFile(1000, 'image/heic', 'foto.heic'))).toMatchObject({
      ok: true,
      contentType: 'image/heic',
    })
    expect(validateAthletePhotoFile(fakeFile(1000, '', 'IMG_0001.JPG'))).toMatchObject({
      ok: true,
      contentType: 'image/jpeg',
    })
    expect(validateAthletePhotoFile(fakeFile(1000, 'application/pdf', 'doc.pdf')).error).toMatch(
      /Formato/,
    )
    expect(validateAthletePhotoFile(fakeFile(MAX_PHOTO_SOURCE_BYTES + 1)).error).toMatch(/200 MB/)
  })

  it('si un HEIC no se pudo convertir, avisa antes de pedir subida', async () => {
    compressImageFile.mockImplementation(async (file) => file)
    await expect(
      uploadAthletePhoto('a1', fakeFile(200 * 1024, 'image/heic', 'foto.heic')),
    ).rejects.toThrow(/HEIC/i)
    expect(apiPost).not.toHaveBeenCalled()
  })

  it('sube la versión comprimida de una foto grande', async () => {
    const prepared = fakeFile(64 * 1024, 'image/webp', 'IMG_0001.webp')
    compressImageFile.mockResolvedValue(prepared)
    await expect(uploadAthletePhoto('a1', fakeFile(7 * MB))).resolves.toEqual({ storagePath: 'a/b.webp' })
    expect(apiPost).toHaveBeenCalledWith(
      '/api/athletes/me/photo-upload',
      expect.objectContaining({ size: 64 * 1024, contentType: 'image/webp' }),
    )
    expect(uploadToSignedUrl).toHaveBeenCalledWith('a/b.webp', 't', prepared, expect.any(Object))
  })

  it('si la compresión no achica (navegador sin canvas), no pide subida y avisa', async () => {
    compressImageFile.mockImplementation(async (file) => file)
    await expect(uploadAthletePhoto('a1', fakeFile(5 * MB))).rejects.toThrow(/achicar/)
    expect(apiPost).not.toHaveBeenCalled()
    expect(validatePreparedAthletePhoto(fakeFile(900 * 1024))).toEqual({ ok: true })
  })
})

describe('PhotoOrInitials', () => {
  afterEach(cleanup)

  it('muestra las iniciales si la foto no carga y reintenta con otra URL', () => {
    const { container, rerender } = render(
      <PhotoOrInitials src="/api/athletes/portrait?p=x" fallback={<span>JP</span>} />,
    )
    const img = container.querySelector('img')
    expect(img).toBeTruthy()
    fireEvent.error(img)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('JP')).toBeTruthy()

    rerender(<PhotoOrInitials src="/api/athletes/portrait?p=y" fallback={<span>JP</span>} />)
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/api/athletes/portrait?p=y')
  })

  it('sin foto, directamente las iniciales', () => {
    render(<PhotoOrInitials src={null} fallback={<span>AB</span>} />)
    expect(screen.getByText('AB')).toBeTruthy()
  })
})
