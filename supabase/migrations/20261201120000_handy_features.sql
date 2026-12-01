-- 3.5.0: notifications with the app closed, followed playlists, picking another upload for a
-- song that came back wrong, and sending a song to a friend.

/* ------------------------------------------------------------------ notifications */
-- The Android app checks every 15 minutes, even when closed, for songs that finished. It has no
-- session then, so it asks with a per-person key that reveals only song titles, and nothing else.
alter table public.profiles add column if not exists notify_key uuid not null default gen_random_uuid();

create or replace function public.my_notify_key()
returns uuid language sql stable security definer set search_path = public as $$
  select notify_key from public.profiles where id = auth.uid() and public.is_member()
$$;

create or replace function public.notify_done(p_key uuid, p_since timestamptz)
returns table (id uuid, title text, artist text, finished_at timestamptz)
language sql stable security definer set search_path = public as $$
  select j.id, coalesce(j.result ->> 'track', j.title, j.query), coalesce(j.result ->> 'artist', j.artist), j.finished_at
  from public.jobs j join public.profiles p on p.id = j.user_id
  where p.notify_key = p_key and not p.disabled
    and j.kind = 'track' and j.status = 'done'
    and j.finished_at > greatest(p_since, now() - interval '2 days')
  order by j.finished_at
  limit 30
$$;

/* ------------------------------------------------------------------ followed playlists */
create table if not exists public.playlist_follows (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  url            text not null check (char_length(url) <= 500 and url ~ '^https://'),
  name           text check (char_length(name) <= 200),
  format         text not null default 'mp3' check (format in ('mp3', 'flac', 'opus')),
  target         text not null default 'any' check (target in ('any', 'mine', 'pc', 'phone')),
  created_at     timestamptz not null default now(),
  last_queued_at timestamptz not null default now(),
  unique (user_id, url)
);
alter table public.playlist_follows enable row level security;
drop policy if exists "own follows" on public.playlist_follows;
create policy "own follows" on public.playlist_follows for select to authenticated using (user_id = auth.uid());
drop policy if exists "drop own follows" on public.playlist_follows;
create policy "drop own follows" on public.playlist_follows for delete to authenticated using (user_id = auth.uid());
grant select, delete on public.playlist_follows to authenticated;

alter table public.jobs add column if not exists follow_id uuid references public.playlist_follows(id) on delete set null;
alter table public.jobs add column if not exists shared_by text;

