-- The app said "paused for low battery" whenever a machine was not taking songs, even when it was
-- switched off on the machine itself or waiting for Wi-Fi. The worker already reports the real
-- reason in stats.waiting; hand it to the app.
drop function if exists public.my_machines();

create function public.my_machines()
returns table(id text, name text, kind text, personal boolean, power text, online boolean, asleep boolean,
              last_seen timestamptz, accepting boolean, soulseek boolean, battery jsonb, active integer,
              done integer, failed integer, version text, waiting text)
language sql stable security definer set search_path to 'public'
as $$
  select w.id, w.name, w.kind, a.device_of is not null, w.power,
         coalesce(w.last_seen > now() - case when w.power = 'off' then interval '12 minutes' else interval '75 seconds' end, false),
         coalesce((w.stats ->> 'asleep')::boolean, false), w.last_seen, w.accepting,
         coalesce((w.stats ->> 'soulseek_account')::boolean, false), w.stats -> 'battery',
         coalesce(jsonb_array_length(w.stats -> 'active'), 0), coalesce((w.stats ->> 'done')::integer, 0),
         coalesce((w.stats ->> 'failed')::integer, 0), w.version, w.stats ->> 'waiting'
  from public.workers w left join public.profiles a on a.id = w.account
  where (a.device_of = auth.uid() and not a.disabled and public.is_member())
     or (a.device_of is null and public.is_owner())
  order by a.device_of is not null, w.kind, w.name
$$;

revoke all on function public.my_machines() from public, anon;
grant execute on function public.my_machines() to authenticated, service_role;
