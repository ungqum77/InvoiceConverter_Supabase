-- ============================================================================
--  홈택스 일괄발급 파일용 사업자 정보
--  공급자(주식회사 미성상회)와 공급받는자(키토·다온 운영사)를 한 번 넣어 두고 계속 쓴다.
--  관리자 본인만 읽고 쓴다. app_settings 는 누구나 읽을 수 있어서 여기에 두지 않는다.
--  여러 번 실행해도 안전하다.
-- ============================================================================

create table if not exists public.hometax_parties (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null check (role in ('SUPPLIER', 'KITO', 'DAON')),  -- 공급자 / 키토 운영사 / 다온 운영사
  biz_no      text not null check (biz_no ~ '^[0-9]{10}$'),               -- '-' 없이 10자리
  sub_no      text not null default '',                                   -- 종사업장번호
  name        text not null,                                              -- 상호
  ceo         text not null,                                              -- 대표자 성명
  address     text not null default '',
  biz_type    text not null default '',                                   -- 업태
  biz_item    text not null default '',                                   -- 종목
  email1      text not null default '',
  email2      text not null default '',
  updated_at  timestamptz not null default now(),
  unique (user_id, role)
);

alter table public.hometax_parties enable row level security;
drop policy if exists "hometax_parties_admin_own_all" on public.hometax_parties;
create policy "hometax_parties_admin_own_all" on public.hometax_parties for all
  using (auth.uid() = user_id and public.is_admin())
  with check (auth.uid() = user_id and public.is_admin());

-- 사업자 정보 값은 저장소가 공개라 커밋하지 않는다: seed-hometax-parties.local.sql (gitignore) 를 이어서 실행한다.
