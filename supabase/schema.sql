-- Habit Tracker — Supabase schema
-- Phase 1: authentication + cloud sync (one row set per user)
--
-- How to use:
--   1. Create a Supabase project.
--   2. Open the SQL editor and run this whole file once.
--   3. Copy the project URL and anon key into config.js.
--   4. See docs/cloud.md for the full setup walkthrough.
--
-- Safe to re-run: tables use "if not exists" and functions/policies are replaced.
-- Every table is protected by Row Level Security: a user can only read and write
-- rows whose user_id (or id, for profiles) equals auth.uid().

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  avatar_url text,
  timezone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.categories (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  label text not null default '',
  icon text not null default '',
  color text not null default '',
  position int not null default 0,
  primary key (user_id, id)
);

create table if not exists public.goals (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  name text not null,
  type text not null check (type in ('daily', 'times', 'total')),
  target numeric not null default 0,
  unit text not null default '',
  step numeric not null default 1,
  days int not null check (days between 1 and 730),
  start date not null,
  category text not null default 'other',
  priority text not null default 'medium' check (priority in ('high', 'medium', 'low')),
  visibility text not null default 'private' check (visibility in ('private', 'public')),
  icon text not null default '🎯',
  archived_at date,
  keep_completed boolean not null default false,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.logs (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  goal_id text not null,
  date date not null,
  amount numeric not null check (amount > 0),
  ts bigint not null default 0,
  primary key (user_id, id),
  foreign key (user_id, goal_id) references public.goals(user_id, id) on delete cascade
);

create table if not exists public.boards (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  name text not null,
  icon text not null default '🗂',
  color text not null default '#4f46e5',
  category text not null default '',
  position int not null default 0,
  primary key (user_id, id)
);

create table if not exists public.tasks (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  board_id text not null default 'inbox',
  title text not null,
  notes text not null default '',
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  priority text not null default 'medium' check (priority in ('high', 'medium', 'low')),
  due date,
  minutes int not null default 0,
  focus date,
  created_at bigint not null default 0,
  done_at date,
  primary key (user_id, id)
);

create index if not exists categories_user_idx on public.categories (user_id, position);
create index if not exists goals_user_idx on public.goals (user_id, position);
create index if not exists logs_user_idx on public.logs (user_id, date);
create index if not exists logs_goal_idx on public.logs (user_id, goal_id);
create index if not exists boards_user_idx on public.boards (user_id, position);
create index if not exists tasks_user_idx on public.tasks (user_id, board_id);

-- ---------------------------------------------------------------- profile on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(coalesce(new.email, ''), '@', 1)),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- Row Level Security
alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.categories enable row level security;
alter table public.goals enable row level security;
alter table public.logs enable row level security;
alter table public.boards enable row level security;
alter table public.tasks enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "own settings" on public.user_settings;
create policy "own settings" on public.user_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own categories" on public.categories;
create policy "own categories" on public.categories
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own goals" on public.goals;
create policy "own goals" on public.goals
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own logs" on public.logs;
create policy "own logs" on public.logs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own boards" on public.boards;
create policy "own boards" on public.boards
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own tasks" on public.tasks;
create policy "own tasks" on public.tasks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- sync: pull
-- Returns the signed-in user's data in the same shape app.js uses.
create or replace function public.sync_pull()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'updatedAt', (select s.updated_at from public.user_settings s where s.user_id = auth.uid()),
    'settings', coalesce((select s.data from public.user_settings s where s.user_id = auth.uid()), '{}'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'label', c.label, 'icon', c.icon, 'color', c.color
      ) order by c.position, c.id)
      from public.categories c where c.user_id = auth.uid()
    ), '[]'::jsonb),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'type', g.type, 'target', g.target,
        'unit', g.unit, 'step', g.step, 'days', g.days,
        'start', to_char(g.start, 'YYYY-MM-DD'), 'cat', g.category,
        'priority', g.priority, 'vis', g.visibility, 'icon', g.icon,
        'archivedAt', coalesce(to_char(g.archived_at, 'YYYY-MM-DD'), ''),
        'keepCompleted', g.keep_completed
      ) order by g.position, g.id)
      from public.goals g where g.user_id = auth.uid()
    ), '[]'::jsonb),
    'logs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'goalId', l.goal_id,
        'date', to_char(l.date, 'YYYY-MM-DD'), 'amount', l.amount, 'ts', l.ts
      ) order by l.date, l.ts)
      from public.logs l where l.user_id = auth.uid()
    ), '[]'::jsonb),
    'boards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.name, 'icon', b.icon,
        'color', b.color, 'cat', b.category
      ) order by b.position, b.id)
      from public.boards b where b.user_id = auth.uid()
    ), '[]'::jsonb),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'boardId', t.board_id, 'title', t.title, 'notes', t.notes,
        'status', t.status, 'priority', t.priority,
        'due', coalesce(to_char(t.due, 'YYYY-MM-DD'), ''),
        'minutes', t.minutes,
        'focus', coalesce(to_char(t.focus, 'YYYY-MM-DD'), ''),
        'createdAt', t.created_at,
        'doneAt', coalesce(to_char(t.done_at, 'YYYY-MM-DD'), '')
      ) order by t.created_at, t.id)
      from public.tasks t where t.user_id = auth.uid()
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------- sync: push
-- Replaces the signed-in user's data with the payload from the app.
-- Runs in one transaction, so a failed push leaves the old data intact.
create or replace function public.sync_push(payload jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  ts timestamptz := now();
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'payload must be a JSON object';
  end if;

  delete from public.logs where user_id = uid;
  delete from public.tasks where user_id = uid;
  delete from public.boards where user_id = uid;
  delete from public.goals where user_id = uid;
  delete from public.categories where user_id = uid;

  insert into public.categories (user_id, id, label, icon, color, position)
  select uid,
         x ->> 'id',
         coalesce(x ->> 'label', ''),
         coalesce(x ->> 'icon', ''),
         coalesce(x ->> 'color', ''),
         (ord - 1)::int
  from jsonb_array_elements(coalesce(payload -> 'categories', '[]'::jsonb)) with ordinality as t(x, ord)
  where coalesce(x ->> 'id', '') <> '';

  insert into public.goals (
    user_id, id, name, type, target, unit, step, days, start,
    category, priority, visibility, icon, archived_at, keep_completed, position
  )
  select uid,
         x ->> 'id',
         coalesce(x ->> 'name', ''),
         coalesce(x ->> 'type', 'daily'),
         coalesce((x ->> 'target')::numeric, 0),
         coalesce(x ->> 'unit', ''),
         coalesce((x ->> 'step')::numeric, 1),
         coalesce((x ->> 'days')::int, 1),
         (x ->> 'start')::date,
         coalesce(x ->> 'cat', 'other'),
         coalesce(x ->> 'priority', 'medium'),
         coalesce(x ->> 'vis', 'private'),
         coalesce(x ->> 'icon', '🎯'),
         nullif(x ->> 'archivedAt', '')::date,
         coalesce((x ->> 'keepCompleted')::boolean, false),
         (ord - 1)::int
  from jsonb_array_elements(coalesce(payload -> 'goals', '[]'::jsonb)) with ordinality as t(x, ord)
  where coalesce(x ->> 'id', '') <> ''
    and coalesce(x ->> 'name', '') <> ''
    and coalesce(x ->> 'start', '') <> '';

  insert into public.logs (user_id, id, goal_id, date, amount, ts)
  select uid,
         x ->> 'id',
         x ->> 'goalId',
         (x ->> 'date')::date,
         (x ->> 'amount')::numeric,
         coalesce((x ->> 'ts')::bigint, 0)
  from jsonb_array_elements(coalesce(payload -> 'logs', '[]'::jsonb)) as t(x)
  where coalesce(x ->> 'id', '') <> ''
    and coalesce(x ->> 'goalId', '') <> ''
    and coalesce(x ->> 'date', '') <> ''
    and coalesce((x ->> 'amount')::numeric, 0) > 0
    and exists (
      select 1 from public.goals g
      where g.user_id = uid and g.id = x ->> 'goalId'
    );

  insert into public.boards (user_id, id, name, icon, color, category, position)
  select uid,
         x ->> 'id',
         coalesce(x ->> 'name', 'Board'),
         coalesce(x ->> 'icon', '🗂'),
         coalesce(x ->> 'color', '#4f46e5'),
         coalesce(x ->> 'cat', ''),
         (ord - 1)::int
  from jsonb_array_elements(coalesce(payload -> 'boards', '[]'::jsonb)) with ordinality as t(x, ord)
  where coalesce(x ->> 'id', '') <> '';

  insert into public.tasks (
    user_id, id, board_id, title, notes, status, priority,
    due, minutes, focus, created_at, done_at
  )
  select uid,
         x ->> 'id',
         coalesce(x ->> 'boardId', 'inbox'),
         coalesce(x ->> 'title', ''),
         coalesce(x ->> 'notes', ''),
         coalesce(x ->> 'status', 'todo'),
         coalesce(x ->> 'priority', 'medium'),
         nullif(x ->> 'due', '')::date,
         coalesce((x ->> 'minutes')::int, 0),
         nullif(x ->> 'focus', '')::date,
         coalesce((x ->> 'createdAt')::bigint, 0),
         nullif(x ->> 'doneAt', '')::date
  from jsonb_array_elements(coalesce(payload -> 'tasks', '[]'::jsonb)) as t(x)
  where coalesce(x ->> 'id', '') <> ''
    and coalesce(x ->> 'title', '') <> '';

  insert into public.user_settings (user_id, data, updated_at)
  values (uid, coalesce(payload -> 'settings', '{}'::jsonb), ts)
  on conflict (user_id) do update
    set data = excluded.data,
        updated_at = excluded.updated_at;

  return ts;
end;
$$;

-- ---------------------------------------------------------------- permissions
revoke all on function public.sync_pull() from public;
revoke all on function public.sync_push(jsonb) from public;
grant execute on function public.sync_pull() to authenticated;
grant execute on function public.sync_push(jsonb) to authenticated;
