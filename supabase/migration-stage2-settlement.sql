-- ============================================================================
--  2단계: 정산 기록 (sales_records 에 회차·차수와 그때의 단가·정산 결과를 함께 저장)
--  기존 5,514줄은 지우거나 값을 바꾸지 않는다. 새 열은 모두 비어 있는 채로 추가된다.
--  여러 번 실행해도 안전하다.
-- ============================================================================

alter table public.sales_records add column if not exists project          text;    -- KITO / DAON / UNKNOWN
alter table public.sales_records add column if not exists round_name       text;    -- 회차 (예: 17회)
alter table public.sales_records add column if not exists round_seq        text;    -- 마감 차수 (예: 1차)
alter table public.sales_records add column if not exists sales_vat        numeric; -- 매출 중 부가세
alter table public.sales_records add column if not exists unit_shipping    numeric; -- 그때의 개당 택배비
alter table public.sales_records add column if not exists total_other_cost numeric; -- 기타비용 합
alter table public.sales_records add column if not exists settle_supplier  text;    -- 정산 공급처 (공급처 이력 기준)
alter table public.sales_records add column if not exists price_source     text;    -- order = 발주서·계산서 단가, table = 단가표
alter table public.sales_records add column if not exists needs_check      text;    -- 단가 확인 필요 사유 (비면 정상)
alter table public.sales_records add column if not exists source           text;    -- import = 과거 판매내역에서 가져옴

-- 업체공급가가 없는 줄은 수익을 비워 둔다 (0 이 아니라 '모름')
alter table public.sales_records alter column net_profit drop not null;

create index if not exists sales_records_round_idx on public.sales_records (user_id, project, round_name);
