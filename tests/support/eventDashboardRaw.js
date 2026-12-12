/** Tablas crudas de un evento chico, con los casos borde del tablero. */
export const UUID = '660583de-002b-4408-aa10-94fc4f521f0b'

export const RAW = {
  event: {
    id: 'ev1',
    slug: 'pitbull-classic-2026',
    title: 'Pitbull Classic',
    starts_at: '2026-12-12T11:00:00Z',
    ends_at: '2026-12-13T23:00:00Z',
  },
  days: [
    { id: 'd2', day_index: 1, label: 'Día 2', date: '2026-12-13' },
    { id: 'd1', day_index: 0, label: 'Día 1', date: '2026-12-12' },
  ],
  ticketTypes: [
    { id: 'tt1', name: 'PÚBLICO GENERAL 1 DÍA (Incluye el ingreso solamente para un día del evento)' },
    { id: 'tt2', name: 'ENTRENADOR 2 DÍAS (Incluye el ingreso los dos días del evento)' },
    { id: 'tt3', name: 'Menor' },
  ],
  ticketTypeDays: [
    { ticket_type_id: 'tt1', event_day_id: 'd1' },
    { ticket_type_id: 'tt1', event_day_id: 'd2' },
    { ticket_type_id: 'tt2', event_day_id: 'd1' },
    { ticket_type_id: 'tt2', event_day_id: 'd2' },
  ],
  orders: [
    {
      id: 'o1',
      reference: 'ORD-1',
      buyer_name: 'Ana Compradora',
      created_at: '2026-12-01T15:00:00Z',
      approved_at: '2026-12-02T15:00:00Z',
      manual_payment_channel: 'bank_transfer',
      provider: 'manual',
      status: 'aprobado',
      amount: 40000,
      currency: 'ARS',
    },
    {
      id: 'o2',
      reference: 'ORD-2',
      buyer_name: 'Beto',
      created_at: '2026-12-05T02:30:00Z', // 04/12 23:30 en Buenos Aires
      approved_at: null,
      manual_payment_channel: null,
      provider: 'mercado_pago',
      status: 'reembolsado',
      amount: 15000,
      currency: 'ars',
    },
    {
      id: 'o3',
      reference: 'ORD-3',
      buyer_name: 'Carla',
      created_at: '2026-12-06T15:00:00Z',
      approved_at: null,
      manual_payment_channel: 'cash_pitbull',
      provider: 'manual',
      status: 'pendiente',
      amount: 15000,
      currency: 'ARS',
    },
  ],
  tickets: [
    // Juego de 2 QR: cuenta una vez.
    { id: 't1', ticket_code: 'PIT-0001', order_id: 'o1', attendee_name: 'Ana', ticket_type_id: 'tt2', status: 'pagada', unit_price: 25000, bundle_id: 'b1', is_primary_credential: true },
    { id: 't1b', ticket_code: 'PIT-0001-B', order_id: 'o1', attendee_name: 'Ana', ticket_type_id: 'tt2', status: 'pagada', unit_price: 0, bundle_id: 'b1', is_primary_credential: false },
    { id: 't2', ticket_code: 'PIT-0002', order_id: 'o1', attendee_name: '', ticket_type_id: 'tt1', chosen_event_day_id: 'd2', status: 'pagada', unit_price: 15000, bundle_id: null, is_primary_credential: true },
    { id: 't3', ticket_code: 'PIT-0003', order_id: 'o2', attendee_name: 'Beto', ticket_type_id: 'tt1', status: 'cancelada', unit_price: 15000, bundle_id: null, is_primary_credential: true },
    { id: 't4', ticket_code: 'PIT-0004', order_id: 'o3', attendee_name: 'Carla', ticket_type_id: 'tt3', status: 'pendiente_pago', unit_price: 15000, bundle_id: null, is_primary_credential: true },
  ],
  checkIns: [
    // Prueba de la puerta dos días antes: no cuenta.
    { id: 'c0', ticket_id: 't1', attendee_kind: 'spectator', gate: 'Puerta', scanned_at: '2026-12-11T02:39:00Z', scanned_by_label: `${UUID}:agus@example.com` },
    // La credencial secundaria del juego ingresa el sábado y otra vez el domingo.
    { id: 'c1', ticket_id: 't1b', attendee_kind: 'spectator', gate: 'Principal', scanned_at: '2026-12-12T13:05:00Z', scanned_by_label: `${UUID}:sofi@example.com` },
    { id: 'c2', ticket_id: 't1', attendee_kind: 'spectator', gate: 'Principal', scanned_at: '2026-12-13T12:00:00Z', scanned_by_label: 'Nico' },
    { id: 'c3', registration_id: 'r1', attendee_kind: 'athlete', gate: 'Atletas', scanned_at: '2026-12-12T10:15:00Z', scanned_by_label: '' },
    // Zona de calor: no es un ingreso al evento ni acredita.
    { id: 'c4', registration_id: 'r2', attendee_kind: 'athlete', gate: 'Calor', scanned_at: '2026-12-13T11:00:00Z', access_window_key: 'warmup:event_day:d2' },
  ],
  registrations: [
    { id: 'r2', athlete_id: 'a2', division: 'Masters', category: 'Raw', official_weight_class: '', declared_weight_class: '-74', status: 'confirmada', event_day_id: 'd2', event_session_id: 's10', is_first_meet: null, weigh_in_bodyweight_kg: null },
    { id: 'r1', athlete_id: 'a1', division: 'Open', category: 'Raw With Wraps', official_weight_class: '-63', declared_weight_class: '-69', status: 'confirmada', event_day_id: 'd1', event_session_id: 's2', is_first_meet: true, weigh_in_bodyweight_kg: '62.4' },
    { id: 'r3', athlete_id: 'a3', division: '', category: '', status: 'observada', event_day_id: null, event_session_id: null },
  ],
  athletes: [
    { id: 'a1', full_name: 'Martina Gómez', sex: 'F', gym: 'Pitbull', province: 'CABA', is_first_meet: false },
    { id: 'a2', full_name: 'Raúl Pérez', sex: 'male', gym: '', province: 'Córdoba' },
    { id: 'a3', full_name: 'Sin Datos', sex: null },
  ],
  sessions: [
    { id: 's2', name: 'Ronda 2.A', sort_order: 2 },
    { id: 's10', name: 'Ronda 10.A', sort_order: 10 },
  ],
}
