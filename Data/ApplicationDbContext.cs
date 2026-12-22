using Microsoft.EntityFrameworkCore;
using SE347.Models;

namespace SE347.Data
{
    /// <summary>
    /// Schema các bảng do supabase/migrations quản lý (trigger, RLS, seed nằm ở file SQL).
    /// EF Core chỉ map vào bảng có sẵn: mọi bảng đều ExcludeFromMigrations,
    /// KHÔNG chạy `dotnet ef migrations add` / `database update` cho các bảng này.
    /// </summary>
    public class ApplicationDbContext : DbContext
    {
        public ApplicationDbContext(DbContextOptions<ApplicationDbContext> options)
            : base(options)
        {
        }

        // ── DbSets ──────────────────────────────────────────────────

        public DbSet<Profile> Profiles { get; set; } = null!;
        public DbSet<UserSetting> UserSettings { get; set; } = null!;
        public DbSet<UserAiApiKey> UserAiApiKeys { get; set; } = null!;
        public DbSet<UserLearningProfile> UserLearningProfiles { get; set; } = null!;
        public DbSet<UserStat> UserStats { get; set; } = null!;
        public DbSet<UserDailyActivity> UserDailyActivities { get; set; } = null!;
        public DbSet<Achievement> Achievements { get; set; } = null!;
        public DbSet<UserAchievement> UserAchievements { get; set; } = null!;
        public DbSet<UserLessonProgress> UserLessonProgresses { get; set; } = null!;
        public DbSet<UserContentProgress> UserContentProgresses { get; set; } = null!;
        public DbSet<UserQuizAttempt> UserQuizAttempts { get; set; } = null!;
        public DbSet<UserQuizAttemptAnswer> UserQuizAttemptAnswers { get; set; } = null!;
        public DbSet<Quiz> Quizzes { get; set; } = null!;
        public DbSet<Question> Questions { get; set; } = null!;
        public DbSet<QuizQuestion> QuizQuestions { get; set; } = null!;

      
        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);

            modelBuilder.HasDefaultSchema("public");

