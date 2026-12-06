import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { z } from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { LANDING_BLOCK_COMPONENTS } from '../src/components/events/landing-blocks/index.js'
import {
  isSafeLandingFilePath,
  isSafeLandingSocialHref,
  layoutPayloadForMerge,
  normalizeLandingBlocks,
  withLandingBlockImageUrls,
} from '../src/lib/eventLandingLayout.js'
import { buildLandingLayoutSchema } from '../src/lib/schemas/landingLayoutSchema.js'

afterEach(cleanup)

const schema = buildLandingLayoutSchema(z)
const t = (key, params = {}) =>
  ({
    'pages.events.landingGalleryOpen': `Ampliar la foto ${params.n} de ${params.total}`,
    'pages.events.landingGalleryDialog': 'Fotos del evento',
    'pages.events.landingGalleryClose': 'Cerrar',
    'pages.events.landingGalleryPrev': 'Foto anterior',
    'pages.events.landingGalleryNext': 'Foto siguiente',
    'pages.events.landingGalleryCount': `${params.n} de ${params.total}`,
    'pages.events.landingSponsorLink': `${params.name} (se abre en otra pestaña)`,
    'pages.events.landingSocialTitle': 'Seguí el torneo',
    'pages.events.landingSocialLink': `${params.network} (se abre en otra pestaña)`,
    'pages.events.landingSocial_instagram': 'Instagram',
    'pages.events.landingSocial_website': 'Sitio web',
    'pages.events.landingDocumentDefaultLabel': 'Descargar PDF',
    'pages.events.landingFaqTitle': 'Preguntas frecuentes',
  })[key] ?? key

function renderBlock(block) {
  const Component = LANDING_BLOCK_COMPONENTS[block.type]
  return render(<Component block={block} ctx={{ t }} />)
}

/** Normaliza un bloque propio junto a la portada y devuelve sólo ese bloque. */
function normalized(block) {
  return normalizeLandingBlocks([{ id: 'hero', type: 'hero' }, block]).find(
    (item) => item.id === block.id,
  )
}

describe('modelo: sponsors, redes, documento y más preguntas', () => {
  it('las redes sólo aceptan https (nunca una ruta interna ni http)', () => {
    expect(isSafeLandingSocialHref('https://instagram.com/virtus')).toBe(true)
    expect(isSafeLandingSocialHref('http://instagram.com/virtus')).toBe(false)
    expect(isSafeLandingSocialHref('/calendario')).toBe(false)
    expect(isSafeLandingSocialHref('javascript:alert(1)')).toBe(false)
  })

  it('el documento sólo acepta una ruta segura que termina en .pdf', () => {
    expect(isSafeLandingFilePath('evento/doc-1.pdf')).toBe(true)
    expect(isSafeLandingFilePath('evento/doc-1.png')).toBe(false)
    expect(isSafeLandingFilePath('../doc.pdf')).toBe(false)
  })

  it('al guardar descarta el link inseguro de un sponsor y la red sin https', () => {
    const payload = layoutPayloadForMerge({
      blocks: [
        { id: 'hero', type: 'hero' },
        {
          id: 'sponsors-1',
          type: 'sponsors',
          props: {
            path1: 'e/1.png',
            name1: '  Barras Sur  ',
            link1: 'javascript:alert(1)',
            link2: 'https://ok.example',
          },
        },
        {
          id: 'social-1',
          type: 'social',
          props: { instagram: 'http://instagram.com/x', website: 'https://virtus.example' },
        },
      ],
    })
    const sponsors = payload.blocks.find((block) => block.id === 'sponsors-1').props
    const social = payload.blocks.find((block) => block.id === 'social-1').props
    expect(sponsors.name1).toBe('Barras Sur')
    expect(sponsors.link1 ?? '').toBe('')
    expect(sponsors.link2).toBe('https://ok.example')
    expect(social.instagram ?? '').toBe('')
    expect(social.website).toBe('https://virtus.example')
    expect(schema.safeParse(payload).success).toBe(true)
  })

  it('el esquema rechaza una red sin https y un documento que no es PDF', () => {
    const social = { id: 'social-1', type: 'social', props: { youtube: '/videos' } }
    const doc = { id: 'document-1', type: 'document', props: { file: 'e/doc.png' } }
    expect(schema.safeParse({ blocks: [social] }).success).toBe(false)
    expect(schema.safeParse({ blocks: [doc] }).success).toBe(false)
  })

  it('la URL del PDF no se guarda y se resuelve al leer', () => {
    const block = normalized({
      id: 'document-1',
      type: 'document',
      props: { file: 'e/doc-1.pdf', fileUrl: 'https://cdn.example/e/doc-1.pdf' },
    })
    const payload = layoutPayloadForMerge({ blocks: [{ id: 'hero', type: 'hero' }, block] })
    const saved = payload.blocks.find((item) => item.id === 'document-1').props
    expect(saved.file).toBe('e/doc-1.pdf')
    expect(saved).not.toHaveProperty('fileUrl')

    const rules = withLandingBlockImageUrls(
      { landing: { layout: { blocks: [{ ...block, props: saved }] } } },
      (path) => `https://cdn.example/${path}`,
    )
    expect(rules.landing.layout.blocks[0].props.fileUrl).toBe('https://cdn.example/e/doc-1.pdf')
  })

  it('más preguntas admite hasta diez pares', () => {
    const props = Object.fromEntries(
      Array.from({ length: 11 }, (_, index) => [`q${index + 1}`, `¿Pregunta ${index + 1}?`]),
    )
    const block = normalized({ id: 'faqs-1', type: 'faqs', props })
    expect(block.props.q10).toBe('¿Pregunta 10?')
    expect(block.props).not.toHaveProperty('q11')
  })
})

