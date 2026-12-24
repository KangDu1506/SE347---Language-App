using Microsoft.EntityFrameworkCore;
using SE347.Data;
using SE347.DTOs.Lesson;
using SE347.Models;
using SE347.Services;

namespace SE347.Tests
{
    /// <summary>
    /// Kiểm chứng edge case chèn bài học mới vào giữa (hoặc đầu) lộ trình khi người học
    /// đã hoàn thành / đang học dở các bài phía sau.
    /// </summary>
    public class LessonInsertionEdgeCaseTests
    {
        private const string PathId = "sample-path";

        private static ApplicationDbContext CreateDb() =>
            new(new DbContextOptionsBuilder<ApplicationDbContext>()
                .UseInMemoryDatabase($"lesson-insert-{Guid.NewGuid()}")
                .Options);

        private static async Task<Guid> SeedActiveUserAsync(ApplicationDbContext db)
        {
            var userId = Guid.NewGuid();
            db.Profiles.Add(new Profile
            {
                Id = userId,
                Username = $"u{userId:N}"[..20],
                DisplayName = "Edge Case Tester",
                Status = "active",
            });
            await db.SaveChangesAsync();
            return userId;
        }

        private static void SeedLesson(ApplicationDbContext db, Guid userId, string lessonId, string status,
            DateTimeOffset? lastStudiedAt = null, params string[] completedContents)
        {
            db.UserLessonProgresses.Add(new UserLessonProgress
            {
                UserId = userId,
                LessonId = lessonId,
                Status = status,
                LastStudiedAt = lastStudiedAt ?? DateTimeOffset.UtcNow,
                CompletedAt = status == UserLessonProgress.StatusCompleted ? DateTimeOffset.UtcNow : null,
            });
            foreach (var contentId in completedContents)
            {
                db.UserContentProgresses.Add(new UserContentProgress
                {
                    UserId = userId,
                    LessonId = lessonId,
                    ContentId = contentId,
                    CompletedAt = DateTimeOffset.UtcNow,
                });
            }
        }

        private static LearningPathLayout BuildSequentialPath(params string[] lessonIds)
        {
            var nodes = new List<LearningPathLayoutNode>();
            for (var i = 0; i < lessonIds.Length; i++)
            {
                var prereqs = i == 0 ? Array.Empty<string>() : [lessonIds[i - 1]];
                nodes.Add(new LearningPathLayoutNode(
                    ItemId: $"lesson-{lessonIds[i]}",
                    LessonId: lessonIds[i],
                    IsBranch: false,
                    BranchId: null,
                    BranchTitle: null,
                    BranchRequired: true,
                    Column: i + 1,
                    Row: 1,
                    Prerequisites: prereqs));
            }
            return new LearningPathLayout(PathId, "Sample Path", "Test", 1, nodes);
        }

        [Fact]
        public async Task InsertingLessonBetweenCompletedLessons_PreservesLaterDoneState_AndFocusesNewLesson()
        {
            await using var db = CreateDb();
            var userId = await SeedActiveUserAsync(db);
            SeedLesson(db, userId, "lesson-a", UserLessonProgress.StatusCompleted);
            SeedLesson(db, userId, "lesson-b", UserLessonProgress.StatusCompleted);
            SeedLesson(db, userId, "lesson-c", UserLessonProgress.StatusCompleted);
            await db.SaveChangesAsync();

            var lessons = new StubLessonService(BuildSequentialPath("lesson-a", "lesson-x", "lesson-b", "lesson-c"));
            var paths = new LearningPathService(db, lessons);
            var access = new LessonAccessService(db, lessons, new NoOpInitializer());

            var board = (await paths.GetBoardAsync(userId, PathId))!;

            Assert.Equal(4, board.LessonCount);
            Assert.Equal(3, board.CompletedCount);
            Assert.Equal("lesson-x", board.CurrentLessonId);
            Assert.Equal(BoardNodeStates.Done, board.Nodes.Single(n => n.LessonId == "lesson-a").State);
            Assert.Equal(BoardNodeStates.Current, board.Nodes.Single(n => n.LessonId == "lesson-x").State);
            Assert.Equal(LessonProgressStatuses.NotStarted, board.Nodes.Single(n => n.LessonId == "lesson-x").ProgressStatus);
            Assert.Equal(BoardNodeStates.Done, board.Nodes.Single(n => n.LessonId == "lesson-b").State);
            Assert.Equal(BoardNodeStates.Done, board.Nodes.Single(n => n.LessonId == "lesson-c").State);

            Assert.Equal(LessonAccess.Allowed, await access.CheckLessonAsync(userId, "lesson-x"));
            Assert.Equal(LessonAccess.Allowed, await access.CheckLessonAsync(userId, "lesson-b"));
            Assert.Equal(LessonAccess.Allowed, await access.CheckLessonAsync(userId, "lesson-c"));
            Assert.Empty((await access.GetLockStateAsync(userId)).LockedLessonIds);
        }