            ConfigureProfile(modelBuilder);
            ConfigureUserSetting(modelBuilder);
            ConfigureUserAiApiKey(modelBuilder);
            ConfigureUserLearningProfile(modelBuilder);
            ConfigureUserStat(modelBuilder);
            ConfigureUserDailyActivity(modelBuilder);
            ConfigureAchievement(modelBuilder);
            ConfigureUserAchievement(modelBuilder);
            ConfigureLearningProgress(modelBuilder);
            ConfigureQuizzes(modelBuilder);
        }

        // ─────────────────────────────────────────────────────────────
        // 1. profiles
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureProfile(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<Profile>(entity =>
            {
                // ── Table & check constraints ────────────────────────
                entity.ToTable("profiles", tb =>
                {
                    tb.ExcludeFromMigrations();

                    tb.HasCheckConstraint("ck_profiles_username",
                        "username ~ '^[a-z0-9][a-z0-9._]{1,28}[a-z0-9]$' AND username !~ '[._]{2}'");

                    tb.HasCheckConstraint("ck_profiles_display_name",
                        "display_name = btrim(display_name) AND char_length(display_name) BETWEEN 1 AND 80");

                    tb.HasCheckConstraint("ck_profiles_avatar_path",
                        "avatar_path IS NULL OR (avatar_path = btrim(avatar_path) AND char_length(avatar_path) > 0)");

                    tb.HasCheckConstraint("ck_profiles_bio",
                        "bio IS NULL OR (bio = btrim(bio) AND char_length(bio) > 0)");

                    tb.HasCheckConstraint("ck_profiles_locale",
                        "ui_locale IN ('vi', 'en')");

                    tb.HasCheckConstraint("ck_profiles_timezone",
                        "timezone = btrim(timezone) AND char_length(timezone) > 0");

                    tb.HasCheckConstraint("ck_profiles_visibility",
                        "profile_visibility IN ('public', 'private')");

                    tb.HasCheckConstraint("ck_profiles_role",
                        "role IN ('learner', 'admin')");

                    tb.HasCheckConstraint("ck_profiles_status",
                        "status IN ('active', 'suspended', 'deactivated', 'deleted')");

                    tb.HasCheckConstraint("ck_profiles_deletion",
                        "(status = 'deleted' AND deleted_at IS NOT NULL) OR (status <> 'deleted' AND deleted_at IS NULL)");

                    tb.HasCheckConstraint("ck_profiles_deleted_private",
                        "status <> 'deleted' OR profile_visibility = 'private'");

                    tb.HasCheckConstraint("ck_profiles_version",
                        "row_version >= 1");

                    tb.HasCheckConstraint("ck_profiles_timestamps",
                        "updated_at >= created_at");

                    tb.HasComment("Hồ sơ người học; 1-1 với auth.users. Email/mật khẩu/session do Supabase Auth quản lý.");
                });


                // ── Key & indexes ────────────────────────────────────
                entity.HasKey(e => e.Id);

                entity.HasIndex(e => e.Username)
                      .IsUnique()
                      .HasDatabaseName("uq_profiles_username");

                entity.HasIndex(e => e.DeletedAt)
                      .HasDatabaseName("idx_profiles_deleted_at")
                      .HasFilter("deleted_at IS NOT NULL");

                // ── Columns — default values ─────────────────────────
                entity.Property(e => e.UiLocale)
                      .HasDefaultValue("vi");

                entity.Property(e => e.Timezone)
                      .HasDefaultValue("Asia/Ho_Chi_Minh");

                entity.Property(e => e.ProfileVisibility)
                      .HasDefaultValue("private");

                entity.Property(e => e.Role)
                      .HasDefaultValue("learner");

                entity.Property(e => e.Status)
                      .HasDefaultValue("active");

                entity.Property(e => e.CreatedAt)
                      .HasDefaultValueSql("now()");

                entity.Property(e => e.UpdatedAt)
                      .HasDefaultValueSql("now()");

                entity.Property(e => e.RowVersion)
                      .HasDefaultValue(1L)
                      .IsConcurrencyToken();

                // ── Column comments ──────────────────────────────────
                entity.Property(e => e.AvatarPath)
                      .HasComment("Path trong bucket avatars ({user_id}/...); không lưu signed URL.");

                entity.Property(e => e.RowVersion)
                      .HasComment("Tăng mỗi UPDATE, dùng optimistic locking.");

                // ── Relationships ────────────────────────────────────
                entity.HasOne(e => e.Setting)
                      .WithOne(s => s.Profile)
                      .HasForeignKey<UserSetting>(s => s.UserId)
                      .OnDelete(DeleteBehavior.Cascade);

                entity.HasOne(e => e.LearningProfile)
                      .WithOne(lp => lp.Profile)
                      .HasForeignKey<UserLearningProfile>(lp => lp.UserId)
                      .OnDelete(DeleteBehavior.Cascade);

                entity.HasOne(e => e.Stat)
                      .WithOne(s => s.Profile)
                      .HasForeignKey<UserStat>(s => s.UserId)
                      .OnDelete(DeleteBehavior.Cascade);

                entity.HasMany(e => e.DailyActivities)
                      .WithOne(da => da.Profile)
                      .HasForeignKey(da => da.UserId)
                      .OnDelete(DeleteBehavior.Cascade);

                entity.HasMany(e => e.UserAchievements)
                      .WithOne(ua => ua.Profile)
                      .HasForeignKey(ua => ua.UserId)
                      .OnDelete(DeleteBehavior.Cascade);
            });
        }

        // ─────────────────────────────────────────────────────────────
        // 2. user_settings
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureUserSetting(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<UserSetting>(entity =>
            {
                entity.ToTable("user_settings", tb =>
                {
                    tb.ExcludeFromMigrations();

                    tb.HasCheckConstraint("ck_settings_theme",
                        "theme IN ('light', 'dark', 'system')");

                    tb.HasCheckConstraint("ck_settings_daily_goal",
                        "daily_goal_xp IN (10, 20, 30, 50)");

                    tb.HasCheckConstraint("ck_settings_reminder",
                        "NOT reminder_enabled OR reminder_time IS NOT NULL");
                });

                entity.HasKey(e => e.UserId);

                // Defaults
                entity.Property(e => e.Theme)
                      .HasDefaultValue("system");

                entity.Property(e => e.DailyGoalXp)
                      .HasDefaultValue((short)20);

                // SoundEnabled không khai báo HasDefaultValue(true): EF sẽ bỏ qua giá trị false
                // khi INSERT và DB tự điền true. Default nằm ở initializer của UserSetting.

                entity.Property(e => e.ReminderEnabled)
                      .HasDefaultValue(false);

                entity.Property(e => e.UpdatedAt)
                      .HasDefaultValueSql("now()");
            });
        }

        // ─────────────────────────────────────────────────────────────
        // 2b. user_ai_api_keys
        //     (supabase/migrations/20261222180500_user_ai_api_keys.sql)
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureUserAiApiKey(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<UserAiApiKey>(entity =>
            {
                entity.ToTable("user_ai_api_keys", tb =>
                {
                    tb.ExcludeFromMigrations();

                    tb.HasCheckConstraint("ck_user_ai_api_keys_provider",
                        "provider IN ('openai', 'gemini', 'anthropic')");

                    tb.HasCheckConstraint("ck_user_ai_api_keys_encrypted",
                        "api_key_encrypted = btrim(api_key_encrypted) AND char_length(api_key_encrypted) > 0");

                    tb.HasCheckConstraint("ck_user_ai_api_keys_models",
                        "jsonb_typeof(models) = 'array' AND jsonb_array_length(models) <= 5");

                    tb.HasCheckConstraint("ck_user_ai_api_keys_selected_pair",
                        "is_selected = (selected_model_id IS NOT NULL)");

                    tb.HasCheckConstraint("ck_user_ai_api_keys_selected_model",
                        "selected_model_id IS NULL OR (selected_model_id = btrim(selected_model_id) AND char_length(selected_model_id) BETWEEN 1 AND 160)");

                    tb.HasCheckConstraint("ck_user_ai_api_keys_timestamps",
                        "updated_at >= created_at");
                });

                entity.HasKey(e => new { e.UserId, e.Provider });

                entity.HasIndex(e => e.UserId)
                      .HasDatabaseName("uq_user_ai_api_keys_selected")
                      .IsUnique()
                      .HasFilter("is_selected");

                entity.Property(e => e.ModelsJson)
                      .HasColumnType("jsonb")
                      .HasDefaultValueSql("'[]'::jsonb");

                entity.Property(e => e.IsSelected)
                      .HasDefaultValue(false);

                entity.Property(e => e.CreatedAt)
                      .HasDefaultValueSql("now()");

                entity.Property(e => e.UpdatedAt)
                      .HasDefaultValueSql("now()");

                entity.HasOne(e => e.Profile)
                      .WithMany()
                      .HasForeignKey(e => e.UserId)
                      .OnDelete(DeleteBehavior.Cascade);
            });
        }

        // ─────────────────────────────────────────────────────────────
        // 3. user_learning_profiles
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureUserLearningProfile(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<UserLearningProfile>(entity =>
            {
                entity.ToTable("user_learning_profiles", tb =>
                {
                    tb.ExcludeFromMigrations();

                    tb.HasCheckConstraint("ck_learning_reason",
                        "learning_reason IS NULL OR learning_reason IN ('travel', 'work', 'school', 'exam', 'fun', 'other')");

                    tb.HasCheckConstraint("ck_learning_cefr",
                        "cefr_level IS NULL OR cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");

                    tb.HasCheckConstraint("ck_learning_placement",
                        "placement_completed_at IS NULL OR cefr_level IS NOT NULL");
                });

                entity.HasKey(e => e.UserId);

                entity.Property(e => e.UpdatedAt)
                      .HasDefaultValueSql("now()");
            });
        }

        // ─────────────────────────────────────────────────────────────
        // 4. user_stats
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureUserStat(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<UserStat>(entity =>
            {
                entity.ToTable("user_stats", tb =>
                {
                    tb.ExcludeFromMigrations();

                    tb.HasCheckConstraint("ck_stats_xp",
                        "total_xp >= 0");

                    tb.HasCheckConstraint("ck_stats_streak",
                        "current_streak >= 0 AND longest_streak >= current_streak");

                    tb.HasCheckConstraint("ck_stats_freezes",
                        "streak_freezes BETWEEN 0 AND 2");
                });

                entity.HasKey(e => e.UserId);

                // Defaults
                entity.Property(e => e.TotalXp)
                      .HasDefaultValue(0L);

                entity.Property(e => e.CurrentStreak)
                      .HasDefaultValue(0);

                entity.Property(e => e.LongestStreak)
                      .HasDefaultValue(0);

                entity.Property(e => e.StreakFreezes)
                      .HasDefaultValue((short)0);

                entity.Property(e => e.UpdatedAt)
                      .HasDefaultValueSql("now()");
            });
        }

        // ─────────────────────────────────────────────────────────────
        // 5. user_daily_activity
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureUserDailyActivity(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<UserDailyActivity>(entity =>
            {
                entity.ToTable("user_daily_activity", tb =>
                {
                    tb.ExcludeFromMigrations();

                    tb.HasCheckConstraint("ck_daily_non_negative",
                        "xp_earned >= 0 AND lessons_completed >= 0 AND words_learned >= 0 AND practice_seconds >= 0");
                });

                // Composite PK
                entity.HasKey(e => new { e.UserId, e.ActivityDate });

                entity.HasIndex(e => e.ActivityDate)
                      .HasDatabaseName("idx_daily_activity_date");

                // Defaults
                entity.Property(e => e.XpEarned)
                      .HasDefaultValue(0);

                entity.Property(e => e.LessonsCompleted)
                      .HasDefaultValue(0);

                entity.Property(e => e.WordsLearned)
                      .HasDefaultValue(0);

                entity.Property(e => e.PracticeSeconds)
                      .HasDefaultValue(0);

                entity.Property(e => e.StreakFreezeUsed)
                      .HasDefaultValue(false);
            });
        }

        // ─────────────────────────────────────────────────────────────
        // 6. achievements
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureAchievement(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<Achievement>(entity =>
            {
                entity.ToTable("achievements", tb =>
                {
                    tb.ExcludeFromMigrations();

                    tb.HasCheckConstraint("ck_achievements_category",
                        "category IN ('streak', 'xp', 'lesson', 'vocab', 'quiz', 'exam')");

                    tb.HasCheckConstraint("ck_achievements_threshold",
                        "threshold > 0");

                    tb.HasCheckConstraint("ck_achievements_reward",
                        "xp_reward >= 0");
                });

                entity.HasKey(e => e.Code);

                // Defaults
                entity.Property(e => e.XpReward)
                      .HasDefaultValue(0);

                entity.Property(e => e.SortOrder)
                      .HasDefaultValue((short)0);

                // Relationship
                entity.HasMany(e => e.UserAchievements)
                      .WithOne(ua => ua.Achievement)
                      .HasForeignKey(ua => ua.AchievementCode)
                      .OnDelete(DeleteBehavior.Cascade);
            });
        }

        // ─────────────────────────────────────────────────────────────
        // 7. user_achievements
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureUserAchievement(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<UserAchievement>(entity =>
            {
                entity.ToTable("user_achievements", tb => tb.ExcludeFromMigrations());

                // Composite PK
                entity.HasKey(e => new { e.UserId, e.AchievementCode });

                entity.Property(e => e.AwardedAt)
                      .HasDefaultValueSql("now()");
            });
        }

        // ─────────────────────────────────────────────────────────────
        // 8. user_lesson_progress, user_content_progress, user_quiz_attempts
        //    (supabase/migrations/20261021120000_learning_progress.sql)
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureLearningProgress(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<UserLessonProgress>(entity =>
            {
                entity.ToTable("user_lesson_progress", tb => tb.ExcludeFromMigrations());

                // Composite PK
                entity.HasKey(e => new { e.UserId, e.LessonId });

                entity.HasIndex(e => new { e.UserId, e.LastStudiedAt })
                      .HasDatabaseName("idx_lesson_progress_recent")
                      .IsDescending(false, true);

                // Defaults
                entity.Property(e => e.Status)
                      .HasDefaultValue(UserLessonProgress.StatusInProgress);

                entity.Property(e => e.FirstOpenedAt)
                      .HasDefaultValueSql("now()");

                entity.Property(e => e.LastStudiedAt)
                      .HasDefaultValueSql("now()");

                // Relationship
                entity.HasMany(e => e.CompletedContents)
                      .WithOne()
                      .HasForeignKey(c => new { c.UserId, c.LessonId })
                      .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<UserContentProgress>(entity =>
            {
                entity.ToTable("user_content_progress", tb => tb.ExcludeFromMigrations());

                // Composite PK
                entity.HasKey(e => new { e.UserId, e.LessonId, e.ContentId });

                entity.Property(e => e.CompletedAt)
                      .HasDefaultValueSql("now()");
            });

            modelBuilder.Entity<UserQuizAttempt>(entity =>
            {
                entity.ToTable("user_quiz_attempts", tb => tb.ExcludeFromMigrations());

                entity.HasKey(e => e.Id);

                entity.Property(e => e.Id)
                      .UseIdentityAlwaysColumn();

                entity.HasIndex(e => new { e.UserId, e.LessonId, e.SubmittedAt })
                      .HasDatabaseName("idx_quiz_attempts_lesson")
                      .IsDescending(false, false, true);

                entity.HasIndex(e => new { e.UserId, e.QuizId })
                      .HasDatabaseName("uq_quiz_attempts_in_progress")
                      .IsUnique()
                      .HasFilter("status = 'in_progress' and quiz_id is not null");

                entity.HasIndex(e => new { e.QuizId, e.UserId, e.Score, e.DurationSeconds, e.SubmittedAt })
                      .HasDatabaseName("idx_quiz_attempts_ranking")
                      .IsDescending(false, false, true, false, false)
                      .HasFilter("status = 'submitted' and quiz_id is not null");

                // Cột submitted_at có default now() ở DB (cho SQL cũ của ProgressService), nhưng EF KHÔNG khai báo
                // default: nếu khai báo, EF sẽ bỏ qua SubmittedAt = null và DB tự gán now() cho lượt in_progress.
                // Lưu qua EF thì luôn gán SubmittedAt rõ ràng (null khi đang làm, thời điểm nộp khi submitted).

                entity.Property(e => e.StartedAt)
                      .HasDefaultValueSql("now()");

                entity.Property(e => e.QuestionOrder)
                      .HasColumnType("jsonb");

                entity.HasMany(e => e.Answers)
                      .WithOne(a => a.Attempt)
                      .HasForeignKey(a => a.AttemptId)
                      .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<UserQuizAttemptAnswer>(entity =>
            {
                entity.ToTable("user_quiz_attempt_answers", tb => tb.ExcludeFromMigrations());

                entity.HasKey(e => e.Id);

                entity.Property(e => e.Id)
                      .UseIdentityAlwaysColumn();

                entity.HasIndex(e => new { e.AttemptId, e.QuestionKey })
                      .HasDatabaseName("uq_attempt_answers_key")
                      .IsUnique();

                entity.Property(e => e.UserAnswer)
                      .HasColumnType("jsonb");

                entity.Property(e => e.QuestionSnapshot)
                      .HasColumnType("jsonb");

                entity.Property(e => e.AnsweredAt)
                      .HasDefaultValueSql("now()");
            });
        }

        // ─────────────────────────────────────────────────────────────
        // 9. quizzes, questions, quiz_questions
        //    (supabase/migrations/20261111141500_learning_catalog_and_quizzes.sql)
        // ─────────────────────────────────────────────────────────────
        private static void ConfigureQuizzes(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<Quiz>(entity =>
            {
                entity.ToTable("quizzes", tb => tb.ExcludeFromMigrations());

                entity.HasKey(e => e.Id);

                entity.Property(e => e.Id)
                      .HasDefaultValueSql("gen_random_uuid()");

                entity.HasIndex(e => e.Slug)
                      .IsUnique();

                entity.Property(e => e.CreatedAt)
                      .HasDefaultValueSql("now()");

                entity.Property(e => e.UpdatedAt)
                      .HasDefaultValueSql("now()");

                entity.HasMany(e => e.Questions)
                      .WithOne(q => q.Quiz)
                      .HasForeignKey(q => q.QuizId)
                      .OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<Question>(entity =>
            {
                entity.ToTable("questions", tb => tb.ExcludeFromMigrations());

                entity.HasKey(e => e.Id);

                entity.Property(e => e.Id)
                      .HasDefaultValueSql("gen_random_uuid()");

                entity.Property(e => e.Options)
                      .HasColumnType("jsonb");

                entity.Property(e => e.CorrectAnswers)
                      .HasColumnType("jsonb");

                entity.Property(e => e.CreatedAt)
                      .HasDefaultValueSql("now()");

                entity.Property(e => e.UpdatedAt)
                      .HasDefaultValueSql("now()");
            });

            modelBuilder.Entity<QuizQuestion>(entity =>
            {
                entity.ToTable("quiz_questions", tb => tb.ExcludeFromMigrations());

                // Composite PK
                entity.HasKey(e => new { e.QuizId, e.QuestionId });

                entity.HasIndex(e => new { e.QuizId, e.QuestionNo })
                      .HasDatabaseName("uq_quiz_questions_no")
                      .IsUnique();

                entity.HasIndex(e => new { e.QuizId, e.QuestionKey })
                      .HasDatabaseName("uq_quiz_questions_key")
                      .IsUnique();

                entity.HasOne(e => e.Question)
                      .WithMany()
                      .HasForeignKey(e => e.QuestionId)
                      .OnDelete(DeleteBehavior.Restrict);
            });
        }

        // =================================================================
        // SaveChanges 
        // =================================================================

        public override int SaveChanges(bool acceptAllChangesOnSuccess)
        {
            OnBeforeSaving();
            return base.SaveChanges(acceptAllChangesOnSuccess);
        }

        public override Task<int> SaveChangesAsync(
            bool acceptAllChangesOnSuccess,
            CancellationToken cancellationToken = default)
        {
            OnBeforeSaving();
            return base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
        }

        /// 
        /// Gán timestamp và row_version trước khi lưu, thay thế
        /// 
        private void OnBeforeSaving()
        {
            var now = DateTimeOffset.UtcNow;

            // ── Profile: created_at (immutable), updated_at, row_version ──
            foreach (var entry in ChangeTracker.Entries<Profile>())
            {
                switch (entry.State)
                {
                    case EntityState.Added:
                        entry.Entity.CreatedAt = now;
                        entry.Entity.UpdatedAt = now;
                        entry.Entity.RowVersion = 1;
                        break;

                    case EntityState.Modified:
                        // Bảo vệ trường bất biến: Id và CreatedAt
                        entry.Property(e => e.Id).IsModified = false;
                        entry.Property(e => e.CreatedAt).IsModified = false;
                        entry.Entity.UpdatedAt = now;
                        entry.Entity.RowVersion++;
                        break;
                }
            }

            // ── UserSetting: updated_at ──
            foreach (var entry in ChangeTracker.Entries<UserSetting>()
                .Where(e => e.State is EntityState.Added or EntityState.Modified))
            {
                entry.Entity.UpdatedAt = now;
            }

            // ── UserAiApiKey: created_at (immutable), updated_at ──
            foreach (var entry in ChangeTracker.Entries<UserAiApiKey>())
            {
                switch (entry.State)
                {
                    case EntityState.Added:
                        entry.Entity.CreatedAt = now;
                        entry.Entity.UpdatedAt = now;
                        break;

                    case EntityState.Modified:
                        entry.Property(e => e.CreatedAt).IsModified = false;
                        entry.Entity.UpdatedAt = now;
                        break;
                }
            }

            // ── UserLearningProfile: updated_at ──
            foreach (var entry in ChangeTracker.Entries<UserLearningProfile>()
                .Where(e => e.State is EntityState.Added or EntityState.Modified))
            {
                entry.Entity.UpdatedAt = now;
            }

            // ── UserStat: updated_at ──
            foreach (var entry in ChangeTracker.Entries<UserStat>()
                .Where(e => e.State is EntityState.Added or EntityState.Modified))
            {
                entry.Entity.UpdatedAt = now;
            }

            // ── Quiz / Question: updated_at (DB cũng có trigger set_updated_at) ──
            foreach (var entry in ChangeTracker.Entries<Quiz>()
                .Where(e => e.State == EntityState.Modified))
            {
                entry.Property(e => e.CreatedAt).IsModified = false;
                entry.Entity.UpdatedAt = now;
            }

            foreach (var entry in ChangeTracker.Entries<Question>()
                .Where(e => e.State == EntityState.Modified))
            {
                entry.Property(e => e.CreatedAt).IsModified = false;
                entry.Entity.UpdatedAt = now;
            }

            // ── UserAchievement: awarded_at khi thêm mới ──
            foreach (var entry in ChangeTracker.Entries<UserAchievement>()
                .Where(e => e.State == EntityState.Added))
            {
                if (entry.Entity.AwardedAt == default)
                    entry.Entity.AwardedAt = now;
            }
        }
    }
}
