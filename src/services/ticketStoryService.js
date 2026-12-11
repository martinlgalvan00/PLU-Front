import { formatStoryDateRange, storyCardFilename, storyCountdown, storyShareOpen } from './storyCardService.js'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Una historia "Tengo mi entrada" por evento que todavía no pasó. Es pública:
 * fecha, sede y el tipo de entrada, nunca el QR ni el código (el QR de
 * ingreso no va a redes).
 */
export function ticketStoryDesigns(
  wallets,
  { events = [], holderName = '', locale = 'es', t, now = Date.now() },
) {
  const seen = new Set()
  const designs = []
  for (const wallet of wallets ?? []) {
    const event = wallet.event
    if (!event?.title) continue
    const key = event.slug ?? event.title
    if (seen.has(key)) continue
    const catalog = events.find((item) => event.slug && item.slug === event.slug)
    const startsAt = event.date ?? catalog?.startsAt ?? catalog?.dateISO ?? null
    const endsAt = catalog?.endsAt ?? null
    const last = Date.parse(endsAt ?? startsAt ?? '')
    if (Number.isFinite(last) && last + DAY_MS < now) continue
    // Se habilita un mes antes del evento (storyShareOpen).
    if (!storyShareOpen(startsAt, now)) continue
    seen.add(key)
    const year = new Date(Number.isFinite(last) ? last : now).getFullYear()
    const ticket = wallet.tickets?.[0]
    designs.push({
      id: `ticket-${key}`,
      label: t('shareStory.ticketLabel', { event: event.title }),
      caption: t('shareStory.ticketCaption'),
      filename: storyCardFilename('ticket', holderName, event.slug ?? event.title),
      shareText: t('shareStory.ticketShareText', { event: event.title }),
      data: {
        kind: 'ticket',
        athleteName: holderName,
        eventSlug: event.slug,
        event: {
          title: event.title,
          dateLine: formatStoryDateRange(startsAt, endsAt, locale),
          place: [event.venue ?? catalog?.venue, catalog?.location].filter(Boolean).join(' · '),
          detail: ticket?.credentialLabel || ticket?.ticketTypeName || '',
          countdown: storyCountdown(startsAt, endsAt, { t, now }),
        },
        labels: {
          brandTop: t('shareStory.brandTop'),
          brandBottom: t('shareStory.brandBottom'),
          season: t('shareStory.season', { year }),
          footerLeft: t('shareStory.footerLeft'),
          footerRight: t('shareStory.footerRight'),
          eyebrow: t('shareStory.ticketEyebrow'),
        },
      },
    })
  }
  return designs.slice(0, 3)
}
