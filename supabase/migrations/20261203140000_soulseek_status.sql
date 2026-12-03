-- Expose live Soulseek probe state (working / blocked / login_failed / off / checking)
-- to the app and route FLAC, MP3 and Opus jobs to a machine where Soulseek actually works:
-- a machine whose Soulseek is blocked leaves them for up to 10 minutes while another machine's works.

drop function if exists public.my_machines();

create function public.my_machines()
returns table(id text, name text, kind text, personal boolean, power text, online boolean, asleep boolean,
              last_seen timestamptz, accepting boolean, soulseek boolean, battery jsonb, active integer,
              done integer, failed integer, version text, waiting text, soulseek_status jsonb)
language sql stable security definer set search_path to 'public'
as $$
  select w.id, w.name, w.kind, a.device_of is not null, w.power,
         coalesce(w.last_seen > now() - case when w.power = 'off' then interval '12 minutes' else interval '75 seconds' end, false),
         coalesce((w.stats ->> 'asleep')::boolean, false), w.last_seen, w.accepting,
         coalesce((w.stats ->> 'soulseek_account')::boolean, false), w.stats -> 'battery',
         coalesce(jsonb_array_length(w.stats -> 'active'), 0), coalesce((w.stats ->> 'done')::integer, 0),
         coalesce((w.stats ->> 'failed')::integer, 0), w.version, w.stats ->> 'waiting',
         w.stats -> 'soulseek'
  from public.workers w left join public.profiles a on a.id = w.account
  where (a.device_of = auth.uid() and not a.disabled and public.is_member())
     or (a.device_of is null and public.is_owner())
  order by a.device_of is not null, w.kind, w.name
$$;

revoke all on function public.my_machines() from public, anon;
grant execute on function public.my_machines() to authenticated, service_role;

create or replace function public.worker_claim(p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_kind text;
  v_ss text;
  v_other_ss boolean := false;
  v_for uuid := public.my_device_of();
  v_job public.jobs%rowtype;
begin
  perform public.worker_check(p_id);
  select kind, coalesce(stats -> 'soulseek' ->> 'state', '')
    into v_kind, v_ss
    from public.workers
   where id = p_id and accepting and power = 'on';
  if v_kind is null then return null; end if;

  if v_for is not null then
    if v_ss <> 'working' then
      select exists (
        select 1 from public.workers w join public.profiles a on a.id = w.account
        where w.id <> p_id and a.device_of = v_for and w.power = 'on' and w.accepting
          and w.last_seen > now() - interval '75 seconds'
          and w.stats -> 'soulseek' ->> 'state' = 'working'
      ) into v_other_ss;
    end if;
    select j.* into v_job from public.jobs j
    where j.status = 'queued' and j.user_id = v_for and j.target in ('mine', 'any')
      and not (v_other_ss and j.target = 'any' and (j.format in ('flac', 'mp3') or j.format like 'opus%') and j.created_at > now() - interval '10 minutes')
    order by (j.target = 'mine') desc, j.created_at
    limit 1 for update of j skip locked;
  else
    if v_ss <> 'working' then
      select exists (
        select 1 from public.workers w left join public.profiles a on a.id = w.account
        where w.id <> p_id and a.device_of is null and w.power = 'on' and w.accepting
          and w.last_seen > now() - interval '75 seconds'
          and w.stats -> 'soulseek' ->> 'state' = 'working'
      ) into v_other_ss;
    end if;
    select j.* into v_job from public.jobs j join public.profiles p on p.id = j.user_id
    where j.status = 'queued' and (j.target = 'any' or j.target = v_kind) and not p.disabled
      and not (v_other_ss and j.target = 'any' and (j.format in ('flac', 'mp3') or j.format like 'opus%') and j.created_at > now() - interval '10 minutes')
    order by (select count(*) from public.jobs r where r.user_id = j.user_id and r.status = 'running'), j.created_at
    limit 1 for update of j skip locked;
  end if;

  if not found then return null; end if;
  update public.jobs set status = 'running', worker_id = p_id, started_at = now(), attempts = attempts + 1,
    stage = 'Shero picked it up', progress = 0.03, updated_at = now()
  where id = v_job.id returning * into v_job;
  return to_jsonb(v_job) || jsonb_build_object('requester_role', (select role from public.profiles where id = v_job.user_id),
    'personal', v_for is not null);
end $$;

revoke all on function public.worker_claim(text) from public, anon;
grant execute on function public.worker_claim(text) to authenticated, service_role;
