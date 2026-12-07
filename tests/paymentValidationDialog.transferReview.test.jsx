import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import PaymentValidationDialog from '../src/components/admin/PaymentValidationDialog.jsx'

afterEach(() => {
  cleanup()
})

const TRANSFER = {
  type: 'payment',
  paymentId: 'pay-1',
  status: 'validacion_manual',
  hasProof: true,
  paymentProofPath: 'pay-1/1-comprobante.png',
  proofUrl: '/api/athletes/admin/payment-orders/pay-1/proof',
  subject: 'Atleta Prueba',
  detail: 'Afiliación anual · RORD-1',
  meta: '$ 30.000',
}

const CONTEXT = {
  order: {
    id: 'pay-1',
    amount: 30000,
    currency: 'ARS',
    createdAt: '2027-11-02T15:00:00Z',
    expiresAt: '2027-11-05T15:00:00Z',
  },
  event: null,
  duplicates: [
    {
      source: 'athlete',
      orderId: 'pay-0',
      status: 'cancelado',
      athleteName: 'Otra Persona',
      sameAthlete: false,
      flagged: true,
      uploadedAt: '2027-10-01T12:00:00Z',
    },
  ],
  history: { counts: { approved: 1, rejected: 0, cancelled: 0, flagged: 1, revoked: 0 }, recent: [] },
  account: { alias: 'plu.cobros', cbu: '0000003100000000000001', holder: 'PLU ARG' },
}

function renderDialog(props) {
  return render(
    <I18nProvider>
      <PaymentValidationDialog item={TRANSFER} onCancel={() => {}} {...props} />
    </I18nProvider>,
  )
}

describe('PaymentValidationDialog revisión de transferencias', () => {
  it('muestra el repetido, lo esperado y el historial al lado del comprobante', async () => {
    renderDialog({
      mode: 'validate',
      onConfirm: () => {},
      loadReviewContext: async () => CONTEXT,
    })

    expect(await screen.findByText('Este mismo archivo ya se subió en otra orden')).toBeTruthy()
    expect(screen.getByText('Otra Persona')).toBeTruthy()
    expect(screen.getByText('plu.cobros')).toBeTruthy()
    expect(screen.getByText('0000003100000000000001')).toBeTruthy()
    expect(screen.getByText('Ya tuvo un comprobante marcado como falso.')).toBeTruthy()
  })

  it('no aprueba una transferencia hasta tildar el checklist, y lo manda', async () => {
    const onConfirm = vi.fn()
    renderDialog({ mode: 'validate', onConfirm, loadReviewContext: async () => CONTEXT })
    await screen.findByText('plu.cobros')

    const approve = screen.getByRole('button', { name: 'Confirmar validación' })
    expect(approve.disabled).toBe(true)

    fireEvent.click(screen.getByLabelText('El monto del comprobante coincide con el esperado'))
    fireEvent.click(screen.getByLabelText('La cuenta destino es la de este cobro'))
    expect(approve.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('La fecha es posterior a la creación de la orden'))
    expect(approve.disabled).toBe(false)

    fireEvent.click(approve)
    expect(onConfirm).toHaveBeenCalledWith({
      checklist: { amount: true, recipient: true, date: true },
    })
  })

  it('sin análisis habilitado, la aprobación sigue como antes', () => {
    const onConfirm = vi.fn()
    renderDialog({ mode: 'validate', onConfirm })
    expect(screen.queryByText('Antes de aprobar, confirmá que:')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar validación' }))
    expect(onConfirm).toHaveBeenCalledWith()
  })

  it('marcar el comprobante falso pide motivo y lo entrega', async () => {
    const onFlagProof = vi.fn()
    const onCancelOrder = vi.fn()
    renderDialog({
      mode: 'validate',
      onConfirm: () => {},
      onCancelOrder,
      onFlagProof,
      loadReviewContext: async () => CONTEXT,
    })
    await screen.findByText('plu.cobros')

    fireEvent.click(screen.getByRole('button', { name: 'Marcar comprobante falso' }))
    const confirm = screen.getByRole('button', { name: 'Marcar como falso' })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Por qué es falso'), {
      target: { value: '  Captura editada  ' },
    })
    fireEvent.click(confirm)
    expect(onFlagProof).toHaveBeenCalledWith('Captura editada')
    expect(onCancelOrder).not.toHaveBeenCalled()
  })

  it('Escape cierra primero el formulario de la acción, no el diálogo', async () => {
    const onCancel = vi.fn()
    renderDialog({ mode: 'validate', onConfirm: () => {}, onCancel, onCancelOrder: () => {} })

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar orden' }))
    expect(screen.getByLabelText('Motivo de la cancelación')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByLabelText('Motivo de la cancelación')).toBeNull())
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('anular una aprobación se ofrece en lectura y puede marcar el comprobante', () => {
    const onRevokeApproval = vi.fn()
    renderDialog({ item: { ...TRANSFER, status: 'aprobado' }, mode: 'view', onRevokeApproval })

    fireEvent.click(screen.getByRole('button', { name: 'Anular aprobación' }))
    fireEvent.change(screen.getByLabelText('Motivo de la anulación'), {
      target: { value: 'La plata nunca llegó' },
    })
    fireEvent.click(screen.getByLabelText('Además, el comprobante es falso'))
    fireEvent.click(screen.getByRole('button', { name: 'Anular la aprobación' }))
    expect(onRevokeApproval).toHaveBeenCalledWith({
      reason: 'La plata nunca llegó',
      flagProof: true,
    })
  })
})
