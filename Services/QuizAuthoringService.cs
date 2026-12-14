using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using SE347.Data;
using SE347.DTOs.Quiz;
using SE347.Models;

namespace SE347.Services
{
    public class QuizAuthoringService : IQuizAuthoringService
    {
        private const int SlugAttempts = 5;

        private readonly ApplicationDbContext _db;
        private readonly TimeProvider _time;

        public QuizAuthoringService(ApplicationDbContext db, TimeProvider time)
        {
            _db = db;
            _time = time;
        }

        // ── POST /api/quizzes ───────────────────────────────────────

        public async Task<QuizAuthoringResult<Guid>> CreateAsync(Guid userId, QuizUpsertRequest? request,
            CancellationToken cancellationToken = default)
        {
            var (input, errors) = QuizUpsertValidator.Validate(request);
            if (input is null)
            {
                return QuizAuthoringResult<Guid>.Fail(QuizAuthoringStatus.Invalid, errors);
            }

            var slug = input.Slug ?? await GenerateFreeSlugAsync(input.Title, cancellationToken);
            if (input.Slug is not null && await SlugTakenAsync(slug, exceptQuizId: null, cancellationToken))
            {
                return QuizAuthoringResult<Guid>.Fail(QuizAuthoringStatus.SlugTaken);
            }

            var now = _time.GetUtcNow();
            var quiz = new Quiz
            {
                Id = Guid.NewGuid(),
                QuizScope = Quiz.ScopeStandalone,
                CreatorId = userId,
                Slug = slug,
                XpReward = 0,
                Version = 1,
                CreatedAt = now,
                UpdatedAt = now,
            };
            Apply(quiz, input);

            _db.Quizzes.Add(quiz);
            AddQuestions(quiz.Id, userId, input.Questions, now);

            return await SaveAsync(quiz.Id, cancellationToken);
        }

        // ── POST /api/quizzes/import/commit ─────────────────────────

        public async Task<QuizAuthoringResult<IReadOnlyList<QuizImportCommittedItemDto>>> CreateBatchAsync(
            Guid userId,
            IReadOnlyList<QuizUpsertRequest>? requests,
            CancellationToken cancellationToken = default)
        {
            if (requests is null || requests.Count == 0)
            {
                return QuizAuthoringResult<IReadOnlyList<QuizImportCommittedItemDto>>.Fail(
                    QuizAuthoringStatus.Invalid,
                    new Dictionary<string, string[]> { ["quizzes"] = ["Cần ít nhất 1 bài kiểm tra để thêm."] });
            }

            if (requests.Count > 50)
            {
                return QuizAuthoringResult<IReadOnlyList<QuizImportCommittedItemDto>>.Fail(
                    QuizAuthoringStatus.Invalid,
                    new Dictionary<string, string[]> { ["quizzes"] = ["Mỗi lần xác nhận chỉ thêm tối đa 50 bài kiểm tra."] });
            }

            var normalizedList = new List<NormalizedQuiz>(requests.Count);
            var batchErrors = new Dictionary<string, string[]>();
            for (var i = 0; i < requests.Count; i++)
            {
                var (input, errors) = QuizUpsertValidator.Validate(requests[i]);
                if (input is null)
                {
                    foreach (var (field, messages) in errors)
                    {
                        batchErrors[$"quizzes[{i}].{field}"] = messages;
                    }
                    continue;
                }
                normalizedList.Add(input);
            }

            if (batchErrors.Count > 0)
            {
                return QuizAuthoringResult<IReadOnlyList<QuizImportCommittedItemDto>>.Fail(
                    QuizAuthoringStatus.Invalid,
                    batchErrors);
            }

            var reservedSlugs = new HashSet<string>(StringComparer.Ordinal);
            var assignedSlugs = new List<string>(normalizedList.Count);
            foreach (var input in normalizedList)
            {
                if (input.Slug is not null)
                {
                    if (!reservedSlugs.Add(input.Slug) || await SlugTakenAsync(input.Slug, exceptQuizId: null, cancellationToken))
                    {
                        return QuizAuthoringResult<IReadOnlyList<QuizImportCommittedItemDto>>.Fail(QuizAuthoringStatus.SlugTaken);
                    }
                    assignedSlugs.Add(input.Slug);
                    continue;
                }

                string slug;
                do
                {
                    slug = await GenerateFreeSlugAsync(input.Title, cancellationToken);
                } while (!reservedSlugs.Add(slug));
                assignedSlugs.Add(slug);
            }

            await using var transaction = await BeginTransactionAsync(cancellationToken);
            var now = _time.GetUtcNow();
            var created = new List<QuizImportCommittedItemDto>(normalizedList.Count);

            for (var i = 0; i < normalizedList.Count; i++)
            {
                var input = normalizedList[i];
                var quiz = new Quiz
                {
                    Id = Guid.NewGuid(),
                    QuizScope = Quiz.ScopeStandalone,
                    CreatorId = userId,
                    Slug = assignedSlugs[i],
                    XpReward = 0,
                    Version = 1,
                    CreatedAt = now,
                    UpdatedAt = now,
                };
                Apply(quiz, input);
                _db.Quizzes.Add(quiz);
                AddQuestions(quiz.Id, userId, input.Questions, now);
                created.Add(new QuizImportCommittedItemDto(quiz.Id, quiz.Slug, quiz.Title, input.Questions.Count));
            }

            try
            {
                await _db.SaveChangesAsync(cancellationToken);
                if (transaction is not null)
                {
                    await transaction.CommitAsync(cancellationToken);
                }
                return QuizAuthoringResult<IReadOnlyList<QuizImportCommittedItemDto>>.Ok(created);
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                return QuizAuthoringResult<IReadOnlyList<QuizImportCommittedItemDto>>.Fail(QuizAuthoringStatus.SlugTaken);
            }
        }

