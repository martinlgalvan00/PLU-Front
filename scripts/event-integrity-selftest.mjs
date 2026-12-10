// Autoprueba del chequeo de integridad: arma un SQL que, dentro de una transacción
// que termina en ROLLBACK, siembra en el Supabase LOCAL (Docker) un caso malo por
// chequeo y cuenta qué detecta cada uno. Nunca toca la base del .env.
// Uso: node scripts/event-integrity-selftest.mjs > /tmp/selftest.sql, y correrlo con psql en el contenedor
// supabase_db_PLU-Front (ver la nota de docker cp + MSYS_NO_PATHCONV=1). Termina en ROLLBACK.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const checks = JSON.parse(execFileSync(process.execPath, [path.join(here, 'event-integrity.mjs'), '--dump-checks'], { encoding: 'utf8' }).trim().split('\n').at(-1))

const E = '00000000-0000-4000-8000-0000000000e1'
const F = '00000000-0000-4000-8000-0000000000f1'
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const D1 = u(901), D2 = u(902), DF = u(903)
const TY = u(911), TYONCE = u(912), TYF = u(913)
const OA = u(921), OP = u(922), OF = u(923), ON = u(924)
const AR = (s) => `'${s}-03'::timestamptz`

const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const gate = (n) => `'GTE-${ALPHA[Math.floor(n / 961) % 31]}${ALPHA[Math.floor(n / 31) % 31]}${ALPHA[n % 31]}'`
const ticket = (n, o = {}) => {
  const v = {
    id: `'${u(n)}'`, ticket_code: `'SELF-${n}'`, qr_token: `'${u(n + 500)}'`, order_id: `'${OA}'`, event_id: `'${E}'`,
    attendee_name: `'Prueba'`, attendee_dni: `'30000${n}'`, unit_price: 0, status: `'pagada'`, ticket_type_id: `'${TY}'`,
    valid_from: AR('2026-12-12 00:00'), valid_until: AR('2026-12-14 00:00'), gate_code: gate(n), qr_validity_mode: `'event_days'`,
    ...o,
  }
  return `insert into public.tickets(${Object.keys(v).join(', ')}) values (${Object.values(v).join(', ')});`
}
const guarded = (sql, what) => `do $$ begin ${sql} exception when unique_violation or check_violation or not_null_violation then raise notice 'LA BASE LO IMPIDE: ${what}'; end $$;`
const checkIn = (n, o) => {
  const v = { id: `'${u(n)}'`, event_id: `'${E}'`, attendee_kind: `'spectator'`, scanned_at: AR('2026-12-12 15:00'), access_window_key: `'event_day:2026-12-12'`, ...o }
  return `insert into public.check_ins(${Object.keys(v).join(', ')}) values (${Object.values(v).join(', ')});`
}
const reg = (n, o) => {
  const v = { id: `'${u(n)}'`, athlete_id: `'${u(n + 50)}'`, event_id: `'${E}'`, division: `'open'`, category: `'-83'`, status: `'confirmada'`, event_day_id: `'${D1}'`, ...o }
  return `insert into public.event_registrations(${Object.keys(v).join(', ')}) values (${Object.values(v).join(', ')});`
}

