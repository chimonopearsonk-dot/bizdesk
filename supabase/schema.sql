-- =====================================================================
-- BizDesk database schema (PostgreSQL / Supabase)
-- Run this whole file once in: Supabase dashboard > SQL Editor > New query > Run.
-- It is safe to run again later (it only creates what is missing).
--
-- Design:
--   * One row per record in a handful of tables, with the record itself kept in a "data" JSON column.
--     This keeps the app simple and lets the app work offline and sync later.
--   * Stock on hand is never typed in. It is the sum of the immutable "stock_movements" rows
--     (see the stock_on_hand view at the bottom).
--   * Row Level Security (RLS) decides who can see and change what, per business, role and branch.
--   * Plain PostgreSQL: you can export it with pg_dump and move to any Postgres host.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- businesses and people ----------
create table if not exists public.businesses (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  created_at  timestamptz not null default now()
);

create table if not exists public.members (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  role        text not null check (role in ('owner','manager','cashier')),
  branch_id   text,
  name        text not null,
  email       text,
  active      boolean not null default true,
  pin_hash    text,
  created_at  timestamptz not null default now()
);
create index if not exists members_business_idx on public.members (business_id);

create sequence if not exists public.rec_seq;

-- ---------- who am I? (used by the security rules) ----------
create or replace function public.my_business() returns uuid
language sql stable security definer set search_path = public as
$$ select business_id from public.members where user_id = auth.uid() and active $$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.members where user_id = auth.uid() and active $$;

create or replace function public.my_branch() returns text
language sql stable security definer set search_path = public as
$$ select branch_id from public.members where user_id = auth.uid() and active $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(public.my_role() in ('owner','manager'), false) $$;

-- ---------- keep timestamps and business honest ----------
create or replace function public.touch_row() returns trigger
language plpgsql as
$$
begin
  if tg_op = 'INSERT' then
    new.business_id := public.my_business();
  else
    new.business_id := old.business_id;
    new.id := old.id;
  end if;
  new.seq := nextval('public.rec_seq');
  new.updated_at := clock_timestamp();
  new.updated_by := auth.uid();
  return new;
end
$$;

