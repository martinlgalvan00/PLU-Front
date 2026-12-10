// Integridad de entradas e ingresos de un evento. SOLO LECTURA sobre la base del .env.
// Uso: node scripts/event-integrity.mjs [--event=pitbull-classic-2026] [--every=300]
// Sin datos personales en la salida: sólo códigos de entrada, referencias de orden e ids cortos.
import { loadEnvFile } from 'node:process'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
try { loadEnvFile() } catch {}
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d
const SLUG = arg('event', 'pitbull-classic-2026')
const EVERY = Number(arg('every', 0))
const mod = (p) => import(pathToFileURL(path.join(process.cwd(), p)).href)
const { applyDeploymentEnvironmentDefaults } = await mod('server/lib/deploymentEnvironment.js')
applyDeploymentEnvironmentDefaults(process.env)
const { getPrisma, disconnectPrisma } = await mod('server/lib/prisma.js')
const prisma = getPrisma()
const q = (sql, ...a) => prisma.$queryRawUnsafe(sql, ...a)

// Cada chequeo devuelve filas "malas"; `ref` es lo único que se imprime.
const CHECKS = [
  // ── Entradas ──
  ['error', 'QR repetido entre entradas', `select string_agg(t.ticket_code, ',') ref from public.tickets t where t.qr_token is not null group by t.qr_token having count(*) > 1`],
  ['error', 'Código de entrada repetido', `select t.ticket_code ref from public.tickets t group by t.ticket_code having count(*) > 1`],
  ['error', 'Código de puerta repetido en el evento', `select string_agg(t.ticket_code, ',') ref from public.tickets t where t.event_id = $1::uuid and t.gate_code is not null group by t.gate_code having count(*) > 1`],
  ['error', 'Pagada sin QR', `select t.ticket_code ref from public.tickets t where t.event_id = $1::uuid and t.status = 'pagada' and t.qr_token is null`],
  ['error', 'Pagada con orden no aprobada', `select t.ticket_code || ' (' || o.status || ')' ref from public.tickets t join public.ticket_orders o on o.id = t.order_id where t.event_id = $1::uuid and t.status = 'pagada' and o.status <> 'aprobado'`],
  ['error', 'Orden aprobada con entrada pendiente de pago', `select o.reference || ' ' || t.ticket_code ref from public.tickets t join public.ticket_orders o on o.id = t.order_id where t.event_id = $1::uuid and o.status = 'aprobado' and t.status = 'pendiente_pago'`],
  ['error', 'Entrada de otro evento que su orden', `select t.ticket_code ref from public.tickets t join public.ticket_orders o on o.id = t.order_id where t.event_id = $1::uuid and o.event_id <> t.event_id`],
  ['error', 'Tipo de entrada de otro evento', `select t.ticket_code ref from public.tickets t join public.ticket_types y on y.id = t.ticket_type_id where t.event_id = $1::uuid and y.event_id <> t.event_id`],
  ['error', 'Día elegido de otro evento', `select t.ticket_code ref from public.tickets t join public.event_days d on d.id = t.chosen_event_day_id where t.event_id = $1::uuid and d.event_id <> t.event_id`],
  ['error', 'Vigencia invertida (hasta < desde)', `select t.ticket_code ref from public.tickets t where t.event_id = $1::uuid and t.valid_from is not null and t.valid_until is not null and t.valid_until < t.valid_from`],
  ['error', 'Pagada que vence antes del primer día', `select t.ticket_code ref from public.tickets t where t.event_id = $1::uuid and t.status = 'pagada' and not coalesce(t.access_override_enabled, false) and t.valid_until < (select min(d.date)::timestamp at time zone 'America/Argentina/Buenos_Aires' from public.event_days d where d.event_id = $1::uuid)`],
  ['error', 'Pagada con modo de QR distinto al de su tipo', `select t.ticket_code || ' ' || t.qr_validity_mode || '≠' || y.qr_validity_mode ref from public.tickets t join public.ticket_types y on y.id = t.ticket_type_id where t.event_id = $1::uuid and t.status = 'pagada' and y.qr_validity_mode is not null and t.qr_validity_mode is distinct from y.qr_validity_mode`],
  ['aviso', 'Pagada con orden marcada para reembolso', `select o.reference || ' ' || t.ticket_code ref from public.tickets t join public.ticket_orders o on o.id = t.order_id where t.event_id = $1::uuid and t.status = 'pagada' and o.needs_refund`],
  ['aviso', 'Pagada sin documento', `select t.ticket_code ref from public.tickets t where t.event_id = $1::uuid and t.status = 'pagada' and coalesce(trim(t.attendee_dni), '') = '' and t.attendee_document_key is null`],
  ['aviso', 'Override de vigencia que vence antes del último día', `select t.ticket_code ref from public.tickets t where t.event_id = $1::uuid and t.status = 'pagada' and t.access_override_enabled and t.access_override_valid_until < ((select max(d.date) + 1 from public.event_days d where d.event_id = $1::uuid)::timestamp at time zone 'America/Argentina/Buenos_Aires')`],
  ['aviso', 'Orden pendiente vencida', `select o.reference ref from public.ticket_orders o where o.event_id = $1::uuid and o.status = 'pendiente' and o.reservation_expires_at < now()`],
  // ── Cobros: transferencia y efectivo ──
  ['error', 'Transferencia con comprobante cancelada sin intervención del staff', `select o.reference ref from public.ticket_orders o where o.event_id = $1::uuid and o.status = 'cancelado' and o.manual_payment_channel = 'bank_transfer' and o.payment_proof_uploaded_at is not null and o.cancelled_at is null`],
  // Desde 20280118 (aplicada el 10/12) se acreditan en la sede con "Acreditar" cuando pagan.
  ['aviso', 'Efectivo en la sede (compra online) vencido por el sistema: acreditar en la sede cuando pague', `select o.reference ref from public.ticket_orders o where o.event_id = $1::uuid and o.status = 'cancelado' and o.manual_payment_channel = 'cash_pitbull' and o.buyer_staff_user_id is null and o.cancelled_at is null`],
  ['aviso', 'Efectivo en la sede (compra online) pendiente: vence antes del evento', `select o.reference || ' vence ' || to_char(o.reservation_expires_at at time zone 'America/Argentina/Buenos_Aires', 'DD/MM HH24:MI') ref from public.ticket_orders o where o.event_id = $1::uuid and o.status = 'pendiente' and o.manual_payment_channel = 'cash_pitbull' and o.reservation_expires_at < (select min(d.date)::timestamp at time zone 'America/Argentina/Buenos_Aires' + interval '1 day' from public.event_days d where d.event_id = $1::uuid)`],
  ['aviso', 'Transferencia con comprobante esperando aprobación hace más de 12 h', `select o.reference ref from public.ticket_orders o where o.event_id = $1::uuid and o.status = 'pendiente' and o.payment_proof_uploaded_at < now() - interval '12 hours'`],
  // Las órdenes manuales no guardan approved_at: el libro de caja las fecha por la
  // constancia de auditoría (ledgerReport.loadManualApprovals). Sin constancia, el
  // ingreso no aparece en el libro.
  ['error', 'Transferencia o efectivo aprobado sin constancia de aprobación (no entra al libro de caja)', `select o.reference ref from public.ticket_orders o where o.event_id = $1::uuid and o.status = 'aprobado' and o.provider = 'manual' and o.manual_payment_channel in ('bank_transfer', 'cash_pitbull', 'wise_transfer') and o.amount > 0 and not exists (select 1 from public.domain_audit_logs l where l.entity_type = 'ticket_order' and l.action = 'ticket_order.approved' and l.entity_id = o.id::text)`],
  ['error', 'Orden aprobada con entradas que no suman el monto', `select o.reference || ' ' || o.amount || '≠' || sum(t.unit_price) ref from public.ticket_orders o join public.tickets t on t.order_id = o.id where o.event_id = $1::uuid and o.status = 'aprobado' and t.status = 'pagada' group by o.id having abs(o.amount - sum(t.unit_price)) > 0.5 and o.amount > 0`],
  ['error', 'Orden aprobada sin ninguna entrada pagada', `select o.reference ref from public.ticket_orders o where o.event_id = $1::uuid and o.status = 'aprobado' and not exists (select 1 from public.tickets t where t.order_id = o.id and t.status = 'pagada')`],
  ['error', 'Entradas pagadas por encima del cupo del tipo', `select y.name || ' ' || count(t.*) || '/' || y.quota ref from public.ticket_types y join public.tickets t on t.ticket_type_id = y.id and t.status = 'pagada' where y.event_id = $1::uuid and y.quota is not null group by y.id having count(t.*) > y.quota`],
  // ── Competidores ──
  ['error', 'Inscripción confirmada sin día', `select left(r.id::text, 8) ref from public.event_registrations r where r.event_id = $1::uuid and r.status = 'confirmada' and r.event_day_id is null and r.event_session_id is null`],
  ['error', 'Inscripción con día de otro evento', `select left(r.id::text, 8) ref from public.event_registrations r join public.event_days d on d.id = r.event_day_id where r.event_id = $1::uuid and d.event_id <> r.event_id`],
  ['error', 'Atleta inscripto dos veces (activas)', `select left(r.athlete_id::text, 8) ref from public.event_registrations r where r.event_id = $1::uuid and r.status in ('confirmada', 'observada', 'pendiente_pago') group by r.athlete_id having count(*) > 1`],
  // ── Ingresos ──
  ['error', 'Ingreso sin entrada ni inscripción', `select left(c.id::text, 8) ref from public.check_ins c where c.event_id = $1::uuid and c.ticket_id is null and c.registration_id is null`],
  ['error', 'Ingreso sin clave de jornada', `select left(c.id::text, 8) ref from public.check_ins c where c.event_id = $1::uuid and c.access_window_key is null`],
  ['error', 'Ingreso duplicado (misma credencial y jornada)', `select coalesce(c.ticket_id, c.registration_id)::text || ' ' || c.access_window_key ref from public.check_ins c where c.event_id = $1::uuid group by coalesce(c.ticket_id, c.registration_id), c.access_window_key having count(*) > 1`],
  ['error', 'Ingreso con entrada no pagada', `select t.ticket_code || ' (' || t.status || ')' ref from public.check_ins c join public.tickets t on t.id = c.ticket_id where c.event_id = $1::uuid and t.status <> 'pagada'`],
  ['error', 'Ingreso de un evento distinto al de la entrada', `select t.ticket_code ref from public.check_ins c join public.tickets t on t.id = c.ticket_id where c.event_id = $1::uuid and t.event_id <> c.event_id`],
  ['error', 'Ingreso de competidor no confirmado', `select left(r.id::text, 8) || ' (' || r.status || ')' ref from public.check_ins c join public.event_registrations r on r.id = c.registration_id where c.event_id = $1::uuid and r.status not in ('confirmada')`],
  ['error', 'Ingreso con jornada distinta al día del escaneo', `select left(c.id::text, 8) || ' ' || c.access_window_key ref from public.check_ins c where c.event_id = $1::uuid and c.access_window_key ~ 'event_day:\\d{4}-\\d{2}-\\d{2}$' and right(c.access_window_key, 10) <> to_char(c.scanned_at at time zone 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD')`],
  ['error', 'Ingreso en un día que no es del evento', `select left(c.id::text, 8) || ' ' || c.access_window_key ref from public.check_ins c where c.event_id = $1::uuid and c.access_window_key ~ 'event_day:\\d{4}-\\d{2}-\\d{2}$' and right(c.access_window_key, 10)::date not in (select d.date from public.event_days d where d.event_id = $1::uuid)`],
  ['error', 'Entrada de un día usada otro día', `select t.ticket_code || ' ' || c.access_window_key ref from public.check_ins c join public.tickets t on t.id = c.ticket_id join public.event_days d on d.id = t.chosen_event_day_id where c.event_id = $1::uuid and c.access_window_key ~ '^event_day:' and right(c.access_window_key, 10)::date <> d.date`],
  ['error', 'Entrada de un solo uso con más de un ingreso', `select t.ticket_code ref from public.check_ins c join public.tickets t on t.id = c.ticket_id join public.ticket_types y on y.id = t.ticket_type_id where c.event_id = $1::uuid and y.access_usage_mode = 'once_total' and c.access_window_key not like 'warmup:%' group by t.ticket_code having count(*) > 1`],
  ['error', 'Ingreso fuera de la vigencia de la entrada', `select t.ticket_code ref from public.check_ins c join public.tickets t on t.id = c.ticket_id where c.event_id = $1::uuid and not coalesce(t.access_override_enabled, false) and ((t.valid_from is not null and c.scanned_at < t.valid_from - interval '5 minutes') or (t.valid_until is not null and c.scanned_at > t.valid_until + interval '5 minutes'))`],
  ['error', 'Escaneo aceptado sin ingreso guardado', `select left(e.id::text, 8) ref from public.checkin_scan_events e where e.event_id = $1::uuid and e.outcome = 'checked_in' and not exists (select 1 from public.check_ins c where c.event_id = e.event_id and (c.ticket_id = e.ticket_id or c.registration_id = e.registration_id))`],
  // ── Garantías de la base ──
  ['error', 'Falta el índice único de ingresos por entrada', `select 'check_ins_ticket_access_window_key' ref where not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'check_ins_ticket_access_window_key')`],
  ['error', 'Falta el índice único de ingresos por competidor', `select 'check_ins_registration_access_window_key' ref where not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'check_ins_registration_access_window_key')`],
]

