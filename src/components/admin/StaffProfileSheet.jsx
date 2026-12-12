import { useId, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import AdminSheet from './AdminSheet.jsx'
import Button from '../ui/Button.jsx'
import { Field } from '../ui/FormFields.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { diffStaffProfile } from '../../services/staffAccessService.js'
import '../../styles/pages/admin-users.css'

/**
 * Corregir nombre y mail de un empleado (cuenta del panel o de Seguridad).
 * Sólo manda lo que cambió. `emailNote` explica qué pasa si cambia el mail,
 * que no es lo mismo en una cuenta del panel (se entra con él) que en una de
 * Seguridad (entra con su enlace).
 *
 * `onSubmit(changes)` resuelve con lo que la pantalla quiera mostrar después;
 * si rechaza, el error queda en la hoja.
 */
export default function StaffProfileSheet({
  user,
  eyebrow = null,
  emailNote,
  onSubmit,
  onClose,
}) {
  const { t } = useI18n()
  const formId = useId()
  const nameRef = useRef(null)
  const [name, setName] = useState(user?.name ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const changes = diffStaffProfile(user, { name, email })
  const emailChanged = changes.email !== undefined

  async function handleSubmit(event) {
    event.preventDefault()
    if (busy) return
    if (!changes.name && !changes.email) {
      onClose()
      return
    }
    if (changes.name !== undefined && changes.name.length < 3) {
      setError(t('admin.users.edit.nameTooShort'))
      return
    }
    if (emailChanged && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(changes.email)) {
      setError(t('admin.users.edit.emailInvalid'))
      return
    }
    setBusy(true)
    setError('')
    try {
      await onSubmit(changes)
    } catch (caught) {
      setError(
        caught?.status === 409
          ? t('admin.users.errorEmailTaken')
          : (caught?.body?.error ?? t('admin.users.edit.error')),
      )
      setBusy(false)
    }
  }

  return (
    <AdminSheet
      className="admin-users-sheet"
      eyebrow={eyebrow}
      icon={Pencil}
      title={t('admin.users.edit.title')}
      description={t('admin.users.edit.lead')}
      busy={busy}
      onClose={onClose}
      initialFocusRef={nameRef}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            {t('admin.users.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="gold" disabled={busy}>
            {busy ? t('admin.users.edit.saving') : t('admin.users.edit.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className="admin-users__form" onSubmit={handleSubmit} noValidate>
        <div className="admin-users__form-body">
          <div className="admin-users__form-col">
            <Field
              ref={nameRef}
              label={t('admin.users.name')}
              name="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
            />
            <Field
              label={t('admin.users.email')}
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="off"
            />
            {emailChanged && emailNote ? (
              <p className="admin-users__edit-note" role="note">
                {emailNote}
              </p>
            ) : null}
          </div>
        </div>
        {error ? (
          <p className="admin-users__form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </AdminSheet>
  )
}
