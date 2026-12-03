-- `registration_warmup_access` es STABLE pero inicializaba la hora con
-- `clock_timestamp()` (VOLATILE): `supabase db lint --fail-on warning` lo frena
-- en CI. `now()` es estable (hora de la transacción) y para decidir si alguien
-- entra hoy a la entrada en calor da lo mismo. Mismo cuerpo que en
-- 20271204100000, sólo cambia esa línea. Re-ejecutable.

create or replace function plu_private.registration_warmup_access(
  p_registration_id uuid,
  p_at timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_at timestamptz := coalesce(p_at, now());
  v_today date := (v_at at time zone 'America/Argentina/Buenos_Aires')::date;
  v_registration public.event_registrations;
  v_own_day date;
  v_coaching jsonb;
  v_coaching_today boolean;
  v_checkin public.check_ins;
  v_reason text;
begin
  select * into v_registration from public.event_registrations where id = p_registration_id;
  if not found then
    return null;
  end if;

  select d.date into v_own_day from public.event_days d where d.id = v_registration.event_day_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'registration_id', r.id,
           'name', a.full_name,
           'day', d.date,
           'day_label', d.label,
           'today', d.date = v_today
         ) order by d.date nulls last, a.full_name), '[]'::jsonb),
         coalesce(bool_or(d.date = v_today), false)
  into v_coaching, v_coaching_today
  from public.event_registration_coaches l
  join public.event_registrations r on r.id = l.registration_id
  join public.athletes a on a.id = r.athlete_id
  left join public.event_days d on d.id = r.event_day_id
  where l.event_id = v_registration.event_id
    and l.coach_athlete_id = v_registration.athlete_id
    and r.status = 'confirmada';

  v_reason := case
    when v_own_day = v_today then 'competes'
    when v_coaching_today then 'coach'
    when v_own_day is null then 'no_schedule'
    else 'not_today'
  end;

  select * into v_checkin
  from public.check_ins
  where registration_id = p_registration_id
    and access_window_key = plu_private.warmup_access_window_key(v_at)
  order by scanned_at desc
  limit 1;

  return jsonb_build_object(
    'allowed', v_reason <> 'not_today',
    'reason', v_reason,
    'competes_day', v_own_day,
    'coaching', v_coaching,
    'check_in', case when v_checkin.id is null then null else jsonb_build_object(
      'id', v_checkin.id, 'gate', v_checkin.gate, 'scanned_at', v_checkin.scanned_at
    ) end
  );
end $$;
revoke all on function plu_private.registration_warmup_access(uuid, timestamptz) from public, anon, authenticated;

do $verify$
begin
  if position('clock_timestamp' in pg_get_functiondef('plu_private.registration_warmup_access(uuid, timestamptz)'::regprocedure)) > 0 then
    raise exception 'registration_warmup_access sigue usando clock_timestamp().';
  end if;
end
$verify$;
