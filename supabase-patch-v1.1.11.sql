-- Run after v1.1.7. No existing PIN is changed by this migration.
-- Re-enter existing PINs or choose new PINs to enable admin-only display.
begin;
create table if not exists public.ekiden_code_encryption_key (
  id integer primary key check(id=1),
  key_material text not null
);
alter table public.ekiden_code_encryption_key enable row level security;
revoke all on public.ekiden_code_encryption_key from public, anon, authenticated;
insert into public.ekiden_code_encryption_key(id,key_material)
  values (1,encode(extensions.gen_random_bytes(32),'hex')) on conflict(id) do nothing;
alter table public.ekiden_secrets add column if not exists display_cipher bytea;
revoke all on public.ekiden_secrets from public, anon, authenticated;

create or replace function public.ekiden_update_access_codes(p_admin text default null, p_a text default null, p_b text default null, p_c text default null)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  code text;
  encryption_key text;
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
  select key_material into strict encryption_key from public.ekiden_code_encryption_key where id=1;
  update public.ekiden_secrets s set display_cipher=extensions.pgp_sym_encrypt(v.pin,encryption_key,'cipher-algo=aes256')
    from (values ('admin',p_admin),('operator:A',p_a),('operator:B',p_b),('operator:C',p_c)) as v(key,pin)
    where s.key=v.key and v.pin is not null;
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

create or replace function public.ekiden_read_access_codes(p_role text default null)
returns jsonb language plpgsql security definer
set search_path = public, extensions
as $$
declare
  encryption_key text;
  r record;
  pin text;
  result jsonb := '{}'::jsonb;
begin
  if public.ekiden_current_role() is distinct from 'admin' then raise exception 'Admin required'; end if;
  if p_role is not null and p_role not in ('admin','operator:A','operator:B','operator:C') then raise exception 'Invalid role'; end if;
  select key_material into strict encryption_key from public.ekiden_code_encryption_key where id=1;
  for r in select key,secret_hash,display_cipher from public.ekiden_secrets
    where key in ('admin','operator:A','operator:B','operator:C') and (p_role is null or key=p_role)
  loop
    pin := null;
    if r.display_cipher is not null then
      pin := extensions.pgp_sym_decrypt(r.display_cipher,encryption_key);
      -- Do not display a stale code if an older update function has changed the hash.
      if extensions.crypt(pin,r.secret_hash) is distinct from r.secret_hash then pin := null; end if;
    end if;
    result := result || jsonb_build_object(r.key,pin);
  end loop;
  return result;
end;
$$;
revoke all on function public.ekiden_read_access_codes(text) from public, anon, authenticated;
grant execute on function public.ekiden_read_access_codes(text) to authenticated;
revoke all on function public.ekiden_update_access_codes(text,text,text,text) from public, anon;
grant execute on function public.ekiden_update_access_codes(text,text,text,text) to authenticated;
commit;
