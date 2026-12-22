-- =====================================================================
-- UNDO migration cho: 20261222180500_user_ai_api_keys.sql
-- Chạy thủ công trong Supabase SQL Editor. CẢNH BÁO: xóa toàn bộ API key đã lưu.
-- =====================================================================

begin;

drop trigger if exists trg_user_ai_api_keys_updated_at on public.user_ai_api_keys;
drop index if exists public.uq_user_ai_api_keys_selected;
drop table if exists public.user_ai_api_keys;

commit;
