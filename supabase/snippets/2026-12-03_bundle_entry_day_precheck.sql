-- Chequeo PREVIO (sólo lectura) a aplicar en la base real:
--   20271201100000_ticket_chosen_day
--   20271203100000_ticket_bundle_shares_entry_day
--
-- No escribe nada: corre en una transacción READ ONLY y termina en rollback.
-- Cuenta lo que la segunda migración va a tocar con su backfill.

begin transaction read only;

-- 1. Hasta dónde llegan las migraciones aplicadas.
select version, name
from supabase_migrations.schema_migrations
where version >= '20271117000000'
order by version;

-- 2. Pases de 1 día y cuántas credenciales emite cada tipo.
select e.slug as evento, tt.name as tipo, tt.qr_validity_mode as modo,
       (select count(*) from public.ticket_type_credentials c where c.ticket_type_id = tt.id) as qrs_por_compra,
       (select count(*) from public.tickets t where t.ticket_type_id = tt.id and t.is_primary_credential and t.status = 'pagada') as vendidas_pagas
from public.ticket_types tt
join public.events e on e.id = tt.event_id
where tt.qr_validity_mode = 'first_entry_day'
order by e.slug, tt.name;

-- 3. Juegos de 1 día con un QR que ya entró y otro que no (el backfill los alinea).
select e.slug as evento, tt.name as tipo, t.bundle_id,
       count(*) as qrs,
       count(*) filter (where t.access_activated_at is not null) as qrs_con_dia,
       min(t.access_activated_at) as primer_ingreso
from public.tickets t
join public.ticket_types tt on tt.id = t.ticket_type_id
join public.events e on e.id = t.event_id
where tt.qr_validity_mode = 'first_entry_day' and t.bundle_id is not null
group by e.slug, tt.name, t.bundle_id
having min(t.access_activated_at) is not null
   and count(*) filter (where t.access_activated_at is null) > 0;

-- 4. Juegos con el día elegido distinto entre sus QRs (sólo si ya existe la columna).
do $chosen$
declare v_count int;
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tickets' and column_name = 'chosen_event_day_id'
  ) then
    execute $q$
      select count(*) from (
        select t.bundle_id
        from public.tickets t
        join public.ticket_types tt on tt.id = t.ticket_type_id
        where tt.qr_validity_mode = 'first_entry_day' and t.bundle_id is not null
        group by t.bundle_id, t.ticket_type_id
        having count(distinct t.chosen_event_day_id) filter (where t.chosen_event_day_id is not null) >= 1
           and count(*) filter (where t.chosen_event_day_id is null) > 0
      ) x
    $q$ into v_count;
    raise notice 'Juegos con el día elegido en un solo QR: %', v_count;
  else
    raise notice 'Sin columna chosen_event_day_id: falta 20271201100000 (se aplica primero).';
  end if;
end;
$chosen$;

-- 5. Credenciales de tipos con varios QRs emitidas sin juego (no se tocan, pero
--    quedarían fuera de la regla). Debería dar 0.
select count(*) as credenciales_sin_juego
from public.tickets t
where t.bundle_id is null
  and (select count(*) from public.ticket_type_credentials c where c.ticket_type_id = t.ticket_type_id) > 1;

rollback;
