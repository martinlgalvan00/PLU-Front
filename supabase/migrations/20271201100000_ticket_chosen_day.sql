-- Cambio de día del pase de 1 día a elección (first_entry_day).
--
-- Hasta ahora el día lo fijaba la puerta en el primer ingreso. Ahora el
-- comprador también puede elegirlo —y cambiarlo— desde "Mis entradas", hasta
-- 7 días antes de la primera jornada del pase. Mismo precio, misma credencial.
--
--  * tickets.chosen_event_day_id: la jornada elegida. Null = sin elegir, y todo
--    sigue como antes (vale cualquiera de las jornadas del tipo).
--  * resolve_ticket_type_access_window: con jornada elegida y sin ingreso, la
--    puerta sólo abre ese día. Es lo que hace que elegir "domingo" sea verdad
--    en la puerta y no sólo en la pantalla.
--  * buyer_change_ticket_day: la única forma de moverla. Valida dueño, pago,
--    tipo, jornada del tipo, que no haya ingresado y el plazo.

alter table public.tickets
  add column if not exists chosen_event_day_id uuid
    references public.event_days(id) on delete set null;

comment on column public.tickets.chosen_event_day_id is
  'Jornada que el comprador eligió para un pase first_entry_day. Null: sin elegir, vale cualquiera del tipo.';

create index if not exists tickets_chosen_event_day_idx
  on public.tickets (chosen_event_day_id)
  where chosen_event_day_id is not null;

