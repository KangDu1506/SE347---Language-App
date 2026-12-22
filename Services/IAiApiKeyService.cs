using SE347.DTOs.Users;

namespace SE347.Services
{
    public enum AiApiKeyError
    {
        None,
        Invalid,
        NotFound,
        Conflict,
        EncryptionNotConfigured,
        DecryptFailed,
    }

    public sealed record AiApiKeyResult<T>(T? Value, AiApiKeyError Error, string? Field = null, string? Detail = null)
    {
        public static AiApiKeyResult<T> Ok(T value) => new(value, AiApiKeyError.None);

        public static AiApiKeyResult<T> Fail(AiApiKeyError error, string? field = null, string? detail = null) =>
            new(default, error, field, detail);
    }

    public interface IAiApiKeyService
    {
        Task<AiApiKeyResult<AiApiKeysStateDto>> GetAllAsync(Guid userId, CancellationToken cancellationToken = default);

        Task<AiApiKeyResult<AiApiKeyDetailDto>> GetByProviderAsync(Guid userId, string provider, CancellationToken cancellationToken = default);

        Task<AiApiKeyResult<AiApiKeysStateDto>> CreateAsync(Guid userId, CreateAiApiKeyRequest request, CancellationToken cancellationToken = default);

        Task<AiApiKeyResult<AiApiKeysStateDto>> UpsertAsync(Guid userId, string provider, UpsertAiApiKeyRequest request, CancellationToken cancellationToken = default);

        Task<AiApiKeyResult<AiApiKeysStateDto>> SelectModelAsync(Guid userId, SelectAiModelRequest request, CancellationToken cancellationToken = default);

        Task<AiApiKeyResult<AiApiKeysStateDto>> DeleteAsync(Guid userId, string provider, CancellationToken cancellationToken = default);
    }
}
