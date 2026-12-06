import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSupabaseTestClient } from './helpers/supabaseTestClient.js'

/**
 * Sponsors con nombre y link, galería con descripción por foto, redes,
 * documento PDF y más preguntas: la RPC del layout guarda cada clave con su
 * tope y su regla, y descarta las claves de otro tipo de bloque.
 */

const admin = createSupabaseTestClient()
let slug
let eventId

beforeAll(async () => {
  const startsAt = new Date(Date.now() + 30 * 86400000)
  const { data, error } = await admin
    .from('events')
    .insert({
      slug: `landing-blocks-${randomUUID()}`,
      title: 'Landing Blocks Event',
      venue: 'Test',
      location: 'Test',
      starts_at: startsAt.toISOString(),
      ends_at: new Date(startsAt.getTime() + 86400000).toISOString(),
      published: false,
      status: 'cupos_limitados',
      rules: {},
    })
    .select('id, slug')
    .single()
  if (error) throw new Error(error.message)
  slug = data.slug
  eventId = data.id
})

afterAll(async () => {
  if (eventId) await admin.from('events').delete().eq('id', eventId)
})

function merge(blocks) {
  return admin.rpc('staff_merge_event_landing_layout', {
    p_slug: slug,
    p_layout: { blocks: [{ id: 'hero', type: 'hero', visible: true }, ...blocks] },
  })
}

async function savedBlock(id) {
  const { data, error } = await admin.from('events').select('rules').eq('id', eventId).single()
  if (error) throw new Error(error.message)
  return data.rules.landing.layout.blocks.find((block) => block.id === id)
}

describe('staff_merge_event_landing_layout: bloques nuevos', () => {
  it('guarda sponsors con nombre y link, y descarta claves de otro tipo', async () => {
    const { error } = await merge([
      {
        id: 'sponsors-1',
        type: 'sponsors',
        props: {
          path1: 'e/1.png',
          name1: 'Barras Sur',
          link1: 'https://barras.example',
          q1: 'no es de este bloque',
        },
      },
    ])
    expect(error).toBeNull()
    const block = await savedBlock('sponsors-1')
    expect(block.props).toEqual({
      path1: 'e/1.png',
      name1: 'Barras Sur',
      link1: 'https://barras.example',
    })
  })

  it('guarda la descripción de cada foto de la galería', async () => {
    const { error } = await merge([
      { id: 'gallery-1', type: 'gallery', props: { path1: 'e/1.webp', alt1: 'Podio' } },
    ])
    expect(error).toBeNull()
    expect((await savedBlock('gallery-1')).props).toEqual({ path1: 'e/1.webp', alt1: 'Podio' })
  })

  it('guarda redes, documento y diez preguntas', async () => {
    const faqs = Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [
        [`q${index + 1}`, `¿Pregunta ${index + 1}?`],
        [`a${index + 1}`, `Respuesta ${index + 1}`],
      ]).flat(),
    )
    const { error } = await merge([
      {
        id: 'social-1',
        type: 'social',
        props: { instagram: 'https://instagram.com/virtus', website: 'https://virtus.example' },
      },
      { id: 'document-1', type: 'document', props: { title: 'Reglamento', file: 'e/doc-1.pdf' } },
      { id: 'faqs-1', type: 'faqs', props: faqs },
    ])
    expect(error).toBeNull()
    expect((await savedBlock('social-1')).props.instagram).toBe('https://instagram.com/virtus')
    expect((await savedBlock('document-1')).props.file).toBe('e/doc-1.pdf')
    expect((await savedBlock('faqs-1')).props.a10).toBe('Respuesta 10')
  })

  it.each([
    ['una red sin https', { id: 'social-1', type: 'social', props: { youtube: '/videos' } }],
    [
      'un link de sponsor inseguro',
      {
        id: 'sponsors-1',
        type: 'sponsors',
        props: { path1: 'e/1.png', link1: 'javascript:alert(1)' },
      },
    ],
    [
      'un documento que no es PDF',
      { id: 'document-1', type: 'document', props: { file: 'e/x.png' } },
    ],
    ['un documento con ..', { id: 'document-1', type: 'document', props: { file: '../x.pdf' } }],
    [
      'una respuesta demasiado larga',
      { id: 'faqs-1', type: 'faqs', props: { q1: '¿?', a1: 'x'.repeat(401) } },
    ],
  ])('rechaza %s', async (_label, block) => {
    const { error } = await merge([block])
    expect(error?.code).toBe('PLU01')
  })

  it('el bucket de la landing acepta PDF', async () => {
    const { data, error } = await admin.storage.getBucket('event-media')
    expect(error).toBeNull()
    expect(data.allowed_mime_types).toContain('application/pdf')
  })
})
