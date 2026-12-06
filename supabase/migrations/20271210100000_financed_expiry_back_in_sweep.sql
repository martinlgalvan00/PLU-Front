-- El vencimiento de las órdenes financiadas vuelve al sweep de pg_cron.
--
-- 20260922100000 sumó `expire_financed_payment_orders(now())` al job
-- `expire-domain-orders-sweep`. 20261110100000 lo reprogramó con solo tres
-- llamadas (reservas de entradas, intentos vencidos, órdenes de dominio) y el
-- financiado se perdió. La otra vía, `runDomainMaintenanceJob`
-- (/api/internal/jobs/domain-maintenance), no está en vercel.json.
--
-- Efecto mientras faltó: la afiliación o inscripción habilitada por un código
-- de financiamiento no se daba de baja al vencer el plazo sin cobro.
--
-- Solo reprograma el job: no toca datos ni funciones. La primera corrida
-- procesa de una vez todo lo vencido en el período sin sweep, con las mismas
-- reglas de `expire_financed_payment_orders` (20260923100000).

do $$
begin
  if not exists (select 1 from pg_proc where proname = 'expire_financed_payment_orders') then
    raise exception 'Falta public.expire_financed_payment_orders: aplicar 20260923100000 antes.';
  end if;
end;
$$;

select cron.unschedule(jobid)
from cron.job
where jobname = 'expire-domain-orders-sweep';

select cron.schedule(
  'expire-domain-orders-sweep',
  '*/3 * * * *',
  $$
    select public.expire_ticket_reservations(now());
    select public.expire_stale_payment_attempts(now());
    select public.expire_domain_orders(now());
    select public.expire_financed_payment_orders(now());
  $$
);

do $$
begin
  if not exists (
    select 1 from cron.job
    where jobname = 'expire-domain-orders-sweep'
      and position('expire_financed_payment_orders' in command) > 0
  ) then
    raise exception 'El sweep quedó sin el vencimiento de financiados.';
  end if;
end;
$$;
