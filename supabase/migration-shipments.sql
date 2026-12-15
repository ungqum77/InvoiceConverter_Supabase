-- 보낸 택배: 송장번호 되돌려 넣기 때 저장한다 (관리자만). 주문 KEY = sales_records.order_id
-- 쓰는 곳: 거래명세서 검수의 박스 수(합포장 = 같은 송장번호), 배송 상태 조회
create table if not exists public.shipments (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  order_key     text not null,              -- 키토 상품발주번호 / 다온 상품주문번호
  courier       text not null default '',   -- 택배사 (업체 파일에 적힌 그대로)
  tracking_no   text not null,
  receiver      text not null default '',
  address       text not null default '',
  product       text not null default '',
  qty           integer,
  status        text,                       -- 배송 상태 (조회 기능에서 채움)
  status_detail jsonb,
  checked_at    timestamptz,
  created_at    timestamptz not null default now(),
  unique (user_id, order_key)
);
create index if not exists shipments_tracking_idx on public.shipments (user_id, tracking_no);

alter table public.shipments enable row level security;
drop policy if exists "shipments_admin_own_all" on public.shipments;
create policy "shipments_admin_own_all" on public.shipments for all
  using (auth.uid() = user_id and public.is_admin())
  with check (auth.uid() = user_id and public.is_admin());