const seed = [
  `set local session_replication_role = replica;`,
  `insert into public.events(id, slug, title, venue, location, starts_at, ends_at) values ('${E}', 'selftest-e', 'E', 'v', 'l', now(), now()), ('${F}', 'selftest-f', 'F', 'v', 'l', now(), now());`,
  `insert into public.event_days(id, event_id, day_index, label, date) values ('${D1}', '${E}', 1, 'd1', '2026-12-12'), ('${D2}', '${E}', 2, 'd2', '2026-12-13'), ('${DF}', '${F}', 1, 'f', '2026-12-20');`,
  `insert into public.ticket_types(id, event_id, name, price, qr_validity_mode, access_usage_mode) values ('${TY}', '${E}', 'gral', 0, 'event_days', 'once_per_event_day'), ('${TYONCE}', '${E}', 'una', 0, 'event_days', 'once_total'), ('${TYF}', '${F}', 'otro', 0, 'event_days', 'once_per_event_day');`,
  `insert into public.ticket_orders(id, event_id, amount, status, reference, reservation_expires_at, needs_refund) values ('${OA}', '${E}', 0, 'aprobado', 'TORD-A', null, false), ('${OP}', '${E}', 0, 'pendiente', 'TORD-P', now() - interval '1 day', false), ('${OF}', '${F}', 0, 'aprobado', 'TORD-F', null, false), ('${ON}', '${E}', 0, 'aprobado', 'TORD-N', null, true);`,
  // Entradas
  ticket(1, { qr_token: `'${u(777)}'` }), guarded(ticket(2, { qr_token: `'${u(777)}'` }), 'QR repetido'),
  ticket(3, { ticket_code: `'SELF-DUP'` }), guarded(ticket(4, { ticket_code: `'SELF-DUP'` }), 'código de entrada repetido'),
  ticket(5, { gate_code: `'GGG-GGG'` }), guarded(ticket(6, { gate_code: `'GGG-GGG'` }), 'código de puerta repetido'),
  guarded(ticket(7, { qr_token: 'null' }), 'pagada sin QR'),
  ticket(8, { order_id: `'${OP}'` }),
  ticket(9, { status: `'pendiente_pago'` }),
  ticket(10, { order_id: `'${OF}'` }),
  ticket(11, { ticket_type_id: `'${TYF}'` }),
  ticket(12, { chosen_event_day_id: `'${DF}'` }),
  guarded(ticket(13, { valid_from: AR('2026-12-13 00:00'), valid_until: AR('2026-12-12 00:00') }), 'vigencia invertida'),
  ticket(14, { valid_from: AR('2026-11-30 00:00'), valid_until: AR('2026-12-01 00:00') }),
  ticket(15, { qr_validity_mode: `'first_entry_day'` }),
  ticket(16, { order_id: `'${ON}'` }),
  ticket(17, { attendee_dni: `''` }),
  ticket(18, { access_override_enabled: true, access_override_valid_from: AR('2026-12-01 00:00'), access_override_valid_until: AR('2026-12-11 23:59') }),
  // Cobros: transferencia y efectivo
  `insert into public.ticket_orders(id, event_id, amount, status, reference, provider, manual_payment_channel, payment_proof_uploaded_at) values ('${u(931)}', '${E}', 100, 'cancelado', 'TORD-PROOF', 'manual', 'bank_transfer', now() - interval '2 days');`,
  `insert into public.ticket_orders(id, event_id, amount, status, reference, provider, manual_payment_channel) values ('${u(932)}', '${E}', 100, 'cancelado', 'TORD-CASH-VENCIDA', 'manual', 'cash_pitbull');`,
  `insert into public.ticket_orders(id, event_id, amount, status, reference, provider, manual_payment_channel, reservation_expires_at) values ('${u(933)}', '${E}', 100, 'pendiente', 'TORD-CASH-PEND', 'manual', 'cash_pitbull', '2026-12-11 09:00-03');`,
  `insert into public.ticket_orders(id, event_id, amount, status, reference, provider, manual_payment_channel, payment_proof_uploaded_at) values ('${u(934)}', '${E}', 100, 'pendiente', 'TORD-ESPERA', 'manual', 'bank_transfer', now() - interval '20 hours');`,
  `insert into public.ticket_orders(id, event_id, amount, status, reference, provider, manual_payment_channel) values ('${u(935)}', '${E}', 300, 'aprobado', 'TORD-SIN-AUDIT', 'manual', 'bank_transfer');`,
  ticket(41, { order_id: `'${u(935)}'`, unit_price: 100 }),
  `insert into public.ticket_orders(id, event_id, amount, status, reference, provider) values ('${u(936)}', '${E}', 100, 'aprobado', 'TORD-VACIA', 'manual');`,
  `insert into public.ticket_types(id, event_id, name, price, quota, qr_validity_mode, access_usage_mode) values ('${u(914)}', '${E}', 'cupo1', 0, 1, 'event_days', 'once_per_event_day');`,
  ticket(42, { ticket_type_id: `'${u(914)}'` }), ticket(43, { ticket_type_id: `'${u(914)}'` }),
  // Competidores
  reg(101, { event_day_id: 'null' }),
  reg(102, { event_day_id: `'${DF}'` }),
  reg(103, { athlete_id: `'${u(999)}'` }), guarded(reg(104, { athlete_id: `'${u(999)}'` }), 'atleta inscripto dos veces'),
  reg(105, { status: `'cancelada'` }),
  // Ingresos
  ticket(19), ticket(20, { status: `'cancelada'` }), ticket(21, { event_id: `'${F}'`, order_id: `'${OF}'`, ticket_type_id: `'${TYF}'` }),
  ticket(22, { chosen_event_day_id: `'${D1}'` }), ticket(23, { ticket_type_id: `'${TYONCE}'` }),
  ticket(24, { valid_until: AR('2026-12-13 00:00') }), ticket(25), ticket(26),
  guarded(checkIn(201, {}), 'ingreso sin entrada ni inscripción'),
  guarded(checkIn(202, { ticket_id: `'${u(19)}'`, access_window_key: 'null' }), 'ingreso sin clave de jornada'),
  checkIn(203, { ticket_id: `'${u(20)}'` }),
  checkIn(204, { ticket_id: `'${u(21)}'` }),
  checkIn(205, { registration_id: `'${u(105)}'`, attendee_kind: `'athlete'` }),
  checkIn(206, { ticket_id: `'${u(26)}'`, scanned_at: AR('2026-12-13 15:00') }),
  checkIn(207, { ticket_id: `'${u(25)}'`, scanned_at: AR('2026-12-14 15:00'), access_window_key: `'event_day:2026-12-14'` }),
  checkIn(208, { ticket_id: `'${u(22)}'`, scanned_at: AR('2026-12-13 15:00'), access_window_key: `'event_day:2026-12-13'` }),
  checkIn(209, { ticket_id: `'${u(23)}'` }),
  checkIn(210, { ticket_id: `'${u(23)}'`, scanned_at: AR('2026-12-13 15:00'), access_window_key: `'event_day:2026-12-13'` }),
  checkIn(211, { ticket_id: `'${u(24)}'`, scanned_at: AR('2026-12-13 15:00'), access_window_key: `'event_day:2026-12-13'` }),
  guarded(checkIn(212, { ticket_id: `'${u(19)}'`, access_window_key: `'event_day:2026-12-12'` }) + checkIn(213, { ticket_id: `'${u(19)}'`, access_window_key: `'event_day:2026-12-12'` }), 'ingreso duplicado'),
  `insert into public.checkin_scan_events(id, event_id, outcome, kind, evidence, ticket_id, scanned_at) values ('${u(301)}', '${E}', 'checked_in', 'ticket', 'server', '${u(16)}', now());`,
]

const lines = ['\\set ON_ERROR_STOP on', 'begin;', ...seed, `set local session_replication_role = origin;`]
for (const [severity, name, sql] of checks) {
  lines.push(`do $$ declare n int; begin execute '${`select count(*) from (${sql.replaceAll('$1::uuid', `'${E}'::uuid`)}) x`.replaceAll("'", "''")}' into n; raise notice '% | % | %', lpad(n::text, 2), '${severity}', '${name.replaceAll("'", "''")}'; end $$;`)
}
lines.push('rollback;')
console.log(lines.join('\n'))
