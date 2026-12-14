-- 업체 거래명세서 보관함: 원본 파일(저장소 statements) + AI가 읽은 결과 + 배정 회차
-- 정산 기록(sales_records)은 바꾸지 않는다. 실제 수익은 화면에서 명세서 금액으로 다시 계산해 나란히 보여 준다.
create table if not exists public.vendor_statements (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  supplier    text not null default '',     -- 우리 정산 공급처 이름
  doc_date    date,                         -- 명세서 날짜 (AI가 읽음)
  project     text,                         -- 배정 회차: KITO / DAON
  round_label text,                         -- 배정 회차: '17회 12차' (round_name + round_seq)
  round_how   text,                         -- 배정 근거: 수량 일치 / 날짜·수량으로 추정 / 직접 고름
  total       numeric not null default 0,   -- 업체 청구 합계 (부가세 포함, 택배비 포함)
  shipping    numeric not null default 0,   -- 그중 택배비
  file_name   text not null,
  file_path   text not null,                -- 저장소 statements 안 경로
  parsed      jsonb not null,               -- AI가 읽은 명세서 (services/statementCheck.ts Statement)
  created_at  timestamptz not null default now()
);
create index if not exists vendor_statements_round_idx on public.vendor_statements (user_id, project, round_label);

alter table public.vendor_statements enable row level security;
drop policy if exists "vendor_statements_admin_own_all" on public.vendor_statements;
create policy "vendor_statements_admin_own_all" on public.vendor_statements for all
  using (auth.uid() = user_id and public.is_admin())
  with check (auth.uid() = user_id and public.is_admin());

-- 원본 파일 저장소 (비공개, 관리자만)
insert into storage.buckets (id, name, public) values ('statements', 'statements', false)
  on conflict (id) do nothing;
drop policy if exists "statements_admin_all" on storage.objects;
create policy "statements_admin_all" on storage.objects for all
  using (bucket_id = 'statements' and public.is_admin())
  with check (bucket_id = 'statements' and public.is_admin());
