using SE347.DTOs.Quiz;

namespace SE347.Services
{
    public enum QuizAuthoringStatus
    {
        Ok,
        /// <summary>Không có đề standalone này, hoặc user không được xem (private / chưa publish của người khác).</summary>
        NotFound,
        /// <summary>User xem được đề nhưng không phải tác giả.</summary>
        NotOwner,
        /// <summary>Body không hợp lệ; xem Errors.</summary>
        Invalid,
        /// <summary>Slug đã được đề khác dùng.</summary>
        SlugTaken,
    }

    public sealed record QuizAuthoringResult<T>(QuizAuthoringStatus Status, T? Value = default, IDictionary<string, string[]>? Errors = null)
    {
        public static QuizAuthoringResult<T> Ok(T value) => new(QuizAuthoringStatus.Ok, value);
        public static QuizAuthoringResult<T> Fail(QuizAuthoringStatus status, IDictionary<string, string[]>? errors = null) => new(status, default, errors);
    }

    /// <summary>
    /// Tạo / sửa / xóa đề thi thử cá nhân (quiz_scope = "standalone", S3-09). Chỉ creator_id được sửa / xóa.
    /// Đề do người dùng tạo luôn có xp_reward = 0 (không cộng XP để tránh tự tạo đề dễ cày điểm).
    /// Gọi sau khi đã kiểm tra hồ sơ active (ILessonAccessService.CheckProfileAsync).
    /// </summary>
    public interface IQuizAuthoringService
    {
        /// <summary>Tạo đề, trả về id. Slug bỏ trống thì tự sinh từ tiêu đề.</summary>
        Task<QuizAuthoringResult<Guid>> CreateAsync(Guid userId, QuizUpsertRequest? request, CancellationToken cancellationToken = default);

        /// <summary>Tạo hàng loạt đề nhập từ tệp trong cùng giao dịch; toàn bộ hợp lệ mới ghi xuống DB.</summary>
        Task<QuizAuthoringResult<IReadOnlyList<QuizImportCommittedItemDto>>> CreateBatchAsync(
            Guid userId,
            IReadOnlyList<QuizUpsertRequest>? requests,
            CancellationToken cancellationToken = default);

        /// <summary>
        /// Thay toàn bộ nội dung đề. Slug bỏ trống thì giữ nguyên.
        /// Bộ câu hỏi thay đổi thì tạo lại câu hỏi và tăng version (lịch sử làm bài giữ qua question_snapshot).
        /// </summary>
        Task<QuizAuthoringResult<Guid>> UpdateAsync(Guid userId, string id, QuizUpsertRequest? request, CancellationToken cancellationToken = default);

        /// <summary>Chưa có lượt làm: xóa hẳn đề + câu hỏi. Đã có lượt làm: ẩn đề (is_published = false).</summary>
        Task<QuizAuthoringResult<QuizDeleteResultDto>> DeleteAsync(Guid userId, string id, CancellationToken cancellationToken = default);

        /// <summary>Nội dung đầy đủ kèm đáp án, chỉ cho tác giả.</summary>
        Task<QuizAuthoringResult<QuizEditDto>> GetForEditAsync(Guid userId, string id, CancellationToken cancellationToken = default);
    }
}
