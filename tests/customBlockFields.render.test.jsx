import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CustomBlockFields from '../src/components/admin/event-editor/landing/CustomBlockFields.jsx'

afterEach(cleanup)

const t = (key, params = {}) => {
  const short = key.replace('admin.eventEditor.', '')
  return params.n ? `${short} ${params.n}` : short
}

function renderFields(block, overrides = {}) {
  const onPatch = vi.fn()
  const onUploadImage = vi.fn()
  render(
    <CustomBlockFields
      t={t}
      canEdit
      block={block}
      blockIndex={1}
      hasSlug
      imageUploading={false}
      onPatch={onPatch}
      onUploadImage={onUploadImage}
      {...overrides}
    />,
  )
  return { onPatch, onUploadImage }
}

describe('campos de los bloques propios', () => {
  it('sponsors: nombre y link sólo para los logos ya subidos', () => {
    const { onPatch } = renderFields({
      id: 'sponsors-1',
      type: 'sponsors',
      props: { path2: 'e/2.png', url2: 'https://cdn/2.png' },
    })
    const group = screen.getByRole('group', { name: 'landingBlockLogo 2' })
    expect(group).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'landingBlockLogo 1' })).toBeNull()

    fireEvent.change(screen.getByLabelText('landingBlockSponsorName'), {
      target: { value: 'Barras Sur' },
    })
    expect(onPatch).toHaveBeenCalledWith({ name2: 'Barras Sur' })
  })

  it('un link de sponsor inválido se marca en el campo', () => {
    renderFields({
      id: 'sponsors-1',
      type: 'sponsors',
      props: { path1: 'e/1.png', url1: 'https://cdn/1.png', link1: 'javascript:alert(1)' },
    })
    const input = screen.getByLabelText(/^landingBlockSponsorLink/)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('alert').textContent).toBe('landingBlockHrefInvalid')
  })

  it('galería: una descripción por foto subida', () => {
    const { onPatch } = renderFields({
      id: 'gallery-1',
      type: 'gallery',
      props: { path1: 'e/1.webp', url1: 'https://cdn/1.webp' },
    })
    fireEvent.change(screen.getByLabelText('landingBlockPhotoAlt'), {
      target: { value: 'Podio' },
    })
    expect(onPatch).toHaveBeenCalledWith({ alt1: 'Podio' })
  })

  it('redes: un campo por red y el link sin https marcado', () => {
    renderFields({
      id: 'social-1',
      type: 'social',
      props: { instagram: 'http://instagram.com/x' },
    })
    expect(
      screen.getByLabelText(/^landingBlockSocial_instagram/).getAttribute('aria-invalid'),
    ).toBe('true')
    expect(screen.getByLabelText('landingBlockSocial_website')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('landingBlockSocialInvalid')
  })

  it('documento: el selector sólo acepta PDF y sube a la clave `file`', () => {
    const { onUploadImage } = renderFields({ id: 'document-1', type: 'document', props: {} })
    const input = screen.getByLabelText('landingBlockDocumentUpload')
    expect(input.getAttribute('accept')).toBe('application/pdf')
    const file = new File(['%PDF-1.4'], 'reglamento.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(onUploadImage).toHaveBeenCalledWith(file, 'file')
  })

  it('documento cargado: se puede abrir y quitar', () => {
    const { onPatch } = renderFields({
      id: 'document-1',
      type: 'document',
      props: { file: 'e/doc.pdf', fileUrl: 'https://cdn/doc.pdf' },
    })
    expect(
      screen.getByRole('link', { name: 'landingBlockDocumentOpen' }).getAttribute('href'),
    ).toBe('https://cdn/doc.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'landingBlockDocumentRemove' }))
    expect(onPatch).toHaveBeenCalledWith({ file: '', fileUrl: '' })
  })

  it('más preguntas: muestra los pares cargados y uno vacío para el siguiente', () => {
    renderFields({
      id: 'faqs-1',
      type: 'faqs',
      props: { q1: '¿Hay estacionamiento?', a1: 'Sí.', q2: '¿Y comida?' },
    })
    expect(screen.getByRole('group', { name: 'landingBlockFaqItem 3' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'landingBlockFaqItem 4' })).toBeNull()
  })

  it('cómo pagar: el título y la bajada se pueden editar', () => {
    renderFields({ id: 'payments-1', type: 'payments', props: {} })
    expect(screen.getByLabelText('landingBlockTitle')).toBeTruthy()
    expect(screen.getByLabelText('landingBlockBody')).toBeTruthy()
  })
})
