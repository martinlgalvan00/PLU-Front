export default function FormSection({ className = '', id, step, title, description, children }) {
  return (
    <section
      className={['form-section-block', className].filter(Boolean).join(' ')}
      id={id}
      aria-labelledby={id ? `${id}-title` : undefined}
    >
      <header className="form-section-block__header">
        {step && <span className="form-section-block__step">{step}</span>}
        <div>
          <h2 className="form-section-block__title" id={id ? `${id}-title` : undefined}>
            {title}
          </h2>
          {description && <p className="form-section-block__desc">{description}</p>}
        </div>
      </header>
      <div className="form-section-block__body">{children}</div>
    </section>
  )
}