if (process.argv.includes('--dump-checks')) {
  console.log(JSON.stringify(CHECKS))
  process.exit(0)
}

async function runOnce() {
  const [event] = await q(`select id, title from public.events where slug = $1`, SLUG)
  if (!event) throw new Error(`No existe el evento ${SLUG}`)
  const id = event.id
  const days = await q(`select to_char(date, 'YYYY-MM-DD') d from public.event_days where event_id = $1::uuid order by date`, id)
  const [counts] = await q(`select
      (select count(*)::int from public.tickets where event_id = $1::uuid and status = 'pagada') pagadas,
      (select count(*)::int from public.event_registrations where event_id = $1::uuid and status = 'confirmada') atletas,
      (select count(*)::int from public.check_ins where event_id = $1::uuid and access_window_key not like 'warmup:%') ingresos,
      (select count(*)::int from public.check_ins where event_id = $1::uuid and access_window_key like 'warmup:%') calor,
      (select count(*)::int from public.checkin_scan_events where event_id = $1::uuid) escaneos,
      (select count(*)::int from public.checkin_scan_events where event_id = $1::uuid and offline) sin_senal`, id)
  const now = new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour12: false })
  console.log(`\n== ${SLUG} · ${now} · días ${days.map((r) => r.d).join(', ')}`)
  console.log(`   pagadas ${counts.pagadas} · atletas ${counts.atletas} · ingresos ${counts.ingresos} (+${counts.calor} calor) · escaneos ${counts.escaneos} (${counts.sin_senal} sin señal)`)
  let errors = 0
  let warnings = 0
  for (const [severity, name, sql] of CHECKS) {
    const params = sql.includes('$1') ? [id] : []
    const rows = await q(sql, ...params)
    if (!rows.length) continue
    if (severity === 'error') errors += rows.length
    else warnings += rows.length
    const refs = rows.slice(0, 8).map((r) => r.ref).join(' | ')
    console.log(`   ${severity === 'error' ? 'ERROR' : 'aviso'} ${name}: ${rows.length}  ${refs}${rows.length > 8 ? ' …' : ''}`)
  }
  const outcomes = await q(`select outcome, count(*)::int n from public.checkin_scan_events where event_id = $1::uuid group by 1 order by 2 desc`, id)
  if (outcomes.length) console.log(`   resultados de escaneo: ${outcomes.map((r) => `${r.outcome}=${r.n}`).join(', ')}`)
  console.log(`   ${CHECKS.length} chequeos · ${errors} errores · ${warnings} avisos`)
  return errors
}

try {
  let errors = await runOnce()
  while (EVERY > 0) {
    await new Promise((r) => setTimeout(r, EVERY * 1000))
    errors = await runOnce()
  }
  process.exitCode = errors ? 1 : 0
} finally {
  await disconnectPrisma()
}