        [Fact]
        public async Task InsertingLessonBeforeCompletedB_KeepsUnstartedCUnlocked_AndRecommendsXFirst()
        {
            await using var db = CreateDb();
            var userId = await SeedActiveUserAsync(db);
            SeedLesson(db, userId, "lesson-a", UserLessonProgress.StatusCompleted);
            SeedLesson(db, userId, "lesson-b", UserLessonProgress.StatusCompleted);
            await db.SaveChangesAsync();

            var lessons = new StubLessonService(BuildSequentialPath("lesson-a", "lesson-x", "lesson-b", "lesson-c"));
            var paths = new LearningPathService(db, lessons);
            var access = new LessonAccessService(db, lessons, new NoOpInitializer());

            var board = (await paths.GetBoardAsync(userId, PathId))!;
            var recs = await paths.GetRecommendationsAsync(userId, limit: 5, scope: "all");

            Assert.Equal(2, board.CompletedCount);
            Assert.Equal("lesson-x", board.CurrentLessonId);
            Assert.Equal(BoardNodeStates.Current, board.Nodes.Single(n => n.LessonId == "lesson-x").State);
            Assert.Equal(BoardNodeStates.Done, board.Nodes.Single(n => n.LessonId == "lesson-b").State);
            Assert.Equal(BoardNodeStates.Current, board.Nodes.Single(n => n.LessonId == "lesson-c").State);
            Assert.Equal(LessonAccess.Allowed, await access.CheckLessonAsync(userId, "lesson-c"));
            Assert.Equal(["lesson-x", "lesson-c"], recs.Select(r => r.Lesson.LessonId).ToArray());
        }

        [Fact]
        public async Task InsertingLessonBeforeInProgressB_KeepsBOpen_AndCLocked()
        {
            await using var db = CreateDb();
            var userId = await SeedActiveUserAsync(db);
            SeedLesson(db, userId, "lesson-a", UserLessonProgress.StatusCompleted);
            SeedLesson(db, userId, "lesson-b", UserLessonProgress.StatusInProgress);
            await db.SaveChangesAsync();

            var lessons = new StubLessonService(BuildSequentialPath("lesson-a", "lesson-x", "lesson-b", "lesson-c"));
            var paths = new LearningPathService(db, lessons);
            var access = new LessonAccessService(db, lessons, new NoOpInitializer());

            var board = (await paths.GetBoardAsync(userId, PathId))!;

            Assert.Equal("lesson-b", board.CurrentLessonId);
            Assert.Equal(BoardNodeStates.Current, board.Nodes.Single(n => n.LessonId == "lesson-x").State);
            Assert.Equal(BoardNodeStates.Current, board.Nodes.Single(n => n.LessonId == "lesson-b").State);
            Assert.Equal(LessonProgressStatuses.InProgress, board.Nodes.Single(n => n.LessonId == "lesson-b").ProgressStatus);
            Assert.Equal(BoardNodeStates.Locked, board.Nodes.Single(n => n.LessonId == "lesson-c").State);
            Assert.Equal(LessonAccess.Allowed, await access.CheckLessonAsync(userId, "lesson-b"));
            Assert.Equal(LessonAccess.Locked, await access.CheckLessonAsync(userId, "lesson-c"));
        }

        [Fact]
        public async Task InsertingLessonBeforeContentCompletedB_StillTreatsBAsDone()
        {
            await using var db = CreateDb();
            var userId = await SeedActiveUserAsync(db);
            SeedLesson(db, userId, "lesson-a", UserLessonProgress.StatusCompleted);
            SeedLesson(db, userId, "lesson-b", UserLessonProgress.StatusInProgress, completedContents: ["c1"]);
            await db.SaveChangesAsync();

            var lessons = new StubLessonService(BuildSequentialPath("lesson-a", "lesson-x", "lesson-b", "lesson-c"));
            var paths = new LearningPathService(db, lessons);
            var access = new LessonAccessService(db, lessons, new NoOpInitializer());

            var board = (await paths.GetBoardAsync(userId, PathId))!;

            Assert.Equal(BoardNodeStates.Done, board.Nodes.Single(n => n.LessonId == "lesson-b").State);
            Assert.Equal(BoardNodeStates.Current, board.Nodes.Single(n => n.LessonId == "lesson-c").State);
            Assert.Equal(LessonAccess.Allowed, await access.CheckLessonAsync(userId, "lesson-c"));
        }

