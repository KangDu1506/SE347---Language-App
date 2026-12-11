using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SE347.Data;
using SE347.DTOs.Quiz;
using SE347.Models;

namespace SE347.Tests
{
    /// <summary>S3-09: POST /api/quizzes, PUT / DELETE /api/quizzes/{id}, GET /api/quizzes/{id}/edit.</summary>
    public class QuizAuthoringEndpointsTests : IClassFixture<LessonApiFactory>
    {
        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

        private readonly LessonApiFactory _factory;

        public QuizAuthoringEndpointsTests(LessonApiFactory factory)
        {
            _factory = factory;
        }

        private static List<QuizQuestionInput> ValidQuestions() =>
        [
            new("1", "single-choice", "She ___ a teacher.", ["is", "are", "am"], ["is"], "She + is", "Cô ấy là giáo viên."),
            new("2", "multiple-choice", "Pick the fruits.", ["apple", "car", "banana"], ["apple", "banana"], "", ""),
            new("3", "true-false", "The sun rises in the east.", null, ["true"], "", ""),
            new("4", "fill-in-the-blank", "I <blank> to school by <blank>.", null, ["go", "bus"], "", ""),
        ];

        private static QuizUpsertRequest ValidRequest(string? title = null, string? slug = null, string? visibility = null,
            IReadOnlyList<QuizQuestionInput>? questions = null) => new(
            Title: title ?? "Đề thi thử Tiếng Anh A1",
            Description: "Ôn tập ngữ pháp cơ bản",
            Slug: slug,
            Category: "grammar",
            Topic: "Basics",
            CefrLevel: "a1",
            Visibility: visibility,
            TimeLimitSeconds: 600,
            PassScore: 70,
            ShuffleQuestions: null,
            ShuffleAnswers: null,
            ShowResultsImmediately: null,
            AllowRetake: false,
            ShowExplanations: null,
            IsPublished: null,
            Questions: questions ?? ValidQuestions());

        private static string NewSlug() => $"quiz-{Guid.NewGuid():N}"[..20];

        private async Task<(HttpClient Client, Guid UserId)> NewAuthorAsync()
        {
            var userId = await _factory.CreateUserAsync();
            return (_factory.CreateClientFor(userId), userId);
        }

        private static async Task<QuizDetailDto> CreateAsync(HttpClient client, QuizUpsertRequest? request = null)
        {
            var response = await client.PostAsJsonAsync("/api/quizzes", request ?? ValidRequest(), Json);
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<QuizDetailDto>(Json))!;
        }

        private static async Task<QuizEditDto> GetEditAsync(HttpClient client, Guid id) =>
            (await client.GetFromJsonAsync<QuizEditDto>($"/api/quizzes/{id}/edit", Json))!;

        private async Task<T> ReadDbAsync<T>(Func<ApplicationDbContext, Task<T>> read)
        {
            using var scope = _factory.Services.CreateScope();
            return await read(scope.ServiceProvider.GetRequiredService<ApplicationDbContext>());
        }

        private Task AddAttemptAsync(Guid userId, Guid quizId) => _factory.WithDbAsync(db => db.UserQuizAttempts.Add(new UserQuizAttempt
        {
            UserId = userId,
            QuizId = quizId,
            AttemptType = UserQuizAttempt.TypeStandaloneQuiz,
            Status = UserQuizAttempt.StatusSubmitted,
            Score = 80,
            TotalCount = 4,
            CorrectCount = 3,
            StartedAt = DateTimeOffset.UtcNow.AddMinutes(-5),
            SubmittedAt = DateTimeOffset.UtcNow,
            DurationSeconds = 300,
        }));

        // ── Quyền truy cập ──────────────────────────────────────────

        [Fact]
        public async Task Endpoints_RequireLogin()
        {
            var client = _factory.CreateClientFor(null);
            var id = Guid.NewGuid();

            Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/quizzes", ValidRequest(), Json)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.PutAsJsonAsync($"/api/quizzes/{id}", ValidRequest(), Json)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.DeleteAsync($"/api/quizzes/{id}")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync($"/api/quizzes/{id}/edit")).StatusCode);
        }