create or replace function public.follow_playlist(p_url text, p_name text, p_format text, p_target text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_member() then raise exception 'Members only.'; end if;
  if p_url !~ '^https://' or char_length(p_url) > 500 then raise exception 'That is not a playlist link.'; end if;
  if (select count(*) from public.playlist_follows where user_id = auth.uid()) >= 20 then
    raise exception 'You already follow 20 playlists. Unfollow one first.';
  end if;
  insert into public.playlist_follows (user_id, url, name, format, target)
  values (auth.uid(), p_url, left(p_name, 200), coalesce(nullif(p_format, ''), 'mp3'),
          case when p_target in ('any', 'mine') or (public.is_owner() and p_target in ('pc', 'phone')) then p_target else 'any' end)
  on conflict (user_id, url) do update set name = coalesce(excluded.name, playlist_follows.name), format = excluded.format
  returning id into v_id;
  return v_id;
end $$;

-- Called by the workers about once an hour: every followed playlist not checked for a week is
-- queued again. Its songs that are already in the person's library are skipped (below).
create or replace function public.queue_due_follows(p_id text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  perform public.worker_check(p_id);
  with due as (
    update public.playlist_follows f set last_queued_at = now()
    where f.last_queued_at < now() - interval '7 days'
      and not exists (select 1 from public.jobs j where j.follow_id = f.id and j.status in ('queued', 'running'))
      and exists (select 1 from public.profiles p where p.id = f.user_id and not p.disabled and p.role in ('owner', 'member'))
    returning f.*
  )
  insert into public.jobs (user_id, kind, query, url, format, target, follow_id)
  select user_id, 'playlist', url, url, format, target, id from due;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Playlists add their songs as before; a followed playlist leaves out songs the person already has.
create or replace function public.worker_add_children(p_id text, p_parent uuid, p_tracks jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_parent public.jobs%rowtype;
  v_cap integer;
  v_n integer;
begin
  perform public.worker_check(p_id);
  select * into v_parent from public.jobs where id = p_parent and worker_id = p_id and kind = 'playlist';
  if not found then return 0; end if;
  v_cap := case when v_parent.target = 'mine' then 500 else least(500, coalesce(public.songs_left_today(v_parent.user_id), 0)) end;
  insert into public.jobs (user_id, kind, parent_id, query, artist, title, album, duration, format, target)
  select v_parent.user_id, 'track', p_parent, left(t ->> 'query', 500), left(t ->> 'artist', 300),
         left(t ->> 'title', 300), left(t ->> 'album', 300), nullif((t ->> 'duration')::real, 0), v_parent.format, v_parent.target
  from (
    select t, row_number() over (order by n) as k
    from jsonb_array_elements(p_tracks) with ordinality as e(t, n)
    where coalesce(btrim(t ->> 'query'), '') <> ''
      and (v_parent.follow_id is null or not exists (
        select 1 from public.jobs h
        where h.user_id = v_parent.user_id and h.kind = 'track' and h.status in ('done', 'queued', 'running')
          and (lower(h.query) = lower(t ->> 'query')
               or (lower(coalesce(h.result ->> 'artist', h.artist)) = lower(t ->> 'artist')
                   and lower(coalesce(h.result ->> 'track', h.title)) = lower(t ->> 'title')))))
  ) x
  where k <= v_cap;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

/* ------------------------------------------------------------------ the wrong song came back */
-- Fetch a finished song again from an upload the person picked; the same row is reused, so it
-- keeps its place in playlists.
create or replace function public.refetch_job(p_job uuid, p_url text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_url is null or char_length(p_url) > 500 or p_url !~ '^https://(www\.|music\.)?(youtube\.com/watch\?v=|youtu\.be/)[A-Za-z0-9_-]{6,}' then
    raise exception 'Pick a YouTube video link.';
  end if;
  update public.jobs set status = 'queued', error = null, stage = null, progress = 0, worker_id = null,
    attempts = 0, started_at = null, finished_at = null, result = null, lrc = null, updated_at = now(),
    url = p_url, duration = null
  where id = p_job and kind = 'track' and status = 'done' and shared_by is null
    and (user_id = auth.uid() or public.is_owner()) and public.is_member();
  if not found then raise exception 'That song cannot be fetched again.'; end if;
end $$;

/* ------------------------------------------------------------------ send a song to a friend */
create or replace function public.member_names()
returns setof text language sql stable security definer set search_path = public as $$
  select username from public.profiles
  where public.is_member() and role in ('owner', 'member') and not disabled and id <> auth.uid()
  order by username
$$;

-- A copy of a finished song appears in the friend's library at once; nothing is fetched again,
-- because the copy points at the same file on the same machine.
create or replace function public.share_job(p_job uuid, p_username text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_job public.jobs%rowtype;
  v_to public.profiles%rowtype;
  v_me text;
begin
  if not public.is_member() then raise exception 'Members only.'; end if;
  select * into v_job from public.jobs where id = p_job and user_id = auth.uid() and kind = 'track' and status = 'done';
  if not found then raise exception 'Only your own finished songs can be sent.'; end if;
  select * into v_to from public.profiles where username = lower(btrim(p_username)) and role in ('owner', 'member') and not disabled;
  if not found or v_to.id = auth.uid() then raise exception 'No member with that username.'; end if;
  if (select count(*) from public.jobs where shared_by is not null and finished_at > now() - interval '1 day'
        and shared_by = (select username from public.profiles where id = auth.uid())) >= 100 then
    raise exception 'That is 100 songs sent today. More tomorrow.';
  end if;
  select username into v_me from public.profiles where id = auth.uid();
  insert into public.jobs (user_id, kind, query, artist, title, album, duration, format, target, status, progress,
                           worker_id, result, lrc, started_at, finished_at, shared_by)
  values (v_to.id, 'track', v_job.query, v_job.artist, v_job.title, v_job.album, v_job.duration, v_job.format, v_job.target,
          'done', 1, v_job.worker_id, v_job.result, v_job.lrc, now(), now(), v_me);
  return v_to.username;
end $$;

revoke all on function public.my_notify_key(), public.follow_playlist(text, text, text, text), public.refetch_job(uuid, text),
  public.member_names(), public.share_job(uuid, text), public.queue_due_follows(text) from public, anon;
grant execute on function public.my_notify_key(), public.follow_playlist(text, text, text, text), public.refetch_job(uuid, text),
  public.member_names(), public.share_job(uuid, text), public.queue_due_follows(text) to authenticated;
revoke all on function public.notify_done(uuid, timestamptz) from public;
grant execute on function public.notify_done(uuid, timestamptz) to anon, authenticated;
