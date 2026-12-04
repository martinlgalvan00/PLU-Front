import { usePaymentModal } from '../checkout/usePaymentModal.js'

/**
 * Comportamiento de diálogo modal para un panel que ya existe en el DOM (cajones
 * con `AnimatePresence`): foco inicial adentro, Tab atrapado, Escape, scroll de
 * la página bloqueado y foco devuelto a quien lo abrió. Se monta solo mientras
 * el panel está abierto, así el hook corre una vez por apertura.
 *
 * `display: contents` evita meter otra caja entre el panel y su contenido.
 */
export default function DialogFocusScope({ onClose, children }) {
  const panelRef = usePaymentModal(onClose)
  return (
    <div ref={panelRef} style={{ display: 'contents' }}>
      {children}
    </div>
  )
}
