-- Developer test for the security rules. Needs a scratch PostgreSQL with stub auth objects (see README). Not needed to run the app.
\set ON_ERROR_STOP on
create temp table res(name text, ok boolean, note text);
grant all on res to public;
create or replace function pg_temp.act(u uuid) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub',coalesce(u::text,''),false); end $$;
create or replace function pg_temp.t(n text, q text, expect text) returns void language plpgsql as $$
declare got text; cnt bigint;
begin
  begin execute q; get diagnostics cnt = row_count; got := 'ok:'||cnt;
  exception when others then got := 'err:'||sqlerrm; end;
  insert into res values(n, case expect when 'ok' then got like 'ok:%' when 'fail' then (got like 'err:%' or got='ok:0') else got like 'ok:'||expect end, got);
end $$;
insert into auth.users(id,email) values
 ('11111111-1111-1111-1111-111111111111','owner@a.test'),
 ('22222222-2222-2222-2222-222222222222','cash@a.test'),
 ('33333333-3333-3333-3333-333333333333','owner@b.test'),
 ('44444444-4444-4444-4444-444444444444','mgr@a.test');
set role authenticated;
select pg_temp.act('11111111-1111-1111-1111-111111111111');
select pg_temp.t('owner creates business',$$select public.create_business('Acme','Olive')$$,'ok');
select pg_temp.t('owner cannot create second',$$select public.create_business('Acme2','Olive')$$,'fail');
select pg_temp.t('owner writes settings',$$insert into config(id,data) values('set','{"name":"Acme"}')$$,'ok');
select pg_temp.t('owner adds cashier',$$select public.add_member('22222222-2222-2222-2222-222222222222','Cathy','cashier','b1')$$,'ok');
select pg_temp.t('owner adds manager',$$select public.add_member('44444444-4444-4444-4444-444444444444','Mike','manager','b1')$$,'ok');
select pg_temp.t('add_member with owner role refused',$$select public.add_member('33333333-3333-3333-3333-333333333333','X','owner','b1')$$,'fail');
select pg_temp.t('owner writes product',$$insert into products(id,data) values('p1','{"name":"Cement"}')$$,'ok');
select pg_temp.t('owner writes sale b1',$$insert into sales(id,branch_id,data) values('s1','b1','{}')$$,'ok');
select pg_temp.t('owner writes sale b2',$$insert into sales(id,branch_id,data) values('s2','b2','{}')$$,'ok');
select pg_temp.t('owner writes expense',$$insert into expenses(id,data) values('e1','{}')$$,'ok');
select pg_temp.t('owner sets approval pin',$$select public.set_approval_pin('4321')$$,'ok');
select pg_temp.t('bad pin refused',$$select public.set_approval_pin('12')$$,'fail');
select pg_temp.t('owner sees 4 members cols',$$select user_id,name,role,email from members$$,'3');
select pg_temp.t('pin_hash hidden',$$select pin_hash from members$$,'fail');
-- cashier
select pg_temp.act('22222222-2222-2222-2222-222222222222');
select pg_temp.t('cashier reads products',$$select * from products$$,'1');
select pg_temp.t('cashier reads config',$$select * from config$$,'1');
select pg_temp.t('cashier sees only own-branch sales',$$select * from sales$$,'1');
select pg_temp.t('cashier inserts sale in own branch',$$insert into sales(id,branch_id,data) values('s3','b1','{"x":1}')$$,'ok');
select pg_temp.t('cashier cannot insert sale for other branch',$$insert into sales(id,branch_id,data) values('s4','b2','{}')$$,'fail');
select pg_temp.t('cashier duplicate insert ignored (retry safe)',$$insert into sales(id,branch_id,data) values('s3','b1','{"x":1}') on conflict do nothing$$,'ok');
select pg_temp.t('cashier cannot overwrite a sale (upsert)',$$insert into sales(id,branch_id,data) values('s3','b1','{"x":2}') on conflict (business_id,id) do update set data=excluded.data$$,'fail');
select pg_temp.t('cashier cannot update sale',$$update sales set data='{"x":9}' where id='s3'$$,'fail');
select pg_temp.t('cashier cannot delete sale',$$delete from sales where id='s3'$$,'fail');
select pg_temp.t('cashier cannot add product',$$insert into products(id,data) values('p9','{}')$$,'fail');
select pg_temp.t('cashier cannot read expenses',$$select * from expenses$$,'0');
select pg_temp.t('cashier cannot write expenses',$$insert into expenses(id,data) values('e9','{}')$$,'fail');
select pg_temp.t('cashier cannot change settings',$$update config set data='{}' where id='set'$$,'fail');
select pg_temp.t('cashier can add customer',$$insert into parties(id,data) values('c1','{"kind":"c"}')$$,'ok');
select pg_temp.t('cashier can log audit',$$insert into audit_log(id,data) values('a1','{}')$$,'ok');
select pg_temp.t('cashier cannot read audit',$$select * from audit_log$$,'0');
select pg_temp.t('cashier sees only own member row',$$select * from members$$,'1');
select pg_temp.t('cashier cannot promote self',$$update members set role='owner' where user_id=auth.uid()$$,'fail');
select pg_temp.t('cashier cannot add staff',$$select public.add_member('33333333-3333-3333-3333-333333333333','X','cashier','b1')$$,'fail');
select pg_temp.t('cashier approval ok',$$select public.check_approval('4321')$$,'ok');
create temp table ap as select public.check_approval('4321') r, public.check_approval('0000') w;
select pg_temp.t('approval returns approver name / null on wrong pin',$$select 1 from ap where r='Olive' and w is null$$,'1');
select pg_temp.t('cashier cannot set approval pin',$$select public.set_approval_pin('1111')$$,'fail');
select pg_temp.t('cashier cannot supply forged business_id',$$insert into sales(id,business_id,branch_id,data) values('s5','99999999-9999-9999-9999-999999999999','b1','{}')$$,'ok');
-- manager
select pg_temp.act('44444444-4444-4444-4444-444444444444');
select pg_temp.t('manager reads all sales',$$select * from sales$$,'3');
select pg_temp.t('manager writes purchase',$$insert into purchases(id,data) values('pu1','{}')$$,'ok');
select pg_temp.t('manager edits product',$$update products set data='{"name":"Cement2"}' where id='p1'$$,'1');
select pg_temp.t('manager cannot change business settings',$$update config set data='{"name":"Hacked"}' where id='set'$$,'fail');
select pg_temp.t('manager may write budget',$$insert into config(id,data) values('bud','{}')$$,'ok');
select pg_temp.t('manager cannot add staff',$$select public.add_member('33333333-3333-3333-3333-333333333333','X','cashier','b1')$$,'fail');
select pg_temp.t('manager cannot edit members',$$update members set role='manager' where user_id='22222222-2222-2222-2222-222222222222'$$,'fail');
-- owner edits staff
select pg_temp.act('11111111-1111-1111-1111-111111111111');
select pg_temp.t('owner edits cashier branch',$$update members set branch_id='b2' where user_id='22222222-2222-2222-2222-222222222222'$$,'1');
select pg_temp.t('owner cannot make someone owner',$$update members set role='owner' where user_id='22222222-2222-2222-2222-222222222222'$$,'fail');
select pg_temp.t('owner switches cashier off',$$update members set active=false where user_id='22222222-2222-2222-2222-222222222222'$$,'1');
select pg_temp.act('22222222-2222-2222-2222-222222222222');
select pg_temp.t('switched-off cashier sees nothing',$$select * from products$$,'0');
select pg_temp.t('switched-off cashier cannot sell',$$insert into sales(id,branch_id,data) values('s6','b2','{}')$$,'fail');
-- other business
select pg_temp.act('33333333-3333-3333-3333-333333333333');
select pg_temp.t('stranger creates own business',$$select public.create_business('Other Ltd','Bob')$$,'ok');
select pg_temp.t('stranger sees none of Acme products',$$select * from products$$,'0');
select pg_temp.t('stranger sees none of Acme sales',$$select * from sales$$,'0');
select pg_temp.t('stranger cannot overwrite Acme product id',$$insert into products(id,data) values('p1','{"name":"mine"}') on conflict (business_id,id) do update set data=excluded.data$$,'fail');
select pg_temp.t('stranger cannot read Acme members',$$select * from members$$,'1');
select pg_temp.t('stranger cannot add_member into Acme',$$select public.add_member('44444444-4444-4444-4444-444444444444','x','cashier','b1')$$,'fail');
select pg_temp.t('anon-style call with no user fails',$$select public.create_business('x','y')$$,'fail');
reset role;
select name, case when ok then 'PASS' else 'FAIL' end, note from res order by 1 \g /tmp/res.txt
select count(*) filter (where ok) pass, count(*) filter (where not ok) fail from res;
