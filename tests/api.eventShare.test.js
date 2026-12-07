import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import express from 'express'
import { describe, expect, it, vi } from 'vitest'
import { createEventShareRoutes, escapeHtml } from '../server/routes/eventShare.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * La tarjeta para compartir /evento/:slug: los bots de vista previa (WhatsApp,
 * Facebook…) no corren JS y sin esto veían la tarjeta genérica del sitio.
 */

const BASE_EVENT = {
  slug: 'barbell-submission-2027',
  title: 'Barbell Submission',
  description: 'Clasificatorio al nacional 2027',
  venue: 'Virtus fitness',
  location: 'Berazategui / Buenos Aires',
  starts_at: '2027-03-06T17:41:00.000Z',
  published: true,
  logo_path: 'barbell/logo.png',
  rules: { landing: { slots: {} } },
}

function supabaseWith(event, { error = null } = {}) {
  const eq = vi.fn(() => query)
  const query = {
    select: () => query,
    eq,
    maybeSingle: async () => ({ data: event, error }),
  }
  return {
    eq,
    client: {
      from: vi.fn(() => query),
      storage: {
        from: (bucket) => ({
          getPublicUrl: (path) => ({
            data: { publicUrl: `https://cdn.example/${bucket}/${path}` },
          }),
        }),
      },
    },
  }
}

async function get(event, path, options) {
  const supabase = supabaseWith(event, options)
  const app = express()
  app.use(
    createEventShareRoutes({
      getSupabaseAdmin: () => supabase.client,
      env: { APP_URL: 'https://www.example.ar' },
    }),
  )
  const server = await listen(app)
  try {
    const response = await fetch(`${server.url}${path}`)
    return { response, html: await response.text(), supabase }
  } finally {
    await server.close()
  }
}

describe('GET /evento/:slug (tarjeta para compartir)', () => {
  it('arma título, bajada, URL canónica y usa el logo cuando no hay portada', async () => {
    const { response, html } = await get(BASE_EVENT, '/evento/barbell-submission-2027')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(html).toContain('<meta property="og:title" content="Barbell Submission">')
    expect(html).toContain(
      '<meta property="og:description" content="Clasificatorio al nacional 2027">',
    )
    expect(html).toContain(
      '<meta property="og:url" content="https://www.example.ar/evento/barbell-submission-2027">',
    )
    expect(html).toContain('content="https://cdn.example/event-logos/barbell/logo.png"')
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">')
  })

  it('la portada de la landing le gana al logo', async () => {
    const event = {
      ...BASE_EVENT,
      rules: { landing: { slots: { heroImagePath: 'barbell/hero.webp' } } },
    }
    const { html } = await get(event, '/evento/barbell-submission-2027')
    expect(html).toContain('og:image" content="https://cdn.example/event-media/barbell/hero.webp"')
  })

  it('sin bajada ni descripción describe con fecha y sede', async () => {
    const { html } = await get(
      { ...BASE_EVENT, description: '', logo_path: null },
      '/evento/barbell-submission-2027',
    )
    expect(html).toMatch(/og:description" content="6 de marzo de 2027 · Virtus fitness/)
    expect(html).toContain(
      'og:image" content="https://www.example.ar/brand/plu-argentina-emblem.png"',
    )
  })

  it('escapa lo que viene de la base', async () => {
    const event = { ...BASE_EVENT, title: '"><script>alert(1)</script>' }
    const { html } = await get(event, '/evento/barbell-submission-2027')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&quot;&gt;&lt;script&gt;')
    expect(escapeHtml(`<a href='x'>&`)).toBe('&lt;a href=&#39;x&#39;&gt;&amp;')
  })

  it('un evento sin publicar o inexistente da la tarjeta genérica con 404', async () => {
    const draft = await get({ ...BASE_EVENT, published: false }, '/evento/barbell-submission-2027')
    expect(draft.response.status).toBe(404)
    expect(draft.html).not.toContain('Barbell Submission')
    expect(draft.html).toContain('PLU Argentina')

    const missing = await get(null, '/evento/no-existe')
    expect(missing.response.status).toBe(404)
  })

  it('un slug con caracteres raros no llega a la base', async () => {
    const { response, supabase } = await get(BASE_EVENT, '/evento/%3Cscript%3E')
    expect(response.status).toBe(404)
    expect(supabase.eq).not.toHaveBeenCalled()
  })

  it('si la base falla, igual responde la tarjeta genérica', async () => {
    const { response, html } = await get(null, '/evento/barbell-submission-2027', {
      error: { message: 'timeout' },
    })
    expect(response.status).toBe(200)
    expect(html).toContain('PLU Argentina')
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})

describe('vercel.json', () => {
  const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'))
  const index = config.rewrites.findIndex((rule) => rule.source === '/evento/:slug')
  const rule = config.rewrites[index]

  it('sólo los bots de vista previa van a la tarjeta, antes de la SPA', () => {
    const spa = config.rewrites.findIndex((item) => item.destination === '/index.html')
    expect(index).toBeGreaterThan(-1)
    expect(index).toBeLessThan(spa)
    expect(rule.destination).toBe('/api/index')
    const pattern = new RegExp(rule.has[0].value)
    expect(rule.has[0].key).toBe('user-agent')
    expect(pattern.test('WhatsApp/2.23.20.0 A')).toBe(true)
    expect(pattern.test('facebookexternalhit/1.1')).toBe(true)
    // Una persona en el navegador (o en el navegador de Instagram) sigue en la SPA.
    expect(
      pattern.test(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Instagram 300.0',
      ),
    ).toBe(false)
    expect(pattern.test('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0')).toBe(false)
  })
})
