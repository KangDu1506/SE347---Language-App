using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Json.Schema;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SE347.Data;
using SE347.DTOs.Quiz;

namespace SE347.Tests
{
    public class QuizImportEndpointsTests : IClassFixture<LessonApiFactory>
    {
        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

        private readonly LessonApiFactory _factory;

        public QuizImportEndpointsTests(LessonApiFactory factory)
        {
            _factory = factory;
        }

        private async Task<(HttpClient Client, Guid UserId)> NewAuthorAsync()
        {
            var userId = await _factory.CreateUserAsync();
            return (_factory.CreateClientFor(userId), userId);
        }

        private static MultipartFormDataContent MakeMultipart(params (string FileName, byte[] Bytes, string MediaType)[] files)
        {
            var content = new MultipartFormDataContent();
            foreach (var (fileName, bytes, mediaType) in files)
            {
                var part = new ByteArrayContent(bytes);
                part.Headers.ContentType = MediaTypeHeaderValue.Parse(mediaType);
                content.Add(part, "files", fileName);
            }
            return content;
        }

        [Fact]
        public async Task ImportEndpoints_RequireLogin()
        {
            var client = _factory.CreateClientFor(null);

            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/quizzes/import/templates/json")).StatusCode);
            using var form = MakeMultipart(("sample.json", Encoding.UTF8.GetBytes("{}"), "application/json"));
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsync("/api/quizzes/import/parse", form)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/quizzes/import/validate", new { }, Json)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/quizzes/import/commit", new { quizzes = Array.Empty<object>() }, Json)).StatusCode);
        }

        [Fact]
        public async Task CheckedInTemplates_MatchSchemaAndFiles_AndRoundTripParseWithAll5Questions()
        {
            var env = _factory.Services.GetRequiredService<IWebHostEnvironment>();
            var jsonTemplatePath = Path.Combine(env.ContentRootPath, "Storage", "QuizImportTemplates", "wordfox-quiz-template.json");
            var mdTemplatePath = Path.Combine(env.ContentRootPath, "Storage", "QuizImportTemplates", "wordfox-quiz-template.md");
            var schemaPath = Path.Combine(env.ContentRootPath, "Storage", "LessonTemplate", "schemas", "QuizImport.schema.json");

            Assert.True(File.Exists(jsonTemplatePath));
            Assert.True(File.Exists(mdTemplatePath));
            Assert.True(File.Exists(schemaPath));

            var diskJsonBytes = await File.ReadAllBytesAsync(jsonTemplatePath);
            var diskMdBytes = await File.ReadAllBytesAsync(mdTemplatePath);

            // Downloadable JSON template must omit local $schema and pass QuizImport.schema.json strictly.
            var diskJsonText = Encoding.UTF8.GetString(diskJsonBytes);
            Assert.DoesNotContain("\"$schema\"", diskJsonText);

            var schema = JsonSchema.FromFile(schemaPath, new BuildOptions { SchemaRegistry = new SchemaRegistry() });
            using (var doc = JsonDocument.Parse(diskJsonText))
            {
                var eval = schema.Evaluate(doc.RootElement, new EvaluationOptions
                {
                    OutputFormat = OutputFormat.List,
                    RequireFormatValidation = true
                });
                Assert.True(eval.IsValid);
            }

            var (client, _) = await NewAuthorAsync();

            var jsonResp = await client.GetAsync("/api/quizzes/import/templates/json");
            var mdResp = await client.GetAsync("/api/quizzes/import/templates/md");
            var xlsxResp = await client.GetAsync("/api/quizzes/import/templates/xlsx");
            var csvResp = await client.GetAsync("/api/quizzes/import/templates/csv");
            var txtResp = await client.GetAsync("/api/quizzes/import/templates/txt");

            Assert.Equal(HttpStatusCode.OK, jsonResp.StatusCode);
            Assert.Equal(HttpStatusCode.OK, mdResp.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, xlsxResp.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, csvResp.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, txtResp.StatusCode);

            var downloadedJson = await jsonResp.Content.ReadAsByteArrayAsync();
            var downloadedMd = await mdResp.Content.ReadAsByteArrayAsync();
            Assert.Equal(diskJsonBytes, downloadedJson);
            Assert.Equal(diskMdBytes, downloadedMd);

            using var multipart = MakeMultipart(
                ("wordfox-quiz-template.json", downloadedJson, "application/json"),
                ("wordfox-quiz-template.md", downloadedMd, "text/markdown"));

            using var parseResponse = await client.PostAsync("/api/quizzes/import/parse", multipart);
            Assert.Equal(HttpStatusCode.OK, parseResponse.StatusCode);

            var parsed = await parseResponse.Content.ReadFromJsonAsync<QuizImportParseResponseDto>(Json);
            Assert.NotNull(parsed);
            Assert.Empty(parsed.Errors);
            Assert.Equal(2, parsed.Items.Count);
            Assert.Equal(["json", "md"], parsed.Items.Select(i => i.SourceFormat).ToArray());

            foreach (var item in parsed.Items)
            {
                Assert.Equal("Daily English Essentials Check", item.Quiz.Title);
                Assert.Equal("A2", item.Quiz.CefrLevel);
                Assert.Equal("vocabulary", item.Quiz.Category);
                Assert.NotNull(item.Quiz.Questions);
                Assert.Equal(5, item.Quiz.Questions.Count);
                Assert.Equal(
                    ["single-choice", "multiple-choice", "true-false", "fill-in-the-blank", "fill-in-the-blank"],
                    item.Quiz.Questions.Select(q => q.Type ?? string.Empty).ToArray());

                // Question 4: fill-in-the-blank without word bank
                Assert.Null(item.Quiz.Questions[3].Options);
                Assert.Equal(["goes", "morning"], item.Quiz.Questions[3].Answer);

                // Question 5: fill-in-the-blank WITH optional word bank
                Assert.Equal(["take", "review", "sleep", "drink"], item.Quiz.Questions[4].Options);
                Assert.Equal(["take", "review"], item.Quiz.Questions[4].Answer);
            }
        }

        [Fact]
        public async Task Parse_SupportsJsonArray_AndStrictlyRejectsUnknownFieldsLockedXlsxAndInvalidData()
        {
            var (client, _) = await NewAuthorAsync();

            var validJsonBytes = await client.GetByteArrayAsync("/api/quizzes/import/templates/json");
            var validJsonText = Encoding.UTF8.GetString(validJsonBytes);

            // Multi-quiz JSON array + optional $schema property
            var validArrayJson = Encoding.UTF8.GetBytes($"[{validJsonText}, {validJsonText}]");

            var jsonWithUnknownKey = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
            {
                title = "Extra Field Quiz",
                unknownExtra = true,
                questions = new[]
                {
                    new { id = "1", type = "true-false", question = "Sky is blue.", answer = new[] { "true" } }
                }
            }));

            var jsonWithKebabCase = Encoding.UTF8.GetBytes(
                "{\"title\":\"Kebab Quiz\",\"pass-score\":60,\"questions\":[{\"id\":\"1\",\"type\":\"true-false\",\"question\":\"Test.\",\"answer\":[\"true\"]}]}");

            var mdWithUnknownFrontmatter = Encoding.UTF8.GetBytes(
                "---\ntitle: Bad MD\nunknownMeta: oops\n---\n\n## Question 1\ntype: true-false\nquestion: Test.\nanswer: true\n");

            var invalidQuizData = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
            {
                title = "Bad Blanks Quiz",
                cefrLevel = "A2",
                questions = new[]
                {
                    new
                    {
                        id = "1",
                        type = "fill-in-the-blank",
                        question = "Only one <blank> here.",
                        answer = new[] { "one", "two" }
                    }
                }
            }));

            using var multipart = MakeMultipart(
                ("notes.txt", Encoding.UTF8.GetBytes("hello"), "text/plain"),
                ("sheet.csv", Encoding.UTF8.GetBytes("a,b\n1,2"), "text/csv"),
                ("locked.xlsx", [0x50, 0x4B, 0x03, 0x04, 0x00], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
                ("broken.json", Encoding.UTF8.GetBytes("{ broken json"), "application/json"),
                ("readme.md", Encoding.UTF8.GetBytes("# Just a README without frontmatter"), "text/markdown"),
                ("extra-key.json", jsonWithUnknownKey, "application/json"),
                ("kebab.json", jsonWithKebabCase, "application/json"),
                ("bad-meta.md", mdWithUnknownFrontmatter, "text/markdown"),
                ("bad-blanks.json", invalidQuizData, "application/json"),
                ("bulk.json", validArrayJson, "application/json"));

            using var response = await client.PostAsync("/api/quizzes/import/parse", multipart);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            var parsed = await response.Content.ReadFromJsonAsync<QuizImportParseResponseDto>(Json);
            Assert.NotNull(parsed);
            Assert.Equal(2, parsed.Items.Count);
            Assert.All(parsed.Items, i => Assert.Equal("bulk.json", i.SourceFileName));

            Assert.Equal(9, parsed.Errors.Count);
            Assert.Contains(parsed.Errors, e => e.FileName == "notes.txt" && e.Code == "unsupported_file_type");
            Assert.Contains(parsed.Errors, e => e.FileName == "sheet.csv" && e.Code == "unsupported_file_type");
            Assert.Contains(parsed.Errors, e => e.FileName == "locked.xlsx" && e.Code == "format_temporarily_locked");
            Assert.Contains(parsed.Errors, e => e.FileName == "broken.json" && e.Code == "invalid_json");
            Assert.Contains(parsed.Errors, e => e.FileName == "readme.md" && e.Code == "invalid_markdown");
            Assert.Contains(parsed.Errors, e => e.FileName == "extra-key.json" && e.Code == "validation_failed");
            Assert.Contains(parsed.Errors, e => e.FileName == "kebab.json" && e.Code == "validation_failed");
            Assert.Contains(parsed.Errors, e => e.FileName == "bad-meta.md" && e.Code == "validation_failed");

            var blanksErr = Assert.Single(parsed.Errors, e => e.FileName == "bad-blanks.json");
            Assert.Equal("validation_failed", blanksErr.Code);
            Assert.NotNull(blanksErr.FieldErrors);
            Assert.True(blanksErr.FieldErrors.ContainsKey("questions[0].answer"));
        }

        [Fact]
        public async Task ValidateAndCommit_PersistsMultipleQuizzes_AndRejectsInvalidBatchAtomically()
        {
            var (client, userId) = await NewAuthorAsync();

            var validJson = await client.GetByteArrayAsync("/api/quizzes/import/templates/json");
            using var parseForm = MakeMultipart(("a.json", validJson, "application/json"));
            var parseResp = await client.PostAsync("/api/quizzes/import/parse", parseForm);
            var parsed = (await parseResp.Content.ReadFromJsonAsync<QuizImportParseResponseDto>(Json))!;
            var baseQuiz = parsed.Items[0].Quiz;

            // Edit draft & validate via /import/validate
            var editedQuiz = baseQuiz with { Title = "Edited Imported Quiz 1", CefrLevel = "b1" };
            var validateOk = await client.PostAsJsonAsync("/api/quizzes/import/validate", editedQuiz, Json);
            Assert.Equal(HttpStatusCode.OK, validateOk.StatusCode);
            var normalized = (await validateOk.Content.ReadFromJsonAsync<QuizUpsertRequest>(Json))!;
            Assert.Equal("B1", normalized.CefrLevel);

            var validateBad = await client.PostAsJsonAsync("/api/quizzes/import/validate", editedQuiz with { Title = "" }, Json);
            Assert.Equal(HttpStatusCode.BadRequest, validateBad.StatusCode);

            // Atomic rejection: 1 valid + 1 invalid commits zero quizzes
            var badCommit = await client.PostAsJsonAsync("/api/quizzes/import/commit", new QuizImportCommitRequest(
            [
                normalized,
                normalized with { Title = "" }
            ]), Json);
            Assert.Equal(HttpStatusCode.BadRequest, badCommit.StatusCode);

            using (var scope = _factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
                Assert.Equal(0, await db.Quizzes.CountAsync(q => q.CreatorId == userId));
            }

            // Valid batch commit persists both quizzes
            var secondQuiz = normalized with { Title = "Edited Imported Quiz 2" };
            var commitOk = await client.PostAsJsonAsync("/api/quizzes/import/commit", new QuizImportCommitRequest([normalized, secondQuiz]), Json);
            Assert.Equal(HttpStatusCode.Created, commitOk.StatusCode);

            var committed = (await commitOk.Content.ReadFromJsonAsync<QuizImportCommitResponseDto>(Json))!;
            Assert.Equal(2, committed.CreatedCount);
            Assert.Equal(2, committed.Created.Count);
            Assert.NotEqual(committed.Created[0].Slug, committed.Created[1].Slug);

            var mine = await client.GetFromJsonAsync<PagedResultDto<QuizListItemDto>>("/api/quizzes?scope=mine", Json);
            Assert.NotNull(mine);
            Assert.Equal(2, mine.Total);
            Assert.Contains(mine.Items, i => i.Title == "Edited Imported Quiz 1");
            Assert.Contains(mine.Items, i => i.Title == "Edited Imported Quiz 2");
        }

        [Fact]
        public async Task RazorPages_RenderChoicePopupAndImportPageWithLiveTemplatesCopyAndLockedXlsx()
        {
            using var appFactory = _factory.WithWebHostBuilder(builder =>
                builder.ConfigureTestServices(services =>
                    services.AddDataProtection().UseEphemeralDataProtectionProvider()));
            using var client = appFactory.CreateClient();

            using var practiceResp = await client.GetAsync("/PracticeTest");
            Assert.Equal(HttpStatusCode.OK, practiceResp.StatusCode);
            var practiceHtml = await practiceResp.Content.ReadAsStringAsync();
            Assert.Contains("data-create-quiz-trigger", practiceHtml);
            Assert.Contains("data-create-quiz-dialog", practiceHtml);
            Assert.Contains("href=\"/CreateQuiz\"", practiceHtml);
            Assert.Contains("href=\"/CreateQuiz/Import\"", practiceHtml);
            Assert.Contains(".json", practiceHtml);
            Assert.Contains(".md", practiceHtml);
            Assert.Contains("trial-format-chip--locked", practiceHtml);

            using var importReq = new HttpRequestMessage(HttpMethod.Get, "/CreateQuiz/Import");
            importReq.Headers.Add("Cookie", "se347.language=en");
            using var importResp = await client.SendAsync(importReq);
            Assert.Equal(HttpStatusCode.OK, importResp.StatusCode);
            var importHtml = WebUtility.HtmlDecode(await importResp.Content.ReadAsStringAsync());

            Assert.Contains("<html lang=\"en\">", importHtml);
            Assert.Contains("Import tests from files · Wordfox", importHtml);
            Assert.Contains("data-allow-xlsx=\"false\"", importHtml);
            Assert.Contains("role=\"tablist\"", importHtml);
            Assert.Contains("data-template-tab=\"json\"", importHtml);
            Assert.Contains("data-template-tab=\"md\"", importHtml);
            Assert.Contains("data-template-tab=\"xlsx\"", importHtml);
            Assert.Contains("data-template-panel=\"json\"", importHtml);
            Assert.Contains("data-template-panel=\"md\"", importHtml);
            Assert.Contains("data-template-panel=\"xlsx\"", importHtml);
            Assert.Contains("data-download-template=\"json\"", importHtml);
            Assert.Contains("data-download-template=\"md\"", importHtml);
            Assert.Contains("data-copy-template=\"json\"", importHtml);
            Assert.Contains("data-copy-template=\"md\"", importHtml);
            Assert.DoesNotContain("data-download-template=\"xlsx\"", importHtml);
            Assert.Contains("data-locked-template=\"xlsx\"", importHtml);
            Assert.Contains("Coming soon", importHtml);
            Assert.Contains("After dinner, we <blank> a short walk", importHtml);
            Assert.Contains("data-upload-trigger", importHtml);
            Assert.Contains("accept=\".json,.md,application/json,text/markdown\"", importHtml);
            Assert.Contains("data-staged-list", importHtml);
            Assert.Contains("data-card-edit", importHtml);
            Assert.Contains("data-card-remove", importHtml);
            Assert.Contains("data-confirm-add", importHtml);
            Assert.Contains("data-cancel-remove-all", importHtml);

            // Ensure /CreateQuiz and /CreateQuiz/{id} still resolve cleanly to CreateQuiz.cshtml
            using var createResp = await client.GetAsync("/CreateQuiz");
            Assert.Equal(HttpStatusCode.OK, createResp.StatusCode);
            Assert.Contains("class=\"create-quiz-page\"", await createResp.Content.ReadAsStringAsync());

            var sampleId = Guid.NewGuid();
            using var editResp = await client.GetAsync($"/CreateQuiz/{sampleId}");
            Assert.Equal(HttpStatusCode.OK, editResp.StatusCode);
            Assert.Contains($"data-quiz-id=\"{sampleId}\"", await editResp.Content.ReadAsStringAsync());
        }
    }
}
