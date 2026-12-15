-- ============================================================================
-- ปิดสิทธิ์สาธารณะสำหรับ self-host (รันต่อจาก schema.sql ใน transaction เดียวกัน)
--   cat schema.sql secure.sql | psql -1 -v ON_ERROR_STOP=1
--
-- - อ่าน app_state ได้เฉพาะผู้ที่ล็อกอินผ่าน receipt-api และเซสชันยังไม่ถูกเพิกถอน
-- - การเขียนทั้งหมดผ่าน receipt-api เท่านั้น
-- - profiles ไม่เปิดให้หน้าเว็บเลย
--
-- ห้ามรันกับ Supabase Cloud ที่หน้าเว็บ GitHub Pages ใช้อยู่: เว็บชุดนั้นยังไม่ล็อกอินผ่าน receipt-api
-- ============================================================================

create schema if not exists gas;
revoke all on schema gas from public;

create table if not exists gas.credentials (
  user_id text primary key,
  password_hash text not null,
  must_change boolean not null default true,
  token_version int not null default 1,
  role text not null default 'user',
  permission_level text not null default 'issuer',
  active boolean not null default true,
  failed_count int not null default 0,
  locked_until timestamptz
);

-- ตรวจเซสชันจากฐานข้อมูลทุกครั้ง: บัญชี authenticated ที่สมัครเองผ่าน Supabase Auth จะไม่ผ่าน
-- และการระงับบัญชีหรือเปลี่ยนรหัสผ่านมีผลทันที ไม่ต้องรอ token หมดอายุ
create or replace function public.receipt_session_ok()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from gas.credentials c
    where c.user_id = (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'receipt_uid')
      and c.token_version::text = (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'receipt_ver')
      and c.active and not c.must_change
  );
$$;
revoke all on function public.receipt_session_ok() from public, anon;
grant execute on function public.receipt_session_ok() to authenticated;

drop policy if exists "Allow public read write app_state" on public.app_state;
drop policy if exists "Allow public read write profiles" on public.profiles;
revoke all on public.app_state, public.profiles from anon, authenticated;

grant select on public.app_state to authenticated;
drop policy if exists "Receipt session read app_state" on public.app_state;
create policy "Receipt session read app_state"
  on public.app_state for select to authenticated
  using ((select public.receipt_session_ok()));
