-- 3.6.0: parties (shared playlists), importing a song list, swapping in better copies, the
-- Control Room setting a machine's limits from anywhere, and an English "ready" stage.

/* ------------------------------------------------------------------ parties */
create table if not exists public.parties (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 60),
  code       text not null unique,
  owner      uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.party_members (
  party_id  uuid not null references public.parties(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (party_id, user_id)
);
create table if not exists public.party_songs (
  id         uuid primary key default gen_random_uuid(),
  party_id   uuid not null references public.parties(id) on delete cascade,
  job_id     uuid not null references public.jobs(id) on delete cascade,
  song_key   text not null,
  added_by   uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (party_id, song_key)
);
-- Read and changed only through the functions below.
alter table public.parties enable row level security;
alter table public.party_members enable row level security;
alter table public.party_songs enable row level security;

create or replace function public.song_key(p_result jsonb, p_artist text, p_title text)
returns text language sql immutable as $$
  select lower(coalesce(p_result ->> 'artist', p_artist, '')) || '|' || lower(coalesce(p_result ->> 'track', p_title, ''))
$$;

create or replace function public.create_party(p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v_code text; v_id uuid;
begin
  if not public.is_member() then raise exception 'Members only.'; end if;
  if (select count(*) from public.parties where owner = auth.uid()) >= 10 then raise exception 'You already host 10 parties.'; end if;
  v_code := lower(substr(md5(gen_random_uuid()::text), 1, 6));
  insert into public.parties (name, code, owner) values (btrim(p_name), v_code, auth.uid()) returning id into v_id;
  insert into public.party_members (party_id, user_id) values (v_id, auth.uid());
  return v_code;
end $$;

create or replace function public.join_party(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_member() then raise exception 'Members only.'; end if;
  select id into v_id from public.parties where code = lower(btrim(p_code));
  if v_id is null then raise exception 'No party with that code.'; end if;
  insert into public.party_members (party_id, user_id) values (v_id, auth.uid()) on conflict do nothing;
  return v_id;
end $$;

create or replace function public.leave_party(p_party uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.party_members where party_id = p_party and user_id = auth.uid();
  delete from public.parties p where p.id = p_party and not exists (select 1 from public.party_members m where m.party_id = p.id);
$$;

create or replace function public.add_to_party(p_party uuid, p_job uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_job public.jobs%rowtype;
begin
  if not exists (select 1 from public.party_members where party_id = p_party and user_id = auth.uid()) then raise exception 'Join the party first.'; end if;
  select * into v_job from public.jobs where id = p_job and user_id = auth.uid() and kind = 'track' and status = 'done';
  if not found then raise exception 'Only your own finished songs can be added.'; end if;
  insert into public.party_songs (party_id, job_id, song_key, added_by)
  values (p_party, p_job, public.song_key(v_job.result, v_job.artist, v_job.title), auth.uid())
  on conflict (party_id, song_key) do nothing;
  return found;
end $$;

-- Parties I am in, with their songs and members, newest first.
create or replace function public.my_parties()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x ->> 'created_at' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', p.id, 'name', p.name, 'code', p.code, 'host', (select username from public.profiles where id = p.owner),
      'mine', p.owner = auth.uid(), 'created_at', p.created_at,
      'members', (select jsonb_agg(pr.username order by m.joined_at) from public.party_members m join public.profiles pr on pr.id = m.user_id where m.party_id = p.id),
      'songs', coalesce((select jsonb_agg(jsonb_build_object('key', s.song_key, 'track', coalesce(j.result ->> 'track', j.title), 'artist', coalesce(j.result ->> 'artist', j.artist),
                 'by', (select username from public.profiles where id = s.added_by)) order by s.created_at)
               from public.party_songs s join public.jobs j on j.id = s.job_id where s.party_id = p.id), '[]'::jsonb)
    ) as x
    from public.parties p
    where exists (select 1 from public.party_members m where m.party_id = p.id and m.user_id = auth.uid())
  ) t
$$;

-- Bring every party song I do not have into my library, grouped as a playlist named after the
-- party. Nothing is fetched again: the copies point at the same files.
create or replace function public.party_sync(p_party uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare v_party public.parties%rowtype; v_parent uuid; v_n integer;
begin
  select * into v_party from public.parties where id = p_party;
  if not found or not exists (select 1 from public.party_members where party_id = p_party and user_id = auth.uid()) then raise exception 'Join the party first.'; end if;
  select id into v_parent from public.jobs where user_id = auth.uid() and kind = 'playlist' and result ->> 'party' = p_party::text limit 1;
  if v_parent is null then
    insert into public.jobs (user_id, kind, query, status, progress, result, started_at, finished_at)
    values (auth.uid(), 'playlist', 'Party: ' || v_party.name, 'done', 1,
            jsonb_build_object('name', v_party.name, 'party', p_party, 'tracks', 0, 'pending', '[]'::jsonb), now(), now())
    returning id into v_parent;
  end if;
  insert into public.jobs (user_id, kind, parent_id, query, artist, title, album, duration, format, target, status, progress,
                           worker_id, result, lrc, started_at, finished_at, shared_by)
  select auth.uid(), 'track', v_parent, j.query, j.artist, j.title, j.album, j.duration, j.format, j.target, 'done', 1,
         j.worker_id, j.result, j.lrc, now(), now(), (select username from public.profiles where id = s.added_by)
  from public.party_songs s join public.jobs j on j.id = s.job_id
  where s.party_id = p_party
    and not exists (select 1 from public.jobs h where h.user_id = auth.uid() and h.kind = 'track' and h.status = 'done'
                    and public.song_key(h.result, h.artist, h.title) = s.song_key);
  get diagnostics v_n = row_count;
  update public.jobs set result = jsonb_set(result, '{tracks}', to_jsonb((select count(*) from public.jobs where parent_id = v_parent))) where id = v_parent;
  return v_n;
end $$;

/* ------------------------------------------------------------------ importing a song list */
-- A list of songs from a file (Spotify Liked Songs exported as CSV, for example) becomes a
-- playlist: as many songs as today's limit allows are queued, the rest wait on the playlist.
create or replace function public.import_tracks(p_name text, p_tracks jsonb, p_format text, p_target text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_parent uuid; v_target text; v_cap integer; v_rows jsonb; v_n integer; v_skipped integer;
begin
  if not public.is_member() then raise exception 'Members only.'; end if;
  if jsonb_typeof(p_tracks) <> 'array' or jsonb_array_length(p_tracks) = 0 then raise exception 'The file has no songs.'; end if;
  if jsonb_array_length(p_tracks) > 5000 then raise exception 'That is more than 5000 songs. Split the file.'; end if;
  v_target := case when p_target = 'mine' or (public.is_owner() and p_target in ('pc', 'phone')) then p_target else 'any' end;
  -- songs already in the library are left out
  select coalesce(jsonb_agg(t order by n), '[]'::jsonb) into v_rows
  from jsonb_array_elements(p_tracks) with ordinality as e(t, n)
  where coalesce(btrim(t ->> 'title'), '') <> ''
    and not exists (select 1 from public.jobs h where h.user_id = auth.uid() and h.kind = 'track' and h.status in ('done', 'queued', 'running')
                    and public.song_key(h.result, h.artist, h.title) = lower(coalesce(t ->> 'artist', '')) || '|' || lower(t ->> 'title'));
  v_skipped := jsonb_array_length(p_tracks) - jsonb_array_length(v_rows);
  v_rows := (select coalesce(jsonb_agg(jsonb_build_object('query', left(coalesce(t ->> 'artist', '') || ' - ' || (t ->> 'title'), 500),
               'artist', left(t ->> 'artist', 300), 'title', left(t ->> 'title', 300), 'album', left(t ->> 'album', 300),
               'duration', nullif((t ->> 'duration')::real, 0)) order by n), '[]'::jsonb)
             from jsonb_array_elements(v_rows) with ordinality as e(t, n));
  v_cap := case when v_target = 'mine' then 500 else least(500, coalesce(public.songs_left_today(auth.uid()), 0)) end;
  insert into public.jobs (user_id, kind, query, format, target, status, progress, result, started_at, finished_at)
  values (auth.uid(), 'playlist', left('Imported: ' || coalesce(nullif(btrim(p_name), ''), 'songs'), 500), coalesce(nullif(p_format, ''), 'mp3'), v_target, 'done', 1,
          jsonb_build_object('name', coalesce(nullif(btrim(p_name), ''), 'Imported songs'), 'tracks', 0, 'found', jsonb_array_length(v_rows),
                             'pending', coalesce((select jsonb_agg(t order by n) from jsonb_array_elements(v_rows) with ordinality as e(t, n) where n > v_cap), '[]'::jsonb)),
          now(), now())
  returning id into v_parent;
  insert into public.jobs (user_id, kind, parent_id, query, artist, title, album, duration, format, target)
  select auth.uid(), 'track', v_parent, t ->> 'query', t ->> 'artist', t ->> 'title', t ->> 'album', (t ->> 'duration')::real,
         coalesce(nullif(p_format, ''), 'mp3'), v_target
  from jsonb_array_elements(v_rows) with ordinality as e(t, n) where n <= v_cap;
  get diagnostics v_n = row_count;
  update public.jobs set result = jsonb_set(result, '{tracks}', to_jsonb(v_n)) where id = v_parent;
  return jsonb_build_object('queued', v_n, 'waiting', greatest(0, jsonb_array_length(v_rows) - v_n), 'skipped', v_skipped, 'playlist', v_parent);
end $$;

/* ------------------------------------------------------------------ better copies */
-- Workers, when idle: songs they hold that came from YouTube and were not checked for a week
-- are tried on Soulseek again.
create or replace function public.upgrade_candidates(p_id text, p_limit integer)
returns setof public.jobs language plpgsql security definer set search_path = public as $$
begin
  perform public.worker_check(p_id);
  return query
    select * from public.jobs j
    where j.worker_id = p_id and j.kind = 'track' and j.status = 'done' and j.shared_by is null
      and coalesce(j.result ->> 'source', '') !~* 'soulseek|p2p'
      and j.finished_at < now() - interval '2 days'
      and coalesce((j.result ->> 'upgrade_checked_at')::timestamptz, 'epoch') < now() - interval '7 days'
    order by j.finished_at
    limit least(greatest(p_limit, 1), 5);
end $$;

create or replace function public.worker_upgrade_result(p_id text, p_job uuid, p_result jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.worker_check(p_id);
  update public.jobs set
    result = coalesce(result, '{}'::jsonb) || coalesce(p_result, '{}'::jsonb) || jsonb_build_object('upgrade_checked_at', now()),
    updated_at = now()
  where id = p_job and worker_id = p_id and kind = 'track' and status = 'done';
end $$;

/* ------------------------------------------------------------------ machine settings from the Control Room */
alter table public.workers add column if not exists desired_settings jsonb;
alter table public.workers add column if not exists settings_rev integer not null default 0;

create or replace function public.set_machine_settings(p_id text, p_settings jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_rev integer;
begin
  if not public.is_owner() then raise exception 'Only the owner can change a machine.'; end if;
  update public.workers set desired_settings = p_settings, settings_rev = settings_rev + 1 where id = p_id returning settings_rev into v_rev;
  if v_rev is null then raise exception 'No such machine.'; end if;
  return v_rev;
end $$;

create or replace function public.worker_settings(p_id text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.worker_check(p_id);
  return (select jsonb_build_object('rev', settings_rev, 'settings', desired_settings) from public.workers where id = p_id);
end $$;

revoke all on function public.create_party(text), public.join_party(text), public.leave_party(uuid), public.add_to_party(uuid, uuid),
  public.my_parties(), public.party_sync(uuid), public.import_tracks(text, jsonb, text, text),
  public.upgrade_candidates(text, integer), public.worker_upgrade_result(text, uuid, jsonb),
  public.set_machine_settings(text, jsonb), public.worker_settings(text) from public, anon;
grant execute on function public.create_party(text), public.join_party(text), public.leave_party(uuid), public.add_to_party(uuid, uuid),
  public.my_parties(), public.party_sync(uuid), public.import_tracks(text, jsonb, text, text),
  public.upgrade_candidates(text, integer), public.worker_upgrade_result(text, uuid, jsonb),
  public.set_machine_settings(text, jsonb), public.worker_settings(text) to authenticated;

/* ------------------------------------------------------------------ English "ready" stage */
CREATE OR REPLACE FUNCTION public.worker_finish(p_id text, p_job uuid, p_ok boolean, p_result jsonb, p_lrc text, p_error text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.worker_check(p_id);
  update public.jobs set
    status = case when p_ok then 'done' else 'failed' end,
    result = p_result, lrc = left(p_lrc, 200000), error = left(p_error, 500),
    progress = case when p_ok then 1 else progress end,
    stage = case when p_ok then 'Yatta!' else 'Could not fetch' end,
    finished_at = now(), updated_at = now()
  where id = p_job and worker_id = p_id and status = 'running';
end $function$

;
