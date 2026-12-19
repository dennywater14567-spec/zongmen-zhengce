create table if not exists public.zongmen_store (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);
alter table public.zongmen_store enable row level security;
grant select, insert, update, delete on public.zongmen_store to service_role;
