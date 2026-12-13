using Microsoft.EntityFrameworkCore;
using SE347.Data;
using SE347.Models;

namespace SE347.Services
{
    public class LessonAccessService : ILessonAccessService
    {
        private readonly ApplicationDbContext _db;
        private readonly ILessonService _lessons;
        private readonly IUserProfileInitializer _initializer;

        public LessonAccessService(ApplicationDbContext db, ILessonService lessons, IUserProfileInitializer initializer)
        {
            _db = db;
            _lessons = lessons;
            _initializer = initializer;
        }

        public async Task<LessonAccess> CheckProfileAsync(Guid userId, CancellationToken cancellationToken = default)
        {
            var active = await _db.Profiles
                .AsNoTracking()
                .AnyAsync(p => p.Id == userId && p.Status == "active", cancellationToken);

            if (!active && await _initializer.EnsureInitializedAsync(userId, cancellationToken))
            {
                active = await _db.Profiles
                    .AsNoTracking()
                    .AnyAsync(p => p.Id == userId && p.Status == "active", cancellationToken);
            }

            return active ? LessonAccess.Allowed : LessonAccess.ProfileNotActive;
        }

        public async Task<LessonAccess> CheckLessonAsync(Guid userId, string lessonId, CancellationToken cancellationToken = default)
        {
            var profile = await CheckProfileAsync(userId, cancellationToken);
            if (profile != LessonAccess.Allowed)
            {
                return profile;
            }

            var prerequisites = _lessons.GetPrerequisites(lessonId);
            if (prerequisites.Count == 0)
            {
                return LessonAccess.Allowed;
            }

            var progress = await _db.UserLessonProgresses
                .AsNoTracking()
                .Where(p => p.UserId == userId && (p.LessonId == lessonId || prerequisites.Contains(p.LessonId)))
                .Select(p => new
                {
                    p.LessonId,
                    p.Status,
                    CompletedContentIds = p.CompletedContents.Select(c => c.ContentId).ToList(),
                })
                .ToListAsync(cancellationToken);

            var completed = progress
                .Where(p => p.Status == UserLessonProgress.StatusCompleted
                    || LessonUnlockRule.IsContentCompleted(_lessons, p.LessonId, p.CompletedContentIds))
                .Select(p => p.LessonId)
                .ToHashSet(StringComparer.Ordinal);
            var alreadyOpened = progress.Any(p => p.LessonId == lessonId);

            return LessonUnlockRule.IsUnlocked(prerequisites, completed, alreadyOpened) ? LessonAccess.Allowed : LessonAccess.Locked;
        }

        public async Task<LessonLockState> GetLockStateAsync(Guid userId, CancellationToken cancellationToken = default)
        {
            var rows = await _db.UserLessonProgresses
                .AsNoTracking()
                .Where(p => p.UserId == userId)
                .Select(p => new
                {
                    p.LessonId,
                    p.Status,
                    CompletedContentIds = p.CompletedContents.Select(c => c.ContentId).ToList(),
                })
                .ToListAsync(cancellationToken);

            var statusByLesson = rows.ToDictionary(
                r => r.LessonId,
                r => r.Status == UserLessonProgress.StatusCompleted
                    || LessonUnlockRule.IsContentCompleted(_lessons, r.LessonId, r.CompletedContentIds)
                    ? UserLessonProgress.StatusCompleted
                    : r.Status,
                StringComparer.Ordinal);

            var completed = statusByLesson
                .Where(p => p.Value == UserLessonProgress.StatusCompleted)
                .Select(p => p.Key)
                .ToHashSet(StringComparer.Ordinal);

            var locked = _lessons.GetAll()
                .Select(l => l.LessonId)
                .Where(id => !LessonUnlockRule.IsUnlocked(_lessons.GetPrerequisites(id), completed, statusByLesson.ContainsKey(id)))
                .ToHashSet(StringComparer.Ordinal);

            return new LessonLockState(statusByLesson, locked);
        }
    }
}
