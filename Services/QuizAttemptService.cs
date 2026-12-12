using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SE347.Data;
using SE347.DTOs.Lesson;
using SE347.DTOs.Progress;
using SE347.DTOs.Quiz;
using SE347.Models;

namespace SE347.Services
{
    public class QuizAttemptService : IQuizAttemptService
    {
        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

        private readonly ApplicationDbContext _db;
        private readonly TimeProvider _time;
        private readonly IStandaloneQuizService _quizzes;
        private readonly IProgressService _progress;

        public QuizAttemptService(ApplicationDbContext db, TimeProvider time, IStandaloneQuizService quizzes, IProgressService progress)
        {
            _db = db;
            _time = time;
            _quizzes = quizzes;
            _progress = progress;
        }

        // ── POST /api/quizzes/{idOrSlug}/attempts ───────────────────

        public Task<QuizAttemptResult<QuizAttemptSessionDto>> StartAsync(Guid userId, string idOrSlug, CancellationToken cancellationToken = default) =>
            StartAsync(userId, idOrSlug, restart: false, cancellationToken);

        public async Task<QuizAttemptResult<QuizAttemptSessionDto>> StartAsync(Guid userId, string idOrSlug, bool restart, CancellationToken cancellationToken = default)
        {
            var quiz = await _quizzes.FindViewableAsync(userId, idOrSlug, cancellationToken);
            if (quiz is null)
            {
                return QuizAttemptResult<QuizAttemptSessionDto>.Fail(QuizAttemptError.QuizNotFound);
            }

            var questions = await LoadQuestionsAsync(quiz.Id, cancellationToken);
            if (questions.Count == 0)
            {
                return QuizAttemptResult<QuizAttemptSessionDto>.Fail(QuizAttemptError.QuizEmpty);
            }

            var open = await FindInProgressAsync(userId, quiz.Id, cancellationToken);
            if (open is not null)
            {
                if (!IsPastGrace(open))
                {
                    if (!restart)
                    {
                        return QuizAttemptResult<QuizAttemptSessionDto>.Ok(await BuildSessionAsync(open, quiz, questions, resumed: true, cancellationToken));
                    }

                    // Người dùng yêu cầu bắt đầu lại (hoặc lượt cũ từ phiên trình duyệt khác): hủy lượt cũ rồi tạo mới
                    var abandoned = await AbandonAsync(userId, open.Id, cancellationToken);
                    if (abandoned.Error != QuizAttemptError.None && abandoned.Error != QuizAttemptError.NotInProgress)
                    {
                        return QuizAttemptResult<QuizAttemptSessionDto>.Fail(abandoned.Error, abandoned.Detail);
                    }
                }
                else
                {
                    // Lượt cũ đã hết giờ: chốt từ bản nháp rồi xét như đã nộp
                    await SubmitAsync(userId, open.Id, answers: null, cancellationToken);
                }
            }

            var hasSubmitted = await _db.UserQuizAttempts.AnyAsync(
                a => a.UserId == userId && a.QuizId == quiz.Id && a.Status == UserQuizAttempt.StatusSubmitted, cancellationToken);
            if (hasSubmitted && !quiz.AllowRetake)
            {
                return QuizAttemptResult<QuizAttemptSessionDto>.Fail(QuizAttemptError.RetakeNotAllowed);
            }

            var now = _time.GetUtcNow();
            var attempt = new UserQuizAttempt
            {
                UserId = userId,
                QuizId = quiz.Id,
                LessonId = null,
                AttemptType = UserQuizAttempt.TypeStandaloneQuiz,
                Status = UserQuizAttempt.StatusInProgress,
                CorrectCount = 0,
                TotalCount = (short)questions.Count,
                Score = 0,
                XpAwarded = 0,
                StartedAt = now,
                ExpiresAt = quiz.TimeLimitSeconds is int limit ? now.AddSeconds(limit) : null,
                // Gán null rõ ràng: lượt đang làm chưa có thời điểm nộp (DB có default now() cho luồng cũ)
                SubmittedAt = null,
                QuizVersion = quiz.Version,
                QuestionOrder = JsonSerializer.Serialize(BuildOrder(quiz, questions), Json),
            };
            _db.UserQuizAttempts.Add(attempt);

            try
            {
                await _db.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException)
            {
                // Hai request bắt đầu song song: uq_quiz_attempts_in_progress chặn lượt thứ hai, trả lượt đã tạo
                _db.ChangeTracker.Clear();
                var existing = await FindInProgressAsync(userId, quiz.Id, cancellationToken);
                if (existing is null)
                {
                    throw;
                }

                return QuizAttemptResult<QuizAttemptSessionDto>.Ok(await BuildSessionAsync(existing, quiz, questions, resumed: true, cancellationToken));
            }

            return QuizAttemptResult<QuizAttemptSessionDto>.Ok(await BuildSessionAsync(attempt, quiz, questions, resumed: false, cancellationToken));
        }

