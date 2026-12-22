namespace SE347.DTOs.Users
{
    public record AiModelOptionDto(string Id, string Label);

    public record AiApiKeyEntryDto(
        string Provider,
        string ApiKey,
        IReadOnlyList<AiModelOptionDto> Models,
        DateTimeOffset UpdatedAt);

    public record AiApiKeyDetailDto(
        string Provider,
        string ApiKey,
        IReadOnlyList<AiModelOptionDto> Models,
        bool IsSelected,
        string? SelectedModelId,
        DateTimeOffset UpdatedAt);

    public record AiApiKeysStateDto(
        IReadOnlyList<AiApiKeyEntryDto> Entries,
        string SelectedProvider,
        string SelectedModel);

    public record CreateAiApiKeyRequest(
        string? Provider,
        string? ApiKey,
        IReadOnlyList<AiModelOptionDto>? Models);

    public record UpsertAiApiKeyRequest(
        string? ApiKey,
        IReadOnlyList<AiModelOptionDto>? Models);

    public record SelectAiModelRequest(
        string? Provider,
        string? ModelId);
}
