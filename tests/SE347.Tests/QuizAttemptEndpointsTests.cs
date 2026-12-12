using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Moq;
using SE347.Data;
using SE347.DTOs.Lesson;
using SE347.DTOs.Quiz;
using SE347.Models;
using SE347.Services;

namespace SE347.Tests
{
    /// <summary>Đồng hồ server điều khiển được trong test (hết giờ, grace).</summary>
    public class ManualTimeProvider : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 1, 8, 0, 0, TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => Now;
    }

    /// <summary>
    /// App thật + DB InMemory (như LessonApiFactory), thêm đồng hồ thủ công và ghi lại các lần cộng XP
    /// (ProgressService.RecordXpAsync dùng SQL thô, không chạy trên InMemory; đã kiểm trên Postgres riêng).
    /// </summary>
    public class QuizAttemptApiFactory : LessonApiFactory
    {
        public ManualTimeProvider Clock { get; } = new();

        /// <summary>(userId, xp) mỗi lần cộng XP.</summary>
        public ConcurrentQueue<(Guid UserId, int Xp)> XpAwards { get; } = new();

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(Clock);

                var progress = new Mock<IProgressService>();
                progress.Setup(p => p.RecordXpAsync(It.IsAny<Guid>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
                    .Callback((Guid userId, int xp, CancellationToken _) => { if (xp > 0) XpAwards.Enqueue((userId, xp)); })
                    .Returns(Task.CompletedTask);
                services.RemoveAll<IQuizAttemptService>();
                services.AddScoped<IQuizAttemptService>(sp => new QuizAttemptService(
                    sp.GetRequiredService<ApplicationDbContext>(), Clock,
                    sp.GetRequiredService<IStandaloneQuizService>(), progress.Object));
            });
        }
    }

    /// <summary>
    /// S3-08: POST /api/quizzes/{idOrSlug}/attempts, PUT /api/quiz-attempts/{id}/answers,
    /// POST /api/quiz-attempts/{id}/submit, GET /api/quiz-attempts/{id}.
    /// </summary>
    public class QuizAttemptEndpointsTests : IClassFixture<QuizAttemptApiFactory>
    {
        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

        private readonly QuizAttemptApiFactory _factory;

        public QuizAttemptEndpointsTests(QuizAttemptApiFactory factory)
        {
            _factory = factory;
        }

        /// <summary>
        /// Đề 4 câu (đủ 4 dạng), points 1/1/1/2 → tổng 5 điểm:
        /// q1 single "am" · q2 multiple ["red","blue"] · q3 true-false "true" · q4 fill "go","went" (2 điểm).
        /// </summary>
        private async Task<Quiz> AddQuizAsync(Action<Quiz>? configure = null, Guid? creatorId = null)
        {
            var quiz = new Quiz
            {
                Id = Guid.NewGuid(),
                Slug = $"attempt-{Guid.NewGuid():N}"[..20],
                Title = "Attempt test",
                QuizScope = Quiz.ScopeStandalone,
                CreatorId = creatorId,
                Visibility = Quiz.VisibilityPublic,
                PassScore = 60,
                XpReward = 30,
                AllowRetake = true,
                ShuffleAnswers = false,
            };
            configure?.Invoke(quiz);

            using var scope = _factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.Quizzes.Add(quiz);
            var questions = new (string Key, string Type, string Prompt, string? Options, string Answers, short Points)[]
            {
                ("q1", Question.TypeSingleChoice, "I ___ a student.", """["am","is","are"]""", """["am"]""", 1),
                ("q2", Question.TypeMultipleChoice, "Pick colours.", """["red","dog","blue"]""", """["red","blue"]""", 1),
                ("q3", Question.TypeTrueFalse, "The sky is blue.", null, """["true"]""", 1),
                ("q4", Question.TypeFillInTheBlank, "I <blank> yesterday and <blank> home.", null, """["went","came"]""", 2),
            };
            for (var i = 0; i < questions.Length; i++)
            {
                var q = questions[i];
                var question = new Question
                {
                    Id = Guid.NewGuid(), QuestionType = q.Type, Prompt = q.Prompt, Options = q.Options, CorrectAnswers = q.Answers,
                    Explanation = $"Giải thích {q.Key}", Translation = $"Dịch {q.Key}",
                };
                db.Questions.Add(question);
                db.QuizQuestions.Add(new QuizQuestion { QuizId = quiz.Id, QuestionId = question.Id, QuestionNo = i + 1, QuestionKey = q.Key, Points = q.Points });
            }

            await db.SaveChangesAsync();
            return quiz;
        }

        private static object AllCorrect => new
        {
            answers = new object[]
            {
                new { questionId = "q1", answer = new[] { "am" } },
                new { questionId = "q2", answer = new[] { "blue", "red" } },
                new { questionId = "q3", answer = new[] { "true" } },
                new { questionId = "q4", answer = new[] { "went", "came" } },
            },
        };

        private static async Task<QuizAttemptSessionDto> StartAsync(HttpClient client, Quiz quiz, HttpStatusCode expected = HttpStatusCode.Created)
        {
            var response = await client.PostAsync($"/api/quizzes/{quiz.Slug}/attempts", null);
            Assert.Equal(expected, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<QuizAttemptSessionDto>(Json))!;
        }

        private static async Task<StandaloneAttemptResultDto> SubmitAsync(HttpClient client, long attemptId, object? body)
        {
            var response = await client.PostAsJsonAsync($"/api/quiz-attempts/{attemptId}/submit", body ?? new { });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<StandaloneAttemptResultDto>(Json))!;
        }

        private static async Task<string?> ErrorCodeAsync(HttpResponseMessage response) =>
            (await response.Content.ReadFromJsonAsync<JsonElement>()).TryGetProperty("code", out var code) ? code.GetString() : null;

        // ── Bắt đầu / tiếp tục ──────────────────────────────────────

        [Fact]
        public async Task Start_ReturnsQuestionsWithoutAnswers_AndResumesSameAttempt()
        {
            var quiz = await AddQuizAsync(q => q.TimeLimitSeconds = 600);
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var response = await client.PostAsync($"/api/quizzes/{quiz.Slug}/attempts", null);
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            var raw = await response.Content.ReadAsStringAsync();
            Assert.DoesNotContain("correctAnswer", raw, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("Giải thích", raw);
            Assert.DoesNotContain("Dịch q", raw);

            var session = JsonSerializer.Deserialize<QuizAttemptSessionDto>(raw, Json)!;
            Assert.False(session.Resumed);
            Assert.Equal(UserQuizAttempt.StatusInProgress, session.Status);
            Assert.Equal(["q1", "q2", "q3", "q4"], session.Questions.Select(q => q.QuestionId));
            Assert.Equal(["am", "is", "are"], session.Questions[0].Options);
            Assert.Equal(2, session.Questions[3].BlankCount);
            Assert.Equal(_factory.Clock.Now.AddSeconds(600), session.ExpiresAt);
            Assert.Equal(600, session.RemainingSeconds);

            var again = await StartAsync(client, quiz, HttpStatusCode.OK);
            Assert.True(again.Resumed);
            Assert.Equal(session.AttemptId, again.AttemptId);
        }

        [Fact]
        public async Task Draft_IsReturnedOnResume_LikeAfterRefresh()
        {
            var quiz = await AddQuizAsync();
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var session = await StartAsync(client, quiz);

            var save = await client.PutAsJsonAsync($"/api/quiz-attempts/{session.AttemptId}/answers",
                new { answers = new[] { new { questionId = "q1", answer = new[] { "is" } } } });
            Assert.Equal(HttpStatusCode.OK, save.StatusCode);
            // Lưu lại câu q1 thì ghi đè
            await client.PutAsJsonAsync($"/api/quiz-attempts/{session.AttemptId}/answers",
                new { answers = new[] { new { questionId = "q1", answer = new[] { "am" } }, new { questionId = "q3", answer = new[] { "false" } } } });

            var resumed = await StartAsync(client, quiz, HttpStatusCode.OK);
            var drafts = resumed.Answers.ToDictionary(a => a.QuestionId!, a => a.Answer!.Single());
            Assert.Equal("am", drafts["q1"]);
            Assert.Equal("false", drafts["q3"]);
            Assert.Equal(2, drafts.Count);
        }

        [Fact]
        public async Task ShuffleQuestions_OrderIsFixedAtStart_AndKeptOnResume()
        {
            var quiz = await AddQuizAsync(q => { q.ShuffleQuestions = true; q.ShuffleAnswers = true; });
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var first = await StartAsync(client, quiz);
            var resumed = await StartAsync(client, quiz, HttpStatusCode.OK);

            Assert.Equal(first.Questions.Select(q => q.QuestionId), resumed.Questions.Select(q => q.QuestionId));
            Assert.Equal(first.Questions.Select(q => string.Join("|", q.Options)), resumed.Questions.Select(q => string.Join("|", q.Options)));
            Assert.Equal(["q1", "q2", "q3", "q4"], first.Questions.Select(q => q.QuestionId).Order());
            Assert.Equal(["am", "are", "is"], first.Questions.Single(q => q.QuestionId == "q1").Options.Order());
        }

        [Fact]
        public async Task Start_PrivateQuizOfOtherUser_Returns404_AndEmptyQuiz409()
        {
            var other = await _factory.CreateUserAsync();
            var privateQuiz = await AddQuizAsync(q => q.Visibility = Quiz.VisibilityPrivate, creatorId: other);
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync($"/api/quizzes/{privateQuiz.Slug}/attempts", null)).StatusCode);

            var empty = new Quiz { Id = Guid.NewGuid(), Slug = $"empty-{Guid.NewGuid():N}"[..16], Title = "Empty", QuizScope = Quiz.ScopeStandalone };
            using (var scope = _factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
                db.Quizzes.Add(empty);
                await db.SaveChangesAsync();
            }

            var response = await client.PostAsync($"/api/quizzes/{empty.Slug}/attempts", null);
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Equal("quiz_empty", await ErrorCodeAsync(response));
        }

        // ── Nộp bài & chấm điểm ─────────────────────────────────────

        [Fact]
        public async Task Submit_GradesOnServer_WeightedByPoints_AndAwardsXpOnce()
        {
            var quiz = await AddQuizAsync();
            var userId = await _factory.CreateUserAsync();
            var client = _factory.CreateClientFor(userId);
            var session = await StartAsync(client, quiz);
            _factory.Clock.Now = _factory.Clock.Now.AddSeconds(95);

            // Đúng q1, q2 (đảo thứ tự), q3; q4 sai → 3/5 điểm = 60% (đạt đúng ngưỡng)
            var result = await SubmitAsync(client, session.AttemptId, new
            {
                answers = new object[]
                {
                    new { questionId = "q1", answer = new[] { "AM " } },
                    new { questionId = "q2", answer = new[] { "blue", "red" } },
                    new { questionId = "q3", answer = new[] { "true" } },
                    new { questionId = "q4", answer = new[] { "goed", "came" } },
                },
            });

            Assert.Equal(UserQuizAttempt.StatusSubmitted, result.Status);
            Assert.Equal(60, result.Score);
            Assert.True(result.Passed);
            Assert.Equal(3, result.CorrectCount);
            Assert.Equal(1, result.WrongCount);
            Assert.Equal(0, result.SkippedCount);
            Assert.Equal(4, result.TotalCount);
            Assert.Equal(95, result.DurationSeconds);
            Assert.Equal(30, result.XpAwarded);
            Assert.Single(_factory.XpAwards, a => a.UserId == userId);

            // Bấm nộp lần 2: trả kết quả cũ, không cộng XP nữa
            var again = await SubmitAsync(client, session.AttemptId, AllCorrect);
            Assert.Equal(60, again.Score);
            Assert.Single(_factory.XpAwards, a => a.UserId == userId);

            // Làm lại và đạt cao hơn: không cộng XP lần 2 cho cùng đề
            var retake = await StartAsync(client, quiz);
            var better = await SubmitAsync(client, retake.AttemptId, AllCorrect);
            Assert.Equal(100, better.Score);
            Assert.Equal(0, better.XpAwarded);
            Assert.Single(_factory.XpAwards, a => a.UserId == userId);
        }

        [Fact]
        public async Task Submit_UnansweredQuestions_CountAsSkipped_AndFailNoXp()
        {
            var quiz = await AddQuizAsync();
            var userId = await _factory.CreateUserAsync();
            var client = _factory.CreateClientFor(userId);
            var session = await StartAsync(client, quiz);

            var result = await SubmitAsync(client, session.AttemptId, new { answers = new[] { new { questionId = "q1", answer = new[] { "am" } } } });

            Assert.Equal(20, result.Score);
            Assert.False(result.Passed);
            Assert.Equal(1, result.CorrectCount);
            Assert.Equal(3, result.SkippedCount);
            Assert.Equal(0, result.WrongCount);
            Assert.Equal(0, result.XpAwarded);
            Assert.DoesNotContain(_factory.XpAwards, a => a.UserId == userId);
        }

        [Fact]
        public async Task Retake_NotAllowed_Returns409()
        {
            var quiz = await AddQuizAsync(q => q.AllowRetake = false);
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var session = await StartAsync(client, quiz);
            await SubmitAsync(client, session.AttemptId, AllCorrect);

            var response = await client.PostAsync($"/api/quizzes/{quiz.Slug}/attempts", null);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Equal("retake_not_allowed", await ErrorCodeAsync(response));
        }

        [Fact]
        public async Task InvalidAnswers_Return400()
        {
            var quiz = await AddQuizAsync();
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var session = await StartAsync(client, quiz);

            var unknown = await client.PutAsJsonAsync($"/api/quiz-attempts/{session.AttemptId}/answers",
                new { answers = new[] { new { questionId = "q99", answer = new[] { "x" } } } });
            var duplicate = await client.PostAsJsonAsync($"/api/quiz-attempts/{session.AttemptId}/submit",
                new { answers = new[] { new { questionId = "q1", answer = new[] { "am" } }, new { questionId = "q1", answer = new[] { "is" } } } });

            Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, duplicate.StatusCode);
        }

        // ── Hết giờ theo đồng hồ server ─────────────────────────────

        [Fact]
        public async Task Expired_DraftRejected_SubmitAfterGraceUsesSavedDraft()
        {
            var quiz = await AddQuizAsync(q => q.TimeLimitSeconds = 60);
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var session = await StartAsync(client, quiz);
            await client.PutAsJsonAsync($"/api/quiz-attempts/{session.AttemptId}/answers",
                new { answers = new[] { new { questionId = "q1", answer = new[] { "am" } } } });

            _factory.Clock.Now = session.StartedAt.AddSeconds(61);
            var late = await client.PutAsJsonAsync($"/api/quiz-attempts/{session.AttemptId}/answers",
                new { answers = new[] { new { questionId = "q2", answer = new[] { "red", "blue" } } } });
            Assert.Equal(HttpStatusCode.Conflict, late.StatusCode);
            Assert.Equal("attempt_expired", await ErrorCodeAsync(late));

            // Quá hạn + grace: bỏ đáp án gửi kèm, chỉ chấm nháp (q1 đúng → 1/5 = 20%)
            _factory.Clock.Now = session.StartedAt.AddSeconds(60 + IQuizAttemptService.SubmitGraceSeconds + 1);
            var result = await SubmitAsync(client, session.AttemptId, AllCorrect);
            Assert.Equal(20, result.Score);
            Assert.Equal(1, result.CorrectCount);
            Assert.Equal(60, result.DurationSeconds);
        }

        [Fact]
        public async Task Expired_SubmitWithinGrace_AcceptsAnswers()
        {
            var quiz = await AddQuizAsync(q => q.TimeLimitSeconds = 60);
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var session = await StartAsync(client, quiz);

            _factory.Clock.Now = session.StartedAt.AddSeconds(60 + IQuizAttemptService.SubmitGraceSeconds - 1);
            var result = await SubmitAsync(client, session.AttemptId, AllCorrect);

            Assert.Equal(100, result.Score);
            Assert.Equal(60, result.DurationSeconds);
        }

        [Fact]
        public async Task Get_ExpiredInProgressAttempt_IsFinalizedFromDraft()
        {
            var quiz = await AddQuizAsync(q => q.TimeLimitSeconds = 30);
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var session = await StartAsync(client, quiz);
            await client.PutAsJsonAsync($"/api/quiz-attempts/{session.AttemptId}/answers",
                new { answers = new[] { new { questionId = "q3", answer = new[] { "true" } } } });

            var during = await client.GetFromJsonAsync<StandaloneAttemptResultDto>($"/api/quiz-attempts/{session.AttemptId}", Json);
            Assert.Equal(UserQuizAttempt.StatusInProgress, during!.Status);
            Assert.Empty(during.Questions);

            _factory.Clock.Now = session.StartedAt.AddSeconds(120);
            var after = await client.GetFromJsonAsync<StandaloneAttemptResultDto>($"/api/quiz-attempts/{session.AttemptId}", Json);

            Assert.Equal(UserQuizAttempt.StatusSubmitted, after!.Status);
            Assert.Equal(1, after.CorrectCount);
            Assert.Equal(3, after.SkippedCount);
        }

        // ── Kết quả & xem lại ───────────────────────────────────────

        [Fact]
        public async Task Get_ReturnsReviewInAttemptOrder_WithAnswersAndExplanations()
        {
            var quiz = await AddQuizAsync();
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var session = await StartAsync(client, quiz);
            await SubmitAsync(client, session.AttemptId, AllCorrect);

            var result = await client.GetFromJsonAsync<StandaloneAttemptResultDto>($"/api/quiz-attempts/{session.AttemptId}", Json);

            Assert.Equal([1, 2, 3, 4], result!.Questions.Select(q => q.Order));
            var q4 = result.Questions[3];
            Assert.Equal(LessonQuizQuestionType.FillInTheBlank, q4.Type);
            Assert.Equal(["went", "came"], q4.UserAnswer);
            Assert.Equal(["went", "came"], q4.CorrectAnswer);
            Assert.True(q4.IsCorrect);
            Assert.Equal("Giải thích q4", q4.Explanation);
            Assert.Equal(2, q4.Points);
            Assert.Equal(quiz.Id, result.Quiz.Id);
            Assert.NotNull(result.Ranking);
        }

        [Fact]
        public async Task Get_HidesAnswersAndExplanations_PerQuizSettings()
        {
            var hidden = await AddQuizAsync(q => q.ShowResultsImmediately = false);
            var noExplain = await AddQuizAsync(q => q.ShowExplanations = false);
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());

            var a = await StartAsync(client, hidden);
            var hiddenResult = await SubmitAsync(client, a.AttemptId, AllCorrect);
            Assert.All(hiddenResult.Questions, q =>
            {
                Assert.Null(q.IsCorrect);
                Assert.Null(q.CorrectAnswer);
                Assert.Null(q.Explanation);
                Assert.Null(q.Translation);
            });

            var b = await StartAsync(client, noExplain);
            var noExplainResult = await SubmitAsync(client, b.AttemptId, AllCorrect);
            Assert.All(noExplainResult.Questions, q =>
            {
                Assert.True(q.IsCorrect);
                Assert.NotNull(q.CorrectAnswer);
                Assert.Null(q.Explanation);
            });
        }

        [Fact]
        public async Task Attempt_OfOtherUser_Returns403_AndUnknown404()
        {
            var quiz = await AddQuizAsync();
            var owner = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var stranger = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var session = await StartAsync(owner, quiz);

            var get = await stranger.GetAsync($"/api/quiz-attempts/{session.AttemptId}");
            var draft = await stranger.PutAsJsonAsync($"/api/quiz-attempts/{session.AttemptId}/answers", new { answers = Array.Empty<object>() });
            var submit = await stranger.PostAsJsonAsync($"/api/quiz-attempts/{session.AttemptId}/submit", new { });

            Assert.Equal(HttpStatusCode.Forbidden, get.StatusCode);
            Assert.Equal("attempt_forbidden", await ErrorCodeAsync(get));
            Assert.Equal(HttpStatusCode.Forbidden, draft.StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, submit.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await owner.GetAsync("/api/quiz-attempts/999999999")).StatusCode);
        }

        [Fact]
        public async Task AttemptEndpoints_RequireLogin_AndActiveProfile()
        {
            var quiz = await AddQuizAsync();
            var anonymous = _factory.CreateClientFor(null);
            var blocked = _factory.CreateClientFor(await _factory.CreateUserAsync("blocked"));

            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsync($"/api/quizzes/{quiz.Slug}/attempts", null)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/api/quiz-attempts/1")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await blocked.PostAsync($"/api/quizzes/{quiz.Slug}/attempts", null)).StatusCode);
        }

        [Fact]
        public async Task QuizDetail_ShowsInProgress_ThenSubmittedHistory()
        {
            var quiz = await AddQuizAsync(q => q.TimeLimitSeconds = 300);
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var session = await StartAsync(client, quiz);

            var during = await client.GetFromJsonAsync<QuizDetailDto>($"/api/quizzes/{quiz.Slug}", Json);
            Assert.Equal(session.AttemptId, during!.InProgress!.AttemptId);

            await SubmitAsync(client, session.AttemptId, AllCorrect);
            var after = await client.GetFromJsonAsync<QuizDetailDto>($"/api/quizzes/{quiz.Slug}", Json);
            Assert.Null(after!.InProgress);
            Assert.Equal(100, Assert.Single(after.AttemptsMe).Score);
        }

        [Fact]
        public async Task Abandon_MarksAttemptAbandoned_AndClearsInProgress()
        {
            var quiz = await AddQuizAsync(q => { q.TimeLimitSeconds = 300; q.AllowRetake = false; });
            var owner = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var stranger = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var first = await StartAsync(owner, quiz);

            Assert.Equal(HttpStatusCode.Forbidden, (await stranger.PostAsync($"/api/quiz-attempts/{first.AttemptId}/abandon", null)).StatusCode);

            var abandonResponse = await owner.PostAsync($"/api/quiz-attempts/{first.AttemptId}/abandon", null);
            Assert.Equal(HttpStatusCode.OK, abandonResponse.StatusCode);
            var abandoned = (await abandonResponse.Content.ReadFromJsonAsync<QuizAttemptAbandonedDto>(Json))!;
            Assert.Equal(first.AttemptId, abandoned.AttemptId);
            Assert.Equal(UserQuizAttempt.StatusAbandoned, abandoned.Status);

            // Idempotent abandon
            Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync($"/api/quiz-attempts/{first.AttemptId}/abandon", null)).StatusCode);

            var detail = await owner.GetFromJsonAsync<QuizDetailDto>($"/api/quizzes/{quiz.Slug}", Json);
            Assert.Null(detail!.InProgress);

            // Abandoned attempt does not count as submitted, so allowRetake = false still permits starting fresh
            var fresh = await StartAsync(owner, quiz, HttpStatusCode.Created);
            Assert.NotEqual(first.AttemptId, fresh.AttemptId);
            Assert.False(fresh.Resumed);
        }

        [Fact]
        public async Task StartWithRestart_AbandonsPreviousAttempt_AndStartsFresh()
        {
            var quiz = await AddQuizAsync(q => q.TimeLimitSeconds = 600);
            var client = _factory.CreateClientFor(await _factory.CreateUserAsync());
            var first = await StartAsync(client, quiz);

            await client.PutAsJsonAsync($"/api/quiz-attempts/{first.AttemptId}/answers",
                new { answers = new[] { new { questionId = "q1", answer = new[] { "am" } } } });

            var restartResponse = await client.PostAsync($"/api/quizzes/{quiz.Slug}/attempts?restart=true", null);
            Assert.Equal(HttpStatusCode.Created, restartResponse.StatusCode);
            var restarted = (await restartResponse.Content.ReadFromJsonAsync<QuizAttemptSessionDto>(Json))!;
            Assert.NotEqual(first.AttemptId, restarted.AttemptId);
            Assert.False(restarted.Resumed);
            Assert.Empty(restarted.Answers);

            var oldAttempt = await client.GetFromJsonAsync<StandaloneAttemptResultDto>($"/api/quiz-attempts/{first.AttemptId}", Json);
            Assert.Equal(UserQuizAttempt.StatusAbandoned, oldAttempt!.Status);
        }
    }
}
