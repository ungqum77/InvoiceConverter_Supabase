-- 키토·다온 원본 주문서 보관 (배송 조회에서 송장·택배사를 채워 양식 그대로 다시 내려받기)
-- 파일은 저장소 'statements' 버킷(관리자 전용)의 {user_id}/orders/ 아래에 둔다.
create table if not exists public.order_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  file_path text not null,
  key_header text not null,
  order_keys text[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.order_files enable row level security;
drop policy if exists "order_files_admin_own_all" on public.order_files;
create policy "order_files_admin_own_all" on public.order_files for all
  using (auth.uid() = user_id and public.is_admin())
  with check (auth.uid() = user_id and public.is_admin());
