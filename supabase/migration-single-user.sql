-- ============================================================================
--  송장.com — 혼자 쓰는 사이트로 전환 (회원제 종료)
--
--  [하는 일]
--   1. 내 계정을 관리자·무제한 등급으로 만든다 (제품·양식·CRM 한도가 사실상 없어짐)
--   2. 업무 데이터(발주처·양식·제품·제품그룹·매출기록)는 "본인 것 + 관리자"일 때만 읽고 쓴다.
--      다른 회원 계정과 데이터는 지우지 않는다. 접근만 막는다.
--   3. 이미지 업로드도 관리자만
--
--  [건드리지 않는 것] 공개 페이지(블로그·가이드), 방문 통계 기록, 프로필, 등급표.
--                    데이터 행은 하나도 지우거나 고치지 않는다 (프로필 1줄 제외).
--
--  [사용법] Supabase → SQL Editor → 전체 붙여넣기 → Run. 여러 번 실행해도 안전하다.
--  [함께 할 일] Authentication → Sign In / Providers → "Allow new users to sign up" 끄기.
--              이걸 꺼야 이메일·구글 가입이 서버에서 막힌다.
-- ============================================================================

-- 1. 내 계정 (이메일이 다르면 고쳐서 실행)
update public.profiles
   set role = 'super_admin', tier_id = 'admin'
 where email = 'ungqum77@gmail.com';

-- 2. 업무 테이블: 기존 정책을 이름과 상관없이 모두 지우고 하나로 다시 만든다.
--    (migration.sql 과 full-schema.sql 이 서로 다른 이름의 정책을 만들었기 때문)
do $$
declare
  t text;
  p record;
begin
  foreach t in array array['suppliers', 'invoice_templates', 'products', 'product_groups', 'sales_records'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all using (auth.uid() = user_id and public.is_admin()) with check (auth.uid() = user_id and public.is_admin())',
      t || '_admin_own_all', t);
  end loop;
end $$;

-- 3. 이미지 업로드: 로그인한 누구나 → 관리자만
drop policy if exists "content_images_auth_upload" on storage.objects;
create policy "content_images_auth_upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'content-images' and public.is_admin());

-- ── 확인용 ─────────────────────────────────────────────────────────────────
--  select email, role, tier_id from public.profiles where role in ('admin','super_admin');
--  select tablename, policyname, qual from pg_policies
--   where schemaname = 'public'
--     and tablename in ('suppliers','invoice_templates','products','product_groups','sales_records');
