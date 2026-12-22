using System.Security.Claims;
using SE347.Auth;
using SE347.DTOs.Users;
using SE347.Services;

namespace SE347.Endpoints
{
    /// <summary>
    /// CRUD API key AI (BYOK) của user đang đăng nhập: /api/users/me/ai-keys.
    /// Key được mã hóa AES-256-GCM trong bảng public.user_ai_api_keys; mọi response đều gắn Cache-Control: no-store.
    /// </summary>
    public static class AiApiKeyEndpoints
    {
        public static IEndpointRouteBuilder MapAiApiKeyEndpoints(this IEndpointRouteBuilder app)
        {
            var group = app.MapGroup("/api/users/me/ai-keys")
                .RequireAuthorization()
                .AddEndpointFilter(async (context, next) =>
                {
                    context.HttpContext.Response.Headers.CacheControl = "no-store";
                    context.HttpContext.Response.Headers.Pragma = "no-cache";
                    return await next(context);
                });

            // READ: GET /api/users/me/ai-keys
            group.MapGet("/", async (ClaimsPrincipal user, ILessonAccessService access, IAiApiKeyService service, CancellationToken ct) =>
            {
                var (userId, denied) = await AuthorizeActiveAsync(user, access, ct);
                if (denied is not null) return denied;

                return ToResult(await service.GetAllAsync(userId, ct));
            });

            // READ: GET /api/users/me/ai-keys/{provider}
            group.MapGet("/{provider}", async (string provider, ClaimsPrincipal user, ILessonAccessService access, IAiApiKeyService service, CancellationToken ct) =>
            {
                var (userId, denied) = await AuthorizeActiveAsync(user, access, ct);
                if (denied is not null) return denied;

                return ToResult(await service.GetByProviderAsync(userId, provider, ct));
            });

            // CREATE: POST /api/users/me/ai-keys
            group.MapPost("/", async (CreateAiApiKeyRequest? body, ClaimsPrincipal user, ILessonAccessService access, IAiApiKeyService service, CancellationToken ct) =>
            {
                var (userId, denied) = await AuthorizeActiveAsync(user, access, ct);
                if (denied is not null) return denied;

                if (body is null)
                {
                    return Results.BadRequest(new { error = "Body JSON không hợp lệ.", code = "invalid_request" });
                }

                var result = await service.CreateAsync(userId, body, ct);
                if (result.Error != AiApiKeyError.None)
                {
                    return ToError(result);
                }

                var provider = body.Provider?.Trim().ToLowerInvariant() ?? string.Empty;
                return Results.Created($"/api/users/me/ai-keys/{Uri.EscapeDataString(provider)}", result.Value);
            });

            // CREATE / UPDATE (UPSERT): PUT /api/users/me/ai-keys/{provider}
            group.MapPut("/{provider}", async (string provider, UpsertAiApiKeyRequest? body, ClaimsPrincipal user, ILessonAccessService access, IAiApiKeyService service, CancellationToken ct) =>
            {
                var (userId, denied) = await AuthorizeActiveAsync(user, access, ct);
                if (denied is not null) return denied;

                if (body is null)
                {
                    return Results.BadRequest(new { error = "Body JSON không hợp lệ.", code = "invalid_request" });
                }

                return ToResult(await service.UpsertAsync(userId, provider, body, ct));
            });

            // UPDATE selection: PATCH /api/users/me/ai-keys/selection
            group.MapPatch("/selection", async (SelectAiModelRequest? body, ClaimsPrincipal user, ILessonAccessService access, IAiApiKeyService service, CancellationToken ct) =>
            {
                var (userId, denied) = await AuthorizeActiveAsync(user, access, ct);
                if (denied is not null) return denied;

                if (body is null)
                {
                    return Results.BadRequest(new { error = "Body JSON không hợp lệ.", code = "invalid_request" });
                }

                return ToResult(await service.SelectModelAsync(userId, body, ct));
            });

            // DELETE: DELETE /api/users/me/ai-keys/{provider}
            group.MapDelete("/{provider}", async (string provider, ClaimsPrincipal user, ILessonAccessService access, IAiApiKeyService service, CancellationToken ct) =>
            {
                var (userId, denied) = await AuthorizeActiveAsync(user, access, ct);
                if (denied is not null) return denied;

                return ToResult(await service.DeleteAsync(userId, provider, ct));
            });

            return app;
        }

        private static async Task<(Guid UserId, IResult? Denied)> AuthorizeActiveAsync(
            ClaimsPrincipal user,
            ILessonAccessService access,
            CancellationToken ct)
        {
            if (user.GetUserId() is not Guid userId)
            {
                return (Guid.Empty, Results.Unauthorized());
            }

            if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
            {
                return (Guid.Empty, LessonEndpoints.Forbidden(denied));
            }

            return (userId, null);
        }

        private static IResult ToResult<T>(AiApiKeyResult<T> result) =>
            result.Error == AiApiKeyError.None ? Results.Ok(result.Value) : ToError(result);

        private static IResult ToError<T>(AiApiKeyResult<T> result) => result.Error switch
        {
            AiApiKeyError.NotFound => Results.NotFound(new { error = result.Detail ?? "Không tìm thấy API key.", field = result.Field, code = "not_found" }),
            AiApiKeyError.Conflict => Results.Conflict(new { error = result.Detail ?? "API key đã tồn tại.", field = result.Field, code = "provider_already_exists" }),
            AiApiKeyError.EncryptionNotConfigured => Results.Json(
                new { error = result.Detail, code = "ai_keys_encryption_not_configured" },
                statusCode: StatusCodes.Status503ServiceUnavailable),
            AiApiKeyError.DecryptFailed => Results.Json(
                new { error = result.Detail, code = "ai_keys_decrypt_failed" },
                statusCode: StatusCodes.Status500InternalServerError),
            _ => Results.BadRequest(new { error = result.Detail ?? "Dữ liệu không hợp lệ.", field = result.Field, code = "invalid_request" }),
        };
    }
}
