-- ============================================================================
--  1단계: 단가표 항목 + 공급처 이력
--  기존 행은 지우거나 값을 바꾸지 않는다. 새 열은 모두 비어 있는 채로 추가된다.
--  (제품 백업: products_backup_20261209)
--  여러 번 실행해도 안전하다.
-- ============================================================================

-- 1. 단가표에만 있던 항목
alter table public.products add column if not exists spec            text;    -- 규격·옵션
alter table public.products add column if not exists category        text;    -- 카테고리
alter table public.products add column if not exists counterpart_sku text;    -- 상대 프로젝트 SKU (다온↔키토)
alter table public.products add column if not exists note            text;    -- 확인 필요·비고
alter table public.products add column if not exists coop_group      text;    -- 축협 보고서 품목군 (3단계)
alter table public.products add column if not exists ramen_packs     numeric; -- 봉지라면 봉 수 (40봉 = 1박스, 3단계)

-- 2. 정산 공급처 이력: effective_from 날짜부터 이 공급처에 돈을 준다 (정산·축협 보고서 기준).
--    업체별 발주서 파일은 이력과 상관없이 제품의 공급처·송장 양식으로 만든다.
--    예) 키토 계란: 파일은 희만농장 양식으로 나가지만 17회부터 축협을 거쳐 결제 → 정산 공급처는 창원시축산농협
--    이력이 없는 SKU 는 제품에 저장된 공급처를 정산 공급처로 쓴다.
create table if not exists public.product_supplier_history (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  sku            text not null,
  supplier_name  text not null,
  supplier_id    uuid references public.suppliers(id) on delete set null,
  effective_from date not null,
  created_at     timestamptz not null default now(),
  unique (user_id, sku, effective_from)
);

alter table public.product_supplier_history enable row level security;
drop policy if exists "product_supplier_history_admin_own_all" on public.product_supplier_history;
create policy "product_supplier_history_admin_own_all" on public.product_supplier_history for all
  using (auth.uid() = user_id and public.is_admin())
  with check (auth.uid() = user_id and public.is_admin());

-- 3. 알려 준 공급처 변경
--    삼다수 (키토 P0023·P0030, 다온 P266·P275-001·P275-002): 2026-10-28 (다온 16회) 부터 금농, 그 전은 창원시축산농협
--    키토 계란 P0077: 키토 17회 1차(2026-11-10) 부터 창원시축산농협, 그 전은 희만농장. 다온 계란은 계속 희만농장(이력 없음)
insert into public.product_supplier_history (user_id, sku, supplier_name, supplier_id, effective_from)
select u.id, v.sku, v.supplier, s.id, v.from_date::date
  from public.profiles u
  cross join (values
    ('SUP-0001-P0023', '창원시축산농협', '2000-01-01'), ('SUP-0001-P0023', '금농', '2026-10-28'),
    ('SUP-0001-P0030', '창원시축산농협', '2000-01-01'), ('SUP-0001-P0030', '금농', '2026-10-28'),
    ('P266-DEFAULT',   '창원시축산농협', '2000-01-01'), ('P266-DEFAULT',   '금농', '2026-10-28'),
    ('P275-001',       '창원시축산농협', '2000-01-01'), ('P275-001',       '금농', '2026-10-28'),
    ('P275-002',       '창원시축산농협', '2000-01-01'), ('P275-002',       '금농', '2026-10-28'),
    ('SUP-0001-P0077', '희만농장(달걀)', '2000-01-01'), ('SUP-0001-P0077', '창원시축산농협', '2026-11-10')
  ) as v(sku, supplier, from_date)
  left join public.suppliers s on s.user_id = u.id and s.name = v.supplier
 where u.email = 'ungqum77@gmail.com'
on conflict (user_id, sku, effective_from) do nothing;
