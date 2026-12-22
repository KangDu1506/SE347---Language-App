using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using SE347.Data;
using SE347.DTOs.Users;
using SE347.Models;

namespace SE347.Services
{
    public sealed class AiApiKeyService : IAiApiKeyService
    {
        private static readonly JsonSerializerOptions ModelJsonOptions = new(JsonSerializerDefaults.Web);

        private readonly ApplicationDbContext _db;
        private readonly IAiApiKeyProtector _protector;
        private readonly ILogger<AiApiKeyService> _logger;

        public AiApiKeyService(
            ApplicationDbContext db,
            IAiApiKeyProtector protector,
            ILogger<AiApiKeyService> logger)
        {
            _db = db;
            _protector = protector;
            _logger = logger;
        }

        public async Task<AiApiKeyResult<AiApiKeysStateDto>> GetAllAsync(Guid userId, CancellationToken cancellationToken = default)
        {
            if (!_protector.IsConfigured)
            {
                return EncryptionNotConfigured<AiApiKeysStateDto>();
            }

            var rows = await _db.UserAiApiKeys
                .AsNoTracking()
                .Where(k => k.UserId == userId)
                .OrderBy(k => k.CreatedAt)
                .ThenBy(k => k.Provider)
                .ToListAsync(cancellationToken);

            return MapState(userId, rows);
        }

        public async Task<AiApiKeyResult<AiApiKeyDetailDto>> GetByProviderAsync(Guid userId, string provider, CancellationToken cancellationToken = default)
        {
            if (!TryNormalizeProvider(provider, out var normalizedProvider))
            {
                return Invalid<AiApiKeyDetailDto>("provider", "Nhà cung cấp không được hỗ trợ (chỉ nhận openai, gemini, anthropic).");
            }

            if (!_protector.IsConfigured)
            {
                return EncryptionNotConfigured<AiApiKeyDetailDto>();
            }

            var row = await _db.UserAiApiKeys
                .AsNoTracking()
                .SingleOrDefaultAsync(k => k.UserId == userId && k.Provider == normalizedProvider, cancellationToken);

            if (row is null)
            {
                return AiApiKeyResult<AiApiKeyDetailDto>.Fail(AiApiKeyError.NotFound, "provider", "Chưa lưu API key cho nhà cung cấp này.");
            }

            if (!TryDecrypt(userId, row, out var apiKey))
            {
                return DecryptFailed<AiApiKeyDetailDto>();
            }

            var models = DeserializeModels(row.ModelsJson);
            return AiApiKeyResult<AiApiKeyDetailDto>.Ok(new AiApiKeyDetailDto(
                row.Provider,
                apiKey,
                models,
                row.IsSelected,
                row.SelectedModelId,
                row.UpdatedAt));
        }

        public async Task<AiApiKeyResult<AiApiKeysStateDto>> CreateAsync(Guid userId, CreateAiApiKeyRequest request, CancellationToken cancellationToken = default)
        {
            if (!TryNormalizeProvider(request.Provider, out var normalizedProvider))
            {
                return Invalid<AiApiKeysStateDto>("provider", "Nhà cung cấp không được hỗ trợ (chỉ nhận openai, gemini, anthropic).");
            }

            return await SaveAsync(userId, normalizedProvider, request.ApiKey, request.Models, rejectIfExists: true, cancellationToken);
        }

        public async Task<AiApiKeyResult<AiApiKeysStateDto>> UpsertAsync(Guid userId, string provider, UpsertAiApiKeyRequest request, CancellationToken cancellationToken = default)
        {
            if (!TryNormalizeProvider(provider, out var normalizedProvider))
            {
                return Invalid<AiApiKeysStateDto>("provider", "Nhà cung cấp không được hỗ trợ (chỉ nhận openai, gemini, anthropic).");
            }

            return await SaveAsync(userId, normalizedProvider, request.ApiKey, request.Models, rejectIfExists: false, cancellationToken);
        }

