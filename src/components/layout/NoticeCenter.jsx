import { ArrowRight, CheckCheck, MessageCircleQuestion, Shirt, UserRoundPen } from 'lucide-react'
import {
  ACCOUNT_MEMBERSHIP_TAB,
  ACCOUNT_SHIRT_STEP,
  revealAccountStep,
} from '../../lib/navigation.js'
import '../../styles/components/notice-center.css'

/**
 * Avisos de la federación para la persona logueada. Un solo dibujo para la
 * campana (desktop) y el menú "Más" (mobile): cada aviso con su ícono, qué
 * pasa, qué hacer y una acción; sin avisos, un estado tranquilo de "al día".
 *
 * `titleId` va en el primer título: el contenedor lo usa en aria-labelledby.
 */
export default function NoticeCenter({
  coachQuestionPending = false,
  profileNotice = null,
  profileNoticeUnread = false,
  fieldLabels = '',
  shirtSeasons = [],
  onNavigate,
  t,
  titleId,
  variant = 'menu',
}) {
  const items = []
  if (coachQuestionPending) {
    items.push({
      key: 'coach',
      icon: MessageCircleQuestion,
      title: t('account.coachQuestion.title'),
      lead: t('account.personalData.coachVerify'),
      action: t('account.coachQuestion.navAction'),
      unread: true,
    })
  }
  if (profileNotice) {
    items.push({
      key: 'profile',
      icon: UserRoundPen,
      title: t('account.profileNotice.title'),
      lead: t('account.profileNotice.lead', { fields: fieldLabels || '—' }),
      message: profileNotice.message,
      action: t('account.profileNotice.action'),
      unread: profileNoticeUnread,
    })
  }
  if (shirtSeasons.length) {
    items.push({
      key: 'shirt',
      icon: Shirt,
      title: t('account.shirtNotice.title'),
      lead: t('account.shirtNotice.lead', { season: shirtSeasons.join(' / ') }),
      action: t('account.shirtNotice.action'),
      unread: true,
      open: () => {
        onNavigate?.('profile', { tab: ACCOUNT_MEMBERSHIP_TAB })
        revealAccountStep(ACCOUNT_SHIRT_STEP, { timeoutMs: 6000 })
      },
    })
  }

  return (
    <div className={`notice-center notice-center--${variant}`}>
      <div className="notice-center__head">
        <p className="notice-center__eyebrow">{t('nav.notices')}</p>
        {items.length ? (
          <span className="notice-center__count" aria-hidden>
            {items.length}
          </span>
        ) : null}
      </div>

      {items.length ? (
        <ul className="notice-center__list">
          {items.map(({ key, icon: Icon, title, lead, message, action, unread, open }, index) => (
            <li key={key} className={`notice-center__item${unread ? ' is-unread' : ''}`}>
              <span className="notice-center__icon" aria-hidden>
                <Icon size={18} strokeWidth={1.8} />
              </span>
              <div className="notice-center__copy">
                <h2 id={index === 0 ? titleId : undefined} className="notice-center__title">
                  {title}
                </h2>
                <p className="notice-center__lead">{lead}</p>
                {message ? <p className="notice-center__message">{message}</p> : null}
                <button
                  type="button"
                  className="notice-center__action"
                  onClick={open ?? (() => onNavigate?.('profile'))}
                >
                  {action}
                  <ArrowRight size={14} aria-hidden />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="notice-center__empty">
          <span className="notice-center__empty-icon" aria-hidden>
            <CheckCheck size={20} strokeWidth={1.8} />
          </span>
          <h2 id={titleId} className="notice-center__title">
            {t('nav.noticesEmptyTitle')}
          </h2>
          <p className="notice-center__lead">{t('nav.noticesEmpty')}</p>
        </div>
      )}
    </div>
  )
}
