import { ChevronDown } from 'lucide-react'
import { LANDING_BLOCK_LIMITS } from '../../../lib/eventLandingLayout.js'
import BlockShell from './BlockShell.jsx'

/**
 * Más preguntas frecuentes: hasta diez, cada una se despliega. Sólo los pares
 * completos; uno a medio cargar no se publica.
 */
export default function CustomFaqsBlock({ block, ctx }) {
  const { t } = ctx
  const props = block.props ?? {}
  const items = Array.from({ length: LANDING_BLOCK_LIMITS.faqItems }, (_, index) => ({
    n: index + 1,
    question: props[`q${index + 1}`]?.trim() ?? '',
    answer: props[`a${index + 1}`]?.trim() ?? '',
  })).filter((item) => item.question && item.answer)
  if (items.length === 0) return null
  return (
    <BlockShell id={block.id} type="faqs" title={props.title || t('pages.events.landingFaqTitle')}>
      <div className="lb-faq lb-faq--toggle">
        {items.map((item) => (
          <details key={item.n}>
            <summary>
              <span>{item.question}</span>
              <ChevronDown size={18} aria-hidden />
            </summary>
            <p>{item.answer}</p>
          </details>
        ))}
      </div>
    </BlockShell>
  )
}
