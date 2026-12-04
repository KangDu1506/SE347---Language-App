using SE347.DTOs.Progress;

namespace SE347.Services
{
    public enum ProgressError
    {
        None,
        /// <summary>Không tìm thấy hồ sơ người dùng (hoặc hồ sơ đã xóa).</summary>
        ProfileNotFound,
        /// <summary>Không có hồ sơ, hoặc hồ sơ bị khóa / đã xóa (chỉ user active mới được ghi).</summary>
        ProfileNotActive,
        LessonNotFound,
        ContentNotFound,
        InvalidInput,
        /// <summary>Nộp quiz cho bài không có quiz.</summary>
        QuizNotFound,
        /// <summary>Bài có quiz phải hoàn thành bằng cách nộp quiz.</summary>
        QuizRequired,
        /// <summary>Đánh dấu hoàn thành bài khi chưa học hết các mục nội dung.</summary>
        ContentsIncomplete,
        /// <summary>User chưa nộp quiz của bài lần nào.</summary>
        QuizAttemptNotFound,
    }

    /// <summary>Kết quả ghi tiến độ: Value có khi Error = None; Detail là mô tả lỗi cụ thể (nếu có) để trả cho client.</summary>
    public record ProgressResult<T>(T? Value, ProgressError Error, string? Detail = null)
    {
        public static ProgressResult<T> Ok(T value) => new(value, ProgressError.None);

        public static ProgressResult<T> Fail(ProgressError error, string? detail = null) => new(default, error, detail);
    }

    /// <summary>
    /// Lưu / truy vấn tiến độ học theo user (SCRUM-54). XP cộng vào user_stats + user_daily_activity,
    /// streak tính theo ngày trong timezone của user (profiles.timezone).
    /// Lượng XP do nơi gọi quyết định (API chấm điểm S2-BE-05); service chỉ đảm bảo
    /// mỗi mục nội dung chỉ được cộng XP một lần.
    /// </summary>
    public interface IProgressService
    {
        /// <summary>% câu đúng tối thiểu để một lần nộp quiz đánh dấu bài là hoàn thành.</summary>
        const short QuizPassScore = 60;

        /// <summary>Điểm quiz = % câu đúng, làm tròn 0.5 lên.</summary>
        static short QuizScore(int correctCount, int totalCount) =>
            (short)Math.Round(100.0 * correctCount / totalCount, MidpointRounding.AwayFromZero);

        /// <summary>null nếu user không có hồ sơ hoặc hồ sơ đã xóa.</summary>
        Task<ProgressOverviewDto?> GetOverviewAsync(Guid userId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Đảm bảo hồ sơ và các bảng thống kê mặc định của user đã được khởi tạo nếu thiếu rồi trả về overview.
        /// Trả về <see cref="ProgressError.ProfileNotFound"/> nếu không có hồ sơ/đã xóa, hoặc <see cref="ProgressError.ProfileNotActive"/> nếu bị khóa.
        /// </summary>
        Task<ProgressResult<ProgressOverviewDto>> EnsureOverviewInitializedAsync(Guid userId, CancellationToken cancellationToken = default);

        /// <summary>Bài chưa mở trả <see cref="LessonProgressDto.NotStarted"/>.</summary>
        Task<ProgressResult<LessonProgressDto>> GetLessonProgressAsync(Guid userId, string lessonId, CancellationToken cancellationToken = default);

        /// <summary>Ghi nhận user mở bài: tạo dòng tiến độ lần đầu, các lần sau cập nhật last_studied_at.</summary>
        Task<ProgressResult<LessonProgressDto>> MarkLessonOpenedAsync(Guid userId, string lessonId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Đánh dấu một mục nội dung đã học. Lần đầu: cộng xp và tính streak; gọi lại không cộng thêm.
        /// countsAsWord = true với bài vocabulary (tăng words_learned trong ngày).
        /// </summary>
        Task<ProgressResult<LessonProgressDto>> MarkContentCompletedAsync(Guid userId, string lessonId, string contentId, int xp, bool countsAsWord, CancellationToken cancellationToken = default);

        /// <summary>
        /// Lưu một lần nộp quiz đã chấm ở server. Score = % đúng; Score ≥ <see cref="QuizPassScore"/>
        /// lần đầu thì bài chuyển sang completed. xp chỉ được cộng ở lần nộp làm bài chuyển sang completed, các lần khác ghi 0.
        /// answers (kết quả chấm từng câu) được lưu vào user_quiz_attempt_answers trong cùng transaction,
        /// kèm bản chụp đáp án đúng / giải thích để xem lại kể cả khi quiz.json thay đổi.
        /// </summary>
        Task<ProgressResult<QuizAttemptResultDto>> RecordQuizAttemptAsync(Guid userId, string lessonId, int correctCount, int totalCount, int xp,
            IReadOnlyList<QuizQuestionResultDto> answers, CancellationToken cancellationToken = default);

        /// <summary>Nạp chồng nhận thêm thời gian làm bài (giây) để lưu user_quiz_attempts.duration_seconds.</summary>
        Task<ProgressResult<QuizAttemptResultDto>> RecordQuizAttemptAsync(Guid userId, string lessonId, int correctCount, int totalCount, int xp,
            IReadOnlyList<QuizQuestionResultDto> answers, int? durationSeconds, CancellationToken cancellationToken) =>
            RecordQuizAttemptAsync(userId, lessonId, correctCount, totalCount, xp, answers, cancellationToken);

        /// <summary>
        /// Lần nộp quiz gần nhất của bài (cùng shape với response POST .../quiz) cho trang Kết quả khi đã đóng tab.
        /// LessonCompletedNow luôn là false vì đây là dữ liệu đọc lại, không phải lần vừa nộp. XpAwarded > 0 cho biết lần nộp đó đã hoàn thành bài.
        /// Questions rỗng với lần nộp trước khi có lưu chi tiết câu trả lời (S3-19).
        /// QuizAttemptNotFound nếu user chưa nộp lần nào.
        /// </summary>
        Task<ProgressResult<QuizSubmissionResultDto>> GetLatestQuizAttemptAsync(Guid userId, string lessonId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Cộng XP vào user_stats + user_daily_activity (ngày theo timezone của user, tính streak) KHÔNG mở transaction riêng:
        /// gọi bên trong transaction của nơi gọi (cùng DbContext) để XP và dữ liệu nộp bài cùng commit / rollback.
        /// Dùng cho bài thi thử độc lập (S3-08). Bỏ qua nếu xp &lt;= 0 hoặc hồ sơ không active.
        /// </summary>
        Task RecordXpAsync(Guid userId, int xp, CancellationToken cancellationToken = default);

        /// <summary>Đánh dấu hoàn thành bài không có quiz. Bài đã completed thì không cộng xp lần nữa.</summary>
        Task<ProgressResult<LessonProgressDto>> MarkLessonCompletedAsync(Guid userId, string lessonId, int xp, CancellationToken cancellationToken = default);
    }
}
