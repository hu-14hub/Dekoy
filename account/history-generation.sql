-- Existing DEKOY databases only. Retain function privileges and reject older clients that drop a history reset.
create or replace function dekoy_private.write_profile(expected bigint,body jsonb) returns bigint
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
