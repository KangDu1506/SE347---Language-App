-- =====================================================================
-- UNDO migration cho: 20261204090000_grant_service_role_catalog_sync.sql
-- Chạy thủ công trong Supabase SQL Editor. Sau khi hoàn tác, supabase/sync-templates.js
-- sẽ lại lỗi 403 khi ghi catalog.
-- =====================================================================

begin;

revoke select, insert, update, delete on
    public.lessons,
    public.lesson_contents,
    public.learning_paths,
    public.learning_path_branches,
    public.learning_path_items,
    public.lesson_prerequisites,
    public.quizzes,
    public.questions,
    public.quiz_questions
  from service_role;

commit;
