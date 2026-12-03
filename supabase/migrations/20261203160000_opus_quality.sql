-- Opus made from a real lossless file, at a quality the person picks:
--   opus    = 256 kbps (default, "High")
--   opus160 = 160 kbps ("Small", already transparent for most listeners)
--   opus320 = 320 kbps ("Max")
-- The quality travels inside the format value, so playlists, retries, follows, parties and
-- imports carry it without any other change.

alter table public.jobs drop constraint if exists jobs_format_check;
alter table public.jobs add constraint jobs_format_check
  check (format in ('mp3', 'flac', 'opus', 'opus160', 'opus320'));

alter table public.playlist_follows drop constraint if exists playlist_follows_format_check;
alter table public.playlist_follows add constraint playlist_follows_format_check
  check (format in ('mp3', 'flac', 'opus', 'opus160', 'opus320'));

create or replace function public.retry_job_as(p_job uuid, p_url text default null, p_format text default null)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if p_url is not null and (char_length(p_url) > 500 or p_url !~ '^https://(www\.|music\.)?(youtube\.com/watch\?v=|youtu\.be/)[A-Za-z0-9_-]{6,}') then
    raise exception 'Only a YouTube video link can be picked.';
  end if;
  if p_format is not null and p_format not in ('mp3', 'flac', 'opus', 'opus160', 'opus320') then
    raise exception 'Unknown format.';
  end if;
  update public.jobs set status = 'queued', error = null, stage = null, progress = 0, worker_id = null,
    attempts = 0, started_at = null, finished_at = null, result = null, updated_at = now(),
    url = coalesce(p_url, url),
    duration = case when p_url is not null then null else duration end,
    format = coalesce(p_format, format)
  where id = p_job and kind = 'track' and status in ('failed', 'cancelled')
    and (user_id = auth.uid() or public.is_owner()) and public.is_member();
end $function$;

-- Weekly "better copy" check also retries Soulseek files that could not be verified as lossless.
create or replace function public.upgrade_candidates(p_id text, p_limit integer)
returns setof public.jobs language plpgsql security definer set search_path to 'public' as $function$
begin
  perform public.worker_check(p_id);
  return query
    select * from public.jobs j
    where j.worker_id = p_id and j.kind = 'track' and j.status = 'done' and j.shared_by is null
      and (coalesce(j.result ->> 'source', '') !~* 'soulseek|p2p' or coalesce(j.result ->> 'source', '') ~* 'unverified')
      and j.finished_at < now() - interval '2 days'
      and coalesce((j.result ->> 'upgrade_checked_at')::timestamptz, 'epoch') < now() - interval '7 days'
    order by j.finished_at
    limit least(greatest(p_limit, 1), 5);
end $function$;

-- Old results named YouTube audio "Studio Master" / "Lossless Studio"; say what it really was.
update public.jobs set result = jsonb_set(result, '{source}', to_jsonb(case
    when result->>'source' ilike 'Master Audio Transcoded%' then 'YouTube audio converted to FLAC (not lossless)'
    when result->>'source' ilike 'Studio High-Bitrate%' then 'YouTube audio stream'
    when result->>'source' ilike 'Standard Audio Stream%' then 'YouTube audio stream (fallback)'
    else result->>'source' end))
where result ? 'source' and result->>'source' ~* '^(Master Audio Transcoded|Studio High-Bitrate|Standard Audio Stream)';
