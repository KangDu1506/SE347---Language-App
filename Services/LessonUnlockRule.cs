namespace SE347.Services
{
    /// <summary>
    /// Quy tắc mở khóa bài học dùng chung cho API bài học (<see cref="LessonAccessService"/>)
    /// và bàn cờ lộ trình (<see cref="LearningPathService"/>):
    ///   - Mọi prerequisite đã hoàn thành, hoặc
    ///   - User đã mở bài này trước đó (có dòng user_lesson_progress): không khóa lại bài đang học dở,
    ///     kể cả khi quy tắc khóa thay đổi sau khi user đã học (vd mạch chính chuyển sang khóa tuần tự).
    /// </summary>
    public static class LessonUnlockRule
    {
        /// <param name="prerequisites">Bài phải học xong trước (ILessonService.GetPrerequisites).</param>
        /// <param name="completedLessonIds">Bài user đã hoàn thành.</param>
        /// <param name="alreadyOpened">User đã có tiến độ (đang học hoặc đã xong) với chính bài này.</param>
        public static bool IsUnlocked(IReadOnlyCollection<string> prerequisites, IReadOnlySet<string> completedLessonIds, bool alreadyOpened) =>
            alreadyOpened || prerequisites.All(completedLessonIds.Contains);

        /// <summary>Bài có nội dung và user đã đánh dấu học hết mọi mục nội dung của bài.</summary>
        public static bool IsContentCompleted(ILessonService lessons, string lessonId, IEnumerable<string> completedContentIds)
        {
            var detail = lessons.GetDetail(lessonId);
            if (detail is null || detail.Contents.Count == 0)
            {
                return false;
            }

            var completed = completedContentIds.ToHashSet(StringComparer.Ordinal);
            return detail.Contents.All(c => completed.Contains(c.Id));
        }
    }
}
