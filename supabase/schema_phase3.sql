-- Habit Tracker — Supabase schema (Phase 3)
-- Friends, invite links, shared goals and collaborative progress.
--
-- Run AFTER supabase/schema.sql. Do not modify schema.sql; this file only adds.
--
-- Model notes:
--   * A "shared goal" (goal_groups) is a template. Each member gets their OWN
--     goal instance in public.goals (linked via goals.group_id) and their OWN logs
--     in public.logs. Combined progress is computed client-side by summing each
--     member's logs against the shared target. This keeps per-user RLS simple and
--     avoids write contention on a single row.
--   * "public" visibility on goals means "friends only" (accepted friendship).
--   * Shared boards editors can edit tasks (handled by board_members, future).
--   * Auto-archive after 30 days is a client/scheduler concern, not a DB rule.
--
-- Safe to re-run: tables use "if not exists", functions/policies are replaced.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- helpers
create or replace function public.is_group_member(gid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.goal_members where group_id = gid and user_id = uid);
$$;

create or replace function public.is_group_owner(gid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.goal_groups where id = gid and owner_id = uid);
$$;

create or replace function public.are_friends(a uuid, b uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.friendships
    where status = 'accepted'
      and ((requester_id = a and addressee_id = b)
        or (requester_id = b and addressee_id = a))
  );
$$;

-- ---------------------------------------------------------------- 1. profiles additions
alter table public.profiles add column if not exists username text unique;
alter table public.profiles add column if not exists bio text;

-- ---------------------------------------------------------------- 2. friendships
create table if not exists public.friendships (
  requester_id uuid not null references auth.users(id) on delete cascade,
  addressee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'blocked')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  primary key (requester_id, addressee_id),
  check (requester_id <> addressee_id)
);

create index if not exists friendships_requester_idx on public.friendships (requester_id);
create index if not exists friendships_addressee_idx on public.friendships (addressee_id);

alter table public.friendships enable row level security;

drop policy if exists "friendships select" on public.friendships;
create policy "friendships select" on public.friendships
  for select using (requester_id = auth.uid() or addressee_id = auth.uid());

drop policy if exists "friendships insert" on public.friendships;
create policy "friendships insert" on public.friendships
  for insert with check (requester_id = auth.uid() and status = 'pending');

drop policy if exists "friendships update" on public.friendships;
create policy "friendships update" on public.friendships
  for update
  using (requester_id = auth.uid() or addressee_id = auth.uid())
  with check (requester_id = auth.uid() or addressee_id = auth.uid());

drop policy if exists "friendships delete" on public.friendships;
create policy "friendships delete" on public.friendships
  for delete using (requester_id = auth.uid() or addressee_id = auth.uid());

