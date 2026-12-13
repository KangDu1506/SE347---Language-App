using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using SE347.DTOs.Lesson;
using SE347.DTOs.Progress;
using SE347.DTOs.Users;
using SE347.Models;
using SE347.Services;

namespace SE347.Tests
{
    /// <summary>
    /// /api/lessons, /api/lessons/{lessonId}, /api/lessons/{lessonId}/quiz trên dữ liệu thật trong Storage/LessonTemplate.
    /// </summary>
    public class LessonEndpointsTests : IClassFixture<LessonApiFactory>
    {
        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

        private readonly LessonApiFactory _factory;

        public LessonEndpointsTests(LessonApiFactory factory)
        {
            _factory = factory;
        }

        private ILessonService Lessons => _factory.Services.GetRequiredService<ILessonService>();

        /// <summary>Một bài có prerequisites trong LearningPath.json (vd "ordinal-numbers" cần "cardinal-numbers").</summary>
        private (string LessonId, IReadOnlyList<string> Prerequisites) LockableLesson()
        {
            var lesson = Lessons.GetAll().First(l => Lessons.GetPrerequisites(l.LessonId).Count > 0);
            return (lesson.LessonId, Lessons.GetPrerequisites(lesson.LessonId));
        }

        // ── 401 ──────────────────────────────────────────────────────

        [Theory]
        [InlineData("/api/lessons")]
        [InlineData("/api/lessons?category=grammar&level=A1")]
        [InlineData("/api/lessons/present-simple-tense")]
        [InlineData("/api/lessons/present-simple-tense/quiz")]
        [InlineData("/api/lessons/does-not-exist")]
        public async Task Endpoints_WithoutLogin_Return401(string url)
        {
            var response = await _factory.CreateClientFor(null).GetAsync(url);

            Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        }

        // ── Danh sách + lọc ──────────────────────────────────────────

        [Fact]
        public async Task List_WithoutFilters_ReturnsAllLessons()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var lessons = await client.GetFromJsonAsync<List<LessonSummaryDto>>("/api/lessons", Json);

            Assert.NotNull(lessons);
            Assert.Equal(Lessons.GetAll().Select(l => l.LessonId), lessons.Select(l => l.LessonId));
        }

        [Theory]
        [InlineData("vocabulary")]
        [InlineData("grammar")]
        [InlineData("listening")]
        [InlineData("GRAMMAR")]
        public async Task List_FilterByCategory_ReturnsOnlyThatCategory(string category)
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var lessons = await client.GetFromJsonAsync<List<LessonSummaryDto>>($"/api/lessons?category={category}", Json);

