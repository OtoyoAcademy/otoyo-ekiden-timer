-- Ekiden v1.1.7. Run after v1.1.5. Existing codes/data are not overwritten.
-- Operator login requires a non-default four-digit PIN; admin must set new codes.
-- Five failures per operator in five minutes; team login unchanged.
begin;
create table if not exists public.ekiden_admin_login_guard (
  id integer primary key check (id=1),
  failures integer not null default 0 check(failures>=0),
  window_started timestamptz not null default now()
);
alter table public.ekiden_admin_login_guard enable row level security;
revoke all on public.ekiden_admin_login_guard from public, anon, authenticated;
insert into public.ekiden_admin_login_guard(id) values(1) on conflict(id) do nothing;

create table if not exists public.ekiden_operator_login_guard (
  id text primary key check (id in ('A','B','C')),
  failures integer not null default 0 check(failures>=0),
  window_started timestamptz not null default now()
);
alter table public.ekiden_operator_login_guard enable row level security;
revoke all on public.ekiden_operator_login_guard from public, anon, authenticated;
insert into public.ekiden_operator_login_guard(id) values ('A'),('B'),('C') on conflict(id) do nothing;

create or replace function public.ekiden_sign_in(p_role text, p_identifier text, p_passcode text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  ok boolean := false;
  target_hash text;
  stored_code text;
  normalized_id text := nullif(trim(coalesce(p_identifier,'')), '');
  normalized_code text := trim(coalesce(p_passcode,''));
  guard_row public.ekiden_admin_login_guard%rowtype;
  op_guard public.ekiden_operator_login_guard%rowtype;
  attempt_time timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_role = 'admin' then
    -- Single shared guard, not per anonymous account: cannot bypass by changing browser.
    select * into guard_row from public.ekiden_admin_login_guard where id=1 for update;
    attempt_time := clock_timestamp();
    if guard_row.window_started <= attempt_time - interval '5 minutes' then
      update public.ekiden_admin_login_guard set window_started=attempt_time,failures=0 where id=1;
      guard_row.failures := 0;
    end if;
    if guard_row.failures >= 5 then
      return jsonb_build_object('ok',false,'rate_limited',true);
    end if;
    select secret_hash into target_hash
      from public.ekiden_secrets where key='admin';
    ok := target_hash is not null and crypt(normalized_code, target_hash)=target_hash;
    normalized_id := 'admin';

  elsif p_role = 'operator' and normalized_id in ('A','B','C') then
    select * into op_guard from public.ekiden_operator_login_guard where id=normalized_id for update;
    attempt_time := clock_timestamp();
    if op_guard.window_started <= attempt_time - interval '5 minutes' then
      update public.ekiden_operator_login_guard set window_started=attempt_time,failures=0 where id=normalized_id;
      op_guard.failures := 0;
    end if;
    if op_guard.failures >= 5 then
      return jsonb_build_object('ok',false,'rate_limited',true);
    end if;
    select secret_hash into target_hash
      from public.ekiden_secrets where key='operator:'||normalized_id;
    ok := normalized_code ~ '^[0-9]{4}$'
      and normalized_code not in ('1234','0000','1111','2222','3333','4444','5555','6666','7777','8888','9999')
      and target_hash is not null and crypt(normalized_code, target_hash)=target_hash;

  elsif p_role = 'team' and normalized_id is not null then
    select access_code, secret_hash
      into stored_code, target_hash
      from public.ekiden_team_secrets
      where team_no=normalized_id;

    ok := stored_code is not null
          and (
            stored_code = normalized_code
            or (target_hash is not null and crypt(normalized_code, target_hash)=target_hash)
          );
  end if;

  if not ok then
    if p_role='admin' then
      update public.ekiden_admin_login_guard set failures=failures+1,
        window_started=case when failures=0 then attempt_time else window_started end where id=1;
    elsif p_role='operator' and normalized_id in ('A','B','C') then
      update public.ekiden_operator_login_guard set failures=failures+1,
        window_started=case when failures=0 then attempt_time else window_started end where id=normalized_id;
    end if;
    return jsonb_build_object('ok',false);
  end if;
  if p_role='admin' then
    update public.ekiden_admin_login_guard set failures=0,window_started=attempt_time where id=1;
  elsif p_role='operator' then
    update public.ekiden_operator_login_guard set failures=0,window_started=attempt_time where id=normalized_id;
  end if;

  insert into public.ekiden_sessions(user_id,role,identifier,expires_at,updated_at)
  values(auth.uid(),p_role,normalized_id,now()+interval '12 hours',now())
  on conflict(user_id) do update
    set role=excluded.role,
        identifier=excluded.identifier,
        expires_at=excluded.expires_at,
        updated_at=now();

  return jsonb_build_object('ok',true,'role',p_role,'identifier',normalized_id);
end;
$$;

create or replace function public.ekiden_update_access_codes(p_admin text default null, p_a text default null, p_b text default null, p_c text default null)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  code text;
begin
  if public.ekiden_current_role() is distinct from 'admin' then raise exception 'Admin required'; end if;
  p_admin := nullif(trim(coalesce(p_admin,'')),'');
  p_a := nullif(trim(coalesce(p_a,'')),'');
  p_b := nullif(trim(coalesce(p_b,'')),'');
  p_c := nullif(trim(coalesce(p_c,'')),'');
  foreach code in array array[p_admin,p_a,p_b,p_c] loop
    if code is not null and (code !~ '^[0-9]{4}$' or code in ('1234','0000','1111','2222','3333','4444','5555','6666','7777','8888','9999')) then
      raise exception 'Use a non-default 4-digit PIN';
    end if;
  end loop;
  if nullif(trim(coalesce(p_admin,'')),'') is not null then update public.ekiden_secrets set secret_hash=extensions.crypt(p_admin,extensions.gen_salt('bf')),updated_at=now() where key='admin'; end if;
  if nullif(trim(coalesce(p_a,'')),'') is not null then update public.ekiden_secrets set secret_hash=extensions.crypt(p_a,extensions.gen_salt('bf')),updated_at=now() where key='operator:A'; end if;
  if nullif(trim(coalesce(p_b,'')),'') is not null then update public.ekiden_secrets set secret_hash=extensions.crypt(p_b,extensions.gen_salt('bf')),updated_at=now() where key='operator:B'; end if;
  if nullif(trim(coalesce(p_c,'')),'') is not null then update public.ekiden_secrets set secret_hash=extensions.crypt(p_c,extensions.gen_salt('bf')),updated_at=now() where key='operator:C'; end if;
  -- Release a stale login restriction for any operator whose code was updated.
  update public.ekiden_operator_login_guard set failures=0,window_started=now()
    where (id='A' and p_a is not null) or (id='B' and p_b is not null) or (id='C' and p_c is not null);
  -- Revoke existing operator sessions whose codes have changed (including demo sessions).
  delete from public.ekiden_sessions where role='operator' and
    ((identifier='A' and p_a is not null) or (identifier='B' and p_b is not null) or (identifier='C' and p_c is not null));
  -- Remove associated locks so the operators can log in using their new codes.
  delete from public.ekiden_locks where kind='operators' and
    ((identifier='A' and p_a is not null) or (identifier='B' and p_b is not null) or (identifier='C' and p_c is not null));
  return true;
end;
$$;

revoke all on function public.ekiden_sign_in(text,text,text) from public, anon;
revoke all on function public.ekiden_update_access_codes(text,text,text,text) from public, anon;
grant execute on function public.ekiden_sign_in(text,text,text) to authenticated;
grant execute on function public.ekiden_update_access_codes(text,text,text,text) to authenticated;
-- Existing sessions using weak/default codes must not continue after this upgrade.
-- Only known weak PIN hashes are checked; legacy non-four-digit codes must be reset by the administrator.
delete from public.ekiden_locks l where l.kind='operators' and exists (
  select 1 from public.ekiden_secrets s where s.key='operator:'||l.identifier
  and exists (select 1 from unnest(array['1234','0000','1111','2222','3333','4444','5555','6666','7777','8888','9999']) as w(pin) where extensions.crypt(w.pin,s.secret_hash)=s.secret_hash));
delete from public.ekiden_sessions e where e.role='operator' and exists (
  select 1 from public.ekiden_secrets s where s.key='operator:'||e.identifier
  and exists (select 1 from unnest(array['1234','0000','1111','2222','3333','4444','5555','6666','7777','8888','9999']) as w(pin) where extensions.crypt(w.pin,s.secret_hash)=s.secret_hash));
commit;