        public async Task<AiApiKeyResult<AiApiKeysStateDto>> SelectModelAsync(Guid userId, SelectAiModelRequest request, CancellationToken cancellationToken = default)
        {
            if (!TryNormalizeProvider(request.Provider, out var normalizedProvider))
            {
                return Invalid<AiApiKeysStateDto>("provider", "Nhà cung cấp không được hỗ trợ (chỉ nhận openai, gemini, anthropic).");
            }

            var modelId = request.ModelId?.Trim() ?? string.Empty;
            if (string.IsNullOrEmpty(modelId) || modelId.Length > UserAiApiKey.MaxModelIdLength)
            {
                return Invalid<AiApiKeysStateDto>("modelId", "Model không hợp lệ.");
            }

            if (!_protector.IsConfigured)
            {
                return EncryptionNotConfigured<AiApiKeysStateDto>();
            }

            var rows = await _db.UserAiApiKeys
                .Where(k => k.UserId == userId)
                .OrderBy(k => k.CreatedAt)
                .ThenBy(k => k.Provider)
                .ToListAsync(cancellationToken);

            var target = rows.SingleOrDefault(k => k.Provider == normalizedProvider);
            if (target is null)
            {
                return AiApiKeyResult<AiApiKeysStateDto>.Fail(AiApiKeyError.NotFound, "provider", "Chưa lưu API key cho nhà cung cấp này.");
            }

            var models = DeserializeModels(target.ModelsJson);
            if (!models.Any(m => string.Equals(m.Id, modelId, StringComparison.Ordinal)))
            {
                return Invalid<AiApiKeysStateDto>("modelId", "Model không nằm trong danh sách khả dụng của nhà cung cấp này.");
            }

            await using var transaction = _db.Database.IsNpgsql()
                ? await _db.Database.BeginTransactionAsync(cancellationToken)
                : null;

            // Bỏ cờ chọn cũ trước khi bật cờ mới để không vi phạm partial unique index uq_user_ai_api_keys_selected.
            var clearedAny = false;
            foreach (var row in rows.Where(k => k.IsSelected && k.Provider != normalizedProvider))
            {
                row.IsSelected = false;
                row.SelectedModelId = null;
                clearedAny = true;
            }

            if (clearedAny)
            {
                await _db.SaveChangesAsync(cancellationToken);
            }

            if (!target.IsSelected || !string.Equals(target.SelectedModelId, modelId, StringComparison.Ordinal))
            {
                target.IsSelected = true;
                target.SelectedModelId = modelId;
                await _db.SaveChangesAsync(cancellationToken);
            }

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            return MapState(userId, rows);
        }

        public async Task<AiApiKeyResult<AiApiKeysStateDto>> DeleteAsync(Guid userId, string provider, CancellationToken cancellationToken = default)
        {
            if (!TryNormalizeProvider(provider, out var normalizedProvider))
            {
                return Invalid<AiApiKeysStateDto>("provider", "Nhà cung cấp không được hỗ trợ (chỉ nhận openai, gemini, anthropic).");
            }

            if (!_protector.IsConfigured)
            {
                return EncryptionNotConfigured<AiApiKeysStateDto>();
            }

            var rows = await _db.UserAiApiKeys
                .Where(k => k.UserId == userId)
                .OrderBy(k => k.CreatedAt)
                .ThenBy(k => k.Provider)
                .ToListAsync(cancellationToken);

            var target = rows.SingleOrDefault(k => k.Provider == normalizedProvider);
            if (target is null)
            {
                return AiApiKeyResult<AiApiKeysStateDto>.Fail(AiApiKeyError.NotFound, "provider", "Chưa lưu API key cho nhà cung cấp này.");
            }

            var wasSelected = target.IsSelected;

            await using var transaction = _db.Database.IsNpgsql()
                ? await _db.Database.BeginTransactionAsync(cancellationToken)
                : null;

            _db.UserAiApiKeys.Remove(target);
            rows.Remove(target);
            await _db.SaveChangesAsync(cancellationToken);

            if (wasSelected && FindFirstWithModels(rows) is { } fallback)
            {
                fallback.Row.IsSelected = true;
                fallback.Row.SelectedModelId = fallback.FirstModelId;
                await _db.SaveChangesAsync(cancellationToken);
            }

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            return MapState(userId, rows);
        }

