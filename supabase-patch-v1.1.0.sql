-- Otoyo Ekiden Timer v1.1.0
-- Team self-service setup (team name + run order) RPC only.
-- Safe for the shared school-events project: does not alter OFES tables, Site URL, existing UIDs, or existing RLS policies.

create or replace function public.ekiden_update_team_setup(
  p_team_no text,
  p_team_name text,
  p_runners jsonb,
  p_action text default 'draft'
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  all_teams jsonb;
  team_obj jsonb;
  cfg jsonb;
  leg_count integer := 15;
  current_status text;
  runner jsonb;
  pid text;
  runner_leg integer;
  unique_legs integer;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.ekiden_current_role() <> 'team' then raise exception 'Team login required'; end if;
  if public.ekiden_current_identifier() <> p_team_no then raise exception 'Team mismatch'; end if;
  if p_action not in ('draft','submit','withdraw') then raise exception 'Invalid action'; end if;

  select value into all_teams from public.ekiden_kv where path='teams' for update;
  if all_teams is null then raise exception 'Teams not found'; end if;
  team_obj := all_teams -> p_team_no;
  if team_obj is null then raise exception 'Team not found'; end if;
  current_status := coalesce(team_obj->>'setupStatus','assigned');
  if current_status='approved' then raise exception 'Approved setup is locked'; end if;

  if p_action='withdraw' then
    if current_status <> 'submitted' then raise exception 'Only submitted setup can be withdrawn'; end if;
    team_obj := jsonb_set(team_obj,'{setupStatus}','"draft"'::jsonb,true);
    team_obj := team_obj - 'setupSubmittedAt';
    team_obj := jsonb_set(team_obj,'{setupUpdatedAt}',to_jsonb((extract(epoch from clock_timestamp())*1000)::bigint),true);
  else
    if current_status='submitted' then raise exception 'Submitted setup must be withdrawn first'; end if;
    if jsonb_typeof(coalesce(p_runners,'[]'::jsonb)) <> 'array' then raise exception 'Runners must be an array'; end if;

    -- A team may only choose runners from members assigned by headquarters.
    for runner in select value from jsonb_array_elements(coalesce(p_runners,'[]'::jsonb)) loop
      pid := coalesce(runner->>'participantId','');
      if pid='' or not exists (
        select 1
        from jsonb_array_elements(coalesce(team_obj->'members','[]'::jsonb)) as member_row(member)
        where member->>'id'=pid
      ) then raise exception 'Runner is not assigned to this team'; end if;
      if coalesce(runner->>'leg','') !~ '^[0-9]+$' then raise exception 'Invalid leg'; end if;
      runner_leg := (runner->>'leg')::integer;
      if runner_leg < 1 or runner_leg > 30 then raise exception 'Invalid leg'; end if;
    end loop;

    select count(distinct elem->>'leg') into unique_legs
    from jsonb_array_elements(coalesce(p_runners,'[]'::jsonb)) as runner_row(elem);
    if unique_legs <> jsonb_array_length(coalesce(p_runners,'[]'::jsonb)) then raise exception 'Duplicate leg'; end if;

    if p_action='submit' then
      if btrim(coalesce(p_team_name,''))='' then raise exception 'Team name required'; end if;
      select value into cfg from public.ekiden_kv where path='settings';
      if cfg is not null then leg_count := greatest(1,least(30,coalesce((cfg->>'legCount')::integer,15))); end if;
      if jsonb_array_length(coalesce(p_runners,'[]'::jsonb)) <> leg_count or unique_legs <> leg_count then raise exception 'All legs must be assigned'; end if;
    end if;

    team_obj := jsonb_set(team_obj,'{teamName}',to_jsonb(coalesce(p_team_name,'')),true);
    team_obj := jsonb_set(team_obj,'{runners}',coalesce(p_runners,'[]'::jsonb),true);
    team_obj := jsonb_set(team_obj,'{setupStatus}',to_jsonb(case when p_action='submit' then 'submitted' else 'draft' end),true);
    team_obj := jsonb_set(team_obj,'{setupUpdatedAt}',to_jsonb((extract(epoch from clock_timestamp())*1000)::bigint),true);
    if p_action='submit' then
      team_obj := jsonb_set(team_obj,'{setupSubmittedAt}',to_jsonb((extract(epoch from clock_timestamp())*1000)::bigint),true);
      team_obj := team_obj - 'setupReturnReason';
    end if;
  end if;

  all_teams := jsonb_set(all_teams, array[p_team_no], team_obj, true);
  update public.ekiden_kv set value=all_teams,updated_at=now() where path='teams';
  return true;
end;
$$;

revoke all on function public.ekiden_update_team_setup(text,text,jsonb,text) from public;
grant execute on function public.ekiden_update_team_setup(text,text,jsonb,text) to authenticated;