create or replace function plu_private.resolve_ticket_type_access_window(
  p_ticket_id uuid,
  p_now timestamptz default clock_timestamp()
)
returns table(
  valid_from timestamptz,
  valid_until timestamptz,
  access_window_key text,
  validity_status text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
  v_type public.ticket_types;
  v_first date;
  v_last date;
  v_today date;
  v_locked_day date;
  v_chosen_day date;
  v_from_event_days boolean := false;
begin
  select * into v_ticket from public.tickets where id = p_ticket_id;
  if not found then
    return;
  end if;
  select * into v_type from public.ticket_types where id = v_ticket.ticket_type_id;
  if not found then return; end if;

  if v_ticket.access_override_enabled then
    valid_from := v_ticket.access_override_valid_from;
    valid_until := v_ticket.access_override_valid_until;
    access_window_key := 'once_total';
  elsif v_type.qr_validity_mode = 'from_payment' then
    valid_from := v_ticket.access_activated_at;
    valid_until := case
      when v_ticket.access_activated_at is null then null
      else v_ticket.access_activated_at + make_interval(mins => v_type.qr_validity_duration_minutes)
    end;
    access_window_key := 'once_total';
  elsif v_type.qr_validity_mode = 'from_first_scan' then
    valid_from := v_ticket.access_activated_at;
    valid_until := case
      when v_ticket.access_activated_at is null then null
      else v_ticket.access_activated_at + make_interval(mins => v_type.qr_validity_duration_minutes)
    end;
    access_window_key := 'once_total';
  elsif v_type.qr_validity_mode = 'first_entry_day' then
    if v_ticket.access_activated_at is not null then
      v_locked_day := (v_ticket.access_activated_at at time zone 'America/Argentina/Buenos_Aires')::date;
      valid_from := v_locked_day::timestamp at time zone 'America/Argentina/Buenos_Aires';
      valid_until := (v_locked_day + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires';
      access_window_key := 'event_day:' || v_locked_day::text;
    else
      -- Jornada elegida por el comprador: sólo abre ese día, y sólo si todavía
      -- pertenece al tipo (una jornada desvinculada deja de contar).
      select d.date into v_chosen_day
      from public.event_days d
      join public.ticket_type_days td on td.event_day_id = d.id and td.ticket_type_id = v_type.id
      where d.id = v_ticket.chosen_event_day_id;

      if v_chosen_day is not null then
        valid_from := v_chosen_day::timestamp at time zone 'America/Argentina/Buenos_Aires';
        valid_until := (v_chosen_day + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires';
        access_window_key := 'event_day:' || v_chosen_day::text;
      else
        v_from_event_days := true;
        select min(d.date), max(d.date)
          into v_first, v_last
        from public.ticket_type_days td
        join public.event_days d on d.id = td.event_day_id
        where td.ticket_type_id = v_type.id;
        valid_from := v_first::timestamp at time zone 'America/Argentina/Buenos_Aires';
        valid_until := (v_last + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires';
        v_today := p_now at time zone 'America/Argentina/Buenos_Aires';
        access_window_key := 'event_day:' || coalesce(v_today::text, 'unknown');
      end if;
    end if;
  elsif v_type.qr_validity_mode = 'fixed_window' then
    valid_from := v_type.valid_from;
    valid_until := v_type.valid_until;
    access_window_key := 'once_total';
  else
    v_from_event_days := true;
    select min(d.date), max(d.date)
      into v_first, v_last
    from public.ticket_type_days td
    join public.event_days d on d.id = td.event_day_id
    where td.ticket_type_id = v_type.id;

    valid_from := v_first::timestamp at time zone 'America/Argentina/Buenos_Aires';
    valid_until := (v_last + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires';
    v_today := p_now at time zone 'America/Argentina/Buenos_Aires';
    access_window_key := case
      when v_type.access_usage_mode = 'once_per_event_day'
        then 'event_day:' || coalesce(v_today::text, 'unknown')
      else 'once_total'
    end;
  end if;

  validity_status := case
    when valid_from is null or valid_until is null or valid_until <= valid_from then 'unknown'
    when p_now < valid_from then 'upcoming'
    when p_now >= valid_until then 'expired'
    when v_from_event_days and not exists (
      select 1 from public.ticket_type_days td
      join public.event_days d on d.id = td.event_day_id
      where td.ticket_type_id = v_type.id
        and d.date = (p_now at time zone 'America/Argentina/Buenos_Aires')::date
    ) then 'not_available_today'
    else 'valid'
  end;
  return next;
end;
$$;

create or replace function public.buyer_change_ticket_day(
  p_ticket_id uuid,
  p_event_day_id uuid,
  p_account_kind text,
  p_account_id text,
  p_lead_days int default 7,
  p_now timestamptz default clock_timestamp()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
  v_type public.ticket_types;
  v_order public.ticket_orders;
  v_day public.event_days;
  v_first date;
  v_deadline date;
  v_today date := (p_now at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  if p_account_kind not in ('athlete', 'staff') or nullif(p_account_id, '') is null then
    raise exception 'Cuenta inválida.' using errcode = 'PLU01';
  end if;

  select * into v_ticket from public.tickets where id = p_ticket_id for update;
  if not found then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;

  select * into v_order from public.ticket_orders where id = v_ticket.order_id;
  if not found
     or not (
       (p_account_kind = 'athlete' and v_order.buyer_athlete_id::text = p_account_id)
       or (p_account_kind = 'staff' and v_order.buyer_staff_user_id::text = p_account_id)
     )
  then
    -- Misma respuesta que "no existe": no confirma entradas ajenas.
    raise exception 'Entrada no encontrada.' using errcode = 'PLU02';
  end if;

  if v_order.status <> 'aprobado' or v_ticket.status <> 'pagada' then
    raise exception 'Esta entrada no tiene el pago acreditado.' using errcode = 'PLU05';
  end if;
  if v_ticket.access_activated_at is not null then
    raise exception 'Esta entrada ya ingresó: el día quedó fijado.' using errcode = 'PLU05';
  end if;
  if coalesce(v_ticket.access_override_enabled, false) then
    raise exception 'Esta entrada tiene una vigencia especial: pedí el cambio al organizador.' using errcode = 'PLU05';
  end if;

  select * into v_type from public.ticket_types where id = v_ticket.ticket_type_id;
  if not found or v_type.qr_validity_mode <> 'first_entry_day' then
    raise exception 'Esta entrada no es de un día a elección.' using errcode = 'PLU05';
  end if;

  select * into v_day
  from public.event_days d
  where d.id = p_event_day_id
    and exists (
      select 1 from public.ticket_type_days td
      where td.ticket_type_id = v_type.id and td.event_day_id = d.id
    );
  if not found then
    raise exception 'Ese día no está habilitado para esta entrada.' using errcode = 'PLU01';
  end if;

  select min(d.date) into v_first
  from public.ticket_type_days td
  join public.event_days d on d.id = td.event_day_id
  where td.ticket_type_id = v_type.id;
  v_deadline := v_first - greatest(coalesce(p_lead_days, 7), 0);
  if v_today > v_deadline then
    raise exception 'El cambio de día cerró el %.', to_char(v_deadline, 'DD/MM/YYYY')
      using errcode = 'PLU05';
  end if;

  update public.tickets
  set chosen_event_day_id = v_day.id,
      valid_from = v_day.date::timestamp at time zone 'America/Argentina/Buenos_Aires',
      valid_until = (v_day.date + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
      updated_at = now()
  where id = v_ticket.id
  returning * into v_ticket;

  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values (
    'ticket.day_changed', 'ticket', v_ticket.id::text, p_account_kind, p_account_id,
    jsonb_build_object('eventDayId', v_day.id, 'date', v_day.date, 'deadline', v_deadline)
  );

  return jsonb_build_object(
    'ticketId', v_ticket.id,
    'eventDayId', v_day.id,
    'date', v_day.date,
    'label', v_day.label,
    'deadline', v_deadline
  );
end;
$$;

revoke all on function public.buyer_change_ticket_day(uuid, uuid, text, text, int, timestamptz)
  from public, anon, authenticated;
grant execute on function public.buyer_change_ticket_day(uuid, uuid, text, text, int, timestamptz)
  to service_role;

do $verification$
begin
  if position('chosen_event_day_id' in pg_get_functiondef(
    'plu_private.resolve_ticket_type_access_window(uuid,timestamptz)'::regprocedure
  )) = 0 then
    raise exception 'resolve_ticket_type_access_window no conoce la jornada elegida.';
  end if;
end;
$verification$;
