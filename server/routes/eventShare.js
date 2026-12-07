import { Router } from 'express'
import { EVENT_LOGO_BUCKET, EVENT_MEDIA_BUCKET } from '../lib/supabaseAdmin.js'
import { OFFICIAL_APP_URL } from '../lib/deploymentEnvironment.js'

/**
 * Tarjeta para compartir la página de un evento.
 *
 * WhatsApp, Instagram, Facebook y compañía leen las meta `og:*` del HTML sin
 * ejecutar JavaScript, así que la SPA siempre les mostraba la tarjeta genérica
 * del sitio. `vercel.json` manda a esta ruta sólo a esos bots (por user-agent)
 * cuando piden `/evento/:slug`; las personas siguen recibiendo la SPA.
 *
 * Imagen: la portada de la landing, si no el logo del evento, si no el emblema
 * del sitio. Todo lo que viene de la base se escapa.
 */

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,119}$/
const DESCRIPTION_MAX = 200

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ESCAPES[char])
}

function siteOrigin(env) {
  const value = String(env.APP_URL ?? '')
    .trim()
    .replace(/\/+$/, '')
  return /^https?:\/\/[^/\s]+$/i.test(value) ? value : OFFICIAL_APP_URL
}

function clip(text, max) {
  const value = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value
}

function eventDate(startsAt) {
  const date = startsAt ? new Date(startsAt) : null
  if (!date || Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('es-AR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(date)
}

/** La descripción de la tarjeta: la bajada cargada o, si no, fecha y sede. */
function shareDescription(event) {
  const lead = event.rules?.landing?.slots?.heroLead || event.description
  if (lead) return clip(lead, DESCRIPTION_MAX)
  const place = [event.venue, event.location].filter(Boolean).join(' · ')
  return clip([eventDate(event.starts_at), place].filter(Boolean).join(' · '), DESCRIPTION_MAX)
}

function publicUrl(client, bucket, path) {
  if (!path) return null
  return client.storage.from(bucket).getPublicUrl(path).data?.publicUrl ?? null
}

export function renderShareHtml({ title, description, image, url, siteName }) {
  const tags = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', siteName],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ['property', 'og:url', url],
    ['property', 'og:image', image],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', title],
    ['name', 'twitter:description', description],
    ['name', 'twitter:image', image],
    ['name', 'description', description],
  ]
    .filter(([, , content]) => content)
    .map(([attr, key, content]) => `<meta ${attr}="${key}" content="${escapeHtml(content)}">`)
    .join('\n    ')
  return `<!doctype html>
<html lang="es-AR">
  <head>
    <meta charset="utf-8">
    <title>${escapeHtml(title)}</title>
    ${tags}
    <link rel="canonical" href="${escapeHtml(url)}">
  </head>
  <body>
    <a href="${escapeHtml(url)}">${escapeHtml(title)}</a>
  </body>
</html>
`
}

export function createEventShareRoutes({ getSupabaseAdmin, env = process.env } = {}) {
  const router = Router()

  router.get('/evento/:slug', async (req, res) => {
    const origin = siteOrigin(env)
    const slug = String(req.params.slug ?? '').toLowerCase()
    const siteName = 'PLU Argentina'
    const fallback = {
      title: 'PLU Argentina — Powerlifting United',
      description: 'Calendario, inscripciones y resultados de Powerlifting United Argentina.',
      image: `${origin}/brand/plu-argentina-emblem.png`,
      url: `${origin}/calendario`,
      siteName,
    }
    res.set('Content-Type', 'text/html; charset=utf-8')
    res.set('X-Robots-Tag', 'noindex')

    if (!SLUG_PATTERN.test(slug)) {
      res.status(404).send(renderShareHtml(fallback))
      return
    }
    try {
      const client = getSupabaseAdmin()
      const { data: event, error } = await client
        .from('events')
        .select('slug, title, description, venue, location, starts_at, published, logo_path, rules')
        .eq('slug', slug)
        .maybeSingle()
      if (error) throw error
      if (!event || event.published !== true) {
        res.status(404).send(renderShareHtml(fallback))
        return
      }
      const image =
        publicUrl(client, EVENT_MEDIA_BUCKET, event.rules?.landing?.slots?.heroImagePath) ??
        publicUrl(client, EVENT_LOGO_BUCKET, event.logo_path) ??
        fallback.image
      res.set('Cache-Control', 'public, max-age=300, s-maxage=300')
      res.send(
        renderShareHtml({
          title: clip(event.title, 120) || fallback.title,
          description: shareDescription(event) || fallback.description,
          image,
          url: `${origin}/evento/${encodeURIComponent(event.slug)}`,
          siteName,
        }),
      )
    } catch {
      // La tarjeta genérica es mejor que un error: el link se comparte igual.
      res.set('Cache-Control', 'no-store')
      res.status(200).send(renderShareHtml(fallback))
    }
  })

  return router
}
