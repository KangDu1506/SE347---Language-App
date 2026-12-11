using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using SE347.DTOs.Lesson;
using SE347.DTOs.Quiz;
using SE347.Models;

namespace SE347.Services
{
    /// <summary>Đề đã kiểm tra và chuẩn hóa (trim, mặc định), sẵn sàng ghi xuống DB.</summary>
    public sealed record NormalizedQuiz(
        string Title,
        string Description,
        string? Slug,
        string? Category,
        string? Topic,
        string? CefrLevel,
        string Visibility,
        int? TimeLimitSeconds,
        short PassScore,
        bool ShuffleQuestions,
        bool ShuffleAnswers,
        bool ShowResultsImmediately,
        bool AllowRetake,
        bool ShowExplanations,
        bool IsPublished,
        IReadOnlyList<NormalizedQuestion> Questions);

    public sealed record NormalizedQuestion(
        string Key,
        string Type,
        string Prompt,
        IReadOnlyList<string>? Options,
        IReadOnlyList<string> Answers,
        string Explanation,
        string Translation);

    /// <summary>
    /// Kiểm tra body tạo / sửa đề theo QuizContent.schema.json và constraint bảng quizzes / questions
    /// (ck_quizzes_*, ck_questions_*). Lỗi trả theo đường dẫn field (vd "questions[2].answer").
    /// </summary>
    public static partial class QuizUpsertValidator
    {
        public const int MaxTitleLength = 200;
        public const int MaxDescriptionLength = 2000;
        public const int MaxTopicLength = 100;
        public const int MaxSlugLength = 100;
        public const int MinTimeLimitSeconds = 30;
        public const int MaxTimeLimitSeconds = 4 * 60 * 60;
        public const int MaxQuestions = 100;
        public const int MaxPromptLength = 2000;
        public const int MinOptions = 2;
        public const int MaxOptions = 10;
        public const int MaxChoiceLength = 300;
        public const int MaxExplanationLength = 2000;

        public static readonly IReadOnlyList<string> Visibilities =
            [Quiz.VisibilityPrivate, Quiz.VisibilityUnlisted, Quiz.VisibilityPublic];

        public static readonly IReadOnlyList<string> QuestionTypes =
            [Question.TypeSingleChoice, Question.TypeMultipleChoice, Question.TypeTrueFalse, Question.TypeFillInTheBlank];

        [GeneratedRegex("^[1-9][0-9]{0,5}$")]
        private static partial Regex QuestionKeyPattern();

        public static (NormalizedQuiz? Quiz, Dictionary<string, string[]> Errors) Validate(QuizUpsertRequest? request)
        {
            var errors = new Dictionary<string, List<string>>();
            void Add(string field, string message)
            {
                if (!errors.TryGetValue(field, out var list))
                {
                    errors[field] = list = [];
                }
                list.Add(message);
            }

            if (request is null)
            {
                Add("body", "Thiếu nội dung đề thi.");
                return (null, Freeze(errors));
            }

            var title = request.Title?.Trim() ?? string.Empty;
            if (title.Length == 0)
            {
                Add("title", "Tiêu đề không được để trống.");
            }
            else if (title.Length > MaxTitleLength)
            {
                Add("title", $"Tiêu đề tối đa {MaxTitleLength} ký tự.");
            }

            var description = request.Description?.Trim() ?? string.Empty;
            if (description.Length > MaxDescriptionLength)
            {
                Add("description", $"Mô tả tối đa {MaxDescriptionLength} ký tự.");
            }

            string? slug = null;
            if (!string.IsNullOrWhiteSpace(request.Slug))
            {
                slug = request.Slug.Trim().ToLowerInvariant();
                // Slug dạng GUID sẽ bị /api/quizzes/{idOrSlug} hiểu nhầm là id
                if (slug.Length > MaxSlugLength || !LessonIds.IsValid(slug) || Guid.TryParse(slug, out _))
                {
                    Add("slug", "Slug chỉ gồm a-z, 0-9 và dấu '-' (không đứng đầu/cuối, không liền nhau), tối đa 100 ký tự và không phải dạng GUID.");
                }
            }

            string? category = null;
            if (!string.IsNullOrWhiteSpace(request.Category))
            {
                category = request.Category.Trim().ToLowerInvariant();
                if (!LessonCategories.All.Contains(category))
                {
                    Add("category", $"category phải là một trong: {string.Join(", ", LessonCategories.All)}.");
                }
            }

            var topic = string.IsNullOrWhiteSpace(request.Topic) ? null : request.Topic.Trim();
            if (topic is { Length: > MaxTopicLength })
            {
                Add("topic", $"Chủ đề tối đa {MaxTopicLength} ký tự.");
            }

            string? level = null;
            if (!string.IsNullOrWhiteSpace(request.CefrLevel))
            {
                level = request.CefrLevel.Trim().ToUpperInvariant();
                if (!CefrLevels.All.Contains(level))
                {
                    Add("cefrLevel", $"cefrLevel phải là một trong: {string.Join(", ", CefrLevels.All)}.");
                }
            }

            var visibility = string.IsNullOrWhiteSpace(request.Visibility) ? Quiz.VisibilityPrivate : request.Visibility.Trim().ToLowerInvariant();
            if (!Visibilities.Contains(visibility))
            {
                Add("visibility", $"visibility phải là một trong: {string.Join(", ", Visibilities)}.");
            }

            if (request.TimeLimitSeconds is int limit && limit is < MinTimeLimitSeconds or > MaxTimeLimitSeconds)
            {
                Add("timeLimitSeconds", $"Thời gian làm bài phải từ {MinTimeLimitSeconds} đến {MaxTimeLimitSeconds} giây (bỏ trống = không giới hạn).");
            }

            var passScore = request.PassScore ?? 60;
            if (passScore is < 0 or > 100)
            {
                Add("passScore", "Điểm đạt phải từ 0 đến 100.");
            }

            var questions = ValidateQuestions(request.Questions, Add);

            if (errors.Count > 0)
            {
                return (null, Freeze(errors));
            }

            return (new NormalizedQuiz(
                title,
                description,
                slug,
                category,
                topic,
                level,
                visibility,
                request.TimeLimitSeconds,
                (short)passScore,
                request.ShuffleQuestions ?? false,
                request.ShuffleAnswers ?? true,
                request.ShowResultsImmediately ?? true,
                request.AllowRetake ?? true,
                request.ShowExplanations ?? true,
                request.IsPublished ?? true,
                questions), Freeze(errors));
        }

