using SE347.DTOs.Progress;
using SE347.DTOs.Quiz;

namespace SE347.Services
{
    public enum QuizAttemptError
    {
        None,
        /// <summary>Đề không có hoặc user không có quyền xem (404, không lộ đề private).</summary>
        QuizNotFound,
        /// <summary>Lượt làm bài không có (404).</summary>
        AttemptNotFound,
        /// <summary>Lượt làm bài của người khác (403).</summary>
        NotOwner,
        /// <summary>Đề không cho làm lại và user đã nộp (409 retake_not_allowed).</summary>
        RetakeNotAllowed,
        /// <summary>Đề chưa có câu hỏi (409 quiz_empty).</summary>
        QuizEmpty,
        /// <summary>Lượt đã nộp / đã hủy nên không lưu nháp được (409 attempt_not_in_progress).</summary>
        NotInProgress,
        /// <summary>Đã quá giờ theo đồng hồ server (409 attempt_expired).</summary>
        Expired,
        /// <summary>Đáp án không hợp lệ (400, Detail mô tả lỗi).</summary>
        InvalidInput,
    }

    public record QuizAttemptResult<T>(T? Value, QuizAttemptError Error, string? Detail = null)
    {
        public static QuizAttemptResult<T> Ok(T value) => new(value, QuizAttemptError.None);

        public static QuizAttemptResult<T> Fail(QuizAttemptError error, string? detail = null) => new(default, error, detail);
    }

    /// <summary>
    /// Vòng đời làm bài thi thử bất đồng bộ (S3-08): bắt đầu / tiếp tục, lưu nháp, nộp bài, xem kết quả & xem lại.
    /// - Đồng hồ theo server: expires_at = started_at + time_limit_seconds; quá <see cref="SubmitGraceSeconds"/> giây
    ///   sau hạn thì bỏ đáp án gửi kèm và chốt từ bản nháp đã lưu. Lượt quá hạn được tự chốt khi đọc / bắt đầu lại.
    /// - Chấm điểm ở server bằng LearningResultService.Grade; điểm % theo trọng số points của quiz_questions.
    /// - XP (quizzes.xp_reward) chỉ cộng 1 lần cho mỗi user / đề, ở lần nộp đạt đầu tiên; nộp trong transaction
    ///   có khóa dòng nên 2 request nộp song song không cùng cộng XP.
    /// Gọi sau khi đã kiểm tra hồ sơ active (ILessonAccessService.CheckProfileAsync).
    /// </summary>
    public interface IQuizAttemptService
    {
        /// <summary>Số giây cho phép nộp trễ so với expires_at (độ trễ mạng / đồng hồ client).</summary>
        public const int SubmitGraceSeconds = 10;

        /// <summary>Tạo lượt mới hoặc trả lượt in_progress đang mở (Resumed = true). Khi restart = true, hủy lượt in_progress chưa quá hạn trước khi tạo mới.</summary>
        Task<QuizAttemptResult<QuizAttemptSessionDto>> StartAsync(Guid userId, string idOrSlug, CancellationToken cancellationToken = default) =>
            StartAsync(userId, idOrSlug, restart: false, cancellationToken);

        /// <summary>Tạo lượt mới hoặc tiếp tục lượt in_progress; đặt restart = true để bỏ lượt đang dở và bắt đầu lại.</summary>
        Task<QuizAttemptResult<QuizAttemptSessionDto>> StartAsync(Guid userId, string idOrSlug, bool restart, CancellationToken cancellationToken = default);

        /// <summary>Lưu nháp (ghi đè theo questionId) khi lượt còn in_progress và chưa quá giờ.</summary>
        Task<QuizAttemptResult<QuizAttemptDraftSavedDto>> SaveDraftAsync(Guid userId, long attemptId, IReadOnlyList<QuizAnswerDto>? answers,
            CancellationToken cancellationToken = default);

        /// <summary>Hủy lượt đang làm (status = abandoned) để chấm dứt lượt hiện tại mà không nộp chấm điểm.</summary>
        Task<QuizAttemptResult<QuizAttemptAbandonedDto>> AbandonAsync(Guid userId, long attemptId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Nộp bài: đáp án gửi kèm (nếu có) ghi đè nháp; chấm, lưu chi tiết từng câu, cộng XP. Nộp lại lượt đã nộp trả kết quả cũ
        /// (không cộng XP lần nữa).
        /// </summary>
        Task<QuizAttemptResult<StandaloneAttemptResultDto>> SubmitAsync(Guid userId, long attemptId, IReadOnlyList<QuizAnswerDto>? answers,
            CancellationToken cancellationToken = default);

        /// <summary>Kết quả + xem lại từ DB; lượt in_progress đã quá giờ được chốt trước khi trả.</summary>
        Task<QuizAttemptResult<StandaloneAttemptResultDto>> GetAsync(Guid userId, long attemptId, CancellationToken cancellationToken = default);
    }
}