        // ── PUT /api/quizzes/{id} ───────────────────────────────────

        public async Task<QuizAuthoringResult<Guid>> UpdateAsync(Guid userId, string id, QuizUpsertRequest? request,
            CancellationToken cancellationToken = default)
        {
            var (quiz, status) = await FindOwnedAsync(userId, id, cancellationToken);
            if (quiz is null)
            {
                return QuizAuthoringResult<Guid>.Fail(status);
            }

            var (input, errors) = QuizUpsertValidator.Validate(request);
            if (input is null)
            {
                return QuizAuthoringResult<Guid>.Fail(QuizAuthoringStatus.Invalid, errors);
            }

            if (input.Slug is not null && input.Slug != quiz.Slug
                && await SlugTakenAsync(input.Slug, quiz.Id, cancellationToken))
            {
                return QuizAuthoringResult<Guid>.Fail(QuizAuthoringStatus.SlugTaken);
            }

            await using var transaction = await BeginTransactionAsync(cancellationToken);

            Apply(quiz, input);
            if (input.Slug is not null)
            {
                quiz.Slug = input.Slug;
            }

            var links = await _db.QuizQuestions
                .Include(l => l.Question)
                .Where(l => l.QuizId == quiz.Id)
                .OrderBy(l => l.QuestionNo)
                .ToListAsync(cancellationToken);

            if (!SameQuestions(links, input.Questions))
            {
                // Gỡ liên kết trước rồi mới xóa câu hỏi (quiz_questions.question_id on delete restrict)
                _db.QuizQuestions.RemoveRange(links);
                await _db.SaveChangesAsync(cancellationToken);
                await RemoveOrphanQuestionsAsync(userId, links.Select(l => l.QuestionId).ToList(), cancellationToken);

                AddQuestions(quiz.Id, userId, input.Questions, _time.GetUtcNow());
                quiz.Version++;
            }

            var result = await SaveAsync(quiz.Id, cancellationToken);
            if (result.Status == QuizAuthoringStatus.Ok && transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            return result;
        }

        // ── DELETE /api/quizzes/{id} ────────────────────────────────

        public async Task<QuizAuthoringResult<QuizDeleteResultDto>> DeleteAsync(Guid userId, string id,
            CancellationToken cancellationToken = default)
        {
            var (quiz, status) = await FindOwnedAsync(userId, id, cancellationToken);
            if (quiz is null)
            {
                return QuizAuthoringResult<QuizDeleteResultDto>.Fail(status);
            }

            if (await _db.UserQuizAttempts.AnyAsync(a => a.QuizId == quiz.Id, cancellationToken))
            {
                // Đã có người làm: chỉ ẩn đề để giữ lịch sử attempt / BXH
                quiz.IsPublished = false;
                await _db.SaveChangesAsync(cancellationToken);
                return QuizAuthoringResult<QuizDeleteResultDto>.Ok(new QuizDeleteResultDto(quiz.Id, QuizDeleteModes.Soft));
            }

            await using var transaction = await BeginTransactionAsync(cancellationToken);

            var links = await _db.QuizQuestions.Where(l => l.QuizId == quiz.Id).ToListAsync(cancellationToken);
            _db.QuizQuestions.RemoveRange(links);
            await _db.SaveChangesAsync(cancellationToken);

            await RemoveOrphanQuestionsAsync(userId, links.Select(l => l.QuestionId).ToList(), cancellationToken);
            _db.Quizzes.Remove(quiz);
            await _db.SaveChangesAsync(cancellationToken);

            if (transaction is not null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            return QuizAuthoringResult<QuizDeleteResultDto>.Ok(new QuizDeleteResultDto(quiz.Id, QuizDeleteModes.Hard));
        }

        // ── GET /api/quizzes/{id}/edit ──────────────────────────────

        public async Task<QuizAuthoringResult<QuizEditDto>> GetForEditAsync(Guid userId, string id,
            CancellationToken cancellationToken = default)
        {
            var (quiz, status) = await FindOwnedAsync(userId, id, cancellationToken);
            if (quiz is null)
            {
                return QuizAuthoringResult<QuizEditDto>.Fail(status);
            }

            var links = await _db.QuizQuestions
                .AsNoTracking()
                .Include(l => l.Question)
                .Where(l => l.QuizId == quiz.Id)
                .OrderBy(l => l.QuestionNo)
                .ToListAsync(cancellationToken);

            var hasAttempts = await _db.UserQuizAttempts.AnyAsync(a => a.QuizId == quiz.Id, cancellationToken);

            var questions = links
                .Select(l => new QuizEditQuestionDto(
                    l.QuestionKey,
                    l.Question.QuestionType,
                    l.Question.Prompt,
                    ReadList(l.Question.Options),
                    ReadList(l.Question.CorrectAnswers) ?? [],
                    l.Question.Explanation,
                    l.Question.Translation))
                .ToList();

            return QuizAuthoringResult<QuizEditDto>.Ok(new QuizEditDto(
                quiz.Id, quiz.Slug, quiz.Title, quiz.Description, quiz.Category, quiz.Topic, quiz.CefrLevel, quiz.Visibility,
                quiz.TimeLimitSeconds, quiz.PassScore, quiz.ShuffleQuestions, quiz.ShuffleAnswers, quiz.ShowResultsImmediately,
                quiz.AllowRetake, quiz.ShowExplanations, quiz.IsPublished, quiz.Version, hasAttempts, questions));
        }

        // ── Helpers ─────────────────────────────────────────────────

        /// <summary>Đề standalone (tracked) của chính user; NotOwner nếu xem được nhưng không phải tác giả.</summary>
        private async Task<(Quiz? Quiz, QuizAuthoringStatus Status)> FindOwnedAsync(Guid userId, string id, CancellationToken cancellationToken)
        {
            if (!Guid.TryParse(id?.Trim(), out var quizId))
            {
                return (null, QuizAuthoringStatus.NotFound);
            }

            var quiz = await _db.Quizzes.FirstOrDefaultAsync(
                x => x.Id == quizId && x.QuizScope == Quiz.ScopeStandalone, cancellationToken);
            if (quiz is null)
            {
                return (null, QuizAuthoringStatus.NotFound);
            }

            if (quiz.CreatorId == userId)
            {
                return (quiz, QuizAuthoringStatus.Ok);
            }

            // Không lộ đề private / chưa publish của người khác: cùng quy tắc với GET /api/quizzes/{idOrSlug}
            var viewable = quiz.IsPublished && quiz.Visibility is Quiz.VisibilityPublic or Quiz.VisibilityUnlisted;
            return (null, viewable ? QuizAuthoringStatus.NotOwner : QuizAuthoringStatus.NotFound);
        }

        private static void Apply(Quiz quiz, NormalizedQuiz input)
        {
            quiz.Title = input.Title;
            quiz.Description = input.Description;
            quiz.Category = input.Category;
            quiz.Topic = input.Topic;
            quiz.CefrLevel = input.CefrLevel;
            quiz.Visibility = input.Visibility;
            quiz.TimeLimitSeconds = input.TimeLimitSeconds;
            quiz.PassScore = input.PassScore;
            quiz.ShuffleQuestions = input.ShuffleQuestions;
            quiz.ShuffleAnswers = input.ShuffleAnswers;
            quiz.ShowResultsImmediately = input.ShowResultsImmediately;
            quiz.AllowRetake = input.AllowRetake;
            quiz.ShowExplanations = input.ShowExplanations;
            quiz.IsPublished = input.IsPublished;
            quiz.MixWithLesson = false;
            quiz.XpReward = 0;
        }

        private void AddQuestions(Guid quizId, Guid userId, IReadOnlyList<NormalizedQuestion> questions, DateTimeOffset now)
        {
            for (var i = 0; i < questions.Count; i++)
            {
                var input = questions[i];
                var question = new Question
                {
                    Id = Guid.NewGuid(),
                    CreatorId = userId,
                    QuestionType = input.Type,
                    Prompt = input.Prompt,
                    Options = input.Options is null ? null : JsonSerializer.Serialize(input.Options),
                    CorrectAnswers = JsonSerializer.Serialize(input.Answers),
                    Explanation = input.Explanation,
                    Translation = input.Translation,
                    IsPublic = false,
                    CreatedAt = now,
                    UpdatedAt = now,
                };

                _db.Questions.Add(question);
                _db.QuizQuestions.Add(new QuizQuestion
                {
                    QuizId = quizId,
                    QuestionId = question.Id,
                    QuestionNo = i + 1,
                    QuestionKey = input.Key,
                });
            }
        }

        /// <summary>Xóa câu hỏi của user không còn gắn với đề nào (lịch sử làm bài giữ qua question_snapshot).</summary>
        private async Task RemoveOrphanQuestionsAsync(Guid userId, IReadOnlyList<Guid> questionIds, CancellationToken cancellationToken)
        {
            var orphans = await _db.Questions
                .Where(q => questionIds.Contains(q.Id) && q.CreatorId == userId
                    && !_db.QuizQuestions.Any(l => l.QuestionId == q.Id))
                .ToListAsync(cancellationToken);
            _db.Questions.RemoveRange(orphans);
        }

        private static bool SameQuestions(IReadOnlyList<QuizQuestion> links, IReadOnlyList<NormalizedQuestion> input)
        {
            if (links.Count != input.Count)
            {
                return false;
            }

            for (var i = 0; i < links.Count; i++)
            {
                var current = links[i].Question;
                var next = input[i];
                if (links[i].QuestionKey != next.Key
                    || current.QuestionType != next.Type
                    || current.Prompt != next.Prompt
                    || current.Explanation != next.Explanation
                    || current.Translation != next.Translation
                    || !SameList(ReadList(current.Options), next.Options)
                    || !SameList(ReadList(current.CorrectAnswers), next.Answers))
                {
                    return false;
                }
            }

            return true;
        }

        private static bool SameList(IReadOnlyList<string>? a, IReadOnlyList<string>? b) =>
            a is null || b is null ? a is null && b is null : a.SequenceEqual(b, StringComparer.Ordinal);

        private static List<string>? ReadList(string? json) =>
            string.IsNullOrEmpty(json) ? null : JsonSerializer.Deserialize<List<string>>(json);

        private Task<bool> SlugTakenAsync(string slug, Guid? exceptQuizId, CancellationToken cancellationToken) =>
            _db.Quizzes.AnyAsync(x => x.Slug == slug && x.Id != exceptQuizId, cancellationToken);

        private async Task<string> GenerateFreeSlugAsync(string title, CancellationToken cancellationToken)
        {
            for (var attempt = 0; attempt < SlugAttempts; attempt++)
            {
                var slug = QuizUpsertValidator.GenerateSlug(title);
                if (!await SlugTakenAsync(slug, exceptQuizId: null, cancellationToken))
                {
                    return slug;
                }
            }

            return QuizUpsertValidator.GenerateSlug("quiz");
        }

        /// <summary>InMemory (test) không hỗ trợ transaction; Postgres thì gói cả thao tác sửa / xóa.</summary>
        private async Task<IDbContextTransaction?> BeginTransactionAsync(CancellationToken cancellationToken) =>
            _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync(cancellationToken) : null;

        /// <summary>Lưu; unique violation (slug bị đề khác chiếm cùng lúc) trả SlugTaken thay vì 500.</summary>
        private async Task<QuizAuthoringResult<Guid>> SaveAsync(Guid quizId, CancellationToken cancellationToken)
        {
            try
            {
                await _db.SaveChangesAsync(cancellationToken);
                return QuizAuthoringResult<Guid>.Ok(quizId);
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                return QuizAuthoringResult<Guid>.Fail(QuizAuthoringStatus.SlugTaken);
            }
        }
    }
}
