-- ============================================================================
--  회차 데일리 기록: 키토(K2) DB 의 회차별 확정 판매량을 날마다 저장한다.
--  서버 함수 sync-rounds 가 save_round_daily 를 부른다. 회원 정보는 담지 않는다.
--  여러 번 실행해도 안전하다.
-- ============================================================================
create table if not exists public.round_daily (
  user_id       uuid not null references auth.users(id) on delete cascade,
  project       text not null,
  round_no      integer not null,
  snap_date     date not null,             -- 기록한 날 (한국 날짜)
  round_status  text not null,             -- open 진행 중 / closed 마감
  sku           text not null,
  name          text not null,
  qty           integer not null,          -- 그날까지 누적 수량
  unit_price    numeric not null,          -- 그날의 키토 공급가 (부가세 포함)
  vat_type      text not null,             -- taxable / exempt
  supplier      text,                      -- 그날의 정산 공급처
  appliance     boolean not null default false,
  purchase_cost numeric,                   -- 비어 있으면 매입가 모름
  shipping_cost numeric not null default 0,
  other_cost    numeric not null default 0, -- 기타비용 + 마켓수수료 (1개당)
  saved_at      timestamptz not null default now(),
  primary key (user_id, project, round_no, snap_date, sku)
);
alter table public.round_daily enable row level security;
revoke insert, update, delete, truncate on public.round_daily from anon, authenticated;
drop policy if exists round_daily_admin_read on public.round_daily;
create policy round_daily_admin_read on public.round_daily for select
  using (auth.uid() = user_id and public.is_admin());

-- 날짜별 합계 (매입가를 모르는 줄은 마진에서 빠지고 missing 으로 센다)
create or replace view public.round_daily_total with (security_invoker = true) as
select user_id, project, round_no, snap_date, max(round_status) as round_status, count(*)::int as items, sum(qty)::int as qty,
       sum(qty * unit_price) as sales,
       coalesce(sum(qty * (unit_price - purchase_cost - shipping_cost - other_cost)), 0) as margin,
       (count(*) filter (where purchase_cost is null))::int as missing, max(saved_at) as saved_at
  from public.round_daily group by user_id, project, round_no, snap_date;

-- 오늘 기록을 통째로 바꾼다. 마감된 회차는 마감 값을 한 번만 저장하고 그 뒤로는 고치지 않는다.
create or replace function public.save_round_daily(p_rows jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid; v_today date := (now() at time zone 'Asia/Seoul')::date; v_count integer;
begin
  if coalesce(jsonb_array_length(p_rows), 0) = 0 then raise exception '저장할 판매 자료가 없습니다'; end if;
  perform pg_advisory_xact_lock(hashtext('round_daily'));
  -- shortcut: 키토 제품 주인이 한 명일 때만 맞다. 사용자가 늘면 주인을 인자로 받는다
  select user_id into strict v_user from (select distinct user_id from products where sku like 'SUP-%') u;

  create temp table _in on commit drop as
    select * from jsonb_to_recordset(p_rows) as x(round_no int, round_status text, sku text, name text, qty int, unit_price numeric, vat_type text)
     where not exists (select 1 from round_daily d where d.user_id = v_user and d.project = 'KITO' and d.round_no = x.round_no and d.round_status = 'closed');
  delete from round_daily d where d.user_id = v_user and d.project = 'KITO' and d.snap_date = v_today and d.round_no in (select round_no from _in);
  insert into round_daily (user_id, project, round_no, snap_date, round_status, sku, name, qty, unit_price, vat_type, supplier, appliance, purchase_cost, shipping_cost, other_cost)
  select v_user, 'KITO', i.round_no, v_today, i.round_status, i.sku, i.name, i.qty, i.unit_price, i.vat_type,
         nullif(trim(regexp_replace(coalesce(h.supplier_name, p.supplier_name, ''), '\s+', ' ', 'g')), ''),
         coalesce(nullif(p.coop_group, ''), p.category, '') = '가전제품',
         nullif(p.purchase_cost, 0), coalesce(p.shipping_cost, 0),
         coalesce(p.other_cost, 0) + round(i.unit_price * coalesce(p.market_fee_rate, 0) / 100)
    from _in i
    left join products p on p.user_id = v_user and p.sku = i.sku
    left join lateral (select supplier_name from product_supplier_history h
                        where h.user_id = v_user and upper(trim(h.sku)) = upper(i.sku) and h.effective_from <= v_today
                        order by h.effective_from desc limit 1) h on true;
  get diagnostics v_count = row_count;
  drop table _in;
  return v_count;
end $$;
revoke all on function public.save_round_daily(jsonb) from public, anon, authenticated;
grant execute on function public.save_round_daily(jsonb) to service_role;

-- 매일 자동 실행이 쓰는 비밀값: DB 안에서 만들고 밖으로 내보내지 않는다
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'sync_rounds_cron') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'sync_rounds_cron');
  end if;
end $$;
create or replace function public.is_sync_cron(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'sync_rounds_cron' and decrypted_secret = p_secret);
$$;
revoke all on function public.is_sync_cron(text) from public, anon, authenticated;
grant execute on function public.is_sync_cron(text) to service_role;

-- 매일 밤 11시 50분(한국 시간 = UTC 14:50) 자동 저장. 같은 이름으로 다시 부르면 덮어쓴다
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('sync-rounds-daily', '50 14 * * *', $$
  select net.http_post(
    url := 'https://rasxvsuxmiuowjyxgchf.supabase.co/functions/v1/sync-rounds',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_rounds_cron')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$);