        // ── PUT /api/quiz-attempts/{attemptId}/answers ─────────────

        public async Task<QuizAttemptResult<QuizAttemptDraftSavedDto>> SaveDraftAsync(Guid userId, long attemptId,
            IReadOnlyList<QuizAnswerDto>? answers, CancellationToken cancellationToken = default)
        {
            // Cùng khóa với SubmitAsync: 2 lần autosave chồng nhau không cùng thêm 1 dòng (unique attempt_id + question_key),
            // và lưu nháp không ghi đè câu trả lời đã chấm khi lượt vừa được nộp
            await using var transaction = await LockAttemptAsync(attemptId, cancellationToken);
            var (attempt, error) = await FindOwnAttemptLockedAsync(userId, attemptId, cancellationToken);
            if (error != QuizAttemptError.None)
            {
                return QuizAttemptResult<QuizAttemptDraftSavedDto>.Fail(error);
            }

            if (attempt!.Status != UserQuizAttempt.StatusInProgress)
            {
                return QuizAttemptResult<QuizAttemptDraftSavedDto>.Fail(QuizAttemptError.NotInProgress);
            }

            if (attempt.ExpiresAt is DateTimeOffset expires && _time.GetUtcNow() > expires)
            {
                return QuizAttemptResult<QuizAttemptDraftSavedDto>.Fail(QuizAttemptError.Expired);
            }

            var order = ReadOrder(attempt);
            var (parsed, detail) = ParseAnswers(answers, order.Select(o => o.Key).ToHashSet(StringComparer.Ordinal));
            if (detail is not null)
            {
                return QuizAttemptResult<QuizAttemptDraftSavedDto>.Fail(QuizAttemptError.InvalidInput, detail);
            }

            var rows = await _db.UserQuizAttemptAnswers
                .Where(a => a.AttemptId == attempt.Id)
                .ToDictionaryAsync(a => a.QuestionKey, StringComparer.Ordinal, cancellationToken);
            var now = _time.GetUtcNow();
            foreach (var (key, value) in parsed!)
            {
                var json = JsonSerializer.Serialize(value);
                if (rows.TryGetValue(key, out var row))
                {
                    row.UserAnswer = json;
                    row.AnsweredAt = now;
                }
                else
                {
                    // is_correct NOT NULL: nháp ghi false, chấm lại khi nộp
                    _db.UserQuizAttemptAnswers.Add(new UserQuizAttemptAnswer
                    {
                        AttemptId = attempt.Id,
                        QuestionKey = key,
                        UserAnswer = json,
                        IsCorrect = false,
                        AnsweredAt = now,
                    });
                }
            }

            await _db.SaveChangesAsync(cancellationToken);
            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            return QuizAttemptResult<QuizAttemptDraftSavedDto>.Ok(new QuizAttemptDraftSavedDto(
                attempt.Id, parsed.Count, attempt.ExpiresAt, RemainingSeconds(attempt.ExpiresAt)));
        }