            Assert.NotNull(lessons);
            Assert.NotEmpty(lessons);
            Assert.All(lessons, l => Assert.Equal(category, l.Category, ignoreCase: true));
            Assert.Equal(
                Lessons.GetAll().Count(l => l.Category.Equals(category, StringComparison.OrdinalIgnoreCase)),
                lessons.Count);
        }

        [Fact]
        public async Task List_FilterBySpeakingCategory_Returns200AndMatchesCatalog()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var response = await client.GetAsync("/api/lessons?category=speaking");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            var lessons = await response.Content.ReadFromJsonAsync<List<LessonSummaryDto>>(Json);
            Assert.NotNull(lessons);
            Assert.All(lessons, l => Assert.Equal(LessonCategories.Speaking, l.Category));
            Assert.Equal(
                Lessons.GetAll().Count(l => l.Category.Equals(LessonCategories.Speaking, StringComparison.OrdinalIgnoreCase)),
                lessons.Count);
        }

        [Theory]
        [InlineData("A1")]
        [InlineData("a2")]
        [InlineData("B2")]
        public async Task List_FilterByLevel_ReturnsOnlyThatLevel(string level)
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var lessons = await client.GetFromJsonAsync<List<LessonSummaryDto>>($"/api/lessons?level={level}", Json);

            Assert.NotNull(lessons);
            Assert.NotEmpty(lessons);
            Assert.All(lessons, l => Assert.Equal(level, l.Level, ignoreCase: true));
            Assert.Equal(
                Lessons.GetAll().Count(l => l.Level.Equals(level, StringComparison.OrdinalIgnoreCase)),
                lessons.Count);
        }

        [Fact]
        public async Task List_FilterByCategoryAndLevel_AppliesBoth()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            // vocabulary có cả A1 và B2, A1 có cả vocabulary và grammar: kết quả phải là giao của hai bộ lọc
            var lessons = await client.GetFromJsonAsync<List<LessonSummaryDto>>("/api/lessons?category=vocabulary&level=A1", Json);

            Assert.NotNull(lessons);
            Assert.NotEmpty(lessons);
            Assert.All(lessons, l =>
            {
                Assert.Equal(LessonCategories.Vocabulary, l.Category);
                Assert.Equal("A1", l.Level);
            });
            var all = Lessons.GetAll();
            Assert.True(lessons.Count < all.Count(l => l.Category == LessonCategories.Vocabulary));
            Assert.True(lessons.Count < all.Count(l => l.Level == "A1"));
        }

        [Fact]
        public async Task List_FilterWithNoMatch_ReturnsEmptyList()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var lessons = await client.GetFromJsonAsync<List<LessonSummaryDto>>("/api/lessons?category=listening&level=C1", Json);

            Assert.NotNull(lessons);
            Assert.Empty(lessons);
        }

        [Theory]
        [InlineData("/api/lessons?category=reading")]
        [InlineData("/api/lessons?level=Z9")]
        public async Task List_InvalidFilter_Returns400(string url)
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var response = await client.GetAsync(url);

            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }

        // ── Chi tiết + 404 ───────────────────────────────────────────

        [Fact]
        public async Task Detail_ExistingLesson_ReturnsLessonWithPublicAssetUrls()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var lesson = await client.GetFromJsonAsync<LessonDetailResponseDto>("/api/lessons/at-the-coffee-shop", Json);

            Assert.NotNull(lesson);
            Assert.Equal("at-the-coffee-shop", lesson.LessonId);
            Assert.Equal(LessonCategories.Listening, lesson.Category);
            Assert.NotEmpty(lesson.Contents);
            Assert.NotEmpty(lesson.Quiz);

            var audio = lesson.Contents.Select(c => c.Audio).OfType<string>().First();
            Assert.StartsWith("/api/lessons/at-the-coffee-shop/assets/", audio);

            // URL public dùng được ngay (thẻ <audio> không gửi token)
            var file = await _factory.CreateClientFor(null).GetAsync(audio);
            Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        }

        [Theory]
        [InlineData("/api/lessons/does-not-exist")]
        [InlineData("/api/lessons/does-not-exist/quiz")]
        [InlineData("/api/lessons/schemas")]
        public async Task Detail_UnknownLesson_Returns404(string url)
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var response = await client.GetAsync(url);

            Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        }

        [Fact]
        public async Task Detail_InvalidLessonId_Returns400()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var response = await client.GetAsync("/api/lessons/Not_A_Slug");

            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }

        // ── Quiz ─────────────────────────────────────────────────────

        [Fact]
        public async Task Quiz_ReturnsQuestionsWithoutAnswers()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            using var body = JsonDocument.Parse(await client.GetStringAsync("/api/lessons/present-simple-tense/quiz"));

            var questions = body.RootElement.EnumerateArray().ToList();
            Assert.Equal(Lessons.GetQuizQuestions("present-simple-tense")!.Count, questions.Count);
            Assert.NotEmpty(questions);
            Assert.All(questions, AssertNoAnswerFields);
        }

        // ── 403 ──────────────────────────────────────────────────────

        [Theory]
        [InlineData("blocked")]
        [InlineData("deleted")]
        public async Task Endpoints_InactiveProfile_Return403(string status)
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync(status));

            foreach (var url in new[] { "/api/lessons", "/api/lessons/present-simple-tense", "/api/lessons/present-simple-tense/quiz" })
            {
                var response = await client.GetAsync(url);
                Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
            }
        }

        [Fact]
        public async Task Endpoints_UserWithoutProfile_Return403()
        {
            var client = _factory.CreateClientFor(Guid.NewGuid());

            var response = await client.GetAsync("/api/lessons");

            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }

        [Fact]
        public async Task LockedLesson_PrerequisiteNotStarted_Returns403()
        {
            var (lessonId, _) = LockableLesson();
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var detail = await client.GetAsync($"/api/lessons/{lessonId}");
            var quiz = await client.GetAsync($"/api/lessons/{lessonId}/quiz");

            Assert.Equal(HttpStatusCode.Forbidden, detail.StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, quiz.StatusCode);

            // Bài khóa vẫn có trong danh sách, chỉ bị chặn khi mở
            var lessons = await client.GetFromJsonAsync<List<LessonSummaryDto>>("/api/lessons", Json);
            Assert.Contains(lessons!, l => l.LessonId == lessonId);
        }

        [Fact]
        public async Task LockedLesson_ResponseHasLockedCode_AndOpenProgressIsBlocked()
        {
            var (lessonId, _) = LockableLesson();
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var detail = await client.GetAsync($"/api/lessons/{lessonId}");
            var open = await client.PostAsync($"/api/progress/lessons/{lessonId}/open", null);

            Assert.Equal("lesson_locked", (await detail.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
            Assert.Equal(HttpStatusCode.Forbidden, open.StatusCode);
            Assert.Equal("lesson_locked", (await open.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        }

        [Fact]
        public async Task LockedLesson_LearningResultEndpoints_Return403()
        {
            var (lessonId, _) = LockableLesson();
            var contentId = Lessons.GetDetail(lessonId)!.Contents[0].Id;
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var responses = new[]
            {
                await client.PostAsync($"/api/progress/lessons/{lessonId}/contents/{contentId}/complete", null),
                await client.PostAsJsonAsync($"/api/progress/lessons/{lessonId}/quiz", new { answers = Array.Empty<object>() }),
                await client.PostAsync($"/api/progress/lessons/{lessonId}/complete", null),
            };

            foreach (var response in responses)
            {
                Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
                Assert.Equal("lesson_locked", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
            }
        }

        [Fact]
        public async Task QuizCheckAndSubmit_BeforeCompletingAllContents_Returns409_AndUnlocksAfterAllContentsDone()
        {
            var detail = Lessons.GetAll()
                .Where(l => Lessons.GetPrerequisites(l.LessonId).Count == 0)
                .Select(l => Lessons.GetDetail(l.LessonId)!)
                .First(d => d.Contents.Count > 1 && d.Quiz.Count > 0);
            var lessonId = detail.LessonId;
            var firstQuestionId = detail.Quiz[0].Id;
            var userId = await _factory.CreateUserAsync();
            var client = _factory.CreateClientFor(userId);

            // Chưa học mục nào -> cả /quiz/check và /quiz đều trả 409 contents_incomplete
            var blockedCheck = await client.PostAsJsonAsync(
                $"/api/progress/lessons/{lessonId}/quiz/check",
                new { questionId = firstQuestionId, answer = new[] { "x" } });
            var blockedSubmit = await client.PostAsJsonAsync(
                $"/api/progress/lessons/{lessonId}/quiz",
                new { answers = new[] { new { questionId = firstQuestionId, answer = new[] { "x" } } } });

            Assert.Equal(HttpStatusCode.Conflict, blockedCheck.StatusCode);
            Assert.Equal("contents_incomplete", (await blockedCheck.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
            Assert.Equal(HttpStatusCode.Conflict, blockedSubmit.StatusCode);
            Assert.Equal("contents_incomplete", (await blockedSubmit.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());

            // Mới học 1 mục -> vẫn bị chặn 409
            await _factory.SetLessonStatusAsync(userId, lessonId, UserLessonProgress.StatusInProgress);
            await _factory.WithDbAsync(db => db.UserContentProgresses.Add(new UserContentProgress
            {
                UserId = userId,
                LessonId = lessonId,
                ContentId = detail.Contents[0].Id,
                CompletedAt = DateTimeOffset.UtcNow,
            }));

            var partialCheck = await client.PostAsJsonAsync(
                $"/api/progress/lessons/{lessonId}/quiz/check",
                new { questionId = firstQuestionId, answer = new[] { "x" } });
            var partialSubmit = await client.PostAsJsonAsync(
                $"/api/progress/lessons/{lessonId}/quiz",
                new { answers = new[] { new { questionId = firstQuestionId, answer = new[] { "x" } } } });

            Assert.Equal(HttpStatusCode.Conflict, partialCheck.StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, partialSubmit.StatusCode);

            // Hoàn thành toàn bộ các mục còn lại -> mở khóa /quiz/check (200 OK)
            await _factory.WithDbAsync(db =>
            {
                foreach (var item in detail.Contents.Skip(1))
                {
                    db.UserContentProgresses.Add(new UserContentProgress
                    {
                        UserId = userId,
                        LessonId = lessonId,
                        ContentId = item.Id,
                        CompletedAt = DateTimeOffset.UtcNow,
                    });
                }
            });

            var allowedCheck = await client.PostAsJsonAsync(
                $"/api/progress/lessons/{lessonId}/quiz/check",
                new { questionId = firstQuestionId, answer = new[] { "x" } });
            Assert.Equal(HttpStatusCode.OK, allowedCheck.StatusCode);

            // Người học đã hoàn thành bài học từ trước vẫn được mở khóa làm lại quiz
            var legacyUserId = await _factory.CreateUserAsync();
            await _factory.SetLessonStatusAsync(legacyUserId, lessonId, UserLessonProgress.StatusCompleted);
            var legacyCheck = await _factory.CreateClientFor(legacyUserId).PostAsJsonAsync(
                $"/api/progress/lessons/{lessonId}/quiz/check",
                new { questionId = firstQuestionId, answer = new[] { "x" } });
            Assert.Equal(HttpStatusCode.OK, legacyCheck.StatusCode);
        }

        [Fact]
        public async Task InactiveProfile_ResponseHasInactiveCode()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync("blocked"));

            var response = await client.GetAsync("/api/lessons/present-simple-tense");

            Assert.Equal("profile_inactive", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        }

        [Fact]
        public async Task LockedLesson_PrerequisiteInProgress_Returns403()
        {
            var (lessonId, prerequisites) = LockableLesson();
            var userId = await _factory.CreateUserAsync();
            foreach (var prerequisite in prerequisites)
            {
                await _factory.SetLessonStatusAsync(userId, prerequisite, UserLessonProgress.StatusInProgress);
            }

            var response = await _factory.CreateClientFor(userId).GetAsync($"/api/lessons/{lessonId}");

            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }

        [Fact]
        public async Task LockedLesson_PrerequisitesCompleted_Returns200()
        {
            var (lessonId, prerequisites) = LockableLesson();
            var userId = await _factory.CreateUserAsync();
            foreach (var prerequisite in prerequisites)
            {
                await _factory.SetLessonStatusAsync(userId, prerequisite, UserLessonProgress.StatusCompleted);
            }
            var client = _factory.CreateClientFor(userId);

            var detail = await client.GetAsync($"/api/lessons/{lessonId}");
            var quiz = await client.GetAsync($"/api/lessons/{lessonId}/quiz");

            Assert.Equal(HttpStatusCode.OK, detail.StatusCode);
            Assert.Equal(HttpStatusCode.OK, quiz.StatusCode);
        }

        [Fact]
        public async Task LockedLesson_OtherUsersProgressDoesNotUnlock()
        {
            var (lessonId, prerequisites) = LockableLesson();
            var other = await _factory.CreateUserAsync();
            foreach (var prerequisite in prerequisites)
            {
                await _factory.SetLessonStatusAsync(other, prerequisite, UserLessonProgress.StatusCompleted);
            }

            var response = await _factory.CreateClientFor(await _factory.CreateUserAsync()).GetAsync($"/api/lessons/{lessonId}");

            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }

        // ── Không lộ đường dẫn nội bộ ────────────────────────────────

        [Fact]
        public async Task Responses_ContainNoInternalPaths()
        {
            var userId = await _factory.CreateUserAsync();
            var lessonIds = Lessons.GetAll().Select(l => l.LessonId).ToList();
            foreach (var lessonId in lessonIds)
            {
                await _factory.SetLessonStatusAsync(userId, lessonId, UserLessonProgress.StatusCompleted);
            }
            var client = _factory.CreateClientFor(userId);

            AssertNoInternalPaths(await client.GetStringAsync("/api/lessons"), lessonId: null);
            foreach (var lessonId in lessonIds)
            {
                AssertNoInternalPaths(await client.GetStringAsync($"/api/lessons/{lessonId}"), lessonId);

                var quiz = await client.GetStringAsync($"/api/lessons/{lessonId}/quiz");
                AssertNoInternalPaths(quiz, lessonId);

                using var doc = JsonDocument.Parse(quiz);
                Assert.All(doc.RootElement.EnumerateArray(), AssertNoAnswerFields);
            }
        }

        private static readonly string[] InternalPropertyNames =
        [
            "folder", "path", "filePath", "fullPath", "storageKey", "storagePath",
            "configPath", "contentPath", "quizPath", "content-settings",
        ];

        private static readonly Regex InternalValue = new(
            @"(\.json\b|LessonTemplate|Storage[/\\]|\\|^\.{1,2}/|^[A-Za-z]:[/\\]|^file:)",
            RegexOptions.IgnoreCase);

        private static readonly Regex UrlPath = new(@"^/[A-Za-z0-9._~%-]+(/[A-Za-z0-9._~%-]+)+$");

        private void AssertNoInternalPaths(string json, string? lessonId)
        {
            var contentRoot = _factory.Services.GetRequiredService<IWebHostEnvironment>().ContentRootPath.TrimEnd('/', '\\');
            var assetUrl = new Regex($"^/api/lessons/{(lessonId is null ? "[a-z0-9-]+" : Regex.Escape(lessonId))}/assets/");

            using var doc = JsonDocument.Parse(json);
            Walk(doc.RootElement);

            void Walk(JsonElement element)
            {
                switch (element.ValueKind)
                {
                    case JsonValueKind.Object:
                        foreach (var property in element.EnumerateObject())
                        {
                            Assert.DoesNotContain(property.Name, InternalPropertyNames, StringComparer.OrdinalIgnoreCase);
                            Walk(property.Value);
                        }
                        break;
                    case JsonValueKind.Array:
                        foreach (var item in element.EnumerateArray())
                        {
                            Walk(item);
                        }
                        break;
                    case JsonValueKind.String:
                        var value = element.GetString()!;
                        Assert.False(InternalValue.IsMatch(value), $"Giá trị giống đường dẫn nội bộ: {value}");
                        Assert.DoesNotContain(contentRoot, value, StringComparison.OrdinalIgnoreCase);

                        // Đường dẫn trên server chỉ được là URL assets public của chính bài đó
                        // (phiên âm IPA "/æmˈbɪɡ.ju.əs/" không có dạng đường dẫn nên bỏ qua)
                        if (UrlPath.IsMatch(value))
                        {
                            Assert.Matches(assetUrl, value);
                        }
                        break;
                }
            }
        }

        private static void AssertNoAnswerFields(JsonElement question)
        {
            foreach (var name in new[] { "answer", "answers", "explanation", "translation" })
            {
                Assert.False(question.TryGetProperty(name, out _), $"Câu hỏi quiz không được có trường '{name}'.");
            }
        }

        // ── Khởi tạo tiến độ / hồ sơ mặc định khi còn thiếu ─────────

        [Fact]
        public async Task ProgressOverview_And_MyProfile_MissingStatsOrProgress_Return200AndInitializeDefaults()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var overviewResponse = await client.GetAsync("/api/progress");
            Assert.Equal(HttpStatusCode.OK, overviewResponse.StatusCode);

            var overview = await overviewResponse.Content.ReadFromJsonAsync<ProgressOverviewDto>(Json);
            Assert.NotNull(overview);
            Assert.Equal(0, overview.Stats.TotalXp);
            Assert.Equal(0, overview.Stats.CurrentStreak);
            Assert.Empty(overview.Lessons);

            var meResponse = await client.GetAsync("/api/users/me");
            Assert.Equal(HttpStatusCode.OK, meResponse.StatusCode);

            var me = await meResponse.Content.ReadFromJsonAsync<MyProfileDto>(Json);
            Assert.NotNull(me);
            Assert.NotNull(me.Setting);
            Assert.NotNull(me.Stat);
            Assert.NotNull(me.LearningProfile);
        }

        [Fact]
        public async Task ProgressInit_ActiveUser_Returns200_And_InactiveOrMissing_IsRejected()
        {
            var activeClient = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var initOk = await activeClient.PostAsync("/api/progress/init", null);
            Assert.Equal(HttpStatusCode.OK, initOk.StatusCode);

            var blockedClient = _factory.CreateClientFor(await _factory.CreateUserAsync("blocked"));
            var initBlocked = await blockedClient.PostAsync("/api/progress/init", null);
            Assert.Equal(HttpStatusCode.Forbidden, initBlocked.StatusCode);
            Assert.Equal("profile_inactive", (await initBlocked.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());

            var deletedClient = _factory.CreateClientFor(await _factory.CreateUserAsync("deleted"));
            var initDeleted = await deletedClient.PostAsync("/api/progress/init", null);
            Assert.Equal(HttpStatusCode.NotFound, initDeleted.StatusCode);

            var missingClient = _factory.CreateClientFor(Guid.NewGuid());
            var initMissing = await missingClient.PostAsync("/api/progress/init", null);
            Assert.Equal(HttpStatusCode.NotFound, initMissing.StatusCode);
        }
    }
}
