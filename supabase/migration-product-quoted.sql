-- 견적서 만들기: 제품마다 마지막으로 견적서를 만든 때를 남겨 목록에 '견적서 만듬'으로 표시한다
alter table public.products add column if not exists quoted_at timestamptz;