        private async Task<AiApiKeyResult<AiApiKeysStateDto>> SaveAsync(
            Guid userId,
            string provider,
            string? rawApiKey,
            IReadOnlyList<AiModelOptionDto>? rawModels,
            bool rejectIfExists,
            CancellationToken cancellationToken)
        {
            var apiKey = rawApiKey?.Trim() ?? string.Empty;
            if (string.IsNullOrEmpty(apiKey) || apiKey.Length > UserAiApiKey.MaxApiKeyLength)
            {
                return Invalid<AiApiKeysStateDto>("apiKey", $"API key phải dài từ 1 đến {UserAiApiKey.MaxApiKeyLength} ký tự.");
            }

            if (!TryNormalizeModels(rawModels, out var models, out var modelError))
            {
                return Invalid<AiApiKeysStateDto>("models", modelError);
            }

            if (!_protector.IsConfigured)
            {
                return EncryptionNotConfigured<AiApiKeysStateDto>();
            }

            var rows = await _db.UserAiApiKeys
                .Where(k => k.UserId == userId)
                .OrderBy(k => k.CreatedAt)
                .ThenBy(k => k.Provider)
                .ToListAsync(cancellationToken);

            var existing = rows.SingleOrDefault(k => k.Provider == provider);
            if (rejectIfExists && existing is not null)
            {
                return AiApiKeyResult<AiApiKeysStateDto>.Fail(AiApiKeyError.Conflict, "provider", "API key cho nhà cung cấp này đã tồn tại.");
            }

            var encrypted = _protector.Encrypt(userId, provider, apiKey);
            var modelsJson = JsonSerializer.Serialize(models, ModelJsonOptions);
            var otherSelected = rows.FirstOrDefault(k => k.IsSelected && k.Provider != provider);

            await using var transaction = _db.Database.IsNpgsql()
                ? await _db.Database.BeginTransactionAsync(cancellationToken)
                : null;

            if (existing is null)
            {
                var selectNew = otherSelected is null && models.Count > 0;
                existing = new UserAiApiKey
                {
                    UserId = userId,
                    Provider = provider,
                    ApiKeyEncrypted = encrypted,
                    ModelsJson = modelsJson,
                    IsSelected = selectNew,
                    SelectedModelId = selectNew ? models[0].Id : null,
                };
                _db.UserAiApiKeys.Add(existing);
                rows.Add(existing);
            }
            else
            {
                existing.ApiKeyEncrypted = encrypted;
                existing.ModelsJson = modelsJson;

                if (existing.IsSelected)
                {
                    var keepModel = existing.SelectedModelId is not null
                        && models.Any(m => string.Equals(m.Id, existing.SelectedModelId, StringComparison.Ordinal));
                    if (!keepModel)
                    {
                        if (models.Count > 0)
                        {
                            existing.SelectedModelId = models[0].Id;
                        }
                        else
                        {
                            existing.IsSelected = false;
                            existing.SelectedModelId = null;
                        }
                    }
                }
                else if (otherSelected is null && models.Count > 0)
                {
                    existing.IsSelected = true;
                    existing.SelectedModelId = models[0].Id;
                }
            }

            try
            {
                await _db.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                return AiApiKeyResult<AiApiKeysStateDto>.Fail(AiApiKeyError.Conflict, "provider", "API key cho nhà cung cấp này đã tồn tại.");
            }

            // Nếu vừa bỏ chọn row hiện tại vì danh sách model rỗng, chọn sang provider khác còn model.
            if (!rows.Any(k => k.IsSelected) && FindFirstWithModels(rows) is { } fallback)
            {
                fallback.Row.IsSelected = true;
                fallback.Row.SelectedModelId = fallback.FirstModelId;
                await _db.SaveChangesAsync(cancellationToken);
            }

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            return MapState(userId, rows);
        }

        private AiApiKeyResult<AiApiKeysStateDto> MapState(Guid userId, IReadOnlyList<UserAiApiKey> rows)
        {
            var entries = new List<AiApiKeyEntryDto>(rows.Count);
            var selectedProvider = string.Empty;
            var selectedModel = string.Empty;

            foreach (var row in rows)
            {
                if (!TryDecrypt(userId, row, out var apiKey))
                {
                    return DecryptFailed<AiApiKeysStateDto>();
                }

                var models = DeserializeModels(row.ModelsJson);
                entries.Add(new AiApiKeyEntryDto(row.Provider, apiKey, models, row.UpdatedAt));

                if (row.IsSelected && row.SelectedModelId is not null
                    && models.Any(m => string.Equals(m.Id, row.SelectedModelId, StringComparison.Ordinal)))
                {
                    selectedProvider = row.Provider;
                    selectedModel = row.SelectedModelId;
                }
            }

            if (string.IsNullOrEmpty(selectedProvider))
            {
                var firstWithModel = entries.FirstOrDefault(e => e.Models.Count > 0);
                if (firstWithModel is not null)
                {
                    selectedProvider = firstWithModel.Provider;
                    selectedModel = firstWithModel.Models[0].Id;
                }
            }

            return AiApiKeyResult<AiApiKeysStateDto>.Ok(new AiApiKeysStateDto(entries, selectedProvider, selectedModel));
        }