-- ---------------------------------------------------------------- 3. invite_links
create table if not exists public.invite_links (
  token text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz,
  max_uses int not null default 10,
  uses int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists invite_links_owner_idx on public.invite_links (owner_id);

alter table public.invite_links enable row level security;

drop policy if exists "invite_links owner all" on public.invite_links;
create policy "invite_links owner all" on public.invite_links
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "invite_links select nonexpired" on public.invite_links;
create policy "invite_links select nonexpired" on public.invite_links
  for select using (auth.uid() is not null and (expires_at is null or expires_at > now()));

-- ---------------------------------------------------------------- 4. goal_groups (shared goals)
create table if not exists public.goal_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null check (type in ('daily', 'times', 'total')),
  target numeric not null default 0,
  unit text not null default '',
  days int not null check (days between 1 and 730),
  start date not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  visibility text not null default 'friends' check (visibility in ('friends')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists goal_groups_owner_idx on public.goal_groups (owner_id);

alter table public.goal_groups enable row level security;

drop policy if exists "goal_groups owner all" on public.goal_groups;
create policy "goal_groups owner all" on public.goal_groups
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "goal_groups members select" on public.goal_groups;
create policy "goal_groups members select" on public.goal_groups
  for select using (public.is_group_member(id, auth.uid()));

-- ---------------------------------------------------------------- 5. goal_members
create table if not exists public.goal_members (
  group_id uuid not null references public.goal_groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'viewer' check (role in ('owner', 'editor', 'viewer')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists goal_members_group_idx on public.goal_members (group_id);
create index if not exists goal_members_user_idx on public.goal_members (user_id);

alter table public.goal_members enable row level security;

drop policy if exists "goal_members members select" on public.goal_members;
create policy "goal_members members select" on public.goal_members
  for select using (public.is_group_member(group_id, auth.uid()));

drop policy if exists "goal_members owner insert" on public.goal_members;
create policy "goal_members owner insert" on public.goal_members
  for insert with check (public.is_group_owner(group_id, auth.uid()));

drop policy if exists "goal_members owner or self delete" on public.goal_members;
create policy "goal_members owner or self delete" on public.goal_members
  for delete using (user_id = auth.uid() or public.is_group_owner(group_id, auth.uid()));

-- ---------------------------------------------------------------- 6. goals.group_id
alter table public.goals add column if not exists group_id uuid references public.goal_groups(id) on delete set null;
create index if not exists goals_group_idx on public.goals (group_id);

-- ---------------------------------------------------------------- 7. RLS adjustments to existing tables

-- profiles: friends can read friend profiles
drop policy if exists "own profile" on public.profiles;
drop policy if exists "profiles select own or friends" on public.profiles;
create policy "profiles select own or friends" on public.profiles
  for select using (id = auth.uid() or public.are_friends(auth.uid(), id));

drop policy if exists "profiles owner write" on public.profiles;
create policy "profiles owner write" on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());

-- goals: select broadened; write owner-only
drop policy if exists "own goals" on public.goals;
drop policy if exists "goals select" on public.goals;
create policy "goals select" on public.goals
  for select using (
    user_id = auth.uid()
    or (group_id is not null and public.is_group_member(group_id, auth.uid()))
    or (visibility = 'public' and public.are_friends(auth.uid(), user_id))
  );

drop policy if exists "goals insert own" on public.goals;
create policy "goals insert own" on public.goals
  for insert with check (user_id = auth.uid());

drop policy if exists "goals update own" on public.goals;
create policy "goals update own" on public.goals
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "goals delete own" on public.goals;
create policy "goals delete own" on public.goals
  for delete using (user_id = auth.uid());

-- logs: select broadened; write owner-only
drop policy if exists "own logs" on public.logs;
drop policy if exists "logs select" on public.logs;
create policy "logs select" on public.logs
  for select using (
    user_id = auth.uid()
    or exists (
      select 1 from public.goals g
      where g.user_id = logs.user_id and g.id = logs.goal_id
        and (
          (g.group_id is not null and public.is_group_member(g.group_id, auth.uid()))
          or (g.visibility = 'public' and public.are_friends(auth.uid(), g.user_id))
        )
    )
  );

drop policy if exists "logs insert own" on public.logs;
create policy "logs insert own" on public.logs
  for insert with check (user_id = auth.uid());

drop policy if exists "logs update own" on public.logs;
create policy "logs update own" on public.logs
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "logs delete own" on public.logs;
create policy "logs delete own" on public.logs
  for delete using (user_id = auth.uid());

-- ---------------------------------------------------------------- 8. RPCs
create or replace function public.send_friend_request(addressee uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if addressee is null or addressee = uid then raise exception 'invalid addressee'; end if;
  insert into public.friendships (requester_id, addressee_id, status)
  values (uid, addressee, 'pending')
  on conflict (requester_id, addressee_id) do nothing;
end;
$$;

create or replace function public.accept_friend_request(requester uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  update public.friendships
     set status = 'accepted', accepted_at = now()
   where requester_id = requester and addressee_id = uid and status = 'pending';
  if not found then raise exception 'no pending request'; end if;
end;
$$;

create or replace function public.decline_friend_request(requester uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  delete from public.friendships
   where requester_id = requester and addressee_id = uid;
end;
$$;

create or replace function public.remove_friend(other uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  delete from public.friendships
   where (requester_id = uid and addressee_id = other)
      or (requester_id = other and addressee_id = uid);
end;
$$;

create or replace function public.create_invite()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
  tok text := encode(gen_random_bytes(16), 'hex');
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  insert into public.invite_links (token, owner_id, expires_at, max_uses)
  values (tok, uid, now() + interval '30 days', 10);
  return tok;
end;
$$;

create or replace function public.redeem_invite(token text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
  link public.invite_links%rowtype;
  owner uuid;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into link from public.invite_links where invite_links.token = redeem_invite.token for update;
  if not found then raise exception 'invalid invite token'; end if;
  owner := link.owner_id;
  if link.expires_at is not null and link.expires_at <= now() then
    raise exception 'invite expired';
  end if;
  if owner = uid then
    return owner;
  end if;
  -- idempotent: only create + count if not already friends
  if not exists (
    select 1 from public.friendships
    where (requester_id = owner and addressee_id = uid)
       or (requester_id = uid and addressee_id = owner)
  ) then
    if link.max_uses is not null and link.uses >= link.max_uses then
      raise exception 'invite overused';
    end if;
    insert into public.friendships (requester_id, addressee_id, status, accepted_at)
    values (owner, uid, 'accepted', now())
    on conflict (requester_id, addressee_id) do update
      set status = 'accepted', accepted_at = coalesce(public.friendships.accepted_at, now());
    update public.invite_links set uses = uses + 1 where invite_links.token = redeem_invite.token;
  end if;
  return owner;
end;
$$;

create or replace function public.create_shared_goal(payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
  gid uuid := gen_random_uuid();
  gname text := coalesce(payload ->> 'name', '');
  gtype text := coalesce(payload ->> 'type', 'daily');
  gtarget numeric := coalesce((payload ->> 'target')::numeric, 0);
  gunite text := coalesce(payload ->> 'unit', '');
  gstep numeric := coalesce((payload ->> 'step')::numeric, 1);
  gdays int := coalesce((payload ->> 'days')::int, 1);
  gstart date := (payload ->> 'start')::date;
  gvis text := coalesce(payload ->> 'visibility', 'friends');
  new_goal text := gen_random_uuid()::text;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if gname = '' or gstart is null then raise exception 'invalid payload'; end if;
  insert into public.goal_groups (id, name, type, target, unit, days, start, owner_id, visibility)
  values (gid, gname, gtype, gtarget, gunite, gdays, gstart, uid, gvis);
  insert into public.goal_members (group_id, user_id, role) values (gid, uid, 'owner');
  insert into public.goals (user_id, id, name, type, target, unit, step, days, start, category, priority, visibility, icon, group_id)
  values (uid, new_goal, gname, gtype, gtarget, gunite, gstep, gdays, gstart, 'other', 'medium', 'private', '🎯', gid);
  return gid;
end;
$$;

create or replace function public.join_shared_goal(group_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
  grp public.goal_groups%rowtype;
  existing_goal text;
  new_goal text := gen_random_uuid()::text;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into grp from public.goal_groups where id = join_shared_goal.group_id;
  if not found then raise exception 'group not found'; end if;
  select g.id into existing_goal from public.goals g
   where g.user_id = uid and g.group_id = join_shared_goal.group_id limit 1;
  if found then
    insert into public.goal_members (group_id, user_id, role)
    values (join_shared_goal.group_id, uid, 'editor')
    on conflict (group_id, user_id) do nothing;
    return existing_goal;
  end if;
  insert into public.goal_members (group_id, user_id, role)
  values (join_shared_goal.group_id, uid, 'editor')
  on conflict (group_id, user_id) do nothing;
  insert into public.goals (user_id, id, name, type, target, unit, step, days, start, category, priority, visibility, icon, group_id)
  values (uid, new_goal, grp.name, grp.type, grp.target, grp.unit, 1, grp.days, grp.start, 'other', 'medium', 'private', '🎯', join_shared_goal.group_id);
  return new_goal;
end;
$$;

create or replace function public.leave_shared_goal(group_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
  is_owner boolean;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select (owner_id = uid) into is_owner from public.goal_groups where id = leave_shared_goal.group_id;
  if is_owner then raise exception 'owner cannot leave'; end if;
  delete from public.goals where user_id = uid and group_id = leave_shared_goal.group_id;
  delete from public.goal_members where group_id = leave_shared_goal.group_id and user_id = uid;
end;
$$;

create or replace function public.friends_of()
returns table (id uuid, username text, display_name text, avatar_url text)
language sql
security definer
set search_path = public
stable
as $$
  select p.id, p.username, p.display_name, p.avatar_url
  from public.profiles p
  where p.id in (
    select f.addressee_id from public.friendships f
      where f.requester_id = auth.uid() and f.status = 'accepted'
    union
    select f.requester_id from public.friendships f
      where f.addressee_id = auth.uid() and f.status = 'accepted'
  );
$$;

create or replace function public.shared_goal_members(group_id uuid)
returns table (user_id uuid, role text, goal_id text)
language sql
security definer
set search_path = public
stable
as $$
  select gm.user_id, gm.role, g.id as goal_id
  from public.goal_members gm
  left join public.goals g
    on g.user_id = gm.user_id and g.group_id = gm.group_id
  where gm.group_id = shared_goal_members.group_id
    and public.is_group_member(shared_goal_members.group_id, auth.uid());
$$;

-- ---------------------------------------------------------------- 9. grants
revoke all on function public.is_group_member(uuid, uuid) from public;
revoke all on function public.is_group_owner(uuid, uuid) from public;
revoke all on function public.are_friends(uuid, uuid) from public;
grant execute on function public.is_group_member(uuid, uuid) to authenticated;
grant execute on function public.is_group_owner(uuid, uuid) to authenticated;
grant execute on function public.are_friends(uuid, uuid) to authenticated;

revoke all on function public.send_friend_request(uuid) from public;
revoke all on function public.accept_friend_request(uuid) from public;
revoke all on function public.decline_friend_request(uuid) from public;
revoke all on function public.remove_friend(uuid) from public;
revoke all on function public.create_invite() from public;
revoke all on function public.redeem_invite(text) from public;
revoke all on function public.create_shared_goal(jsonb) from public;
revoke all on function public.join_shared_goal(uuid) from public;
revoke all on function public.leave_shared_goal(uuid) from public;
revoke all on function public.friends_of() from public;
revoke all on function public.shared_goal_members(uuid) from public;

grant execute on function public.send_friend_request(uuid) to authenticated;
grant execute on function public.accept_friend_request(uuid) to authenticated;
grant execute on function public.decline_friend_request(uuid) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
grant execute on function public.create_invite() to authenticated;
grant execute on function public.redeem_invite(text) to authenticated;
grant execute on function public.create_shared_goal(jsonb) to authenticated;
grant execute on function public.join_shared_goal(uuid) to authenticated;
grant execute on function public.leave_shared_goal(uuid) to authenticated;
grant execute on function public.friends_of() to authenticated;
grant execute on function public.shared_goal_members(uuid) to authenticated;