        private static List<NormalizedQuestion> ValidateQuestions(IReadOnlyList<QuizQuestionInput>? input, Action<string, string> add)
        {
            var result = new List<NormalizedQuestion>();
            if (input is null || input.Count == 0)
            {
                add("questions", "Đề thi cần ít nhất 1 câu hỏi.");
                return result;
            }

            if (input.Count > MaxQuestions)
            {
                add("questions", $"Đề thi tối đa {MaxQuestions} câu hỏi.");
                return result;
            }

            var keys = new HashSet<string>(StringComparer.Ordinal);
            for (var i = 0; i < input.Count; i++)
            {
                var path = $"questions[{i}]";
                var q = input[i];
                if (q is null)
                {
                    add(path, "Câu hỏi không được rỗng.");
                    continue;
                }

                var key = string.IsNullOrWhiteSpace(q.Id) ? (i + 1).ToString(CultureInfo.InvariantCulture) : q.Id.Trim();
                if (!QuestionKeyPattern().IsMatch(key))
                {
                    add($"{path}.id", "id câu hỏi phải là số nguyên dương (vd \"1\").");
                }
                else if (!keys.Add(key))
                {
                    add($"{path}.id", $"id câu hỏi \"{key}\" bị trùng.");
                }

                var type = q.Type?.Trim().ToLowerInvariant() ?? string.Empty;
                if (!QuestionTypes.Contains(type))
                {
                    add($"{path}.type", $"type phải là một trong: {string.Join(", ", QuestionTypes)}.");
                    continue;
                }

                var prompt = q.Question?.Trim() ?? string.Empty;
                if (prompt.Length == 0)
                {
                    add($"{path}.question", "Nội dung câu hỏi không được để trống.");
                }
                else if (prompt.Length > MaxPromptLength)
                {
                    add($"{path}.question", $"Nội dung câu hỏi tối đa {MaxPromptLength} ký tự.");
                }

                var options = NormalizeList(q.Options);
                var answers = NormalizeList(q.Answer);

                if (options is not null)
                {
                    if (type == Question.TypeTrueFalse)
                    {
                        add($"{path}.options", "Câu true-false không có options.");
                    }
                    else if (options.Count is < MinOptions or > MaxOptions)
                    {
                        add($"{path}.options", $"Cần từ {MinOptions} đến {MaxOptions} lựa chọn.");
                    }
                    else if (options.Any(o => o.Length == 0 || o.Length > MaxChoiceLength))
                    {
                        add($"{path}.options", $"Lựa chọn không được để trống và tối đa {MaxChoiceLength} ký tự.");
                    }
                    else if (options.Distinct(StringComparer.OrdinalIgnoreCase).Count() != options.Count)
                    {
                        add($"{path}.options", "Các lựa chọn không được trùng nhau.");
                    }
                }

                if (answers is null || answers.Count == 0)
                {
                    add($"{path}.answer", "Cần ít nhất 1 đáp án đúng.");
                }
                else if (answers.Any(a => a.Length == 0 || a.Length > MaxChoiceLength))
                {
                    add($"{path}.answer", $"Đáp án không được để trống và tối đa {MaxChoiceLength} ký tự.");
                }
                else
                {
                    ValidateAnswersByType(type, prompt, options, answers, $"{path}", add);
                }

                var explanation = q.Explanation?.Trim() ?? string.Empty;
                var translation = q.Translation?.Trim() ?? string.Empty;
                if (explanation.Length > MaxExplanationLength)
                {
                    add($"{path}.explanation", $"Giải thích tối đa {MaxExplanationLength} ký tự.");
                }
                if (translation.Length > MaxExplanationLength)
                {
                    add($"{path}.translation", $"Bản dịch tối đa {MaxExplanationLength} ký tự.");
                }

                result.Add(new NormalizedQuestion(key, type, prompt,
                    type == Question.TypeTrueFalse ? null : options,
                    answers ?? [], explanation, translation));
            }

            return result;
        }

