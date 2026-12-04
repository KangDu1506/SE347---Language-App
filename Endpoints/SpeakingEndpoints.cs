using System.Security.Claims;
using System.Threading.RateLimiting;
using SE347.Auth;
using SE347.Services;

namespace SE347.Endpoints
{
    /// <summary>POST /api/speaking/tts: { text, lessonId?, voice? }.</summary>
    public record SpeakingTtsRequest(string? Text, string? LessonId, string? Voice);

    /// <summary>
    /// /api/speaking/*: nội dung bài học Speaking (S3-17).
    /// Gemini (BYOK) chạy ở trình duyệt bằng key của user; server chỉ đọc lại đoạn replyText Gemini tạo ra
    /// bằng Gradium với key của web (key không bao giờ xuống client).
    /// Lỗi trả JSON có code để frontend đọc bằng Web Speech API thay thế:
    ///   503 tts_not_configured, 502 tts_upstream_error, 429 tts_rate_limited, 400 invalid_text / invalid_voice.
    /// </summary>
    public static class SpeakingEndpoints
    {
        public const string RateLimitPolicy = "speaking-tts";

        /// <summary>Giới hạn số request TTS mỗi user / phút (Gradium:RequestsPerMinute), tách theo user id.</summary>
        public static IServiceCollection AddSpeakingRateLimit(this IServiceCollection services, IConfiguration configuration)
        {
            var perMinute = Math.Max(1, configuration.GetValue($"{GradiumOptions.Section}:{nameof(GradiumOptions.RequestsPerMinute)}", 20));
            return services.AddRateLimiter(options =>
            {
                options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
                options.OnRejected = async (context, ct) =>
                {
                    if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
                    {
                        context.HttpContext.Response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.TotalSeconds)).ToString();
                    }

                    await context.HttpContext.Response.WriteAsJsonAsync(
                        new { error = "Bạn nghe lại quá nhiều lần, thử lại sau ít phút.", code = "tts_rate_limited" }, ct);
                };
                options.AddPolicy(RateLimitPolicy, http => RateLimitPartition.GetFixedWindowLimiter(
                    http.User.GetUserId()?.ToString() ?? http.Connection.RemoteIpAddress?.ToString() ?? "anonymous",
                    _ => new FixedWindowRateLimiterOptions { PermitLimit = perMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
            });
        }

        public static IEndpointRouteBuilder MapSpeakingEndpoints(this IEndpointRouteBuilder app)
        {
            var group = app.MapGroup("/api/speaking").RequireAuthorization();

            group.MapPost("/tts", async (SpeakingTtsRequest? request, ClaimsPrincipal user, ILessonAccessService access,
                IGradiumTtsService tts, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                var text = request?.Text?.Trim();
                if (string.IsNullOrEmpty(text) || text.Length > IGradiumTtsService.MaxTextLength)
                {
                    return Results.BadRequest(new { error = $"text phải có từ 1 đến {IGradiumTtsService.MaxTextLength} ký tự.", code = "invalid_text" });
                }

                if (!tts.IsAllowedVoice(request!.Voice))
                {
                    return Results.BadRequest(new { error = "Giọng đọc không được hỗ trợ.", code = "invalid_voice" });
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                if (!tts.IsConfigured)
                {
                    return Results.Json(new { error = "Máy chủ chưa cấu hình giọng đọc Gradium.", code = "tts_not_configured" },
                        statusCode: StatusCodes.Status503ServiceUnavailable);
                }

                var result = await tts.SynthesizeAsync(text, request.Voice, ct);
                if (result.Audio is null)
                {
                    return result.Error == GradiumTtsError.NotConfigured
                        ? Results.Json(new { error = "Máy chủ chưa cấu hình giọng đọc Gradium.", code = "tts_not_configured" },
                            statusCode: StatusCodes.Status503ServiceUnavailable)
                        : Results.Json(new { error = "Không tạo được giọng đọc, hãy thử lại.", code = "tts_upstream_error" },
                            statusCode: StatusCodes.Status502BadGateway);
                }

                return new AudioStreamResult(result.Audio);
            }).RequireRateLimiting(RateLimitPolicy);

            return app;
        }

        /// <summary>Chép audio từ Gradium sang response rồi giải phóng kết nối.</summary>
        private sealed class AudioStreamResult(GradiumAudio audio) : IResult
        {
            public async Task ExecuteAsync(HttpContext httpContext)
            {
                await using (audio)
                {
                    httpContext.Response.ContentType = audio.ContentType;
                    httpContext.Response.Headers.CacheControl = "no-store";
                    await audio.Stream.CopyToAsync(httpContext.Response.Body, httpContext.RequestAborted);
                }
            }
        }
    }
}