        [Fact]
        public async Task Create_InactiveProfile_Returns403()
        {
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync("deactivated"));

            var response = await client.PostAsJsonAsync("/api/quizzes", ValidRequest(), Json);

            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
            Assert.Contains("profile_inactive", await response.Content.ReadAsStringAsync());
        }

        // ── POST /api/quizzes ───────────────────────────────────────

        [Fact]
        public async Task Create_WithAllQuestionTypes_SavesQuizForCreator()
        {
            var (client, userId) = await NewAuthorAsync();

            // xpReward gửi lên bị bỏ qua: đề người dùng tạo không cộng XP
            var response = await client.PostAsJsonAsync("/api/quizzes", new
            {
                title = "Đề thi thử Tiếng Anh A1",
                category = "grammar",
                cefrLevel = "a1",
                xpReward = 500,
                questions = ValidQuestions(),
            }, Json);

            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            var detail = (await response.Content.ReadFromJsonAsync<QuizDetailDto>(Json))!;
            Assert.Equal($"/api/quizzes/{detail.Id}", response.Headers.Location!.OriginalString);
            Assert.True(detail.IsCreator);
            Assert.Equal(QuizSources.Mine, detail.Source);
            Assert.Equal(userId, detail.Creator!.Id);
            Assert.Equal(4, detail.QuestionCount);
            Assert.Equal(0, detail.XpReward);
            Assert.Equal("A1", detail.CefrLevel);
            Assert.Equal(Quiz.VisibilityPrivate, detail.Visibility);
            Assert.Equal(60, detail.PassScore);
            Assert.True(detail.IsPublished);
            Assert.Matches("^de-thi-thu-tieng-anh-a1-[0-9a-f]{6}$", detail.Slug);

            var edit = await GetEditAsync(client, detail.Id);
            Assert.Equal(["1", "2", "3", "4"], edit.Questions.Select(q => q.Id));
            Assert.Equal(["is"], edit.Questions[0].Answer);
            Assert.Equal(["apple", "banana"], edit.Questions[1].Answer);
            Assert.Null(edit.Questions[2].Options);
            Assert.Equal(["go", "bus"], edit.Questions[3].Answer);
            Assert.Equal("Cô ấy là giáo viên.", edit.Questions[0].Translation);
            Assert.False(edit.HasAttempts);
        }

        [Fact]
        public async Task Create_QuestionIdsDefaultToPosition_AndSlugIsNormalized()
        {
            var (client, _) = await NewAuthorAsync();
            var slug = NewSlug();
            var questions = ValidQuestions().Select(q => q with { Id = null }).ToList();

            var detail = await CreateAsync(client, ValidRequest(slug: $"  {slug.ToUpperInvariant()} ", questions: questions));

            Assert.Equal(slug, detail.Slug);
            Assert.Equal(["1", "2", "3", "4"], (await GetEditAsync(client, detail.Id)).Questions.Select(q => q.Id));
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync($"/api/quizzes/{slug}")).StatusCode);
        }

        public static TheoryData<string, string> InvalidCases => new()
        {
            { "empty-title", "title" },
            { "bad-visibility", "visibility" },
            { "short-time-limit", "timeLimitSeconds" },
            { "pass-score-over-100", "passScore" },
            { "bad-category", "category" },
            { "guid-slug", "slug" },
            { "no-questions", "questions" },
            { "bad-type", "questions[0].type" },
            { "duplicate-id", "questions[1].id" },
            { "empty-prompt", "questions[0].question" },
            { "single-choice-two-answers", "questions[0].answer" },
            { "answer-not-in-options", "questions[0].answer" },
            { "choice-without-options", "questions[0].options" },
            { "duplicate-options", "questions[1].options" },
            { "true-false-with-options", "questions[2].options" },
            { "true-false-bad-answer", "questions[2].answer" },
            { "blank-count-mismatch", "questions[3].answer" },
            { "fill-without-blank", "questions[3].question" },
        };

        private static QuizUpsertRequest BuildInvalid(string name)
        {
            var q = ValidQuestions();
            switch (name)
            {
                case "empty-title": return ValidRequest() with { Title = "   " };
                case "bad-visibility": return ValidRequest(visibility: "secret");
                case "short-time-limit": return ValidRequest() with { TimeLimitSeconds = 10 };
                case "pass-score-over-100": return ValidRequest() with { PassScore = 101 };
                case "bad-category": return ValidRequest() with { Category = "math" };
                case "guid-slug": return ValidRequest(slug: Guid.NewGuid().ToString());
                case "no-questions": return ValidRequest(questions: []);
                case "bad-type": q[0] = q[0] with { Type = "essay" }; break;
                case "duplicate-id": q[1] = q[1] with { Id = "1" }; break;
                case "empty-prompt": q[0] = q[0] with { Question = " " }; break;
                case "single-choice-two-answers": q[0] = q[0] with { Answer = ["is", "are"] }; break;
                case "answer-not-in-options": q[0] = q[0] with { Answer = ["were"] }; break;
                case "choice-without-options": q[0] = q[0] with { Options = null }; break;
                case "duplicate-options": q[1] = q[1] with { Options = ["apple", "Apple"] }; break;
                case "true-false-with-options": q[2] = q[2] with { Options = ["true", "false"] }; break;
                case "true-false-bad-answer": q[2] = q[2] with { Answer = ["yes"] }; break;
                case "blank-count-mismatch": q[3] = q[3] with { Answer = ["go"] }; break;
                case "fill-without-blank": q[3] = q[3] with { Question = "I go to school." }; break;
                default: throw new ArgumentOutOfRangeException(nameof(name), name, null);
            }

            return ValidRequest(questions: q);
        }

        [Theory]
        [MemberData(nameof(InvalidCases))]
        public async Task Create_InvalidBody_Returns400WithFieldError(string caseName, string field)
        {
            var (client, _) = await NewAuthorAsync();

            var response = await client.PostAsJsonAsync("/api/quizzes", BuildInvalid(caseName), Json);

            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var errors = json.RootElement.GetProperty("errors");
            Assert.True(errors.TryGetProperty(field, out _), $"Thiếu lỗi '{field}' trong: {errors}");
        }

        [Fact]
        public async Task Create_DuplicateSlug_Returns409()
        {
            var (client, _) = await NewAuthorAsync();
            var slug = NewSlug();
            await CreateAsync(client, ValidRequest(slug: slug));

            var response = await client.PostAsJsonAsync("/api/quizzes", ValidRequest(slug: slug), Json);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Contains("slug_taken", await response.Content.ReadAsStringAsync());
        }

        // ── PUT /api/quizzes/{id} ───────────────────────────────────

        [Fact]
        public async Task Update_MetadataOnly_KeepsQuestionsAndVersion()
        {
            var (client, _) = await NewAuthorAsync();
            var created = await CreateAsync(client);
            var before = await GetEditAsync(client, created.Id);

            var response = await client.PutAsJsonAsync($"/api/quizzes/{created.Id}",
                ValidRequest(title: "Tiêu đề mới", visibility: "public"), Json);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var detail = (await response.Content.ReadFromJsonAsync<QuizDetailDto>(Json))!;
            Assert.Equal("Tiêu đề mới", detail.Title);
            Assert.Equal(Quiz.VisibilityPublic, detail.Visibility);
            Assert.Equal(1, detail.Version);
            Assert.Equal(created.Slug, detail.Slug);

            var questionIds = await ReadDbAsync(db => db.QuizQuestions.Where(l => l.QuizId == created.Id)
                .OrderBy(l => l.QuestionNo).Select(l => l.QuestionId).ToListAsync());
            Assert.Equal(4, questionIds.Count);
            Assert.Equal(before.Questions.Select(q => q.Question), (await GetEditAsync(client, created.Id)).Questions.Select(q => q.Question));
        }

        [Fact]
        public async Task Update_ChangedQuestions_ReplacesThemAndBumpsVersion()
        {
            var (client, userId) = await NewAuthorAsync();
            var created = await CreateAsync(client);
            var oldQuestionIds = await ReadDbAsync(db => db.QuizQuestions.Where(l => l.QuizId == created.Id)
                .Select(l => l.QuestionId).ToListAsync());

            var newSlug = NewSlug();
            var questions = new List<QuizQuestionInput>
            {
                new("1", "true-false", "Cats can fly.", null, ["false"], "", ""),
                new("2", "single-choice", "2 + 2 = ?", ["3", "4"], ["4"], "", ""),
            };
            var response = await client.PutAsJsonAsync($"/api/quizzes/{created.Id}",
                ValidRequest(slug: newSlug, questions: questions), Json);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var detail = (await response.Content.ReadFromJsonAsync<QuizDetailDto>(Json))!;
            Assert.Equal(2, detail.Version);
            Assert.Equal(2, detail.QuestionCount);
            Assert.Equal(newSlug, detail.Slug);

            var edit = await GetEditAsync(client, created.Id);
            Assert.Equal(["Cats can fly.", "2 + 2 = ?"], edit.Questions.Select(q => q.Question));

            // Câu hỏi cũ không còn gắn đề nào thì bị xóa
            Assert.False(await ReadDbAsync(db => db.Questions.AnyAsync(q => oldQuestionIds.Contains(q.Id))));
            Assert.Equal(2, await ReadDbAsync(db => db.Questions.CountAsync(q => q.CreatorId == userId)));
        }

        [Fact]
        public async Task Update_InvalidBody_Returns400AndKeepsQuiz()
        {
            var (client, _) = await NewAuthorAsync();
            var created = await CreateAsync(client);

            var response = await client.PutAsJsonAsync($"/api/quizzes/{created.Id}", BuildInvalid("no-questions"), Json);

            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Equal(4, (await GetEditAsync(client, created.Id)).Questions.Count);
        }

        [Fact]
        public async Task Update_SlugUsedByAnotherQuiz_Returns409()
        {
            var (client, _) = await NewAuthorAsync();
            var taken = NewSlug();
            await CreateAsync(client, ValidRequest(slug: taken));
            var mine = await CreateAsync(client);

            var response = await client.PutAsJsonAsync($"/api/quizzes/{mine.Id}", ValidRequest(slug: taken), Json);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        }

        // ── Chỉ tác giả được sửa / xóa ──────────────────────────────

        [Fact]
        public async Task NonOwner_GetsForbiddenOnVisibleQuiz_AndNotFoundOnHiddenQuiz()
        {
            var (author, _) = await NewAuthorAsync();
            var publicQuiz = await CreateAsync(author, ValidRequest(visibility: "public"));
            var privateQuiz = await CreateAsync(author, ValidRequest(visibility: "private"));
            var (other, _) = await NewAuthorAsync();

            foreach (var (quiz, expected) in new[] { (publicQuiz, HttpStatusCode.Forbidden), (privateQuiz, HttpStatusCode.NotFound) })
            {
                var put = await other.PutAsJsonAsync($"/api/quizzes/{quiz.Id}", ValidRequest(title: "hack"), Json);
                var delete = await other.DeleteAsync($"/api/quizzes/{quiz.Id}");
                var edit = await other.GetAsync($"/api/quizzes/{quiz.Id}/edit");

                Assert.Equal(expected, put.StatusCode);
                Assert.Equal(expected, delete.StatusCode);
                Assert.Equal(expected, edit.StatusCode);
                if (expected == HttpStatusCode.Forbidden)
                {
                    Assert.Contains("not_quiz_owner", await put.Content.ReadAsStringAsync());
                }
            }

            Assert.Equal(ValidRequest().Title, (await GetEditAsync(author, publicQuiz.Id)).Title);
        }

        [Fact]
        public async Task LessonQuizOrUnknownId_Returns404()
        {
            var (client, _) = await NewAuthorAsync();
            var lessonQuizId = Guid.NewGuid();
            await _factory.WithDbAsync(db => db.Quizzes.Add(new Quiz
            {
                Id = lessonQuizId,
                QuizScope = Quiz.ScopeLesson,
                LessonId = "lesson-x",
                Title = "Lesson quiz",
            }));

            foreach (var id in new[] { lessonQuizId.ToString(), Guid.NewGuid().ToString(), "not-a-guid" })
            {
                Assert.Equal(HttpStatusCode.NotFound, (await client.PutAsJsonAsync($"/api/quizzes/{id}", ValidRequest(), Json)).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await client.DeleteAsync($"/api/quizzes/{id}")).StatusCode);
            }
        }

        // ── DELETE /api/quizzes/{id} ────────────────────────────────

        [Fact]
        public async Task Delete_WithoutAttempts_RemovesQuizAndQuestions()
        {
            var (client, userId) = await NewAuthorAsync();
            var created = await CreateAsync(client);

            var response = await client.DeleteAsync($"/api/quizzes/{created.Id}");

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var result = (await response.Content.ReadFromJsonAsync<QuizDeleteResultDto>(Json))!;
            Assert.Equal(QuizDeleteModes.Hard, result.Mode);
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/quizzes/{created.Id}")).StatusCode);
            Assert.False(await ReadDbAsync(db => db.Quizzes.AnyAsync(x => x.Id == created.Id)));
            Assert.False(await ReadDbAsync(db => db.QuizQuestions.AnyAsync(l => l.QuizId == created.Id)));
            Assert.False(await ReadDbAsync(db => db.Questions.AnyAsync(q => q.CreatorId == userId)));
        }

        [Fact]
        public async Task Delete_WithAttempts_UnpublishesAndKeepsHistory()
        {
            var (client, _) = await NewAuthorAsync();
            var tag = $"soft{Guid.NewGuid():N}"[..14];
            var created = await CreateAsync(client, ValidRequest(title: tag, visibility: "public"));
            var learner = await _factory.CreateUserAsync();
            await AddAttemptAsync(learner, created.Id);
            var learnerClient = _factory.CreateClientFor(learner);

            Assert.True((await GetEditAsync(client, created.Id)).HasAttempts);
            var before = await learnerClient.GetFromJsonAsync<PagedResultDto<QuizListItemDto>>($"/api/quizzes?q={tag}", Json);
            Assert.Contains(before!.Items, i => i.Id == created.Id);

            for (var i = 0; i < 2; i++)
            {
                var response = await client.DeleteAsync($"/api/quizzes/{created.Id}");
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                Assert.Equal(QuizDeleteModes.Soft, (await response.Content.ReadFromJsonAsync<QuizDeleteResultDto>(Json))!.Mode);
            }

            Assert.Equal(HttpStatusCode.NotFound, (await learnerClient.GetAsync($"/api/quizzes/{created.Id}")).StatusCode);
            var list = await learnerClient.GetFromJsonAsync<PagedResultDto<QuizListItemDto>>($"/api/quizzes?q={tag}", Json);
            Assert.DoesNotContain(list!.Items, i => i.Id == created.Id);

            var owner = await client.GetFromJsonAsync<QuizDetailDto>($"/api/quizzes/{created.Id}", Json);
            Assert.False(owner!.IsPublished);
            Assert.Equal(4, owner.QuestionCount);
            Assert.Equal(1, await ReadDbAsync(db => db.UserQuizAttempts.CountAsync(a => a.QuizId == created.Id)));
        }
    }
}
