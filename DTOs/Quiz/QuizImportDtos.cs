namespace SE347.DTOs.Quiz
{
    /// <summary>Một bài kiểm tra hợp lệ được đọc ra từ tệp tải lên (.json / .md / .xlsx).</summary>
    public sealed record ImportedQuizItemDto(
        string SourceFileName,
        string SourceFormat,
        int IndexInFile,
        QuizUpsertRequest Quiz);

    /// <summary>Lỗi của một tệp (hoặc một đề trong tệp) khi kiểm tra định dạng / dữ liệu.</summary>
    public sealed record ImportedFileErrorDto(
        string FileName,
        string Code,
        string Message,
        IDictionary<string, string[]>? FieldErrors = null);

    /// <summary>Kết quả POST /api/quizzes/import/parse.</summary>
    public sealed record QuizImportParseResponseDto(
        IReadOnlyList<ImportedQuizItemDto> Items,
        IReadOnlyList<ImportedFileErrorDto> Errors);

    /// <summary>Body của POST /api/quizzes/import/commit: danh sách các đề nháp cần thêm vào thư viện.</summary>
    public sealed record QuizImportCommitRequest(
        IReadOnlyList<QuizUpsertRequest>? Quizzes);

    /// <summary>Thông tin tóm tắt của một đề vừa được tạo khi xác nhận nhập.</summary>
    public sealed record QuizImportCommittedItemDto(
        Guid Id,
        string? Slug,
        string Title,
        int QuestionCount);

    /// <summary>Kết quả POST /api/quizzes/import/commit.</summary>
    public sealed record QuizImportCommitResponseDto(
        int CreatedCount,
        IReadOnlyList<QuizImportCommittedItemDto> Created);
}