        // ── POST /api/quiz-attempts/{attemptId}/abandon ────────────

        public async Task<QuizAttemptResult<QuizAttemptAbandonedDto>> AbandonAsync(Guid userId, long attemptId,
            CancellationToken cancellationToken = default)
        {
            await using var transaction = await LockAttemptAsync(attemptId, cancellationToken);
            var (attempt, error) = await FindOwnAttemptLockedAsync(userId, attemptId, cancellationToken);
            if (error != QuizAttemptError.None)
            {
                return QuizAttemptResult<QuizAttemptAbandonedDto>.Fail(error);
            }

            if (attempt!.Status == UserQuizAttempt.StatusAbandoned)
            {
                if (transaction is not null) await transaction.CommitAsync(cancellationToken);
                return QuizAttemptResult<QuizAttemptAbandonedDto>.Ok(new QuizAttemptAbandonedDto(attempt.Id, attempt.Status));
            }

            if (attempt.Status != UserQuizAttempt.StatusInProgress)
            {
                return QuizAttemptResult<QuizAttemptAbandonedDto>.Fail(QuizAttemptError.NotInProgress);
            }

            attempt.Status = UserQuizAttempt.StatusAbandoned;
            await _db.SaveChangesAsync(cancellationToken);
            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            return QuizAttemptResult<QuizAttemptAbandonedDto>.Ok(new QuizAttemptAbandonedDto(attempt.Id, attempt.Status));
        }

        // ── POST /api/quiz-attempts/{attemptId}/submit ─────────────

