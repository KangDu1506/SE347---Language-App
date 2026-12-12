using System.Security.Claims;
using SE347.Auth;
using SE347.DTOs.Quiz;
using SE347.Services;

namespace SE347.Endpoints
{
    /// <summary>
    /// Vòng đời làm bài thi thử bất đồng bộ (S3-08):
    ///   POST /api/quizzes/{idOrSlug}/attempts       bắt đầu / tiếp tục (câu hỏi không kèm đáp án)
    ///   PUT  /api/quiz-attempts/{attemptId}/answers  lưu nháp
    ///   POST /api/quiz-attempts/{attemptId}/submit   nộp bài, chấm ở server
    ///   GET  /api/quiz-attempts/{attemptId}          kết quả + xem lại (trang /TrialTest/Result, /TrialTest/Review)
    /// 403 profile_inactive nếu hồ sơ không active; 403 attempt_forbidden nếu lượt của người khác.
    /// </summary>
    public static class QuizAttemptEndpoints
    {
        public static IEndpointRouteBuilder MapQuizAttemptEndpoints(this IEndpointRouteBuilder app)
        {
            app.MapPost("/api/quizzes/{idOrSlug}/attempts", async (string idOrSlug, bool? restart, ClaimsPrincipal user, ILessonAccessService access,
                IQuizAttemptService attempts, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId) return Results.Unauthorized();
                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied) return LessonEndpoints.Forbidden(denied);

                var result = await attempts.StartAsync(userId, idOrSlug, restart ?? false, ct);
                if (result.Error != QuizAttemptError.None) return ToError(result.Error, result.Detail);
                return result.Value!.Resumed
                    ? Results.Ok(result.Value)
                    : Results.Created($"/api/quiz-attempts/{result.Value.AttemptId}", result.Value);
            }).RequireAuthorization();

            var group = app.MapGroup("/api/quiz-attempts").RequireAuthorization();

            group.MapPut("/{attemptId:long}/answers", async (long attemptId, QuizAttemptAnswersRequest? request, ClaimsPrincipal user,
                ILessonAccessService access, IQuizAttemptService attempts, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId) return Results.Unauthorized();
                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied) return LessonEndpoints.Forbidden(denied);

                var result = await attempts.SaveDraftAsync(userId, attemptId, request?.Answers, ct);
                return result.Error == QuizAttemptError.None ? Results.Ok(result.Value) : ToError(result.Error, result.Detail);
            });

            group.MapPost("/{attemptId:long}/abandon", async (long attemptId, ClaimsPrincipal user, ILessonAccessService access,
                IQuizAttemptService attempts, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId) return Results.Unauthorized();
                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied) return LessonEndpoints.Forbidden(denied);

                var result = await attempts.AbandonAsync(userId, attemptId, ct);
                return result.Error == QuizAttemptError.None ? Results.Ok(result.Value) : ToError(result.Error, result.Detail);
            });

            group.MapPost("/{attemptId:long}/submit", async (long attemptId, QuizAttemptAnswersRequest? request, ClaimsPrincipal user,
                ILessonAccessService access, IQuizAttemptService attempts, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId) return Results.Unauthorized();
                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied) return LessonEndpoints.Forbidden(denied);

                // Body có thể rỗng: nộp từ bản nháp đã lưu
                var result = await attempts.SubmitAsync(userId, attemptId, request?.Answers, ct);
                return result.Error == QuizAttemptError.None ? Results.Ok(result.Value) : ToError(result.Error, result.Detail);
            });

            group.MapGet("/{attemptId:long}", async (long attemptId, ClaimsPrincipal user, ILessonAccessService access,
                IQuizAttemptService attempts, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId) return Results.Unauthorized();
                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied) return LessonEndpoints.Forbidden(denied);

                var result = await attempts.GetAsync(userId, attemptId, ct);
                return result.Error == QuizAttemptError.None ? Results.Ok(result.Value) : ToError(result.Error, result.Detail);
            });

            return app;
        }

        private static IResult ToError(QuizAttemptError error, string? detail) => error switch
        {
            QuizAttemptError.QuizNotFound => Results.NotFound(new { error = "Không tìm thấy đề thi.", code = "quiz_not_found" }),
            QuizAttemptError.AttemptNotFound => Results.NotFound(new { error = "Không tìm thấy lượt làm bài.", code = "attempt_not_found" }),
            QuizAttemptError.NotOwner => Results.Json(new { error = "Lượt làm bài này thuộc về tài khoản khác.", code = "attempt_forbidden" },
                statusCode: StatusCodes.Status403Forbidden),
            QuizAttemptError.RetakeNotAllowed => Results.Conflict(new { error = "Đề này không cho phép làm lại.", code = "retake_not_allowed" }),
            QuizAttemptError.QuizEmpty => Results.Conflict(new { error = "Đề thi chưa có câu hỏi.", code = "quiz_empty" }),
            QuizAttemptError.NotInProgress => Results.Conflict(new { error = "Lượt làm bài đã kết thúc.", code = "attempt_not_in_progress" }),
            QuizAttemptError.Expired => Results.Conflict(new { error = "Đã hết thời gian làm bài, hãy nộp bài.", code = "attempt_expired" }),
            _ => Results.BadRequest(new { error = detail ?? "Dữ liệu không hợp lệ.", code = "invalid_answers" }),
        };
    }
}
