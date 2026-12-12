-- Tareas programadas supervisadas y con un reloj que no depende del panel.
--
-- 12/12, Pitbull: los crons de Vercel responden 503 desde el 08/12 (sin
-- CRON_SECRET en producción) y todo lo programado -- mails con el QR,
-- recordatorios, vencimientos, recuperación de pagos de Mercado Pago -- corría
-- sólo mientras alguien tenía el panel de admin abierto. Y nadie podía ver si
-- corría: el "cuándo fue la última vez" vivía en la memoria de cada instancia.
--
--  * public.job_runs: una fila por tarea con su última corrida. La escribe el
--    servidor (server/lib/jobRuns.js); la reserva es un UPDATE condicional, así
--    dos instancias no corren la misma tarea a la vez. Sólo service role.
--  * plu_private.trigger_due_jobs(): llama por HTTP (pg_net) a
--    GET /api/internal/jobs/due con el secreto de los crons. Sin los dos
--    secretos de Vault ('plu_cron_secret', 'plu_app_url') no hace nada: la
--    migración se puede aplicar antes de cargarlos.
--  * pg_cron la dispara cada 5 minutos. pg_cron ya corre los vencimientos cada
--    3 minutos sin una sola falla en 24 h: es el reloj más confiable que hay.

create table if not exists public.job_runs (
  job_key text primary key check (job_key ~ '^[a-z0-9-]{2,64}$'),
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_success_at timestamptz,
  last_status text check (last_status in ('running', 'completed', 'failed', 'disabled')),
  last_error text check (char_length(last_error) <= 300),
  last_trigger text check (last_trigger in ('cron', 'panel', 'db')),
  updated_at timestamptz not null default now()
);

comment on table public.job_runs is
  'Última corrida de cada tarea programada (server/routes/internalJobs.js). La escribe el servidor con service role.';

alter table public.job_runs enable row level security;
revoke all on table public.job_runs from anon, authenticated;

create extension if not exists pg_net with schema extensions;

create or replace function plu_private.trigger_due_jobs()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  v_url text;
begin
  select ds.decrypted_secret into v_secret
  from vault.decrypted_secrets ds where ds.name = 'plu_cron_secret' limit 1;
  select ds.decrypted_secret into v_url
  from vault.decrypted_secrets ds where ds.name = 'plu_app_url' limit 1;
  if coalesce(btrim(v_secret), '') = '' or coalesce(btrim(v_url), '') = '' then
    return null;
  end if;
  -- La URL tiene que ser la canónica (www): pg_net no sigue el 308 del apex.
  return net.http_get(
    url := rtrim(btrim(v_url), '/') || '/api/internal/jobs/due',
    headers := jsonb_build_object('Authorization', 'Bearer ' || btrim(v_secret)),
    timeout_milliseconds := 60000
  );
end;
$$;

revoke all on function plu_private.trigger_due_jobs() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'plu-run-due-jobs';

select cron.schedule('plu-run-due-jobs', '*/5 * * * *', $$ select plu_private.trigger_due_jobs(); $$);
