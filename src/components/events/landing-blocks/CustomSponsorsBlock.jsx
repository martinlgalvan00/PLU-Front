import {
  customBlockImageKeys,
  imageUrlKey,
  isSafeLandingHref,
} from '../../../lib/eventLandingLayout.js'
import BlockShell from './BlockShell.jsx'

/** El dominio del link, para nombrar un logo que no trae nombre. */
function hostOf(href) {
  try {
    return new URL(href).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * Sponsors: los logos sobre una banda neutra, sin competir con el evento. El
 * nombre es el texto alternativo del logo; con link, el logo lleva a su sitio.
 */
export default function CustomSponsorsBlock({ block, ctx }) {
  const props = block.props ?? {}
  const sponsors = customBlockImageKeys('sponsors')
    .map((pathKey, index) => {
      const link = props[`link${index + 1}`]
      return {
        url: props[imageUrlKey(pathKey)],
        name: props[`name${index + 1}`] ?? '',
        link: link && /^https:\/\//i.test(link) && isSafeLandingHref(link) ? link : '',
      }
    })
    .filter((sponsor) => sponsor.url)
  if (sponsors.length === 0) return null
  return (
    <BlockShell id={block.id} type="sponsors" title={props.title || undefined}>
      <ul
        className="lb-sponsors"
        aria-label={props.title ? undefined : ctx?.t?.('pages.events.landingSponsorsTitle')}
      >
        {sponsors.map(({ url, name, link }) => {
          const logo = <img alt={name} className="lb-sponsors__logo" loading="lazy" src={url} />
          return (
            <li key={url}>
              {link ? (
                <a
                  className="lb-sponsors__link"
                  href={link}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={ctx?.t?.('pages.events.landingSponsorLink', {
                    name: name || hostOf(link),
                  })}
                >
                  {logo}
                </a>
              ) : (
                logo
              )}
            </li>
          )
        })}
      </ul>
    </BlockShell>
  )
}