        private static void ValidateAnswersByType(string type, string prompt, List<string>? options, List<string> answers,
            string path, Action<string, string> add)
        {
            switch (type)
            {
                case Question.TypeSingleChoice:
                case Question.TypeMultipleChoice:
                    if (options is null)
                    {
                        add($"{path}.options", $"Câu {type} cần từ {MinOptions} lựa chọn trở lên.");
                        return;
                    }

                    if (type == Question.TypeSingleChoice && answers.Count != 1)
                    {
                        add($"{path}.answer", "Câu single-choice chỉ có đúng 1 đáp án.");
                    }

                    if (answers.Distinct(StringComparer.OrdinalIgnoreCase).Count() != answers.Count)
                    {
                        add($"{path}.answer", "Đáp án không được trùng nhau.");
                    }

                    if (answers.Any(a => !options.Contains(a, StringComparer.OrdinalIgnoreCase)))
                    {
                        add($"{path}.answer", "Mỗi đáp án phải là một trong các lựa chọn.");
                    }
                    break;

                case Question.TypeTrueFalse:
                    if (answers.Count != 1 || answers[0] is not ("true" or "false"))
                    {
                        add($"{path}.answer", "Câu true-false chỉ nhận đáp án [\"true\"] hoặc [\"false\"].");
                    }
                    break;

                case Question.TypeFillInTheBlank:
                    var blanks = CountBlanks(prompt);
                    if (blanks == 0)
                    {
                        add($"{path}.question", $"Câu fill-in-the-blank cần ít nhất 1 chỗ trống {LessonQuizQuestionDto.BlankMarker}.");
                    }
                    else if (blanks != answers.Count)
                    {
                        add($"{path}.answer", $"Có {blanks} chỗ trống nhưng có {answers.Count} đáp án (mỗi chỗ trống 1 đáp án, đúng thứ tự).");
                    }
                    break;
            }
        }

        private static int CountBlanks(string prompt)
        {
            var count = 0;
            for (var at = prompt.IndexOf(LessonQuizQuestionDto.BlankMarker, StringComparison.Ordinal);
                 at >= 0;
                 at = prompt.IndexOf(LessonQuizQuestionDto.BlankMarker, at + 1, StringComparison.Ordinal))
            {
                count++;
            }

            return count;
        }

        private static List<string>? NormalizeList(IReadOnlyList<string>? values) =>
            values?.Select(v => v?.Trim() ?? string.Empty).ToList();

        private static Dictionary<string, string[]> Freeze(Dictionary<string, List<string>> errors) =>
            errors.ToDictionary(e => e.Key, e => e.Value.ToArray());

        // ── Slug tự sinh ────────────────────────────────────────────

        /// <summary>Slug từ tiêu đề (bỏ dấu tiếng Việt) + đuôi ngẫu nhiên 6 ký tự, vd "thi-thu-a1-3f9k2c".</summary>
        public static string GenerateSlug(string title)
        {
            var folded = title.Replace('đ', 'd').Replace('Đ', 'D').Normalize(NormalizationForm.FormD);
            var builder = new StringBuilder(folded.Length);
            var lastDash = true;
            foreach (var c in folded)
            {
                if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark)
                {
                    continue;
                }

                var lower = char.ToLowerInvariant(c);
                if (lower is >= 'a' and <= 'z' or >= '0' and <= '9')
                {
                    builder.Append(lower);
                    lastDash = false;
                }
                else if (!lastDash)
                {
                    builder.Append('-');
                    lastDash = true;
                }
            }

            var stem = builder.ToString().Trim('-');
            if (stem.Length > 80)
            {
                stem = stem[..80].TrimEnd('-');
            }

            var suffix = Convert.ToHexString(Guid.NewGuid().ToByteArray())[..6].ToLowerInvariant();
            return stem.Length == 0 ? $"quiz-{suffix}" : $"{stem}-{suffix}";
        }
    }
}
