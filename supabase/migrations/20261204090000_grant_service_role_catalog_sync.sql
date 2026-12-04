-- =====================================================================
-- Cho phép supabase/sync-templates.js (Supabase REST API + secret key = role service_role)
-- ghi catalog học liệu / lộ trình / đề thi từ Storage/LessonTemplate + Storage/QuizTemplate.
--
-- Hiện trạng (kiểm tra 04/12/2026): service_role chỉ có REFERENCES / TRIGGER / TRUNCATE trên các
-- bảng public, nên mọi lần chạy sync-templates.js đều lỗi 403 "permission denied for table lessons"
-- và các bảng catalog vẫn trống.
--
-- Chỉ cấp cho 9 bảng catalog do template sinh ra (script upsert + xóa liên kết cũ của
-- quiz_questions / lesson_prerequisites). KHÔNG cấp gì trên bảng dữ liệu người dùng
-- (profiles, user_*, learning_path_records/progress). anon / authenticated giữ nguyên.
--
-- Chạy sau 20261124090000_sprint3_quiz_attempts_and_ranking.sql.
-- Hoàn tác: supabase/undo/undo-20261204090000_grant_service_role_catalog_sync.sql
-- =====================================================================

begin;

grant select, insert, update, delete on
    public.lessons,
    public.lesson_contents,
    public.learning_paths,
    public.learning_path_branches,
    public.learning_path_items,
    public.lesson_prerequisites,
    public.quizzes,
    public.questions,
    public.quiz_questions
  to service_role;

commit;
