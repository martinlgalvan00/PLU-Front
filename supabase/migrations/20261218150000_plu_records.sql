-- Padrón oficial de récords PLU Argentina.
--
-- Un récord no nace de la marca más alta de una planilla: el staff propone,
-- homologa y recién ahí publica. El historial queda en plu_record_revisions.
-- Sin políticas para anon: la lectura pública pasa por la API.

create table if not exists public.plu_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  sex text not null,
  division text not null,
  weight_class text not null,
  equipment text not null,
  lift text not null,
  mark_kg numeric(6, 2) not null,
  athlete_id uuid references public.athletes (id) on delete set null,
  athlete_name text not null,
  event_id uuid references public.events (id) on delete set null,
  event_slug text,
  event_title text,
  achieved_on date,
  status text not null default 'pending',
  source text,
  notes text,
  proposed_by text,
  reviewed_by text,
  reviewed_at timestamptz,
  published_at timestamptz,
  superseded_by uuid references public.plu_records (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plu_records_sex_check check (sex in ('Male', 'Female')),
  constraint plu_records_lift_check check (lift in ('squat', 'bench', 'deadlift', 'total')),
  constraint plu_records_mark_check check (mark_kg > 0),
  constraint plu_records_status_check check (
    status in ('pending', 'observed', 'homologated', 'published', 'superseded', 'rejected')
  ),
  constraint plu_records_athlete_name_check check (char_length(btrim(athlete_name)) > 0)
);

create index if not exists plu_records_public_idx
  on public.plu_records (status, sex, division, weight_class, equipment, lift);

create unique index if not exists plu_records_published_class_idx
  on public.plu_records (organization_id, sex, division, weight_class, equipment, lift)
  where status = 'published';

create table if not exists public.plu_record_revisions (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.plu_records (id) on delete cascade,
  action text not null,
  actor text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists plu_record_revisions_record_idx
  on public.plu_record_revisions (record_id, created_at desc);

alter table public.plu_records enable row level security;
alter table public.plu_record_revisions enable row level security;
revoke all on public.plu_records from anon, authenticated;
revoke all on public.plu_record_revisions from anon, authenticated;
