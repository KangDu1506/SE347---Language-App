using System.Security.Claims;
using SE347.Auth;
using SE347.DTOs.Lesson;
using SE347.DTOs.Quiz;
using SE347.Services;

namespace SE347.Endpoints
{
    /// <summary>
    /// /api/quizzes/*: danh mục, tìm kiếm, chi tiết và BXH riêng của đề thi thử độc lập (S3-07),
    /// tạo / sửa / xóa đề cá nhân (S3-09).
    /// 403 profile_inactive nếu hồ sơ không active, giống /api/lessons.
    /// Đề không tồn tại hoặc không có quyền xem (private của người khác, chưa publish) đều trả 404.
    /// Chỉ GET /api/quizzes/{id}/edit (riêng tác giả) trả đáp án; các endpoint đọc khác không trả câu hỏi.
    /// </summary>
    public static class QuizEndpoints
    {
        public static IEndpointRouteBuilder MapQuizEndpoints(this IEndpointRouteBuilder app)
        {
            var group = app.MapGroup("/api/quizzes").RequireAuthorization();

            // GET /api/quizzes?q=&category=&level=&scope=all|system|public|mine&status=none|in_progress|submitted&page=&pageSize=
            group.MapGet("/", async (ClaimsPrincipal user, string? q, string? category, string? level, string? scope,
                string? status, int? page, int? pageSize, ILessonAccessService access, IStandaloneQuizService quizzes,
                CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                var (query, error) = ParseListQuery(q, category, level, scope, status, page, pageSize);
                if (error is not null)
                {
                    return Results.BadRequest(new { error });
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                return Results.Ok(await quizzes.ListAsync(userId, query!, ct));
            });

            // GET /api/quizzes/{idOrSlug}: metadata, lượt đang làm dở, lịch sử nộp của mình, top 3 BXH
            group.MapGet("/{idOrSlug}", async (string idOrSlug, ClaimsPrincipal user, ILessonAccessService access,
                IStandaloneQuizService quizzes, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                var detail = await quizzes.GetDetailAsync(userId, idOrSlug, ct);
                return detail is null ? NotFound(idOrSlug) : Results.Ok(detail);
            });

            // GET /api/quizzes/{idOrSlug}/ranking?limit=50: thành tích tốt nhất mỗi thí sinh active + public, kèm hạng của mình
            group.MapGet("/{idOrSlug}/ranking", async (string idOrSlug, int? limit, ClaimsPrincipal user,
                ILessonAccessService access, IStandaloneQuizService quizzes, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                var take = limit ?? IStandaloneQuizService.DefaultRankingLimit;
                if (take is < 1 or > IStandaloneQuizService.MaxRankingLimit)
                {
                    return Results.BadRequest(new { error = $"limit phải từ 1 đến {IStandaloneQuizService.MaxRankingLimit}." });
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                var ranking = await quizzes.GetRankingAsync(userId, idOrSlug, take, ct);
                return ranking is null ? NotFound(idOrSlug) : Results.Ok(ranking);
            });

            // ── Tạo / sửa / xóa đề cá nhân (S3-09) ──────────────────

            // POST /api/quizzes: tạo đề standalone của user hiện tại, trả 201 + QuizDetailDto
            group.MapPost("/", async (QuizUpsertRequest? request, ClaimsPrincipal user, ILessonAccessService access,
                IQuizAuthoringService authoring, IStandaloneQuizService quizzes, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                var result = await authoring.CreateAsync(userId, request, ct);
                if (result.Status != QuizAuthoringStatus.Ok)
                {
                    return AuthoringFailure(result.Status, result.Errors, string.Empty);
                }

                var detail = await quizzes.GetDetailAsync(userId, result.Value.ToString(), ct);
                return Results.Created($"/api/quizzes/{result.Value}", detail);
            });

            // PUT /api/quizzes/{id}: thay toàn bộ nội dung đề (chỉ tác giả)
            group.MapPut("/{id}", async (string id, QuizUpsertRequest? request, ClaimsPrincipal user, ILessonAccessService access,
                IQuizAuthoringService authoring, IStandaloneQuizService quizzes, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                var result = await authoring.UpdateAsync(userId, id, request, ct);
                return result.Status == QuizAuthoringStatus.Ok
                    ? Results.Ok(await quizzes.GetDetailAsync(userId, result.Value.ToString(), ct))
                    : AuthoringFailure(result.Status, result.Errors, id);
            });

            // DELETE /api/quizzes/{id}: xóa hẳn nếu chưa ai làm, ngược lại ẩn đề (is_published = false)
            group.MapDelete("/{id}", async (string id, ClaimsPrincipal user, ILessonAccessService access,
                IQuizAuthoringService authoring, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                var result = await authoring.DeleteAsync(userId, id, ct);
                return result.Status == QuizAuthoringStatus.Ok
                    ? Results.Ok(result.Value)
                    : AuthoringFailure(result.Status, result.Errors, id);
            });

            // GET /api/quizzes/{id}/edit: nội dung đầy đủ kèm đáp án cho form sửa đề (chỉ tác giả)
            group.MapGet("/{id}/edit", async (string id, ClaimsPrincipal user, ILessonAccessService access,
                IQuizAuthoringService authoring, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                var result = await authoring.GetForEditAsync(userId, id, ct);
                return result.Status == QuizAuthoringStatus.Ok
                    ? Results.Ok(result.Value)
                    : AuthoringFailure(result.Status, result.Errors, id);
            });

            // ── Nhập đề từ tệp (.json, .md, .xlsx) ──────────────────

            // GET /api/quizzes/import/templates/{format}: tải 1 tệp mẫu tương ứng cho json | md | xlsx
            group.MapGet("/import/templates/{format}", async (string format, ClaimsPrincipal user,
                ILessonAccessService access, IQuizImportService importer, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                var template = importer.GetTemplate(format);
                if (template is null)
                {
                    if (string.Equals(format?.Trim(), "xlsx", StringComparison.OrdinalIgnoreCase) && !importer.IsFormatEnabled("xlsx"))
                    {
                        return Results.NotFound(new { error = "Mẫu .xlsx đang tạm khóa (sắp ra mắt). Hiện chỉ hỗ trợ json và md." });
                    }
                    return Results.NotFound(new { error = "Chỉ hỗ trợ mẫu định dạng json hoặc md." });
                }

                return Results.File(template.Content, template.ContentType, template.FileName);
            });

            // POST /api/quizzes/import/parse: kiểm tra loại tệp + đọc & xác thực nội dung trước khi hiển thị thẻ xem trước
            group.MapPost("/import/parse", async (HttpContext context, ClaimsPrincipal user,
                ILessonAccessService access, IQuizImportService importer, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                if (!context.Request.HasFormContentType)
                {
                    return Results.BadRequest(new { error = "Yêu cầu phải gửi tệp bằng multipart/form-data." });
                }

                var form = await context.Request.ReadFormAsync(ct);
                if (form.Files.Count == 0)
                {
                    var allowed = importer.IsFormatEnabled("xlsx") ? ".json, .md hoặc .xlsx" : ".json hoặc .md";
                    return Results.BadRequest(new { error = $"Vui lòng chọn ít nhất 1 tệp ({allowed})." });
                }

                if (form.Files.Count > QuizImportService.MaxFilesPerRequest)
                {
                    return Results.BadRequest(new { error = $"Mỗi lần chỉ tải lên tối đa {QuizImportService.MaxFilesPerRequest} tệp." });
                }

                var result = await importer.ParseFilesAsync(form.Files, ct);
                return Results.Ok(result);
            });

            // POST /api/quizzes/import/validate: kiểm tra 1 đề nháp sau khi người dùng chỉnh sửa
            group.MapPost("/import/validate", async (QuizUpsertRequest? request, ClaimsPrincipal user,
                ILessonAccessService access, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                var (normalized, errors) = QuizUpsertValidator.Validate(request);
                if (normalized is null)
                {
                    return AuthoringFailure(QuizAuthoringStatus.Invalid, errors, string.Empty);
                }

                var clean = new QuizUpsertRequest(
                    normalized.Title,
                    normalized.Description,
                    normalized.Slug,
                    normalized.Category,
                    normalized.Topic,
                    normalized.CefrLevel,
                    normalized.Visibility,
                    normalized.TimeLimitSeconds,
                    normalized.PassScore,
                    normalized.ShuffleQuestions,
                    normalized.ShuffleAnswers,
                    normalized.ShowResultsImmediately,
                    normalized.AllowRetake,
                    normalized.ShowExplanations,
                    normalized.IsPublished,
                    normalized.Questions.Select(q => new QuizQuestionInput(
                        q.Key, q.Type, q.Prompt, q.Options, q.Answers, q.Explanation, q.Translation)).ToList());

                return Results.Ok(clean);
            });

            // POST /api/quizzes/import/commit: xác nhận thêm toàn bộ danh sách đề nháp đã duyệt
            group.MapPost("/import/commit", async (QuizImportCommitRequest? request, ClaimsPrincipal user,
                ILessonAccessService access, IQuizAuthoringService authoring, CancellationToken ct) =>
            {
                if (user.GetUserId() is not Guid userId)
                {
                    return Results.Unauthorized();
                }

                if (await access.CheckProfileAsync(userId, ct) is not LessonAccess.Allowed and var denied)
                {
                    return LessonEndpoints.Forbidden(denied);
                }

                var result = await authoring.CreateBatchAsync(userId, request?.Quizzes, ct);
                if (result.Status != QuizAuthoringStatus.Ok)
                {
                    return AuthoringFailure(result.Status, result.Errors, string.Empty);
                }

                var created = result.Value!;
                return Results.Created("/api/quizzes?scope=mine", new QuizImportCommitResponseDto(created.Count, created));
            });

            return app;
        }

        private static IResult NotFound(string idOrSlug) =>
            Results.NotFound(new { error = $"Không tìm thấy đề thi '{idOrSlug}'." });

        /// <summary>400 (ValidationProblem kèm lỗi theo field) / 403 not_quiz_owner / 404 / 409 slug_taken.</summary>
        private static IResult AuthoringFailure(QuizAuthoringStatus status, IDictionary<string, string[]>? errors, string id) => status switch
        {
            QuizAuthoringStatus.Invalid => Results.ValidationProblem(errors ?? new Dictionary<string, string[]>(),
                title: "Dữ liệu đề thi không hợp lệ."),
            QuizAuthoringStatus.NotOwner => Results.Json(
                new { error = "Chỉ tác giả mới được sửa hoặc xóa đề thi này.", code = "not_quiz_owner" },
                statusCode: StatusCodes.Status403Forbidden),
            QuizAuthoringStatus.SlugTaken => Results.Json(
                new { error = "Slug đã được đề thi khác sử dụng.", code = "slug_taken" },
                statusCode: StatusCodes.Status409Conflict),
            _ => NotFound(id),
        };

        /// <summary>Chuẩn hóa tham số GET /api/quizzes; trả lỗi tiếng Việt nếu giá trị không hợp lệ.</summary>
        internal static (QuizListQuery? Query, string? Error) ParseListQuery(string? q, string? category, string? level,
            string? scope, string? status, int? page, int? pageSize)
        {
            string? normalizedCategory = null;
            if (!string.IsNullOrWhiteSpace(category))
            {
                normalizedCategory = category.Trim().ToLowerInvariant();
                if (!LessonCategories.All.Contains(normalizedCategory))
                {
                    return (null, $"category phải là một trong: {string.Join(", ", LessonCategories.All)}.");
                }
            }

            string? normalizedLevel = null;
            if (!string.IsNullOrWhiteSpace(level))
            {
                normalizedLevel = level.Trim().ToUpperInvariant();
                if (!CefrLevels.All.Contains(normalizedLevel))
                {
                    return (null, $"level phải là một trong: {string.Join(", ", CefrLevels.All)}.");
                }
            }

            var normalizedScope = string.IsNullOrWhiteSpace(scope) ? QuizListScopes.All : scope.Trim().ToLowerInvariant();
            if (!QuizListScopes.Values.Contains(normalizedScope))
            {
                return (null, $"scope phải là một trong: {string.Join(", ", QuizListScopes.Values)}.");
            }

            string? normalizedStatus = null;
            if (!string.IsNullOrWhiteSpace(status))
            {
                normalizedStatus = status.Trim().ToLowerInvariant();
                if (!QuizAttemptStates.Values.Contains(normalizedStatus))
                {
                    return (null, $"status phải là một trong: {string.Join(", ", QuizAttemptStates.Values)}.");
                }
            }

            var pageNumber = page ?? 1;
            if (pageNumber < 1)
            {
                return (null, "page phải từ 1 trở lên.");
            }

            var size = pageSize ?? IStandaloneQuizService.DefaultPageSize;
            if (size is < 1 or > IStandaloneQuizService.MaxPageSize)
            {
                return (null, $"pageSize phải từ 1 đến {IStandaloneQuizService.MaxPageSize}.");
            }

            var keyword = string.IsNullOrWhiteSpace(q) ? null : q.Trim();
            if (keyword is { Length: > 100 })
            {
                return (null, "q tối đa 100 ký tự.");
            }

            return (new QuizListQuery(keyword, normalizedCategory, normalizedLevel, normalizedScope, normalizedStatus, pageNumber, size), null);
        }
    }
}
