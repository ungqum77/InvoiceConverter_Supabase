-- 백마진: 산 사람에게 제품값 일부를 돌려준다 (사업소득 3.3% 원천징수 포함 전액을 비용으로 본다)
-- 제품마다 1개당 금액을 두고, 회차마다 돌려준 갯수를 적는다. 정산 기록(sales_records)은 바꾸지 않는다.
alter table public.products add column if not exists back_margin numeric; -- 백마진 1개당 금액 (원천세 포함)

create table if not exists public.back_margins (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  project     text not null,               -- KITO / DAON
  round_label text not null,               -- '17회 12차' (round_name + round_seq)
  sku         text not null,
  qty         integer not null default 0,  -- 백마진 준 갯수
  unit_amount numeric not null default 0,  -- 입력할 때의 1개당 금액 (나중에 단가표를 고쳐도 그대로)
  created_at  timestamptz not null default now(),
  unique (user_id, project, round_label, sku)
);

alter table public.back_margins enable row level security;
drop policy if exists "back_margins_admin_own_all" on public.back_margins;
create policy "back_margins_admin_own_all" on public.back_margins for all
  using (auth.uid() = user_id and public.is_admin())
  with check (auth.uid() = user_id and public.is_admin());