        public async Task<QuizAttemptResult<StandaloneAttemptResultDto>> SubmitAsync(Guid userId, long attemptId,
            IReadOnlyList<QuizAnswerDto>? answers, CancellationToken cancellationToken = default)
        {
            // Khóa dòng lượt làm bài để 2 request nộp song song (hoặc nộp + lưu nháp) không cùng chấm / cộng XP
            await using var transaction = await LockAttemptAsync(attemptId, cancellationToken);
            var (attempt, error) = await FindOwnAttemptLockedAsync(userId, attemptId, cancellationToken);
            if (error != QuizAttemptError.None)
            {
                return QuizAttemptResult<StandaloneAttemptResultDto>.Fail(error);
            }

            if (attempt!.Status == UserQuizAttempt.StatusSubmitted)
            {
                // Nộp lại (bấm 2 lần / request song song thứ hai): trả kết quả đã chấm, không cộng XP lần nữa
                if (transaction is not null) await transaction.CommitAsync(cancellationToken);
                return await GetAsync(userId, attemptId, cancellationToken);
            }

            if (attempt.Status != UserQuizAttempt.StatusInProgress)
            {
                return QuizAttemptResult<StandaloneAttemptResultDto>.Fail(QuizAttemptError.NotInProgress);
            }

            var order = ReadOrder(attempt);
            var orderKeys = order.Select(o => o.Key).ToHashSet(StringComparer.Ordinal);
            var now = _time.GetUtcNow();

            // Đáp án gửi kèm chỉ được nhận khi chưa quá hạn + grace; quá hạn thì chốt từ nháp đã lưu
            Dictionary<string, List<string>>? submitted = null;
            if (answers is not null && !IsPastGrace(attempt))
            {
                var (parsed, detail) = ParseAnswers(answers, orderKeys);
                if (detail is not null)
                {
                    return QuizAttemptResult<StandaloneAttemptResultDto>.Fail(QuizAttemptError.InvalidInput, detail);
                }

                submitted = parsed;
            }

            var rows = await _db.UserQuizAttemptAnswers
                .Where(a => a.AttemptId == attempt.Id)
                .ToDictionaryAsync(a => a.QuestionKey, StringComparer.Ordinal, cancellationToken);

            var finalAnswers = new List<QuizAnswerDto>();
            foreach (var key in order.Select(o => o.Key))
            {
                if (submitted is not null && submitted.TryGetValue(key, out var given))
                {
                    finalAnswers.Add(new QuizAnswerDto(key, given));
                }
                else if (rows.TryGetValue(key, out var draft))
                {
                    finalAnswers.Add(new QuizAnswerDto(key, JsonSerializer.Deserialize<List<string?>>(draft.UserAnswer) ?? []));
                }
            }

            var questions = attempt.QuizId is Guid quizId ? await LoadQuestionsAsync(quizId, cancellationToken) : [];
            var byKey = questions.ToDictionary(q => q.Link.QuestionKey, StringComparer.Ordinal);
            // Chấm theo thứ tự lúc làm; câu đã bị xóa khỏi đề sau khi bắt đầu thì bỏ qua (không tính vào tổng)
            var gradable = order.Where(o => byKey.ContainsKey(o.Key)).Select(o => byKey[o.Key]).ToList();
            var gradableKeys = gradable.Select(q => q.Link.QuestionKey).ToHashSet(StringComparer.Ordinal);

            var gradeError = LearningResultService.Grade(
                gradable.Select(ToGradable).ToList(),
                finalAnswers.Where(a => gradableKeys.Contains(a.QuestionId!)).ToList(),
                out var results);
            if (gradeError is not null)
            {
                return QuizAttemptResult<StandaloneAttemptResultDto>.Fail(QuizAttemptError.InvalidInput, gradeError);
            }

            var quiz = attempt.QuizId is Guid id ? await _db.Quizzes.AsNoTracking().FirstOrDefaultAsync(q => q.Id == id, cancellationToken) : null;
            var totalPoints = gradable.Sum(q => (int)q.Link.Points);
            var earnedPoints = gradable.Zip(results).Where(p => p.Second.IsCorrect).Sum(p => (int)p.First.Link.Points);
            var score = totalPoints == 0 ? (short)0 : (short)Math.Round(earnedPoints * 100.0 / totalPoints, MidpointRounding.AwayFromZero);
            var passScore = quiz?.PassScore ?? IProgressService.QuizPassScore;

            // XP chỉ cộng ở lần nộp đạt đầu tiên của user với đề này
            var xp = 0;
            if (quiz is not null && quiz.XpReward > 0 && score >= passScore)
            {
                var alreadyAwarded = await _db.UserQuizAttempts.AnyAsync(
                    a => a.UserId == userId && a.QuizId == quiz.Id && a.Id != attempt.Id
                        && a.Status == UserQuizAttempt.StatusSubmitted && a.XpAwarded > 0, cancellationToken);
                xp = alreadyAwarded ? 0 : quiz.XpReward;
            }

            // Thời gian làm tính tới lúc nộp, không quá thời hạn của đề
            var end = attempt.ExpiresAt is DateTimeOffset expires && now > expires ? expires : now;
            var duration = Math.Max(0, (int)Math.Ceiling((end - attempt.StartedAt).TotalSeconds));

            var orderNo = order.Select((o, i) => (o.Key, No: i + 1)).ToDictionary(x => x.Key, x => x.No, StringComparer.Ordinal);
            var optionsByKey = order.ToDictionary(o => o.Key, o => o.Options, StringComparer.Ordinal);
            for (var i = 0; i < gradable.Count; i++)
            {
                var question = gradable[i];
                var result = results[i];
                var snapshot = JsonSerializer.Serialize(new AnswerSnapshot(
                    orderNo[question.Link.QuestionKey],
                    question.Question.QuestionType,
                    question.Question.Prompt,
                    optionsByKey[question.Link.QuestionKey],
                    result.CorrectAnswer,
                    question.Question.Explanation,
                    question.Question.Translation,
                    question.Link.Points), Json);
                var userAnswer = JsonSerializer.Serialize(result.UserAnswer);

                if (rows.TryGetValue(question.Link.QuestionKey, out var row))
                {
                    row.UserAnswer = userAnswer;
                    row.IsCorrect = result.IsCorrect;
                    row.QuestionId = question.Question.Id;
                    row.QuestionSnapshot = snapshot;
                }
                else
                {
                    _db.UserQuizAttemptAnswers.Add(new UserQuizAttemptAnswer
                    {
                        AttemptId = attempt.Id,
                        QuestionId = question.Question.Id,
                        QuestionKey = question.Link.QuestionKey,
                        UserAnswer = userAnswer,
                        IsCorrect = result.IsCorrect,
                        QuestionSnapshot = snapshot,
                        AnsweredAt = now,
                    });
                }
            }

            attempt.Status = UserQuizAttempt.StatusSubmitted;
            attempt.SubmittedAt = now;
            attempt.CorrectCount = (short)results.Count(r => r.IsCorrect);
            attempt.TotalCount = (short)Math.Max(1, gradable.Count);
            attempt.Score = score;
            attempt.XpAwarded = xp;
            attempt.DurationSeconds = duration;
            await _db.SaveChangesAsync(cancellationToken);

            await _progress.RecordXpAsync(userId, xp, cancellationToken);

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            return await GetAsync(userId, attemptId, cancellationToken);
        }

