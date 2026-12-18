-- v1.1.16: isolated staff practice rooms and transactional legacy dummy cleanup.
-- Run once in Supabase SQL Editor. No existing tournament rows or codes are changed by installing this patch.
begin;
create table if not exists public.ekiden_practice_rooms (
  room_id uuid primary key,
  state jsonb not null check (jsonb_typeof(state)='object'),
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);
create table if not exists public.ekiden_practice_ops (
  room_id uuid not null references public.ekiden_practice_rooms(room_id) on delete cascade,
  operation_id text not null,
  primary key(room_id,operation_id)
);
alter table public.ekiden_practice_rooms enable row level security;
alter table public.ekiden_practice_ops enable row level security;
revoke all on public.ekiden_practice_rooms, public.ekiden_practice_ops from public, anon, authenticated;

-- The random practice-room UUID is a shareable capability; never put real personal data in a practice room.
-- All three practice RPCs work only on the new practice tables, with a separate anonymous browser session.
create or replace function public.ekiden_practice_open_v116(p_room_id uuid,p_initial jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_room_id is null or jsonb_typeof(p_initial) is distinct from 'object'
     or octet_length(p_initial::text)>5000000 then raise exception 'Invalid practice room'; end if;
  insert into public.ekiden_practice_rooms(room_id,state) values(p_room_id,p_initial)
  on conflict(room_id) do nothing;
  select jsonb_build_object('state',r.state,'revision',r.revision) into result
    from public.ekiden_practice_rooms r where r.room_id=p_room_id;
  return result;
end; $$;

create or replace function public.ekiden_practice_read_v116(p_room_id uuid,p_revision bigint default -1)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select case when r.revision=p_revision then jsonb_build_object('revision',r.revision)
    else jsonb_build_object('state',r.state,'revision',r.revision) end into result
    from public.ekiden_practice_rooms r where r.room_id=p_room_id;
  if result is null then raise exception 'Practice room not found'; end if;
  return result;
end; $$;

create or replace function public.ekiden_practice_write_v116(p_room_id uuid,p_operation_id text,p_event_id text,p_path text,p_value jsonb,p_remove boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare st jsonb; rev bigint; parts text[]; i integer; n integer; prefix text[];
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_operation_id is null or length(p_operation_id) not between 1 and 100 then raise exception 'Invalid operation'; end if;
  select r.state,r.revision into st,rev from public.ekiden_practice_rooms r where r.room_id=p_room_id for update;
  if not found then raise exception 'Practice room not found'; end if;
  if exists(select 1 from public.ekiden_practice_ops o where o.room_id=p_room_id and o.operation_id=p_operation_id) then
    return jsonb_build_object('state',st,'revision',rev);
  end if;
  if p_event_id is distinct from (st->'meta'->>'eventId') then
    return jsonb_build_object('state',st,'revision',rev,'stale',true);
  end if;
  if p_path='@reset' then
    if jsonb_typeof(p_value) is distinct from 'object' then raise exception 'Invalid reset'; end if;
    st:=p_value;
  else
    parts:=string_to_array(p_path,'/');n:=coalesce(array_length(parts,1),0);
    if n not between 1 and 4 or not (parts[1]=any(array['meta','settings','awards','applications','participants','funRunEntries','teams','officialMeasurements','teamMeasurements','adoptions','overrides','locks','notices','credentials','eventArchives']))
       or exists(select 1 from unnest(parts) as q(k) where q.k in ('','__proto__','constructor','prototype')) then
      raise exception 'Invalid practice path';
    end if;
    if coalesce(p_remove,false) then
      st:=st #- parts;
    else
      if n>1 then
        for i in 1..(n-1) loop
          prefix:=parts[1:i];
          if jsonb_typeof(st #> prefix) is distinct from 'object' then st:=jsonb_set(st,prefix,'{}'::jsonb,true); end if;
        end loop;
      end if;
      st:=jsonb_set(st,parts,coalesce(p_value,'null'::jsonb),true);
    end if;
  end if;
  if octet_length(st::text)>5000000 then raise exception 'Practice room too large; reset the practice room'; end if;
  update public.ekiden_practice_rooms r set state=st,revision=rev+1,updated_at=now() where r.room_id=p_room_id;
  insert into public.ekiden_practice_ops(room_id,operation_id) values(p_room_id,p_operation_id);
  return jsonb_build_object('state',st,'revision',rev+1);
end; $$;
revoke all on function public.ekiden_practice_open_v116(uuid,jsonb), public.ekiden_practice_read_v116(uuid,bigint), public.ekiden_practice_write_v116(uuid,text,text,text,jsonb,boolean) from public, anon;
grant execute on function public.ekiden_practice_open_v116(uuid,jsonb), public.ekiden_practice_read_v116(uuid,bigint), public.ekiden_practice_write_v116(uuid,text,text,text,jsonb,boolean) to authenticated;

-- Existing mixed demo data: admin only, no reset of the tournament.
-- Compare the exact reviewed snapshot inside a transaction, then replace only explicitly changed roots.
create or replace function public.ekiden_cleanup_demo_v116(p_expected jsonb,p_replacements jsonb,p_removed_team_nos text[])
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare actual jsonb; root text; val jsonb; race text; entry_key text; entry_val jsonb; bucket_key text; bucket_val jsonb;
  roots constant text[]:=array['meta','settings','awards','teams','participants','applications','funRunEntries','officialMeasurements','teamMeasurements','adoptions','overrides','locks'];
  allowed constant text[]:=array['meta','awards','teams','participants','applications','funRunEntries','officialMeasurements','teamMeasurements','adoptions','overrides','locks'];
begin
  if auth.uid() is null or public.ekiden_current_role() is distinct from 'admin' then raise exception '管理者ログインが必要です'; end if;
  if jsonb_typeof(p_expected) is distinct from 'object' or jsonb_typeof(p_replacements) is distinct from 'object' then raise exception '確認データが不正です'; end if;
  if exists(select 1 from jsonb_object_keys(p_replacements) as k(name) where not(k.name=any(allowed))) then raise exception '削除対象外の大会設定を変更できません'; end if;
  -- Wait for prior writes; reject stale previews. No partial deletes on failure.
  lock table public.ekiden_kv in share row exclusive mode;
  select coalesce(jsonb_object_agg(k.path,k.value),'{}'::jsonb) into actual from public.ekiden_kv k where split_part(k.path,'/',1)=any(roots);
  if actual is distinct from p_expected then raise exception '大会データが変わりました。「削除対象を確認」からやり直してください'; end if;
  race:=coalesce((actual->'meta/raceStatus')#>>'{}',actual->'meta'->>'raceStatus','before');
  if race='running' then raise exception '計測中は削除できません'; end if;
  if exists(select 1 from public.ekiden_locks l where l.last_seen>now()-interval '90 seconds') then raise exception '使用中の計測係・チーム端末があります。全端末でログアウトし、必要なら90秒待ってから再確認してください'; end if;
  for root,val in select key,value from jsonb_each(p_replacements) loop
    if jsonb_typeof(val) is distinct from 'object' then raise exception '削除内容が不正です'; end if;
    if root='meta' and (val->>'eventId') is distinct from (actual->'meta'->>'eventId') and actual ? 'meta' and (actual->'meta') ? 'eventId' then raise exception '大会IDは変更できません'; end if;
    -- Rebuild only affected roots. Keep editable records in the normal individual-row layout:
    -- placing remaining raw measurements inside a root object would break future undo/delete.
    delete from public.ekiden_kv k where k.path like root||'/%';
    if root=any(array['officialMeasurements','teamMeasurements','adoptions','overrides','applications','funRunEntries']) then
      insert into public.ekiden_kv(path,value,updated_at) values(root,'{}'::jsonb,now())
        on conflict(path) do update set value=excluded.value,updated_at=excluded.updated_at;
      if root='teamMeasurements' then
        for bucket_key,bucket_val in select key,value from jsonb_each(val) loop
          if position('/' in bucket_key)>0 or jsonb_typeof(bucket_val) is distinct from 'object' then raise exception '参考計測の形式を確認してください'; end if;
          for entry_key,entry_val in select key,value from jsonb_each(bucket_val) loop
            if position('/' in entry_key)>0 then raise exception '参考計測IDが不正です'; end if;
            insert into public.ekiden_kv(path,value,updated_at) values(root||'/'||bucket_key||'/'||entry_key,entry_val,now());
          end loop;
        end loop;
      else
        for entry_key,entry_val in select key,value from jsonb_each(val) loop
          if position('/' in entry_key)>0 then raise exception '記録IDが不正です'; end if;
          insert into public.ekiden_kv(path,value,updated_at) values(root||'/'||entry_key,entry_val,now());
        end loop;
      end if;
    else
      insert into public.ekiden_kv(path,value,updated_at) values(root,val,now())
        on conflict(path) do update set value=excluded.value,updated_at=excluded.updated_at;
    end if;
  end loop;
  -- Only explicitly deleted team identifiers are affected. Staff/admin codes and other teams are untouched.
  if coalesce(cardinality(p_removed_team_nos),0)>0 then
    delete from public.ekiden_team_secrets where team_no=any(p_removed_team_nos);
    delete from public.ekiden_locks where kind='teams' and identifier=any(p_removed_team_nos);
    delete from public.ekiden_sessions where role='team' and identifier=any(p_removed_team_nos);
  end if;
  return true;
end; $$;
revoke all on function public.ekiden_cleanup_demo_v116(jsonb,jsonb,text[]) from public, anon;
grant execute on function public.ekiden_cleanup_demo_v116(jsonb,jsonb,text[]) to authenticated;
commit;
