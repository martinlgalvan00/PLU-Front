-- Recorridos guiados que se ofrecen solos una sola vez por cuenta. Re-ejecutable.
--
-- Hasta acá el "ya lo vi" vivía en el localStorage de cada navegador: el panel
-- abría un tour en cada sección y volvían todos en otro dispositivo o después
-- de borrar datos. El usuario pidió que el tutorial aparezca una vez por cuenta
-- y nada más. Esta tabla guarda solo eso: qué recorrido automático ya se le
-- mostró a cada cuenta. No son permisos ni datos personales.
--
-- `account_kind` separa las dos identidades del sistema (staff del panel y
-- atleta), que viven en tablas distintas; `account_id` es el id de cada una.
-- La escribe y la lee solo el servidor (service_role), con la sesión ya
-- resuelta: sin políticas para anon ni authenticated.

create table if not exists public.account_ui_flags (
  account_kind text not null check (account_kind in ('staff', 'athlete')),
  account_id text not null check (char_length(account_id) between 1 and 128),
  flag text not null check (flag in ('admin_tour', 'home_guide', 'assist_orientation')),
  seen_at timestamptz not null default now(),
  primary key (account_kind, account_id, flag)
);

alter table public.account_ui_flags enable row level security;
revoke all on public.account_ui_flags from anon, authenticated;
grant select, insert on public.account_ui_flags to service_role;