        // ── GET /api/quiz-attempts/{attemptId} ─────────────────────

        public async Task<QuizAttemptResult<StandaloneAttemptResultDto>> GetAsync(Guid userId, long attemptId, CancellationToken cancellationToken = default)
        {
            var (attempt, error) = await FindOwnAttemptAsync(userId, attemptId, tracking: false, cancellationToken);
            if (error != QuizAttemptError.None)
            {
                return QuizAttemptResult<StandaloneAttemptResultDto>.Fail(error);
            }

            if (attempt!.Status == UserQuizAttempt.StatusInProgress && IsPastGrace(attempt))
            {
                // Hết giờ mà chưa nộp (đóng tab / mất mạng): chốt từ bản nháp
                return await SubmitAsync(userId, attemptId, answers: null, cancellationToken);
            }

            var quiz = attempt.QuizId is Guid quizId
                ? await _db.Quizzes.AsNoTracking().FirstOrDefaultAsync(q => q.Id == quizId, cancellationToken)
                : null;
            var quizDto = ToQuizDto(quiz);
            var showResults = quizDto.ShowResultsImmediately;
            var showExplanations = showResults && quizDto.ShowExplanations;

            var questions = new List<QuizAttemptReviewQuestionDto>();
            if (attempt.Status == UserQuizAttempt.StatusSubmitted)
            {
                var rows = await _db.UserQuizAttemptAnswers
                    .AsNoTracking()
                    .Where(a => a.AttemptId == attempt.Id && a.QuestionSnapshot != null)
                    .ToListAsync(cancellationToken);

                foreach (var row in rows)
                {
                    var snapshot = JsonSerializer.Deserialize<AnswerSnapshot>(row.QuestionSnapshot!, Json)!;
                    questions.Add(new QuizAttemptReviewQuestionDto(
                        row.QuestionKey,
                        snapshot.Order,
                        ParseType(snapshot.Type),
                        snapshot.Question,
                        snapshot.Options,
                        JsonSerializer.Deserialize<List<string>>(row.UserAnswer) ?? [],
                        showResults ? row.IsCorrect : null,
                        showResults ? snapshot.CorrectAnswer : null,
                        showExplanations ? snapshot.Explanation : null,
                        showExplanations ? snapshot.Translation : null,
                        snapshot.Points));
                }

                questions.Sort((a, b) => a.Order.CompareTo(b.Order));
            }

            var skipped = questions.Count(q => !q.UserAnswer.Any(a => !string.IsNullOrWhiteSpace(a)));
            var correct = attempt.Status == UserQuizAttempt.StatusSubmitted ? attempt.CorrectCount : 0;

            QuizAttemptRankingDto? ranking = null;
            if (quiz is not null && attempt.Status == UserQuizAttempt.StatusSubmitted)
            {
                var board = await _quizzes.GetRankingAsync(userId, quiz.Id.ToString(), 1, cancellationToken);
                if (board is not null)
                {
                    ranking = new QuizAttemptRankingDto(board.CurrentUser.Rank, board.TotalParticipants, board.CurrentUser.IsPublic);
                }
            }

            return QuizAttemptResult<StandaloneAttemptResultDto>.Ok(new StandaloneAttemptResultDto(
                attempt.Id,
                attempt.Status,
                attempt.Score,
                attempt.Status == UserQuizAttempt.StatusSubmitted && attempt.Score >= quizDto.PassScore,
                correct,
                WrongCount: attempt.Status == UserQuizAttempt.StatusSubmitted && questions.Count > 0 ? Math.Max(0, questions.Count - correct - skipped) : 0,
                SkippedCount: skipped,
                attempt.TotalCount,
                attempt.DurationSeconds,
                attempt.XpAwarded,
                attempt.StartedAt,
                attempt.ExpiresAt,
                attempt.SubmittedAt,
                quizDto,
                ranking,
                questions));
        }

