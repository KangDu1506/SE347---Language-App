using SE347.DTOs.Quiz;

namespace SE347.Services
{
    public sealed record QuizImportTemplateFile(
        string Format,
        string FileName,
        string ContentType,
        byte[] Content);

    public interface IQuizImportService
    {
        bool IsFormatEnabled(string format);

        QuizImportTemplateFile? GetTemplate(string format);

        /// <summary>Nội dung văn bản của tệp mẫu chuẩn (.json / .md) để hiển thị xem trước và sao chép trên UI.</summary>
        string? GetTemplateText(string format);

        Task<QuizImportParseResponseDto> ParseFilesAsync(
            IReadOnlyList<IFormFile> files,
            CancellationToken cancellationToken = default);
    }
}