        [Fact]
        public async Task PrependingNewFirstLesson_PreservesCompletedFormerFirstLesson()
        {
            await using var db = CreateDb();
            var userId = await SeedActiveUserAsync(db);
            SeedLesson(db, userId, "lesson-a", UserLessonProgress.StatusCompleted);
            await db.SaveChangesAsync();

            var lessons = new StubLessonService(BuildSequentialPath("lesson-x", "lesson-a", "lesson-b"));
            var paths = new LearningPathService(db, lessons);
            var access = new LessonAccessService(db, lessons, new NoOpInitializer());

            var board = (await paths.GetBoardAsync(userId, PathId))!;

            Assert.Equal("lesson-x", board.CurrentLessonId);
            Assert.Equal(BoardNodeStates.Current, board.Nodes.Single(n => n.LessonId == "lesson-x").State);
            Assert.Equal(BoardNodeStates.Done, board.Nodes.Single(n => n.LessonId == "lesson-a").State);
            Assert.Equal(BoardNodeStates.Current, board.Nodes.Single(n => n.LessonId == "lesson-b").State);
            Assert.Equal(LessonAccess.Allowed, await access.CheckLessonAsync(userId, "lesson-a"));
            Assert.Equal(LessonAccess.Allowed, await access.CheckLessonAsync(userId, "lesson-x"));
        }

        private sealed class NoOpInitializer : IUserProfileInitializer
        {
            public Task<bool> EnsureInitializedAsync(Guid userId, CancellationToken cancellationToken = default) =>
                Task.FromResult(false);
        }

        private sealed class StubLessonService : ILessonService
        {
            private readonly LearningPathLayout _path;
            private readonly Dictionary<string, LessonSummaryDto> _summaries;
            private readonly Dictionary<string, LessonDetailResponseDto> _details;
            private readonly Dictionary<string, IReadOnlyList<string>> _prerequisites;

            public StubLessonService(LearningPathLayout path)
            {
                _path = path;
                _summaries = path.Nodes.ToDictionary(
                    n => n.LessonId,
                    n => new LessonSummaryDto(n.LessonId, n.LessonId, "Desc", "vocabulary", "topic", "A1", n.Column, 5, null, 1, 0),
                    StringComparer.Ordinal);
                _details = path.Nodes.ToDictionary(
                    n => n.LessonId,
                    n => new LessonDetailResponseDto(
                        n.LessonId, n.LessonId, "Desc", "vocabulary", "topic", "A1", n.Column, 5, null,
                        [new LessonContentItemDto { Id = "c1", Content = "hello", DefinitionEn = "greeting", DefinitionVi = "xin chào" }],
                        [], new LessonQuizSettingsDto()),
                    StringComparer.Ordinal);
                _prerequisites = path.Nodes.ToDictionary(n => n.LessonId, n => n.Prerequisites, StringComparer.Ordinal);
            }

            public IReadOnlyList<LessonSummaryDto> GetAll(string? category = null, string? level = null) =>
                _summaries.Values.OrderBy(s => s.Order).ToList();

            public LessonDetailResponseDto? GetDetail(string lessonId) =>
                _details.GetValueOrDefault(lessonId);

            public bool LessonExists(string lessonId) => _summaries.ContainsKey(lessonId);

            public bool ContentExists(string lessonId, string contentId) => contentId == "c1" && _summaries.ContainsKey(lessonId);

            public IReadOnlyList<LessonQuizQuestionDto>? GetQuizQuestions(string lessonId) => [];

            public IReadOnlyList<string> GetPrerequisites(string lessonId) =>
                _prerequisites.TryGetValue(lessonId, out var prereqs) ? prereqs : [];

            public IReadOnlyList<LearningPathLayout> GetLearningPaths() => [_path];

            public string? GetLearningPathId(string lessonId) => _summaries.ContainsKey(lessonId) ? _path.Id : null;

            public string? GetAssetPath(string lessonId, string assetPath) => null;
        }
    }
}