        // ── Helpers ─────────────────────────────────────────────────

        private sealed record LoadedQuestion(QuizQuestion Link, Question Question);

        /// <summary>Thứ tự câu + thứ tự lựa chọn đã chốt lúc bắt đầu (user_quiz_attempts.question_order).</summary>
        private sealed record OrderItem(string Key, List<string> Options);

        /// <summary>user_quiz_attempt_answers.question_snapshot: câu hỏi lúc chấm, để xem lại không đổi khi đề bị sửa / xóa.</summary>
        private sealed record AnswerSnapshot(
            int Order,
            string Type,
            string Question,
            List<string> Options,
            IReadOnlyList<string> CorrectAnswer,
            string Explanation,
            string Translation,
            short Points);

        private async Task<List<LoadedQuestion>> LoadQuestionsAsync(Guid quizId, CancellationToken cancellationToken) =>
            (await _db.QuizQuestions
                .AsNoTracking()
                .Include(q => q.Question)
                .Where(q => q.QuizId == quizId)
                .OrderBy(q => q.QuestionNo)
                .ToListAsync(cancellationToken))
            .Select(q => new LoadedQuestion(q, q.Question))
            .ToList();

        /// <summary>Không track: SubmitAsync phải đọc lại trạng thái từ DB sau khi khóa dòng (xem LockAttemptAsync).</summary>
        private Task<UserQuizAttempt?> FindInProgressAsync(Guid userId, Guid quizId, CancellationToken cancellationToken) =>
            _db.UserQuizAttempts.AsNoTracking().FirstOrDefaultAsync(
                a => a.UserId == userId && a.QuizId == quizId && a.Status == UserQuizAttempt.StatusInProgress, cancellationToken);

        private async Task<(UserQuizAttempt? Attempt, QuizAttemptError Error)> FindOwnAttemptAsync(Guid userId, long attemptId,
            bool tracking, CancellationToken cancellationToken)
        {
            var query = tracking ? _db.UserQuizAttempts : _db.UserQuizAttempts.AsNoTracking();
            var attempt = await query.FirstOrDefaultAsync(
                a => a.Id == attemptId && a.AttemptType == UserQuizAttempt.TypeStandaloneQuiz, cancellationToken);

            return attempt is null ? (null, QuizAttemptError.AttemptNotFound)
                : attempt.UserId != userId ? (null, QuizAttemptError.NotOwner)
                : (attempt, QuizAttemptError.None);
        }

