namespace SE347.DTOs.Quiz
{
    /// <summary>
    /// Body của POST /api/quizzes và PUT /api/quizzes/{id} (S3-09): toàn bộ nội dung đề, PUT thay thế toàn bộ.
    /// Field câu hỏi đặt tên theo Storage/LessonTemplate/schemas/QuizContent.schema.json.
    /// Trường bỏ trống nhận mặc định: visibility "private", passScore 60, isPublished true,
    /// shuffleQuestions false, shuffleAnswers / showResultsImmediately / allowRetake / showExplanations true.
    /// </summary>
    public record QuizUpsertRequest(
        string? Title,
        string? Description,
        /// <summary>Đường dẫn /TrialTest/{slug}; bỏ trống thì server tự sinh (POST) hoặc giữ nguyên (PUT).</summary>
        string? Slug,
        string? Category,
        string? Topic,
        string? CefrLevel,
        string? Visibility,
        /// <summary>null = không giới hạn thời gian.</summary>
        int? TimeLimitSeconds,
        int? PassScore,
        bool? ShuffleQuestions,
        bool? ShuffleAnswers,
        bool? ShowResultsImmediately,
        bool? AllowRetake,
        bool? ShowExplanations,
        bool? IsPublished,
        IReadOnlyList<QuizQuestionInput>? Questions);

    /// <summary>Một câu hỏi trong đề (cùng dạng QuizContent.schema.json).</summary>
    public record QuizQuestionInput(
        /// <summary>Số thứ tự dạng chuỗi ("1", "2"...); bỏ trống thì lấy theo vị trí trong mảng.</summary>
        string? Id,
        string? Type,
        /// <summary>Đề bài; fill-in-the-blank đánh dấu mỗi chỗ trống bằng &lt;blank&gt;.</summary>
        string? Question,
        IReadOnlyList<string>? Options,
        IReadOnlyList<string>? Answer,
        string? Explanation,
        string? Translation);

    /// <summary>GET /api/quizzes/{id}/edit: nội dung đầy đủ (kèm đáp án) để tác giả mở lại form sửa đề.</summary>
    public record QuizEditDto(
        Guid Id,
        string? Slug,
        string Title,
        string Description,
        string? Category,
        string? Topic,
        string? CefrLevel,
        string Visibility,
        int? TimeLimitSeconds,
        int PassScore,
        bool ShuffleQuestions,
        bool ShuffleAnswers,
        bool ShowResultsImmediately,
        bool AllowRetake,
        bool ShowExplanations,
        bool IsPublished,
        int Version,
        /// <summary>Đã có người làm: xóa sẽ là xóa mềm (ẩn đề), sửa câu hỏi sẽ tăng version.</summary>
        bool HasAttempts,
        IReadOnlyList<QuizEditQuestionDto> Questions);

    public record QuizEditQuestionDto(
        string Id,
        string Type,
        string Question,
        IReadOnlyList<string>? Options,
        IReadOnlyList<string> Answer,
        string Explanation,
        string Translation);

    /// <summary>Kết quả DELETE /api/quizzes/{id}.</summary>
    public static class QuizDeleteModes
    {
        /// <summary>Chưa có ai làm: xóa hẳn đề và câu hỏi.</summary>
        public const string Hard = "hard";
        /// <summary>Đã có lượt làm: chỉ ẩn đề (is_published = false) để giữ lịch sử.</summary>
        public const string Soft = "soft";
    }

    public record QuizDeleteResultDto(Guid Id, string Mode);
}
