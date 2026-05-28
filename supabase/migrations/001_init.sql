-- Layoff Companion v1 schema. RLS on every table — a user can only
-- ever read their own rows. The `events` table is how we understand the
-- business without ever reading a private conversation.

create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  state text not null default 'anonymous'
    check (state in ('anonymous','crisis','hunt','landed','lapsed')),
  one_time_paid_at timestamptz,
  subscription_status text,
  region text,
  consent_flags jsonb not null default '{}'::jsonb
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists conversations_user_idx
  on public.conversations(user_id, created_at desc);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  model_used text,
  classifier_tags jsonb,
  created_at timestamptz not null default now()
);
create index if not exists messages_convo_idx
  on public.messages(conversation_id, created_at);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null
    check (type in ('crisis_started','paid','landed','distress_flagged','reactivated')),
  created_at timestamptz not null default now()
);
create index if not exists events_type_idx on public.events(type, created_at desc);

alter table public.profiles      enable row level security;
alter table public.conversations enable row level security;
alter table public.messages      enable row level security;
alter table public.events        enable row level security;

create policy "profiles: self read"  on public.profiles
  for select using (auth.uid() = id);
create policy "profiles: self write" on public.profiles
  for update using (auth.uid() = id);
create policy "profiles: self insert" on public.profiles
  for insert with check (auth.uid() = id);

create policy "conversations: self" on public.conversations
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "messages: via conversation" on public.messages
  for all using (
    exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id and c.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id and c.user_id = auth.uid()
    )
  );

-- Events: a user can read only their own. Writes happen via the service role.
create policy "events: self read" on public.events
  for select using (auth.uid() = user_id);

-- Auto-create a profile row on signup so the rest of the app can rely on it.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id) values (new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