        /// <summary>
        /// Postgres: mở transaction và khóa dòng lượt làm bài (select ... for update) để nộp bài / lưu nháp của cùng một lượt
        /// chạy tuần tự. EF InMemory (test) không hỗ trợ transaction / SQL thô nên trả null.
        /// </summary>
        private async Task<Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction?> LockAttemptAsync(long attemptId, CancellationToken cancellationToken)
        {
            if (!_db.Database.IsRelational())
            {
                return null;
            }

            var transaction = await _db.Database.BeginTransactionAsync(cancellationToken);
            await _db.Database.ExecuteSqlInterpolatedAsync(
                $"select id from public.user_quiz_attempts where id = {attemptId} for update", cancellationToken);
            return transaction;
        }

        /// <summary>Lượt đã được track từ trước (identity resolution) thì đọc lại giá trị mới nhất sau khi khóa.</summary>
        private async Task<(UserQuizAttempt? Attempt, QuizAttemptError Error)> FindOwnAttemptLockedAsync(Guid userId, long attemptId,
            CancellationToken cancellationToken)
        {
            var found = await FindOwnAttemptAsync(userId, attemptId, tracking: true, cancellationToken);
            if (found.Attempt is not null && _db.Database.IsRelational())
            {
                await _db.Entry(found.Attempt).ReloadAsync(cancellationToken);
            }

            return found;
        }

        private bool IsPastGrace(UserQuizAttempt attempt) =>
            attempt.ExpiresAt is DateTimeOffset expires
            && _time.GetUtcNow() > expires.AddSeconds(IQuizAttemptService.SubmitGraceSeconds);

        private int? RemainingSeconds(DateTimeOffset? expiresAt)
        {
            if (expiresAt is not DateTimeOffset expires)
            {
                return null;
            }

            var remaining = (expires - _time.GetUtcNow()).TotalSeconds;
            return remaining <= 0 ? 0 : (int)Math.Ceiling(remaining);
        }

        /// <summary>Chốt thứ tự câu (đảo nếu shuffle_questions) và lựa chọn (đảo nếu shuffle_answers, chỉ dạng chọn đáp án).</summary>
        private static List<OrderItem> BuildOrder(Quiz quiz, IReadOnlyList<LoadedQuestion> questions)
        {
            var ordered = questions.ToList();
            if (quiz.ShuffleQuestions)
            {
                Shuffle(ordered);
            }

            return ordered.Select(q =>
            {
                var options = ReadList(q.Question.Options);
                if (quiz.ShuffleAnswers && q.Question.QuestionType is Question.TypeSingleChoice or Question.TypeMultipleChoice)
                {
                    Shuffle(options);
                }

                return new OrderItem(q.Link.QuestionKey, options);
            }).ToList();
        }

        private static void Shuffle<T>(IList<T> list)
        {
            for (var i = list.Count - 1; i > 0; i--)
            {
                var j = RandomNumberGenerator.GetInt32(i + 1);
                (list[i], list[j]) = (list[j], list[i]);
            }
        }

        private static List<OrderItem> ReadOrder(UserQuizAttempt attempt) =>
            string.IsNullOrEmpty(attempt.QuestionOrder) ? [] : JsonSerializer.Deserialize<List<OrderItem>>(attempt.QuestionOrder, Json) ?? [];

        private static List<string> ReadList(string? json) =>
            string.IsNullOrEmpty(json) ? [] : JsonSerializer.Deserialize<List<string>>(json) ?? [];

