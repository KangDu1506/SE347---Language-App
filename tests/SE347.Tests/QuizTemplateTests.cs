using System.Text.Json;
using Json.Schema;
using SE347.DTOs.Lesson;
using SE347.DTOs.Progress;
using SE347.Services;

namespace SE347.Tests
{
    /// <summary>
    /// S3-22: bộ đề thi thử mẫu trong Storage/QuizTemplate (đồng bộ lên DB bằng supabase/sync-templates.js)
    /// đúng QuizConfig.schema.json + QuizContent.schema.json và chấm được bằng LearningResultService.Grade.
    /// </summary>
    public class QuizTemplateTests
    {
        private static readonly string RepoRoot = FindRepoRoot();
        private static readonly string QuizRoot = Path.Combine(RepoRoot, "Storage", "QuizTemplate");
        private static readonly string SchemaRoot = Path.Combine(RepoRoot, "Storage", "LessonTemplate", "schemas");
        private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

        // Registry riêng: LessonTemplateValidator đã đăng ký cùng $id vào registry toàn cục (không cho ghi đè)
        private static readonly Lazy<(JsonSchema Config, JsonSchema Content)> Schemas = new(() =>
        {
            var options = new BuildOptions { SchemaRegistry = new SchemaRegistry() };
            return (
                JsonSchema.FromText(File.ReadAllText(Path.Combine(SchemaRoot, "QuizConfig.schema.json")), options),
                JsonSchema.FromText(File.ReadAllText(Path.Combine(SchemaRoot, "QuizContent.schema.json")), options));
        });

        private static string FindRepoRoot()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "SE347.csproj")))
            {
                dir = dir.Parent;
            }

            return dir?.FullName ?? throw new InvalidOperationException("Không tìm thấy thư mục chứa SE347.csproj.");
        }

        public static TheoryData<string> QuizFolders()
        {
            var data = new TheoryData<string>();
            foreach (var dir in Directory.GetDirectories(QuizRoot).OrderBy(d => d, StringComparer.Ordinal))
            {
                data.Add(Path.GetFileName(dir));
            }

            return data;
        }

        private static JsonElement Load(string file) => JsonDocument.Parse(File.ReadAllText(file)).RootElement;

        private static void AssertValid(JsonSchema schema, JsonElement json, string file)
        {
            var result = schema.Evaluate(json, new EvaluationOptions { OutputFormat = OutputFormat.List, RequireFormatValidation = true });
            var errors = (result.Details ?? []).Where(d => d.Errors is { Count: > 0 })
                .SelectMany(d => d.Errors!.Select(e => $"{d.InstanceLocation}: {e.Value}"));
            Assert.True(result.IsValid, $"{file} sai schema: {string.Join("; ", errors)}");
        }

        [Theory]
        [MemberData(nameof(QuizFolders))]
        public void Quiz_MatchesSchemas_AndIdEqualsFolder(string folder)
        {
            var configFile = Path.Combine(QuizRoot, folder, "config.json");
            var config = Load(configFile);
            AssertValid(Schemas.Value.Config, config, configFile);
            Assert.Equal(folder, config.GetProperty("id").GetString());

            var questionsFile = Path.Combine(QuizRoot, folder, config.GetProperty("questions").GetString()!);
            AssertValid(Schemas.Value.Content, Load(questionsFile), questionsFile);
        }

        [Theory]
        [MemberData(nameof(QuizFolders))]
        public void Quiz_AnswersAreGradable_AndConsistent(string folder)
        {
            var config = Load(Path.Combine(QuizRoot, folder, "config.json"));
            var questions = JsonSerializer.Deserialize<List<LessonQuizQuestionDto>>(
                File.ReadAllText(Path.Combine(QuizRoot, folder, config.GetProperty("questions").GetString()!)), Json)!;

            Assert.NotEmpty(questions);
            Assert.Equal(questions.Count, questions.Select(q => q.Id).Distinct().Count());
            foreach (var q in questions)
            {
                switch (q.Type)
                {
                    case LessonQuizQuestionType.SingleChoice:
                    case LessonQuizQuestionType.MultipleChoice:
                        Assert.All(q.Answers, a => Assert.Contains(a, q.Options));
                        break;
                    case LessonQuizQuestionType.FillInTheBlank:
                        var blanks = (q.Question.Length - q.Question.Replace(LessonQuizQuestionDto.BlankMarker, "").Length) / LessonQuizQuestionDto.BlankMarker.Length;
                        Assert.True(blanks == q.Answers.Count, $"{folder} câu {q.Id}: {blanks} chỗ trống nhưng {q.Answers.Count} đáp án");
                        break;
                }
            }

            // Trả lời đúng đáp án → chấm 100% bằng chính grader của server
            var error = LearningResultService.Grade(questions,
                questions.Select(q => new QuizAnswerDto(q.Id, q.Answers.Cast<string?>().ToList())).ToList(), out var results);
            Assert.Null(error);
            Assert.All(results, r => Assert.True(r.IsCorrect, $"{folder} câu {r.QuestionId} không chấm đúng với đáp án của chính nó"));
        }

        [Fact]
        public void QuizSet_CoversTask_TimedAndUntimed_AllQuestionTypes_AtLeastThreeQuizzes()
        {
            var configs = Directory.GetDirectories(QuizRoot).Select(d => Load(Path.Combine(d, "config.json"))).ToList();
            Assert.True(configs.Count >= 3);
            Assert.Contains(configs, c => c.TryGetProperty("time-limit-seconds", out _));
            Assert.Contains(configs, c => !c.TryGetProperty("time-limit-seconds", out _));

            foreach (var dir in Directory.GetDirectories(QuizRoot))
            {
                var types = Load(Path.Combine(dir, "questions.json")).EnumerateArray().Select(q => q.GetProperty("type").GetString()).ToHashSet();
                Assert.True(types.SetEquals(["single-choice", "multiple-choice", "true-false", "fill-in-the-blank"]),
                    $"{Path.GetFileName(dir)} thiếu dạng câu: {string.Join(",", types)}");
            }
        }
    }
}
