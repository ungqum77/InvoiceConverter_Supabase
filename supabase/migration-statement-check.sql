-- 거래명세서 검수: 우리 제품 1개가 업체 명세서의 어떤 품목 몇 개인지 (예: [{"item":"들깨장어탕 500g","count":2}])
alter table public.products add column if not exists vendor_parts jsonb;