        private async Task<QuizAttemptSessionDto> BuildSessionAsync(UserQuizAttempt attempt, Quiz quiz, IReadOnlyList<LoadedQuestion> questions,
            bool resumed, CancellationToken cancellationToken)
        {
            var byKey = questions.ToDictionary(q => q.Link.QuestionKey, StringComparer.Ordinal);
            var items = ReadOrder(attempt)
                .Where(o => byKey.ContainsKey(o.Key))
                .Select((o, index) =>
                {
                    var question = byKey[o.Key].Question;
                    return new QuizAttemptQuestionDto(
                        o.Key,
                        index + 1,
                        ParseType(question.QuestionType),
                        question.Prompt,
                        o.Options,
                        question.AudioPath,
                        question.ImagePath,
                        question.TextPath,
                        CountBlanks(question));
                })
                .ToList();

            var drafts = (await _db.UserQuizAttemptAnswers
                    .AsNoTracking()
                    .Where(a => a.AttemptId == attempt.Id)
                    .Select(a => new { a.QuestionKey, a.UserAnswer })
                    .ToListAsync(cancellationToken))
                .Select(a => new QuizAnswerDto(a.QuestionKey, JsonSerializer.Deserialize<List<string?>>(a.UserAnswer) ?? []))
                .ToList();

            return new QuizAttemptSessionDto(attempt.Id, attempt.Status, resumed, attempt.StartedAt, attempt.ExpiresAt,
                RemainingSeconds(attempt.ExpiresAt), ToQuizDto(quiz), items, drafts);
        }

        /// <summary>Đáp án hợp lệ: questionId thuộc lượt làm, không trùng, giới hạn kích thước như quiz bài học.</summary>
        private static (Dictionary<string, List<string>>? Answers, string? Error) ParseAnswers(IReadOnlyList<QuizAnswerDto>? answers,
            IReadOnlySet<string> keys)
        {
            if (answers is null)
            {
                return (null, "Thiếu danh sách answers.");
            }

            var result = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            foreach (var answer in answers)
            {
                var key = answer?.QuestionId?.Trim();
                if (string.IsNullOrEmpty(key))
                {
                    return (null, "Mỗi câu trả lời phải có questionId.");
                }

                if (!keys.Contains(key))
                {
                    return (null, $"Câu hỏi '{key}' không có trong lượt làm bài.");
                }

                var parts = answer!.Answer ?? [];
                if (parts.Count > 20 || parts.Any(p => p?.Length > 200))
                {
                    return (null, $"Câu trả lời cho câu '{key}' quá dài.");
                }

                if (!result.TryAdd(key, parts.Select(p => p?.Trim() ?? string.Empty).ToList()))
                {
                    return (null, $"Câu hỏi '{key}' được trả lời nhiều lần.");
                }
            }

            return (result, null);
        }

        private static LessonQuizQuestionDto ToGradable(LoadedQuestion question) => new()
        {
            Id = question.Link.QuestionKey,
            Type = ParseType(question.Question.QuestionType),
            Question = question.Question.Prompt,
            Options = ReadList(question.Question.Options),
            Answers = ReadList(question.Question.CorrectAnswers),
            Explanation = question.Question.Explanation,
            Translation = question.Question.Translation,
        };

        private static LessonQuizQuestionType ParseType(string type) =>
            JsonSerializer.Deserialize<LessonQuizQuestionType>(JsonSerializer.Serialize(type));

        private static int CountBlanks(Question question) =>
            question.QuestionType == Question.TypeFillInTheBlank
                ? (question.Prompt.Length - question.Prompt.Replace(LessonQuizQuestionDto.BlankMarker, string.Empty).Length)
                    / LessonQuizQuestionDto.BlankMarker.Length
                : 0;

        private static QuizAttemptQuizDto ToQuizDto(Quiz? quiz) => quiz is null
            // Đề đã bị xóa (quiz_id on delete set null): vẫn cho xem kết quả đã lưu
            ? new QuizAttemptQuizDto(Guid.Empty, null, "Đề đã bị xóa", null, null, null, IProgressService.QuizPassScore, 0, false, true, true)
            : new QuizAttemptQuizDto(quiz.Id, quiz.Slug, quiz.Title, quiz.Category, quiz.CefrLevel, quiz.TimeLimitSeconds,
                quiz.PassScore, quiz.XpReward, quiz.AllowRetake, quiz.ShowResultsImmediately, quiz.ShowExplanations);
    }
}
