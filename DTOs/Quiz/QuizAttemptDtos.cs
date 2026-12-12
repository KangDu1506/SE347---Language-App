using SE347.DTOs.Lesson;
using SE347.DTOs.Progress;

namespace SE347.DTOs.Quiz
{
    /// <summary>PUT /api/quiz-attempts/{attemptId}/answers và POST .../submit: đáp án (nháp hoặc bản cuối).</summary>
    public record QuizAttemptAnswersRequest(IReadOnlyList<QuizAnswerDto>? Answers);

    /// <summary>Thông tin đề gửi kèm lượt làm bài / kết quả (không có câu hỏi, đáp án).</summary>
    public record QuizAttemptQuizDto(
        Guid Id,
        string? Slug,
        string Title,
        string? Category,
        string? CefrLevel,
        int? TimeLimitSeconds,
        int PassScore,
        int XpReward,
        bool AllowRetake,
        bool ShowResultsImmediately,
        bool ShowExplanations);

    /// <summary>Một câu hỏi khi đang làm bài: KHÔNG có đáp án đúng / giải thích / dịch nghĩa.</summary>
    public record QuizAttemptQuestionDto(
        /// <summary>question_key (vd "q1"), dùng làm questionId khi gửi đáp án.</summary>
        string QuestionId,
        /// <summary>Thứ tự hiển thị lúc làm, bắt đầu từ 1 (đã đảo nếu đề bật shuffle_questions).</summary>
        int Order,
        LessonQuizQuestionType Type,
        string Question,
        /// <summary>Lựa chọn (đã đảo nếu đề bật shuffle_answers); rỗng với true-false / fill-in-the-blank.</summary>
        IReadOnlyList<string> Options,
        string? Audio,
        string? Image,
        string? Text,
        /// <summary>Số chỗ trống (fill-in-the-blank), 0 với dạng khác.</summary>
        int BlankCount);

    /// <summary>
    /// POST /api/quizzes/{idOrSlug}/attempts: lượt đang làm (mới tạo hoặc tiếp tục).
    /// RemainingSeconds / ExpiresAt null nếu đề không giới hạn thời gian; đồng hồ phía client chạy theo ExpiresAt của server.
    /// </summary>
    public record QuizAttemptSessionDto(
        long AttemptId,
        string Status,
        bool Resumed,
        DateTimeOffset StartedAt,
        DateTimeOffset? ExpiresAt,
        int? RemainingSeconds,
        QuizAttemptQuizDto Quiz,
        IReadOnlyList<QuizAttemptQuestionDto> Questions,
        /// <summary>Đáp án nháp đã lưu (để F5 / đổi thiết bị vẫn làm tiếp).</summary>
        IReadOnlyList<QuizAnswerDto> Answers);

    /// <summary>PUT /api/quiz-attempts/{attemptId}/answers.</summary>
    public record QuizAttemptDraftSavedDto(long AttemptId, int SavedCount, DateTimeOffset? ExpiresAt, int? RemainingSeconds);

    /// <summary>POST /api/quiz-attempts/{attemptId}/abandon.</summary>
    public record QuizAttemptAbandonedDto(long AttemptId, string Status);

    /// <summary>Hạng của user trên BXH riêng của đề (thành tích tốt nhất), cho trang Kết quả.</summary>
    public record QuizAttemptRankingDto(int? Rank, int TotalParticipants, bool IsPublic);

    /// <summary>
    /// Một câu khi xem kết quả / xem lại, theo đúng thứ tự lúc làm.
    /// IsCorrect / CorrectAnswer null khi đề tắt show_results_immediately;
    /// Explanation / Translation null khi tắt show_explanations hoặc show_results_immediately.
    /// </summary>
    public record QuizAttemptReviewQuestionDto(
        string QuestionId,
        int Order,
        LessonQuizQuestionType Type,
        string Question,
        IReadOnlyList<string> Options,
        IReadOnlyList<string> UserAnswer,
        bool? IsCorrect,
        IReadOnlyList<string>? CorrectAnswer,
        string? Explanation,
        string? Translation,
        int Points);

    /// <summary>
    /// GET /api/quiz-attempts/{attemptId} và POST .../submit: dữ liệu cho trang Kết quả và trang Xem lại.
    /// Lượt in_progress chỉ có thông tin chung (Questions rỗng, điểm 0) để frontend mời làm tiếp.
    /// </summary>
    public record StandaloneAttemptResultDto(
        long AttemptId,
        /// <summary>in_progress / submitted / abandoned.</summary>
        string Status,
        int Score,
        bool Passed,
        int CorrectCount,
        int WrongCount,
        int SkippedCount,
        int TotalCount,
        int? DurationSeconds,
        int XpAwarded,
        DateTimeOffset StartedAt,
        DateTimeOffset? ExpiresAt,
        DateTimeOffset? SubmittedAt,
        QuizAttemptQuizDto Quiz,
        QuizAttemptRankingDto? Ranking,
        IReadOnlyList<QuizAttemptReviewQuestionDto> Questions);
}
