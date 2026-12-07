-- Providence: shared universes on Supabase.
-- Run once in the Supabase dashboard: SQL Editor → New query → paste all of this → Run.
-- Safe to run again (everything is "if not exists" / "or replace").
--
-- Model: each shared universe's data is stored as generic rows (one per local SQLite row), so the
-- app's own data model stays in the app. Access is per universe: owner / editor / viewer.

-- ---------- tables ----------

create table if not exists pv_profiles (
  id uuid primary key references auth.users on delete cascade,
  email text not null,
  name text not null default '',
  color text not null default '#14b8a6'
);

create table if not exists pv_universes (
  id uuid primary key,
  name text not null,
  owner uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists pv_members (
  universe_id uuid not null references pv_universes on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  primary key (universe_id, user_id)
);

create table if not exists pv_invites (
  universe_id uuid not null references pv_universes on delete cascade,
  email text not null,
  role text not null check (role in ('editor', 'viewer')),
  invited_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (universe_id, email)
);

-- One row per row of the app's local database (entries, links, templates, …).
create table if not exists pv_rows (
  universe_id uuid not null references pv_universes on delete cascade,
  tbl text not null,
  key text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (universe_id, tbl, key)
);

-- Live co-editing state (Yjs) for descriptions.
create table if not exists pv_ydocs (
  universe_id uuid not null references pv_universes on delete cascade,
  doc text not null,
  state text not null,
  updated_at timestamptz not null default now(),
  primary key (universe_id, doc)
);

-- ---------- helpers (security definer so policies don't recurse) ----------

create or replace function pv_role(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from pv_members where universe_id = u and user_id = auth.uid()
$$;

create or replace function pv_is_member(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from pv_members where universe_id = u and user_id = auth.uid())
$$;

create or replace function pv_can_edit(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(pv_role(u) in ('owner', 'editor'), false)
$$;

-- Turns any invites for the signed-in user's email into memberships. Called after sign-in.
create or replace function pv_accept_invites() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into pv_members (universe_id, user_id, role)
    select i.universe_id, auth.uid(), i.role from pv_invites i
    where lower(i.email) = lower(auth.jwt() ->> 'email')
  on conflict (universe_id, user_id) do nothing;
  get diagnostics n = row_count;
  delete from pv_invites where lower(email) = lower(auth.jwt() ->> 'email');
  return n;
end $$;

-- Creating a shared universe also makes the creator its owner.
create or replace function pv_add_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into pv_members (universe_id, user_id, role) values (new.id, new.owner, 'owner')
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists pv_universes_owner on pv_universes;
create trigger pv_universes_owner after insert on pv_universes for each row execute function pv_add_owner();

-- ---------- table access ----------
-- Newer Supabase projects don't give signed-in users access to new tables automatically.
-- These grants allow access in principle; the row-level security rules below decide which rows.

grant usage on schema public to authenticated;
grant select, insert, update, delete on pv_profiles, pv_universes, pv_members, pv_invites, pv_rows, pv_ydocs to authenticated;
grant execute on function pv_role(uuid), pv_is_member(uuid), pv_can_edit(uuid), pv_accept_invites() to authenticated;

-- ---------- row level security ----------

alter table pv_profiles enable row level security;
alter table pv_universes enable row level security;
alter table pv_members enable row level security;
alter table pv_invites enable row level security;
alter table pv_rows enable row level security;
alter table pv_ydocs enable row level security;

drop policy if exists "profiles readable" on pv_profiles;
create policy "profiles readable" on pv_profiles for select to authenticated using (true);
drop policy if exists "own profile" on pv_profiles;
create policy "own profile" on pv_profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "members see universe" on pv_universes;
create policy "members see universe" on pv_universes for select to authenticated using (pv_is_member(id) or owner = auth.uid());
drop policy if exists "create own universe" on pv_universes;
create policy "create own universe" on pv_universes for insert to authenticated with check (owner = auth.uid());
drop policy if exists "owner updates universe" on pv_universes;
create policy "owner updates universe" on pv_universes for update to authenticated using (owner = auth.uid());
drop policy if exists "owner deletes universe" on pv_universes;
create policy "owner deletes universe" on pv_universes for delete to authenticated using (owner = auth.uid());

drop policy if exists "members see members" on pv_members;
create policy "members see members" on pv_members for select to authenticated using (pv_is_member(universe_id));
drop policy if exists "owner manages members" on pv_members;
create policy "owner manages members" on pv_members for all to authenticated
  using (pv_role(universe_id) = 'owner') with check (pv_role(universe_id) = 'owner');
drop policy if exists "leave universe" on pv_members;
create policy "leave universe" on pv_members for delete to authenticated using (user_id = auth.uid() and role <> 'owner');

drop policy if exists "see invites" on pv_invites;
create policy "see invites" on pv_invites for select to authenticated
  using (pv_is_member(universe_id) or lower(email) = lower(auth.jwt() ->> 'email'));
drop policy if exists "owner manages invites" on pv_invites;
create policy "owner manages invites" on pv_invites for all to authenticated
  using (pv_role(universe_id) = 'owner') with check (pv_role(universe_id) = 'owner');

drop policy if exists "members read rows" on pv_rows;
create policy "members read rows" on pv_rows for select to authenticated using (pv_is_member(universe_id));
drop policy if exists "editors write rows" on pv_rows;
create policy "editors write rows" on pv_rows for all to authenticated
  using (pv_can_edit(universe_id)) with check (pv_can_edit(universe_id));

drop policy if exists "members read ydocs" on pv_ydocs;
create policy "members read ydocs" on pv_ydocs for select to authenticated using (pv_is_member(universe_id));
drop policy if exists "editors write ydocs" on pv_ydocs;
create policy "editors write ydocs" on pv_ydocs for all to authenticated
  using (pv_can_edit(universe_id)) with check (pv_can_edit(universe_id));

-- ---------- realtime ----------

alter table pv_rows replica identity full;
alter table pv_members replica identity full;
do $$ begin
  begin alter publication supabase_realtime add table pv_rows; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table pv_members; exception when duplicate_object then null; end;
end $$;

-- ---------- mixed app versions ----------
-- An older copy of Providence uploads rows without the fields it doesn't know about. Merging keeps
-- those fields instead of erasing them (keys the upload does include, even as null, still win).
create or replace function pv_rows_keep_fields() returns trigger
language plpgsql as $$
begin
  new.data = old.data || new.data;
  return new;
end $$;
drop trigger if exists pv_rows_keep_fields on pv_rows;
create trigger pv_rows_keep_fields before update on pv_rows for each row execute function pv_rows_keep_fields();

-- The newest app version that has opened each shared universe. Older copies are asked to update
-- (and only view) so they can't work against data they don't fully understand.
alter table pv_universes add column if not exists app_version text not null default '0.0.0';

create or replace function pv_version_num(v text) returns int[]
language sql immutable as $$
  select coalesce(array_agg(coalesce(nullif(regexp_replace(p, '\D', '', 'g'), ''), '0')::int order by i), '{0}')
  from unnest(string_to_array(v, '.')) with ordinality as t(p, i)
$$;

-- Records this copy's version for a universe (if newer) and returns the newest version seen.
create or replace function pv_note_version(u uuid, v text) returns text
language plpgsql security definer set search_path = public as $$
declare cur text;
begin
  if not pv_is_member(u) then return null; end if;
  update pv_universes set app_version = v
    where id = u and pv_version_num(v) > pv_version_num(app_version);
  select app_version into cur from pv_universes where id = u;
  return cur;
end $$;
grant execute on function pv_version_num(text), pv_note_version(uuid, text) to authenticated;

-- ---------- sync level 2 (Providence 0.1.6+) ----------
-- Uploads say which app version sent them. Once someone has opened a universe with a newer
-- version, uploads from older copies are refused: they send whole rows and would undo newer
-- edits (e.g. wipe a just-added image). Those copies are shown as view-only until updated.
alter table pv_rows add column if not exists client_version text;

create or replace function pv_rows_keep_fields() returns trigger
language plpgsql as $$
declare newest text;
begin
  select app_version into newest from pv_universes where id = new.universe_id;
  if pv_version_num(coalesce(new.client_version, '0')) < pv_version_num(coalesce(newest, '0')) then
    raise exception 'Providence % is out of date for this universe (it uses %). Update to keep editing.', coalesce(new.client_version, 'older'), newest
      using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then new.data = old.data || new.data; end if;
  return new;
end $$;
drop trigger if exists pv_rows_keep_fields on pv_rows;
create trigger pv_rows_keep_fields before insert or update on pv_rows for each row execute function pv_rows_keep_fields();

-- Lets the app know which of these server features are set up.
create or replace function pv_sync_level() returns int language sql immutable as $$ select 2 $$;
grant execute on function pv_sync_level() to authenticated;

-- ---------- privacy and limits (Providence 0.1.16+, sync level 3) ----------

-- Profiles (name, email, colour) are visible only to yourself and to people you share a universe with.
create or replace function pv_shares_with(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select other = auth.uid() or exists (
    select 1 from pv_members a join pv_members b on a.universe_id = b.universe_id
    where a.user_id = auth.uid() and b.user_id = other)
$$;
grant execute on function pv_shares_with(uuid) to authenticated;
drop policy if exists "profiles readable" on pv_profiles;
create policy "profiles readable" on pv_profiles for select to authenticated using (pv_shares_with(id));

-- Live channels are private: only members of a universe can join its channels.
--   room:<id>  where people are, cursors          members can send
--   edit:<id>  description edits                  editors can send
--   rows:<id>  changes sent directly to others    editors can send
-- (Policies only; never "alter table realtime.messages", which Supabase manages.)
create or replace function pv_topic_universe(t text) returns uuid
language sql immutable as $$
  select case when t ~ '^(room|edit|rows):[0-9a-fA-F-]{36}$' then split_part(t, ':', 2)::uuid end
$$;
grant execute on function pv_topic_universe(text) to authenticated;

drop policy if exists "pv members listen" on realtime.messages;
create policy "pv members listen" on realtime.messages for select to authenticated
  using (public.pv_is_member(public.pv_topic_universe(realtime.topic())));
drop policy if exists "pv members send" on realtime.messages;
create policy "pv members send" on realtime.messages for insert to authenticated
  with check (case split_part(realtime.topic(), ':', 1)
    when 'room' then public.pv_is_member(public.pv_topic_universe(realtime.topic()))
    when 'edit' then public.pv_can_edit(public.pv_topic_universe(realtime.topic()))
    when 'rows' then public.pv_can_edit(public.pv_topic_universe(realtime.topic()))
    else false end);

-- Limits, so one account can't fill the project's free database (500 MB). Change the numbers here.
create or replace function pv_max_universes() returns int language sql immutable as $$ select 10 $$;
create or replace function pv_max_bytes() returns bigint language sql immutable as $$ select 100 * 1024 * 1024::bigint $$;

-- Storage used by each shared universe (counts against its owner). Only the server changes it.
alter table pv_universes add column if not exists bytes bigint not null default 0;
revoke insert, update on pv_universes from authenticated;
grant insert (id, name, owner) on pv_universes to authenticated;
grant update (name) on pv_universes to authenticated;

create or replace function pv_universes_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from pv_universes where owner = new.owner) >= pv_max_universes() then
    raise exception 'You can share up to % universes. Stop sharing one to share another.', pv_max_universes()
      using errcode = 'PV001';
  end if;
  return new;
end $$;
drop trigger if exists pv_universes_limit on pv_universes;
create trigger pv_universes_limit before insert on pv_universes for each row execute function pv_universes_limit();

create or replace function pv_rows_usage() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  delta bigint := 0;
  u uuid;
  own uuid;
  used bigint;
begin
  if tg_op in ('INSERT', 'UPDATE') then delta := delta + octet_length(new.data::text); u := new.universe_id; end if;
  if tg_op in ('UPDATE', 'DELETE') then delta := delta - octet_length(old.data::text); u := old.universe_id; end if;
  update pv_universes set bytes = greatest(0, bytes + delta) where id = u returning owner into own;
  if delta > 0 and own is not null then
    select sum(bytes) into used from pv_universes where owner = own;
    if used > pv_max_bytes() then
      raise exception 'This universe''s owner has used their % MB of shared storage. Remove some pictures or sounds (or stop sharing a universe) to make room.', pv_max_bytes() / 1024 / 1024
        using errcode = 'PV002';
    end if;
  end if;
  return null;
end $$;
drop trigger if exists pv_rows_usage on pv_rows;
create trigger pv_rows_usage after insert or update or delete on pv_rows for each row execute function pv_rows_usage();

-- Live descriptions are stored whole; keep any one of them to a sane size.
create or replace function pv_ydocs_limit() returns trigger language plpgsql as $$
begin
  if octet_length(new.state) > 20 * 1024 * 1024 then
    raise exception 'This description is too large to share (over 20 MB).' using errcode = 'PV002';
  end if;
  return new;
end $$;
drop trigger if exists pv_ydocs_limit on pv_ydocs;
create trigger pv_ydocs_limit before insert or update on pv_ydocs for each row execute function pv_ydocs_limit();

-- Count what's already there.
update pv_universes u set bytes = coalesce((select sum(octet_length(r.data::text)) from pv_rows r where r.universe_id = u.id), 0);

create or replace function pv_sync_level() returns int language sql immutable as $$ select 3 $$;
