import { ArrowUpRight } from 'lucide-react'
import { isSafeLandingSocialHref, LANDING_SOCIAL_KEYS } from '../../../lib/eventLandingLayout.js'
import BlockShell from './BlockShell.jsx'

/** Lo que se lee del link: `instagram.com/virtus` → `@virtus`, la web por su dominio. */
function displayOf(network, href) {
  try {
    const url = new URL(href)
    const host = url.hostname.replace(/^www\./, '')
    const handle = url.pathname.split('/').filter(Boolean)[0] ?? ''
    if (network === 'website' || !handle) return host
    return handle.startsWith('@') ? handle : `@${handle}`
  } catch {
    return href
  }
}

/** Redes del torneo: una lista de links, cada uno con la red y la cuenta. */
export default function CustomSocialBlock({ block, ctx }) {
  const { t } = ctx
  const props = block.props ?? {}
  const links = LANDING_SOCIAL_KEYS.filter(
    (key) => props[key] && isSafeLandingSocialHref(props[key]),
  ).map((key) => ({ key, href: props[key] }))
  if (links.length === 0) return null
  return (
    <BlockShell
      id={block.id}
      type="social"
      title={props.title || t('pages.events.landingSocialTitle')}
    >
      <ul className="lb-social">
        {links.map(({ key, href }) => {
          const network = t(`pages.events.landingSocial_${key}`)
          return (
            <li key={key}>
              <a
                href={href}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={t('pages.events.landingSocialLink', { network })}
              >
                <span className="lb-social__network">{network}</span>
                <span className="lb-social__handle">{displayOf(key, href)}</span>
                <ArrowUpRight size={18} aria-hidden />
              </a>
            </li>
          )
        })}
      </ul>
    </BlockShell>
  )
}