        private bool TryDecrypt(Guid userId, UserAiApiKey row, out string plaintext)
        {
            try
            {
                plaintext = _protector.Decrypt(userId, row.Provider, row.ApiKeyEncrypted);
                return true;
            }
            catch (AiApiKeyEncryptionException ex)
            {
                // Tuyệt đối không log giá trị key hoặc ciphertext.
                _logger.LogWarning(ex, "Không giải mã được AI API key cho user {UserId}, provider {Provider}", userId, row.Provider);
                plaintext = string.Empty;
                return false;
            }
        }

        private static (UserAiApiKey Row, string FirstModelId)? FindFirstWithModels(IReadOnlyList<UserAiApiKey> rows)
        {
            foreach (var row in rows)
            {
                var models = DeserializeModels(row.ModelsJson);
                if (models.Count > 0)
                {
                    return (row, models[0].Id);
                }
            }

            return null;
        }

        private static List<AiModelOptionDto> DeserializeModels(string json)
        {
            if (string.IsNullOrWhiteSpace(json))
            {
                return [];
            }

            try
            {
                var parsed = JsonSerializer.Deserialize<List<AiModelOptionDto>>(json, ModelJsonOptions);
                return parsed is null
                    ? []
                    : parsed
                        .Where(m => !string.IsNullOrWhiteSpace(m.Id) && !string.IsNullOrWhiteSpace(m.Label))
                        .Take(UserAiApiKey.MaxModelsPerProvider)
                        .Select(m => new AiModelOptionDto(m.Id.Trim(), m.Label.Trim()))
                        .ToList();
            }
            catch (JsonException)
            {
                return [];
            }
        }

        private static bool TryNormalizeProvider(string? raw, out string provider)
        {
            provider = raw?.Trim().ToLowerInvariant() ?? string.Empty;
            return UserAiApiKey.AllowedProviders.Contains(provider, StringComparer.Ordinal);
        }

        private static bool TryNormalizeModels(
            IReadOnlyList<AiModelOptionDto>? rawModels,
            out List<AiModelOptionDto> models,
            out string error)
        {
            models = [];
            error = string.Empty;

            if (rawModels is null)
            {
                return true;
            }

            if (rawModels.Count > UserAiApiKey.MaxModelsPerProvider)
            {
                error = $"Tối đa {UserAiApiKey.MaxModelsPerProvider} model cho mỗi nhà cung cấp.";
                return false;
            }

            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in rawModels)
            {
                var id = item?.Id?.Trim() ?? string.Empty;
                var label = item?.Label?.Trim() ?? string.Empty;

                if (string.IsNullOrEmpty(id) || id.Length > UserAiApiKey.MaxModelIdLength)
                {
                    error = $"Model id không hợp lệ (1–{UserAiApiKey.MaxModelIdLength} ký tự).";
                    return false;
                }

                if (string.IsNullOrEmpty(label) || label.Length > UserAiApiKey.MaxModelLabelLength)
                {
                    error = $"Model label không hợp lệ (1–{UserAiApiKey.MaxModelLabelLength} ký tự).";
                    return false;
                }

                if (seen.Add(id))
                {
                    models.Add(new AiModelOptionDto(id, label));
                }
            }

            return true;
        }

        private static AiApiKeyResult<T> Invalid<T>(string field, string detail) =>
            AiApiKeyResult<T>.Fail(AiApiKeyError.Invalid, field, detail);

        private static AiApiKeyResult<T> EncryptionNotConfigured<T>() =>
            AiApiKeyResult<T>.Fail(
                AiApiKeyError.EncryptionNotConfigured,
                detail: "Máy chủ chưa cấu hình khóa mã hóa AiApiKeys:EncryptionKey.");

        private static AiApiKeyResult<T> DecryptFailed<T>() =>
            AiApiKeyResult<T>.Fail(
                AiApiKeyError.DecryptFailed,
                detail: "Không thể giải mã API key đã lưu. Vui lòng liên hệ quản trị viên.");
    }
}
