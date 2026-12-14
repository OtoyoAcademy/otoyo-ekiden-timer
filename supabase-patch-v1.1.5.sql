-- Ekiden v1.1.5 only. Existing codes/data are NOT changed. Run once in SQL Editor.
-- Shared 5-failure / 5-minute admin PIN guard. Does not affect team/operator login.
begin;
create table if not exists public.ekiden_admin_login_guard (
  id integer primary key check (id=1),
  failures integer not null default 0 check(failures>=0),
  window_started timestamptz not null default now()
);
alter table public.ekiden_admin_login_guard enable row level security;
revoke all on public.ekiden_admin_login_guard from public, anon, authenticated;
insert into public.ekiden_admin_login_guard(id) values(1) on conflict(id) do nothing;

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
    select secret_hash into target_hash
      from public.ekiden_secrets where key='operator:'||normalized_id;
    ok := target_hash is not null and crypt(normalized_code, target_hash)=target_hash;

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
    end if;
    return jsonb_build_object('ok',false);
  end if;
  if p_role='admin' then
    update public.ekiden_admin_login_guard set failures=0,window_started=attempt_time where id=1;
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
begin
  if public.ekiden_current_role() is distinct from 'admin' then raise exception 'Admin required'; end if;
  if nullif(trim(coalesce(p_admin,'')),'') is not null then
    if trim(p_admin) !~ '^[0-9]{4}$' or trim(p_admin) in ('1234','0000','1111','2222','3333','4444','5555','6666','7777','8888','9999') then
      raise exception 'Use a non-default 4-digit admin PIN';
    end if;
    p_admin := trim(p_admin);
  end if;
  if nullif(trim(coalesce(p_admin,'')),'') is not null then update public.ekiden_secrets set secret_hash=extensions.crypt(p_admin,extensions.gen_salt('bf')),updated_at=now() where key='admin'; end if;
  if nullif(trim(coalesce(p_a,'')),'') is not null then update public.ekiden_secrets set secret_hash=extensions.crypt(p_a,extensions.gen_salt('bf')),updated_at=now() where key='operator:A'; end if;
  if nullif(trim(coalesce(p_b,'')),'') is not null then update public.ekiden_secrets set secret_hash=extensions.crypt(p_b,extensions.gen_salt('bf')),updated_at=now() where key='operator:B'; end if;
  if nullif(trim(coalesce(p_c,'')),'') is not null then update public.ekiden_secrets set secret_hash=extensions.crypt(p_c,extensions.gen_salt('bf')),updated_at=now() where key='operator:C'; end if;
  return true;
end;
$$;

revoke all on function public.ekiden_sign_in(text,text,text) from public, anon;
revoke all on function public.ekiden_update_access_codes(text,text,text,text) from public, anon;
grant execute on function public.ekiden_sign_in(text,text,text) to authenticated;
grant execute on function public.ekiden_update_access_codes(text,text,text,text) to authenticated;
commit;
