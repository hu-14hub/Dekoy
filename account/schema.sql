-- Dedicated Dekoy project. Apply once. Never expose the private schema through PostgREST.
begin;
create table public.dekoy_profiles (
 owner uuid primary key references auth.users(id) on delete cascade,
 revision bigint not null check (revision>0),
 data jsonb not null check (jsonb_typeof(data)='object' and data @> '{"version":2}' and octet_length(data::text)<=10485760),
 updated_at timestamptz not null default now()
);
alter table public.dekoy_profiles enable row level security;
revoke all on public.dekoy_profiles from public,anon,authenticated;
grant select on public.dekoy_profiles to authenticated;
create policy own_profile on public.dekoy_profiles for select to authenticated using ((select auth.uid())=owner);

-- Only a verified caller can update their own row, and only at the expected revision.
create schema dekoy_private;
revoke all on schema dekoy_private from public,anon;
grant usage on schema dekoy_private to authenticated;
create function dekoy_private.write_profile(expected bigint,body jsonb) returns bigint
language plpgsql security definer set search_path='' as $$
declare who uuid := auth.uid(); result bigint;
begin
 if who is null or expected is null or expected<0 then raise exception 'invalid session or revision'; end if;
 if expected=0 then
  insert into public.dekoy_profiles(owner,revision,data) values(who,1,body)
    on conflict(owner) do nothing returning revision into result;
 else
  update public.dekoy_profiles set data=body,revision=revision+1,updated_at=now()
    where owner=who and revision=expected
      and coalesce((body->>'historyGeneration')::bigint,0)>=coalesce((data->>'historyGeneration')::bigint,0)
    returning revision into result;
 end if;
 return result;
end;
$$;
revoke all on function dekoy_private.write_profile(bigint,jsonb) from public,anon;
grant execute on function dekoy_private.write_profile(bigint,jsonb) to authenticated;
create function public.save_dekoy_profile(expected bigint,body jsonb) returns bigint
language sql security invoker set search_path='' as $$
 select dekoy_private.write_profile(expected,body)
$$;
revoke all on function public.save_dekoy_profile(bigint,jsonb) from public,anon;
grant execute on function public.save_dekoy_profile(bigint,jsonb) to authenticated;
commit;