describe('render público', () => {
  it('cada sponsor usa su nombre como texto alternativo y, con link, lleva a su sitio', () => {
    renderBlock({
      id: 'sponsors-1',
      type: 'sponsors',
      props: {
        url1: 'https://cdn/1.png',
        name1: 'Barras Sur',
        link1: 'https://barras.example',
        url2: 'https://cdn/2.png',
        name2: 'Discos Norte',
      },
    })
    const link = screen.getByRole('link', { name: 'Barras Sur (se abre en otra pestaña)' })
    expect(link.getAttribute('href')).toBe('https://barras.example')
    expect(link.getAttribute('rel')).toBe('noreferrer noopener')
    expect(screen.getByAltText('Discos Norte').closest('a')).toBeNull()
  })

  it('un sponsor con link y sin nombre se anuncia por su dominio', () => {
    renderBlock({
      id: 'sponsors-1',
      type: 'sponsors',
      props: { url1: 'https://cdn/1.png', link1: 'https://www.barras.example/tienda' },
    })
    expect(
      screen.getByRole('link', { name: 'barras.example (se abre en otra pestaña)' }),
    ).toBeTruthy()
  })

  it('la galería amplía la foto, recorre con flechas y cierra con Escape', () => {
    renderBlock({
      id: 'gallery-1',
      type: 'gallery',
      props: {
        url1: 'https://cdn/1.webp',
        alt1: 'Sentadilla de apertura',
        url2: 'https://cdn/2.webp',
        alt2: 'Podio femenino',
      },
    })
    const opener = screen.getByRole('button', { name: 'Ampliar la foto 2 de 2' })
    opener.focus()
    fireEvent.click(opener)

    const dialog = screen.getByRole('dialog', { name: 'Fotos del evento' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cerrar' }))
    expect(dialog.querySelector('.lb-lightbox__image').getAttribute('alt')).toBe('Podio femenino')
    expect(dialog.textContent).toContain('2 de 2')

    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(dialog.querySelector('.lb-lightbox__image').getAttribute('alt')).toBe(
      'Sentadilla de apertura',
    )
    expect(dialog.textContent).toContain('1 de 2')

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('las redes muestran la cuenta leída del link y abren en otra pestaña', () => {
    renderBlock({
      id: 'social-1',
      type: 'social',
      props: {
        instagram: 'https://www.instagram.com/virtus.fitness/',
        website: 'https://www.virtus.example/torneo',
      },
    })
    expect(screen.getByRole('heading', { name: 'Seguí el torneo' })).toBeTruthy()
    const instagram = screen.getByRole('link', { name: 'Instagram (se abre en otra pestaña)' })
    expect(instagram.textContent).toContain('@virtus.fitness')
    expect(instagram.getAttribute('target')).toBe('_blank')
    expect(
      screen.getByRole('link', { name: 'Sitio web (se abre en otra pestaña)' }).textContent,
    ).toContain('virtus.example')
  })

  it('una red sin https no se dibuja; sin redes válidas el bloque no ocupa lugar', () => {
    const { container } = renderBlock({
      id: 'social-1',
      type: 'social',
      props: { instagram: 'http://instagram.com/x' },
    })
    expect(container.innerHTML).toBe('')
  })

  it('el documento ofrece el PDF con el texto cargado o el de siempre', () => {
    renderBlock({
      id: 'document-1',
      type: 'document',
      props: { title: 'Reglamento', fileUrl: 'https://cdn/doc.pdf' },
    })
    const link = screen.getByRole('link', { name: /Descargar PDF/ })
    expect(link.getAttribute('href')).toBe('https://cdn/doc.pdf')
    expect(link.getAttribute('rel')).toBe('noreferrer noopener')
  })

  it('sin PDF subido el documento no se dibuja', () => {
    const { container } = renderBlock({
      id: 'document-1',
      type: 'document',
      props: { title: 'Reglamento' },
    })
    expect(container.innerHTML).toBe('')
  })

  it('más preguntas publica sólo los pares completos, cada uno desplegable', () => {
    const { container } = renderBlock({
      id: 'faqs-1',
      type: 'faqs',
      props: {
        q1: '¿Hay estacionamiento?',
        a1: 'Sí, en la calle lateral.',
        q2: '¿Puedo llevar mi barra?',
        q3: '',
        a3: 'Respuesta sin pregunta',
      },
    })
    const items = container.querySelectorAll('details')
    expect(items).toHaveLength(1)
    expect(items[0].querySelector('summary').textContent).toContain('¿Hay estacionamiento?')
    expect(screen.getByRole('heading', { name: 'Preguntas frecuentes' })).toBeTruthy()
  })
})
