-- Harpy AI — Supabase Postgres Schema
-- Run this in your Supabase Dashboard -> SQL Editor -> New Query

-- 1. User Profiles (synced with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  name text,
  username text,
  about text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users can view own profile"
  on public.profiles for select
  using (auth.uid() = id);

create policy "Users can insert own profile"
  on public.profiles for insert
  with check (auth.uid() = id);

create policy "Users can update own profile"
  on public.profiles for update
  using (auth.uid() = id);

-- Auto-create profile row when a new user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, name, username, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    split_part(new.email, '@', 1),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 2. Workspaces
create table if not exists public.workspaces (
  id text primary key,
  user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  root_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.workspaces enable row level security;

create policy "Users manage own workspaces"
  on public.workspaces for all
  using (auth.uid() = user_id);

-- 3. Chat Sessions
create table if not exists public.sessions (
  id text primary key,
  user_id uuid references auth.users(id) on delete cascade,
  workspace_id text references public.workspaces(id) on delete set null,
  title text,
  pinned boolean not null default false,
  archived boolean not null default false,
  model_provider text,
  model_id text,
  token_count bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.sessions enable row level security;

create policy "Users manage own sessions"
  on public.sessions for all
  using (auth.uid() = user_id);

-- 4. Daily Token Activity
create table if not exists public.token_activity (
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_date date not null,
  tokens bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, activity_date)
);

alter table public.token_activity enable row level security;

create policy "Users manage own token activity"
  on public.token_activity for all
  using (auth.uid() = user_id);
