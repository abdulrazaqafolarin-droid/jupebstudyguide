-- Lightweight client telemetry: real-device usage and app/WebView lifecycle.
--
-- The client only ever inserts. No row is readable by the anon/publishable
-- key, so one user can never read another user's events. Diagnostics are read
-- with the service role (which bypasses RLS).
create table if not exists public.client_telemetry (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  session_id uuid not null,
  event text not null,
  screen text,
  app_version text,
  platform text,
  payload jsonb not null default '{}'::jsonb,
  constraint client_telemetry_event_length check (char_length(event) between 1 and 64),
  constraint client_telemetry_payload_size check (pg_column_size(payload) <= 16384)
);

create index if not exists client_telemetry_created_at_idx
  on public.client_telemetry (created_at desc);

create index if not exists client_telemetry_session_idx
  on public.client_telemetry (session_id);

create index if not exists client_telemetry_event_idx
  on public.client_telemetry (event);

alter table public.client_telemetry enable row level security;

grant insert on public.client_telemetry to anon, authenticated;
grant select, insert, update, delete on public.client_telemetry to service_role;

drop policy if exists "client_telemetry_insert" on public.client_telemetry;
create policy "client_telemetry_insert"
  on public.client_telemetry
  for insert
  to anon, authenticated
  with check (true);
