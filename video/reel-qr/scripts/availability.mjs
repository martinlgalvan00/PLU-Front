/**
 * Respuesta de /api/tickets/availability/pitbull-classic-2026 para las tomas:
 * los medios abiertos son los de producción el 10/12/2026 (transferencia y
 * efectivo en la sede, sin Mercado Pago). El alias es el público del checkout;
 * el CBU y el titular no se filman.
 */
export const AVAILABILITY = {
  availability: {
    event: { limit: 300, remaining: 61 },
    ticketTypes: ['pg1', 'pg2', 'en1', 'en2'].map((ticketTypeId) => ({
      ticketTypeId, limit: null, remaining: null, paymentChannels: null,
    })),
  },
  checkout: {
    ticketEnabled: true,
    eventTicketsEnabled: true,
    ticketManualEnabled: true,
    channels: { mercado_pago: false, bank_transfer: true, cash_pitbull: true, wise_transfer: false },
    bankTransfer: { alias: 'maximal.plu', cbu: null, holder: null },
    cashPayment: { place: 'La Troupé multieventos - Banfield · Buenos Aires', notes: null },
    bankTransferProfileId: null,
    mercadoPagoProfileId: null,
    mercadoPagoPublicKey: null,
  },
}