-- ---------- the data tables (all share the same shape) ----------
do $$
declare t text;
begin
  foreach t in array array['config','products','parties','sales','purchases','expenses','quotes',
                           'sale_returns','stock_movements','stock_counts','cashups','audit_log'] loop
    execute format($f$
      create table if not exists public.%I (
        id          text not null,
        business_id uuid not null default public.my_business() references public.businesses(id) on delete cascade,
        branch_id   text,
        data        jsonb not null default '{}'::jsonb,
        deleted     boolean not null default false,
        seq         bigint not null default nextval('public.rec_seq'),
        updated_at  timestamptz not null default clock_timestamp(),
        updated_by  uuid default auth.uid(),
        primary key (business_id, id)
      )$f$, t);
    execute format('create index if not exists %I on public.%I (business_id, seq)', t || '_seq_idx', t);
    execute format('create index if not exists %I on public.%I (business_id, branch_id)', t || '_branch_idx', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.touch_row()', t || '_touch', t);
  end loop;
end
$$;

-- ---------- security rules ----------
alter table public.businesses enable row level security;
alter table public.members    enable row level security;

drop policy if exists businesses_read on public.businesses;
create policy businesses_read on public.businesses for select to authenticated
  using (id = public.my_business());
drop policy if exists businesses_rename on public.businesses;
create policy businesses_rename on public.businesses for update to authenticated
  using (id = public.my_business() and public.my_role() = 'owner')
  with check (id = public.my_business());

drop policy if exists members_read on public.members;
create policy members_read on public.members for select to authenticated
  using (user_id = auth.uid() or (business_id = public.my_business() and public.is_admin()));
drop policy if exists members_edit on public.members;
create policy members_edit on public.members for update to authenticated
  using (business_id = public.my_business() and public.my_role() = 'owner' and role <> 'owner')
  with check (business_id = public.my_business() and role in ('manager','cashier'));

do $$
declare t text;
begin
  -- Owner and manager only
  foreach t in array array['purchases','expenses','quotes','sale_returns','stock_counts'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format($p$create policy %I on public.%I for all to authenticated
      using (business_id = public.my_business() and public.is_admin())
      with check (business_id = public.my_business() and public.is_admin())$p$, t || '_admin', t);
  end loop;

  -- Branch data: everyone can add their own branch's records; cashiers only see their own branch
  foreach t in array array['sales','stock_movements','cashups'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_add', t);
    execute format('drop policy if exists %I on public.%I', t || '_change', t);
    execute format('drop policy if exists %I on public.%I', t || '_remove', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using (business_id = public.my_business() and (public.is_admin() or branch_id = public.my_branch()))$p$, t || '_read', t);
    execute format($p$create policy %I on public.%I for insert to authenticated
      with check (business_id = public.my_business() and (public.is_admin() or branch_id = public.my_branch()))$p$, t || '_add', t);
    execute format($p$create policy %I on public.%I for update to authenticated
      using (business_id = public.my_business() and public.is_admin())
      with check (business_id = public.my_business() and public.is_admin())$p$, t || '_change', t);
    execute format($p$create policy %I on public.%I for delete to authenticated
      using (business_id = public.my_business() and public.is_admin())$p$, t || '_remove', t);
  end loop;

  -- Products and settings: everybody reads, admins write
  foreach t in array array['products','parties','config','audit_log'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_add', t);
    execute format('drop policy if exists %I on public.%I', t || '_change', t);
    execute format('drop policy if exists %I on public.%I', t || '_remove', t);
  end loop;
end
$$;

create policy products_read   on public.products for select to authenticated using (business_id = public.my_business());
create policy products_add    on public.products for insert to authenticated with check (business_id = public.my_business() and public.is_admin());
create policy products_change on public.products for update to authenticated using (business_id = public.my_business() and public.is_admin()) with check (business_id = public.my_business() and public.is_admin());
create policy products_remove on public.products for delete to authenticated using (business_id = public.my_business() and public.is_admin());

-- Customers and suppliers: cashiers may add new customers at the till, only admins change them
create policy parties_read    on public.parties for select to authenticated using (business_id = public.my_business());
create policy parties_add     on public.parties for insert to authenticated with check (business_id = public.my_business());
create policy parties_change  on public.parties for update to authenticated using (business_id = public.my_business() and public.is_admin()) with check (business_id = public.my_business() and public.is_admin());
create policy parties_remove  on public.parties for delete to authenticated using (business_id = public.my_business() and public.is_admin());

-- Settings: only the owner may change business settings and the branch list
create policy config_read     on public.config for select to authenticated using (business_id = public.my_business());
create policy config_add      on public.config for insert to authenticated with check (business_id = public.my_business() and public.is_admin() and (id not in ('set','br') or public.my_role() = 'owner'));
create policy config_change   on public.config for update to authenticated using (business_id = public.my_business() and public.is_admin() and (id not in ('set','br') or public.my_role() = 'owner')) with check (business_id = public.my_business() and public.is_admin() and (id not in ('set','br') or public.my_role() = 'owner'));
create policy config_remove   on public.config for delete to authenticated using (business_id = public.my_business() and public.my_role() = 'owner');

-- Activity log: anyone can add, only admins read
create policy audit_log_read   on public.audit_log for select to authenticated using (business_id = public.my_business() and public.is_admin());
create policy audit_log_add    on public.audit_log for insert to authenticated with check (business_id = public.my_business());
create policy audit_log_change on public.audit_log for update to authenticated using (business_id = public.my_business() and public.is_admin()) with check (business_id = public.my_business() and public.is_admin());
create policy audit_log_remove on public.audit_log for delete to authenticated using (business_id = public.my_business() and public.my_role() = 'owner');

-- ---------- what each kind of visitor may touch ----------
revoke all on all tables in schema public from anon, authenticated;
grant select, insert, update, delete on
  public.config, public.products, public.parties, public.sales, public.purchases, public.expenses,
  public.quotes, public.sale_returns, public.stock_movements, public.stock_counts, public.cashups, public.audit_log
  to authenticated;
grant select on public.businesses to authenticated;
grant update (name) on public.businesses to authenticated;
-- pin_hash is never readable from the app
grant select (user_id, business_id, role, branch_id, name, email, active, created_at) on public.members to authenticated;
grant update (name, role, branch_id, active) on public.members to authenticated;
grant usage on sequence public.rec_seq to authenticated;

-- ---------- actions that need extra checks (called by the app) ----------
create or replace function public.create_business(p_name text, p_owner text) returns uuid
language plpgsql security definer set search_path = public as
$$
declare bid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception 'This account already belongs to a business';
  end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_owner), '') = '' then
    raise exception 'Business name and your name are required';
  end if;
  insert into public.businesses (name) values (trim(p_name)) returning id into bid;
  insert into public.members (user_id, business_id, role, name, email)
    select auth.uid(), bid, 'owner', trim(p_owner), u.email from auth.users u where u.id = auth.uid();
  return bid;
end
$$;

-- Attach a freshly created account (made by the owner in the app) to the owner's business
create or replace function public.add_member(p_user uuid, p_name text, p_role text, p_branch text) returns void
language plpgsql security definer set search_path = public as
$$
begin
  if public.my_role() is distinct from 'owner' then raise exception 'Only the owner can add staff'; end if;
  if p_role not in ('manager','cashier') then raise exception 'Role must be manager or cashier'; end if;
  if exists (select 1 from public.members where user_id = p_user) then raise exception 'That account already belongs to a business'; end if;
  if not exists (select 1 from auth.users where id = p_user and created_at > now() - interval '15 minutes') then
    raise exception 'That account was not just created';
  end if;
  insert into public.members (user_id, business_id, role, branch_id, name, email)
    select p_user, public.my_business(), p_role, p_branch, trim(p_name), u.email from auth.users u where u.id = p_user;
end
$$;

-- Discount approval PIN: stored hashed, checked on the server, never sent to the browser
create or replace function public.set_approval_pin(p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as
$$
begin
  if not public.is_admin() then raise exception 'Only owners and managers can set an approval PIN'; end if;
  if p_pin !~ '^[0-9]{4,8}$' then raise exception 'PIN must be 4 to 8 numbers'; end if;
  update public.members set pin_hash = crypt(p_pin, gen_salt('bf')) where user_id = auth.uid();
end
$$;

create or replace function public.check_approval(p_pin text) returns text
language plpgsql security definer set search_path = public, extensions as
$$
declare r text;
begin
  perform pg_sleep(0.4);   -- slows down guessing
  if public.my_business() is null then return null; end if;
  select name into r from public.members
   where business_id = public.my_business() and active and role in ('owner','manager')
     and pin_hash is not null and pin_hash = crypt(p_pin, pin_hash)
   limit 1;
  return r;
end
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.my_business(), public.my_role(), public.my_branch(), public.is_admin(),
  public.create_business(text, text), public.add_member(uuid, text, text, text),
  public.set_approval_pin(text), public.check_approval(text) to authenticated;

-- ---------- handy view for reports: stock on hand per product and branch ----------
create or replace view public.stock_on_hand with (security_invoker = on) as
  select business_id,
         data->>'p'  as product_id,
         branch_id,
         sum((data->>'q')::numeric) as qty
    from public.stock_movements
   where not deleted
   group by business_id, data->>'p', branch_id;
grant select on public.stock_on_hand to authenticated;
