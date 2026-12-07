-- Verificación tras la carga: ninguna entrada entra dos veces, cada escaneo
-- quedó registrado y el libro encadenado es consistente de punta a punta.
\if :{?local_only}
\else
  \echo 'Falta -v local_only=1.'
  \quit
\endif

select * from public.audit_ledger_seal(50000);

with lt as (
  select t.id from public.tickets t join public.loadtest_tokens l on l.qr_token = t.qr_token
)
select
  (select count(*) from public.check_ins c where c.ticket_id in (select id from lt)) as ingresos,
  (select count(*) from (select ticket_id from public.check_ins where ticket_id in (select id from lt)
     group by ticket_id, access_window_key having count(*) > 1) d) as ingresos_dobles,
  (select count(*) from public.checkin_scan_events s where s.ticket_id in (select id from lt)) as escaneos,
  (select count(*) from public.checkin_scan_events s where s.ticket_id in (select id from lt) and outcome = 'already_used') as rechazados_ya_usada;

-- Cada fila capturada en el libro.
select
  (select count(*) from public.audit_ledger where source = 'check_in') as libro_ingresos,
  (select count(*) from public.audit_ledger where source = 'scan') as libro_escaneos,
  (select count(*) from public.audit_ledger where seq is null) as sin_sellar;

-- Recalcula la cadena entera en SQL: hojas, enlaces y hashes.
with recursive ordered as (
  select seq, body, leaf_hash, prev_hash, chain_hash from public.audit_ledger where seq is not null
), walk as (
  select seq, chain_hash, repeat('0', 64) as expected_prev,
    encode(extensions.digest(body, 'sha256'), 'hex') = leaf_hash as leaf_ok,
    prev_hash = repeat('0', 64) as link_ok,
    encode(extensions.digest(prev_hash || ':' || leaf_hash || ':' || seq::text, 'sha256'), 'hex') = chain_hash as chain_ok
  from ordered where seq = 1
  union all
  select o.seq, o.chain_hash, w.chain_hash,
    encode(extensions.digest(o.body, 'sha256'), 'hex') = o.leaf_hash,
    o.prev_hash = w.chain_hash,
    encode(extensions.digest(o.prev_hash || ':' || o.leaf_hash || ':' || o.seq::text, 'sha256'), 'hex') = o.chain_hash
  from walk w join ordered o on o.seq = w.seq + 1
)
select count(*) as eslabones_verificados,
  count(*) filter (where not (leaf_ok and link_ok and chain_ok)) as eslabones_rotos,
  (select max(seq) from public.audit_ledger) as ultimo_seq,
  (select count(*) from public.audit_ledger_checkpoints) as sellos
from walk;
