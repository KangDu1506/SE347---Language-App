using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using Json.Schema;
using SE347.DTOs.Quiz;
using SE347.Models;

namespace SE347.Services
{
    /// <summary>
    /// Đọc các tệp mẫu chuẩn từ Storage/QuizImportTemplates/ (nguồn chân lý duy nhất) và xác thực
    /// tệp bài kiểm tra tải lên theo QuizImport.schema.json + QuizUpsertValidator.
    /// Đặt <see cref="AllowXlsx"/> = true để mở khóa lại định dạng .xlsx.
    /// </summary>
    public sealed partial class QuizImportService : IQuizImportService
    {
        /// <summary>Tạm khóa .xlsx (chỉ cho phép .json và .md). Bật true khi sẵn sàng mở khóa .xlsx.</summary>
        public const bool AllowXlsx = false;

        public const int MaxFilesPerRequest = 20;
        public const long MaxFileBytes = 2 * 1024 * 1024;
        private const long MaxXlsxUncompressedEntryBytes = 10 * 1024 * 1024;
        private const int MaxQuizzesPerFile = 50;

        private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);
        private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);
        private static readonly JsonSerializerOptions CamelJson = new(JsonSerializerDefaults.Web)
        {
            PropertyNameCaseInsensitive = false
        };

        private static readonly HashSet<string> AllowedMarkdownFrontmatterKeys = new(StringComparer.Ordinal)
        {
            "title",
            "description",
            "slug",
            "category",
            "topic",
            "cefrLevel",
            "visibility",
            "timeLimitSeconds",
            "passScore",
            "shuffleQuestions",
            "shuffleAnswers",
            "showResultsImmediately",
            "allowRetake",
            "showExplanations",
            "isPublished"
        };

        private static readonly HashSet<string> AggregateSchemaKeywords =
        [
            "properties", "items", "allOf", "anyOf", "oneOf", "$ref", "then"
        ];

        private static readonly Regex InsideIfOrNot = new("(^|/)(if|not)(/|$)", RegexOptions.Compiled);

        private static readonly XNamespace SpreadsheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
        private static readonly XNamespace OfficeRelNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
        private static readonly XNamespace PackageRelNs = "http://schemas.openxmlformats.org/package/2006/relationships";
        private static readonly XNamespace ContentTypesNs = "http://schemas.openxmlformats.org/package/2006/content-types";

        private static readonly XmlReaderSettings SafeXmlSettings = new()
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            IgnoreComments = true,
            IgnoreProcessingInstructions = true,
            MaxCharactersInDocument = MaxXlsxUncompressedEntryBytes
        };

        private readonly string _templatesDirectory;
        private readonly string _schemaPath;
        private readonly Lazy<JsonSchema> _importSchema;
        private readonly Lazy<QuizImportTemplateFile> _jsonTemplate;
        private readonly Lazy<QuizImportTemplateFile> _mdTemplate;
        private readonly Lazy<QuizImportTemplateFile> _xlsxTemplate;

        public QuizImportService(IWebHostEnvironment environment)
        {
            var root = environment.ContentRootPath;
            _templatesDirectory = Path.Combine(root, "Storage", "QuizImportTemplates");
            _schemaPath = Path.Combine(root, "Storage", "LessonTemplate", "schemas", "QuizImport.schema.json");
            _importSchema = new Lazy<JsonSchema>(() => JsonSchema.FromFile(
                _schemaPath,
                new BuildOptions { SchemaRegistry = new SchemaRegistry() }));
            _jsonTemplate = new Lazy<QuizImportTemplateFile>(LoadJsonTemplate);
            _mdTemplate = new Lazy<QuizImportTemplateFile>(LoadMarkdownTemplate);
            _xlsxTemplate = new Lazy<QuizImportTemplateFile>(BuildXlsxTemplateFromJsonTemplate);
        }

        [GeneratedRegex(@"^##\s+(.+)$")]
        private static partial Regex MarkdownQuestionHeadingPattern();

        [GeneratedRegex(@"^(?:question|q|câu|cau)\s*#?\s*([1-9][0-9]{0,5})\b", RegexOptions.IgnoreCase)]
        private static partial Regex MarkdownHeadingNumberPattern();

        [GeneratedRegex(@"^[-*]\s+\[([ xX])\]\s*(.*)$")]
        private static partial Regex MarkdownCheckboxItemPattern();

        [GeneratedRegex(@"^[-*]\s+(.*)$")]
        private static partial Regex MarkdownBulletItemPattern();

        [GeneratedRegex(@"^([a-zA-Z][a-zA-Z0-9_-]*)\s*:\s*(.*)$")]
        private static partial Regex KeyValueLinePattern();

        [GeneratedRegex(@"^([A-Za-z]+)[0-9]+$")]
        private static partial Regex CellReferencePattern();

        // ── Templates (single source of truth from Storage/QuizImportTemplates/) ──

        public bool IsFormatEnabled(string format) => format?.Trim().ToLowerInvariant() switch
        {
            "json" => true,
            "md" => true,
            "xlsx" => AllowXlsx,
            _ => false
        };

        public QuizImportTemplateFile? GetTemplate(string format) => format?.Trim().ToLowerInvariant() switch
        {
            "json" => _jsonTemplate.Value,
            "md" => _mdTemplate.Value,
            "xlsx" when AllowXlsx => _xlsxTemplate.Value,
            _ => null
        };

        public string? GetTemplateText(string format) => format?.Trim().ToLowerInvariant() switch
        {
            "json" => Utf8NoBom.GetString(_jsonTemplate.Value.Content).TrimEnd(),
            "md" => Utf8NoBom.GetString(_mdTemplate.Value.Content).TrimEnd(),
            _ => null
        };

        private QuizImportTemplateFile LoadJsonTemplate()
        {
            var path = Path.Combine(_templatesDirectory, "wordfox-quiz-template.json");
            var bytes = File.ReadAllBytes(path);
            return new QuizImportTemplateFile(
                "json",
                "wordfox-quiz-template.json",
                "application/json; charset=utf-8",
                bytes);
        }

        private QuizImportTemplateFile LoadMarkdownTemplate()
        {
            var path = Path.Combine(_templatesDirectory, "wordfox-quiz-template.md");
            var bytes = File.ReadAllBytes(path);
            return new QuizImportTemplateFile(
                "md",
                "wordfox-quiz-template.md",
                "text/markdown; charset=utf-8",
                bytes);
        }

        private QuizImportTemplateFile BuildXlsxTemplateFromJsonTemplate()
        {
            var sample = JsonSerializer.Deserialize<QuizUpsertRequest>(_jsonTemplate.Value.Content, CamelJson)
                ?? throw new InvalidOperationException("Failed to deserialize checked-in wordfox-quiz-template.json.");

            var quizRows = new List<string[]>
            {
                new[] { "Field", "Value" },
                new[] { "title", sample.Title ?? string.Empty },
                new[] { "description", sample.Description ?? string.Empty },
                new[] { "category", sample.Category ?? string.Empty },
                new[] { "topic", sample.Topic ?? string.Empty },
                new[] { "cefrLevel", sample.CefrLevel ?? string.Empty },
                new[] { "visibility", sample.Visibility ?? Quiz.VisibilityPrivate },
                new[] { "timeLimitSeconds", sample.TimeLimitSeconds?.ToString(CultureInfo.InvariantCulture) ?? string.Empty },
                new[] { "passScore", sample.PassScore?.ToString(CultureInfo.InvariantCulture) ?? "60" },
                new[] { "shuffleQuestions", BoolText(sample.ShuffleQuestions ?? false) },
                new[] { "shuffleAnswers", BoolText(sample.ShuffleAnswers ?? true) },
                new[] { "showResultsImmediately", BoolText(sample.ShowResultsImmediately ?? true) },
                new[] { "allowRetake", BoolText(sample.AllowRetake ?? true) },
                new[] { "showExplanations", BoolText(sample.ShowExplanations ?? true) },
                new[] { "isPublished", BoolText(sample.IsPublished ?? true) }
            };

            var questionRows = new List<string[]>
            {
                new[] { "id", "type", "question", "options", "answer", "explanation", "translation" }
            };
            foreach (var q in sample.Questions ?? [])
            {
                questionRows.Add(
                [
                    q.Id ?? string.Empty,
                    q.Type ?? string.Empty,
                    q.Question ?? string.Empty,
                    q.Options is { Count: > 0 } ? string.Join(" | ", q.Options) : string.Empty,
                    q.Answer is { Count: > 0 } ? string.Join(" | ", q.Answer) : string.Empty,
                    q.Explanation ?? string.Empty,
                    q.Translation ?? string.Empty
                ]);
            }

            var bytes = CreateXlsxBytes(quizRows, questionRows);
            return new QuizImportTemplateFile(
                "xlsx",
                "wordfox-quiz-template.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                bytes);
        }

        private static byte[] CreateXlsxBytes(IReadOnlyList<string[]> quizRows, IReadOnlyList<string[]> questionRows)
        {
            using var ms = new MemoryStream();
            using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
            {
                WriteZipXml(archive, "[Content_Types].xml", new XDocument(
                    new XDeclaration("1.0", "UTF-8", "yes"),
                    new XElement(ContentTypesNs + "Types",
                        new XElement(ContentTypesNs + "Default",
                            new XAttribute("Extension", "rels"),
                            new XAttribute("ContentType", "application/vnd.openxmlformats-package.relationships+xml")),
                        new XElement(ContentTypesNs + "Default",
                            new XAttribute("Extension", "xml"),
                            new XAttribute("ContentType", "application/xml")),
                        new XElement(ContentTypesNs + "Override",
                            new XAttribute("PartName", "/xl/workbook.xml"),
                            new XAttribute("ContentType", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml")),
                        new XElement(ContentTypesNs + "Override",
                            new XAttribute("PartName", "/xl/styles.xml"),
                            new XAttribute("ContentType", "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml")),
                        new XElement(ContentTypesNs + "Override",
                            new XAttribute("PartName", "/xl/worksheets/sheet1.xml"),
                            new XAttribute("ContentType", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml")),
                        new XElement(ContentTypesNs + "Override",
                            new XAttribute("PartName", "/xl/worksheets/sheet2.xml"),
                            new XAttribute("ContentType", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml")))));

                WriteZipXml(archive, "_rels/.rels", new XDocument(
                    new XDeclaration("1.0", "UTF-8", "yes"),
                    new XElement(PackageRelNs + "Relationships",
                        new XElement(PackageRelNs + "Relationship",
                            new XAttribute("Id", "rId1"),
                            new XAttribute("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"),
                            new XAttribute("Target", "xl/workbook.xml")))));

                WriteZipXml(archive, "xl/workbook.xml", new XDocument(
                    new XDeclaration("1.0", "UTF-8", "yes"),
                    new XElement(SpreadsheetNs + "workbook",
                        new XAttribute(XNamespace.Xmlns + "r", OfficeRelNs.NamespaceName),
                        new XElement(SpreadsheetNs + "sheets",
                            new XElement(SpreadsheetNs + "sheet",
                                new XAttribute("name", "Quiz"),
                                new XAttribute("sheetId", "1"),
                                new XAttribute(OfficeRelNs + "id", "rId1")),
                            new XElement(SpreadsheetNs + "sheet",
                                new XAttribute("name", "Questions"),
                                new XAttribute("sheetId", "2"),
                                new XAttribute(OfficeRelNs + "id", "rId2"))))));

                WriteZipXml(archive, "xl/_rels/workbook.xml.rels", new XDocument(
                    new XDeclaration("1.0", "UTF-8", "yes"),
                    new XElement(PackageRelNs + "Relationships",
                        new XElement(PackageRelNs + "Relationship",
                            new XAttribute("Id", "rId1"),
                            new XAttribute("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"),
                            new XAttribute("Target", "worksheets/sheet1.xml")),
                        new XElement(PackageRelNs + "Relationship",
                            new XAttribute("Id", "rId2"),
                            new XAttribute("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"),
                            new XAttribute("Target", "worksheets/sheet2.xml")),
                        new XElement(PackageRelNs + "Relationship",
                            new XAttribute("Id", "rId3"),
                            new XAttribute("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"),
                            new XAttribute("Target", "styles.xml")))));

                WriteZipXml(archive, "xl/styles.xml", new XDocument(
                    new XDeclaration("1.0", "UTF-8", "yes"),
                    new XElement(SpreadsheetNs + "styleSheet",
                        new XElement(SpreadsheetNs + "fonts", new XAttribute("count", "2"),
                            new XElement(SpreadsheetNs + "font",
                                new XElement(SpreadsheetNs + "sz", new XAttribute("val", "11")),
                                new XElement(SpreadsheetNs + "name", new XAttribute("val", "Calibri"))),
                            new XElement(SpreadsheetNs + "font",
                                new XElement(SpreadsheetNs + "b"),
                                new XElement(SpreadsheetNs + "sz", new XAttribute("val", "11")),
                                new XElement(SpreadsheetNs + "name", new XAttribute("val", "Calibri")))),
                        new XElement(SpreadsheetNs + "fills", new XAttribute("count", "3"),
                            new XElement(SpreadsheetNs + "fill", new XElement(SpreadsheetNs + "patternFill", new XAttribute("patternType", "none"))),
                            new XElement(SpreadsheetNs + "fill", new XElement(SpreadsheetNs + "patternFill", new XAttribute("patternType", "gray125"))),
                            new XElement(SpreadsheetNs + "fill",
                                new XElement(SpreadsheetNs + "patternFill", new XAttribute("patternType", "solid"),
                                    new XElement(SpreadsheetNs + "fgColor", new XAttribute("rgb", "FFFFE873")),
                                    new XElement(SpreadsheetNs + "bgColor", new XAttribute("indexed", "64"))))),
                        new XElement(SpreadsheetNs + "borders", new XAttribute("count", "1"),
                            new XElement(SpreadsheetNs + "border",
                                new XElement(SpreadsheetNs + "left"),
                                new XElement(SpreadsheetNs + "right"),
                                new XElement(SpreadsheetNs + "top"),
                                new XElement(SpreadsheetNs + "bottom"),
                                new XElement(SpreadsheetNs + "diagonal"))),
                        new XElement(SpreadsheetNs + "cellStyleXfs", new XAttribute("count", "1"),
                            new XElement(SpreadsheetNs + "xf", new XAttribute("numFmtId", "0"), new XAttribute("fontId", "0"), new XAttribute("fillId", "0"), new XAttribute("borderId", "0"))),
                        new XElement(SpreadsheetNs + "cellXfs", new XAttribute("count", "2"),
                            new XElement(SpreadsheetNs + "xf", new XAttribute("numFmtId", "0"), new XAttribute("fontId", "0"), new XAttribute("fillId", "0"), new XAttribute("borderId", "0"), new XAttribute("xfId", "0")),
                            new XElement(SpreadsheetNs + "xf", new XAttribute("numFmtId", "0"), new XAttribute("fontId", "1"), new XAttribute("fillId", "2"), new XAttribute("borderId", "0"), new XAttribute("xfId", "0"), new XAttribute("applyFont", "1"), new XAttribute("applyFill", "1"))))));

                WriteZipXml(archive, "xl/worksheets/sheet1.xml", BuildWorksheetXml(quizRows, [24, 68]));
                WriteZipXml(archive, "xl/worksheets/sheet2.xml", BuildWorksheetXml(questionRows, [8, 20, 48, 44, 30, 44, 44]));
            }

            return ms.ToArray();
        }

        private static XDocument BuildWorksheetXml(IReadOnlyList<string[]> rows, double[] columnWidths)
        {
            var cols = new XElement(SpreadsheetNs + "cols");
            for (var i = 0; i < columnWidths.Length; i++)
            {
                cols.Add(new XElement(SpreadsheetNs + "col",
                    new XAttribute("min", i + 1),
                    new XAttribute("max", i + 1),
                    new XAttribute("width", columnWidths[i].ToString(CultureInfo.InvariantCulture)),
                    new XAttribute("customWidth", "1")));
            }

            var sheetData = new XElement(SpreadsheetNs + "sheetData");
            for (var r = 0; r < rows.Count; r++)
            {
                var rowNum = r + 1;
                var rowEl = new XElement(SpreadsheetNs + "row", new XAttribute("r", rowNum));
                var cells = rows[r];
                for (var c = 0; c < cells.Length; c++)
                {
                    var cellRef = $"{ColumnIndexToLetters(c)}{rowNum}";
                    var value = cells[c] ?? string.Empty;
                    var tEl = new XElement(SpreadsheetNs + "t", value);
                    if (value.Length > 0 && (char.IsWhiteSpace(value[0]) || char.IsWhiteSpace(value[^1])))
                    {
                        tEl.SetAttributeValue(XNamespace.Xml + "space", "preserve");
                    }

                    var cellEl = new XElement(SpreadsheetNs + "c",
                        new XAttribute("r", cellRef),
                        new XAttribute("t", "inlineStr"),
                        new XElement(SpreadsheetNs + "is", tEl));
                    if (r == 0)
                    {
                        cellEl.SetAttributeValue("s", "1");
                    }

                    rowEl.Add(cellEl);
                }

                sheetData.Add(rowEl);
            }

            return new XDocument(
                new XDeclaration("1.0", "UTF-8", "yes"),
                new XElement(SpreadsheetNs + "worksheet", cols, sheetData));
        }

        private static void WriteZipXml(ZipArchive archive, string entryPath, XDocument document)
        {
            var entry = archive.CreateEntry(entryPath, CompressionLevel.Optimal);
            using var stream = entry.Open();
            using var writer = XmlWriter.Create(stream, new XmlWriterSettings
            {
                Encoding = Utf8NoBom,
                Indent = false,
                OmitXmlDeclaration = false
            });
            document.Save(writer);
        }

        private static string ColumnIndexToLetters(int index)
        {
            var chars = new Stack<char>();
            var n = index + 1;
            while (n > 0)
            {
                n--;
                chars.Push((char)('A' + (n % 26)));
                n /= 26;
            }
            return new string(chars.ToArray());
        }

        // ── Parse & Validate Uploaded Files ─────────────────────────

        public async Task<QuizImportParseResponseDto> ParseFilesAsync(
            IReadOnlyList<IFormFile> files,
            CancellationToken cancellationToken = default)
        {
            var items = new List<ImportedQuizItemDto>();
            var errors = new List<ImportedFileErrorDto>();

            foreach (var file in files)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var fileName = Path.GetFileName(file.FileName ?? string.Empty);
                if (string.IsNullOrWhiteSpace(fileName))
                {
                    fileName = "unnamed";
                }

                var ext = Path.GetExtension(fileName).ToLowerInvariant();
                if (ext == ".xlsx" && !AllowXlsx)
                {
                    errors.Add(new ImportedFileErrorDto(
                        fileName,
                        "format_temporarily_locked",
                        "Định dạng .xlsx đang tạm khóa (sắp ra mắt). Hiện chỉ chấp nhận tệp .json hoặc .md."));
                    continue;
                }

                if (ext is not (".json" or ".md" or ".xlsx"))
                {
                    var allowedText = AllowXlsx ? ".json, .md hoặc .xlsx" : ".json hoặc .md";
                    errors.Add(new ImportedFileErrorDto(
                        fileName,
                        "unsupported_file_type",
                        $"Định dạng tệp không được hỗ trợ. Chỉ chấp nhận tệp {allowedText}."));
                    continue;
                }

                if (file.Length <= 0)
                {
                    errors.Add(new ImportedFileErrorDto(fileName, "empty_file", "Tệp đang rỗng, không có dữ liệu đề thi."));
                    continue;
                }

                if (file.Length > MaxFileBytes)
                {
                    errors.Add(new ImportedFileErrorDto(fileName, "file_too_large", "Tệp vượt quá dung lượng tối đa 2 MB."));
                    continue;
                }

                byte[] bytes;
                await using (var stream = file.OpenReadStream())
                using (var buffer = new MemoryStream((int)Math.Min(file.Length, MaxFileBytes)))
                {
                    await stream.CopyToAsync(buffer, cancellationToken);
                    bytes = buffer.ToArray();
                }

                if (bytes.Length == 0)
                {
                    errors.Add(new ImportedFileErrorDto(fileName, "empty_file", "Tệp đang rỗng, không có dữ liệu đề thi."));
                    continue;
                }

                if (bytes.Length > MaxFileBytes)
                {
                    errors.Add(new ImportedFileErrorDto(fileName, "file_too_large", "Tệp vượt quá dung lượng tối đa 2 MB."));
                    continue;
                }

                var format = ext[1..];
                var (parsedQuizzes, parseError) = format switch
                {
                    "json" => ParseJsonBytes(bytes),
                    "md" => ParseMarkdownBytes(bytes),
                    "xlsx" => ParseXlsxBytes(bytes),
                    _ => (null, new ImportedFileErrorDto(fileName, "unsupported_file_type", "Định dạng tệp không được hỗ trợ."))
                };

                if (parseError is not null)
                {
                    errors.Add(parseError with { FileName = fileName });
                    continue;
                }

                if (parsedQuizzes is null || parsedQuizzes.Count == 0)
                {
                    errors.Add(new ImportedFileErrorDto(fileName, "empty_content", "Không tìm thấy đề thi hợp lệ nào trong tệp."));
                    continue;
                }

                if (parsedQuizzes.Count > MaxQuizzesPerFile)
                {
                    errors.Add(new ImportedFileErrorDto(fileName, "too_many_quizzes", $"Mỗi tệp chỉ hỗ trợ tối đa {MaxQuizzesPerFile} đề thi."));
                    continue;
                }

                for (var i = 0; i < parsedQuizzes.Count; i++)
                {
                    var (normalized, fieldErrors) = QuizUpsertValidator.Validate(parsedQuizzes[i]);
                    if (normalized is null)
                    {
                        var label = parsedQuizzes.Count > 1 ? $"{fileName} (#{i + 1})" : fileName;
                        errors.Add(new ImportedFileErrorDto(
                            label,
                            "validation_failed",
                            "Dữ liệu đề thi trong tệp chưa hợp lệ.",
                            fieldErrors));
                        continue;
                    }

                    items.Add(new ImportedQuizItemDto(
                        fileName,
                        format,
                        i,
                        ToUpsertRequest(normalized)));
                }
            }

            return new QuizImportParseResponseDto(items, errors);
        }

        // ── Strict JSON Parser (backed by QuizImport.schema.json) ───

        private (List<QuizUpsertRequest>? Quizzes, ImportedFileErrorDto? Error) ParseJsonBytes(byte[] bytes)
        {
            if (!TryDecodeStrictUtf8(bytes, out var text))
            {
                return (null, new ImportedFileErrorDto(string.Empty, "invalid_json", "Tệp JSON không đúng mã hóa UTF-8 hợp lệ."));
            }

            JsonDocument doc;
            try
            {
                doc = JsonDocument.Parse(text, new JsonDocumentOptions
                {
                    AllowTrailingCommas = false,
                    CommentHandling = JsonCommentHandling.Disallow
                });
            }
            catch (JsonException)
            {
                return (null, new ImportedFileErrorDto(string.Empty, "invalid_json", "Cú pháp JSON không hợp lệ. Vui lòng kiểm tra lại cấu trúc tệp."));
            }

            using (doc)
            {
                var root = doc.RootElement;
                if (root.ValueKind is not (JsonValueKind.Object or JsonValueKind.Array))
                {
                    return (null, new ImportedFileErrorDto(
                        string.Empty,
                        "invalid_json",
                        "Tệp JSON phải là một đối tượng đề thi hoặc mảng đề thi theo đúng QuizImport.schema.json."));
                }

                var evaluation = _importSchema.Value.Evaluate(root, new EvaluationOptions
                {
                    OutputFormat = OutputFormat.List,
                    RequireFormatValidation = true
                });

                if (!evaluation.IsValid)
                {
                    var fieldErrors = ExtractSchemaFieldErrors(evaluation, root.ValueKind);
                    return (null, new ImportedFileErrorDto(
                        string.Empty,
                        "validation_failed",
                        "Tệp JSON không khớp với chuẩn QuizImport.schema.json.",
                        fieldErrors));
                }

                var result = new List<QuizUpsertRequest>();
                if (root.ValueKind == JsonValueKind.Object)
                {
                    var quiz = root.Deserialize<QuizUpsertRequest>(CamelJson);
                    if (quiz is not null)
                    {
                        result.Add(quiz);
                    }
                }
                else
                {
                    foreach (var item in root.EnumerateArray())
                    {
                        var quiz = item.Deserialize<QuizUpsertRequest>(CamelJson);
                        if (quiz is not null)
                        {
                            result.Add(quiz);
                        }
                    }
                }

                return (result, null);
            }
        }

        private static Dictionary<string, string[]> ExtractSchemaFieldErrors(EvaluationResults evaluation, JsonValueKind rootKind)
        {
            var expectedOneOfPrefix = rootKind == JsonValueKind.Object ? "/oneOf/0" : "/oneOf/1";
            var map = new Dictionary<string, List<string>>(StringComparer.Ordinal);

            var nodes = (evaluation.Details ?? []).Prepend(evaluation);
            foreach (var node in nodes)
            {
                if (node.Errors is not { Count: > 0 }) continue;
                var evalPath = node.EvaluationPath.ToString();
                if (InsideIfOrNot.IsMatch(evalPath)) continue;
                if (evalPath.StartsWith("/oneOf/", StringComparison.Ordinal)
                    && !evalPath.StartsWith(expectedOneOfPrefix, StringComparison.Ordinal))
                {
                    continue;
                }

                var field = FormatPointerAsField(node.InstanceLocation.ToString());
                foreach (var (keyword, message) in node.Errors)
                {
                    if (AggregateSchemaKeywords.Contains(keyword)) continue;
                    if (!map.TryGetValue(field, out var list))
                    {
                        map[field] = list = [];
                    }
                    var formatted = $"{message} [{keyword}]";
                    if (!list.Contains(formatted))
                    {
                        list.Add(formatted);
                    }
                }
            }

            if (map.Count == 0)
            {
                map["body"] = ["Tệp JSON không đúng chuẩn QuizImport.schema.json."];
            }

            return map.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray(), StringComparer.Ordinal);
        }

        private static string FormatPointerAsField(string pointer)
        {
            if (string.IsNullOrEmpty(pointer) || pointer == "/")
            {
                return "body";
            }

            var segments = pointer.TrimStart('/').Split('/');
            var sb = new StringBuilder();
            foreach (var segment in segments)
            {
                var decoded = segment.Replace("~1", "/").Replace("~0", "~");
                if (int.TryParse(decoded, NumberStyles.Integer, CultureInfo.InvariantCulture, out _))
                {
                    sb.Append('[').Append(decoded).Append(']');
                }
                else
                {
                    if (sb.Length > 0) sb.Append('.');
                    sb.Append(decoded);
                }
            }
            return sb.ToString();
        }

        // ── Strict Markdown Parser (exact standardized keys) ────────

        private static (List<QuizUpsertRequest>? Quizzes, ImportedFileErrorDto? Error) ParseMarkdownBytes(byte[] bytes)
        {
            if (!TryDecodeStrictUtf8(bytes, out var text) || text.Contains('\0'))
            {
                return (null, new ImportedFileErrorDto(string.Empty, "invalid_markdown", "Tệp Markdown không đúng mã hóa UTF-8 hợp lệ."));
            }

            var lines = text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
            var lineIndex = 0;
            while (lineIndex < lines.Length && string.IsNullOrWhiteSpace(lines[lineIndex]))
            {
                lineIndex++;
            }

            if (lineIndex >= lines.Length || lines[lineIndex].Trim() != "---")
            {
                return (null, new ImportedFileErrorDto(
                    string.Empty,
                    "invalid_markdown",
                    "Tệp Markdown phải bắt đầu bằng khối metadata nằm giữa hai dòng `---` theo đúng mẫu."));
            }

            lineIndex++;
            var meta = new Dictionary<string, string>(StringComparer.Ordinal);
            var closedFrontmatter = false;
            var fieldErrors = new Dictionary<string, List<string>>();

            void AddErr(string field, string msg)
            {
                if (!fieldErrors.TryGetValue(field, out var list))
                {
                    fieldErrors[field] = list = [];
                }
                list.Add(msg);
            }

            for (; lineIndex < lines.Length; lineIndex++)
            {
                var trimmed = lines[lineIndex].Trim();
                if (trimmed == "---")
                {
                    closedFrontmatter = true;
                    lineIndex++;
                    break;
                }

                if (string.IsNullOrEmpty(trimmed) || trimmed.StartsWith('#'))
                {
                    continue;
                }

                var kv = KeyValueLinePattern().Match(trimmed);
                if (!kv.Success)
                {
                    AddErr("frontmatter", $"Dòng metadata không đúng định dạng key: value (\"{trimmed}\").");
                    continue;
                }

                var rawKey = kv.Groups[1].Value.Trim();
                if (!AllowedMarkdownFrontmatterKeys.Contains(rawKey))
                {
                    AddErr("frontmatter", $"Trường metadata không hợp lệ theo chuẩn mẫu: \"{rawKey}\".");
                    continue;
                }

                meta[rawKey] = Unquote(kv.Groups[2].Value.Trim());
            }

            if (!closedFrontmatter)
            {
                return (null, new ImportedFileErrorDto(
                    string.Empty,
                    "invalid_markdown",
                    "Thiếu dòng `---` đóng khối metadata trong tệp Markdown."));
            }

            var questions = new List<QuizQuestionInput>();
            string? currentHeading = null;
            var currentBlockLines = new List<string>();

            void FlushQuestion()
            {
                if (currentHeading is null) return;
                var qIndex = questions.Count;
                questions.Add(ParseMarkdownQuestionBlock(currentHeading, currentBlockLines, qIndex, AddErr));
                currentHeading = null;
                currentBlockLines.Clear();
            }

            for (; lineIndex < lines.Length; lineIndex++)
            {
                var line = lines[lineIndex];
                var headingMatch = MarkdownQuestionHeadingPattern().Match(line.Trim());
                if (headingMatch.Success)
                {
                    FlushQuestion();
                    currentHeading = headingMatch.Groups[1].Value.Trim();
                    continue;
                }

                if (currentHeading is not null)
                {
                    currentBlockLines.Add(line);
                }
                else if (!string.IsNullOrWhiteSpace(line) && !line.TrimStart().StartsWith('#'))
                {
                    AddErr("body", $"Nội dung ngoài khối câu hỏi `## Question N`: \"{line.Trim()}\".");
                }
            }

            FlushQuestion();

            var quiz = BuildRequestFromStrictMetadataMap(meta, questions, AddErr);
            if (fieldErrors.Count > 0)
            {
                return (null, new ImportedFileErrorDto(
                    string.Empty,
                    "validation_failed",
                    "Dữ liệu trong tệp Markdown không hợp lệ.",
                    fieldErrors.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray())));
            }

            return ([quiz], null);
        }

        private static QuizQuestionInput ParseMarkdownQuestionBlock(
            string heading,
            List<string> lines,
            int index,
            Action<string, string> addErr)
        {
            string? id = null;
            var headingNumber = MarkdownHeadingNumberPattern().Match(heading);
            if (headingNumber.Success)
            {
                id = headingNumber.Groups[1].Value;
            }

            string? type = null;
            string? question = null;
            string? explanation = null;
            string? translation = null;
            List<string>? options = null;
            var checkedAnswers = new List<string>();
            List<string>? explicitAnswers = null;
            string? activeListField = null;

            foreach (var rawLine in lines)
            {
                var trimmed = rawLine.Trim();
                if (string.IsNullOrEmpty(trimmed))
                {
                    continue;
                }

                var checkboxMatch = MarkdownCheckboxItemPattern().Match(trimmed);
                if (checkboxMatch.Success && activeListField == "options")
                {
                    var isChecked = checkboxMatch.Groups[1].Value is "x" or "X";
                    var text = Unquote(checkboxMatch.Groups[2].Value.Trim());
                    options ??= [];
                    options.Add(text);
                    if (isChecked)
                    {
                        checkedAnswers.Add(text);
                    }
                    continue;
                }

                var bulletMatch = MarkdownBulletItemPattern().Match(trimmed);
                if (bulletMatch.Success && activeListField is "options" or "answer")
                {
                    var text = Unquote(bulletMatch.Groups[1].Value.Trim());
                    if (activeListField == "options")
                    {
                        options ??= [];
                        options.Add(text);
                    }
                    else
                    {
                        explicitAnswers ??= [];
                        explicitAnswers.Add(text);
                    }
                    continue;
                }

                var kv = KeyValueLinePattern().Match(trimmed);
                if (kv.Success)
                {
                    var key = kv.Groups[1].Value.Trim();
                    var val = Unquote(kv.Groups[2].Value.Trim());
                    activeListField = null;

                    switch (key)
                    {
                        case "id":
                            id = val;
                            break;
                        case "type":
                            type = val;
                            break;
                        case "question":
                            question = val;
                            break;
                        case "options":
                            options ??= [];
                            activeListField = "options";
                            if (!string.IsNullOrWhiteSpace(val))
                            {
                                options.AddRange(SplitPipeValues(val));
                            }
                            break;
                        case "answer":
                            explicitAnswers ??= [];
                            activeListField = "answer";
                            if (!string.IsNullOrWhiteSpace(val))
                            {
                                explicitAnswers.AddRange(SplitPipeValues(val));
                            }
                            break;
                        case "explanation":
                            explanation = val;
                            break;
                        case "translation":
                            translation = val;
                            break;
                        default:
                            addErr($"questions[{index}]", $"Trường không hợp lệ trong câu hỏi: \"{key}\".");
                            break;
                    }
                    continue;
                }

                addErr($"questions[{index}]", $"Dòng không hợp lệ trong câu hỏi: \"{trimmed}\".");
            }

            var finalAnswers = explicitAnswers is { Count: > 0 }
                ? explicitAnswers
                : checkedAnswers.Count > 0 ? checkedAnswers : null;

            if (string.Equals(type?.Trim(), Question.TypeTrueFalse, StringComparison.OrdinalIgnoreCase) && finalAnswers is not null)
            {
                finalAnswers = finalAnswers.Select(NormalizeTrueFalseAnswer).ToList();
            }

            return new QuizQuestionInput(
                id,
                type,
                question,
                options is { Count: > 0 } ? options : null,
                finalAnswers,
                explanation,
                translation);
        }

        // ── XLSX Parser (kept intact behind AllowXlsx flag) ─────────

        private static (List<QuizUpsertRequest>? Quizzes, ImportedFileErrorDto? Error) ParseXlsxBytes(byte[] bytes)
        {
            if (bytes.Length < 4 || bytes[0] != 0x50 || bytes[1] != 0x4B || bytes[2] != 0x03 || bytes[3] != 0x04)
            {
                return (null, new ImportedFileErrorDto(string.Empty, "invalid_xlsx", "Tệp .xlsx không hợp lệ hoặc bị hỏng."));
            }

            try
            {
                using var ms = new MemoryStream(bytes, writable: false);
                using var archive = new ZipArchive(ms, ZipArchiveMode.Read);

                var workbookDoc = ReadZipXml(archive, "xl/workbook.xml");
                var relsDoc = ReadZipXml(archive, "xl/_rels/workbook.xml.rels");
                if (workbookDoc is null || relsDoc is null)
                {
                    return (null, new ImportedFileErrorDto(string.Empty, "invalid_xlsx", "Tệp .xlsx thiếu cấu trúc workbook chuẩn."));
                }

                var relMap = relsDoc.Root?
                    .Elements(PackageRelNs + "Relationship")
                    .Where(e => e.Attribute("Id") is not null && e.Attribute("Target") is not null)
                    .ToDictionary(
                        e => e.Attribute("Id")!.Value,
                        e => NormalizeWorkbookTarget(e.Attribute("Target")!.Value),
                        StringComparer.Ordinal)
                    ?? new Dictionary<string, string>(StringComparer.Ordinal);

                var sheetPaths = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                var sheetsEl = workbookDoc.Root?.Element(SpreadsheetNs + "sheets");
                if (sheetsEl is not null)
                {
                    foreach (var sheetEl in sheetsEl.Elements(SpreadsheetNs + "sheet"))
                    {
                        var name = sheetEl.Attribute("name")?.Value?.Trim();
                        var relId = sheetEl.Attribute(OfficeRelNs + "id")?.Value;
                        if (!string.IsNullOrEmpty(name) && !string.IsNullOrEmpty(relId) && relMap.TryGetValue(relId, out var target))
                        {
                            sheetPaths[name] = target;
                        }
                    }
                }

                if (!sheetPaths.TryGetValue("Quiz", out var quizSheetPath) || !sheetPaths.TryGetValue("Questions", out var questionsSheetPath))
                {
                    return (null, new ImportedFileErrorDto(
                        string.Empty,
                        "invalid_xlsx",
                        "Tệp .xlsx cần có đủ 2 sheet tên \"Quiz\" và \"Questions\" theo đúng mẫu."));
                }

                var sharedStrings = ReadSharedStrings(archive);
                var quizSheetDoc = ReadZipXml(archive, quizSheetPath);
                var questionsSheetDoc = ReadZipXml(archive, questionsSheetPath);
                if (quizSheetDoc is null || questionsSheetDoc is null)
                {
                    return (null, new ImportedFileErrorDto(string.Empty, "invalid_xlsx", "Không đọc được nội dung sheet Quiz hoặc Questions trong tệp .xlsx."));
                }

                var fieldErrors = new Dictionary<string, List<string>>();
                void AddErr(string field, string msg)
                {
                    if (!fieldErrors.TryGetValue(field, out var list))
                    {
                        fieldErrors[field] = list = [];
                    }
                    list.Add(msg);
                }

                var quizRows = ReadWorksheetRows(quizSheetDoc, sharedStrings);
                var meta = new Dictionary<string, string>(StringComparer.Ordinal);
                for (var i = 0; i < quizRows.Count; i++)
                {
                    var row = quizRows[i];
                    var keyRaw = GetCell(row, 0).Trim();
                    var valueRaw = GetCell(row, 1).Trim();
                    if (string.IsNullOrEmpty(keyRaw) && string.IsNullOrEmpty(valueRaw))
                    {
                        continue;
                    }

                    if (i == 0 && string.Equals(keyRaw, "field", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    if (!AllowedMarkdownFrontmatterKeys.Contains(keyRaw))
                    {
                        AddErr("quiz_sheet", $"Sheet Quiz dòng {i + 1}: trường không hợp lệ \"{keyRaw}\".");
                        continue;
                    }

                    meta[keyRaw] = valueRaw;
                }

                var questionRows = ReadWorksheetRows(questionsSheetDoc, sharedStrings);
                if (questionRows.Count == 0)
                {
                    return (null, new ImportedFileErrorDto(string.Empty, "invalid_xlsx", "Sheet Questions đang trống."));
                }

                var headerRow = questionRows[0];
                var colMap = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
                foreach (var kv in headerRow)
                {
                    var colName = kv.Value.Trim();
                    if (!string.IsNullOrEmpty(colName))
                    {
                        colMap[colName] = kv.Key;
                    }
                }

                if (!colMap.ContainsKey("type") || !colMap.ContainsKey("question") || !colMap.ContainsKey("answer"))
                {
                    return (null, new ImportedFileErrorDto(
                        string.Empty,
                        "invalid_xlsx",
                        "Sheet Questions cần có các cột tiêu đề tối thiểu: type, question, answer (và id, options, explanation, translation theo mẫu)."));
                }

                string ReadCol(Dictionary<int, string> row, string name) =>
                    colMap.TryGetValue(name, out var colIndex) ? GetCell(row, colIndex).Trim() : string.Empty;

                var questions = new List<QuizQuestionInput>();
                for (var r = 1; r < questionRows.Count; r++)
                {
                    var row = questionRows[r];
                    if (row.Values.All(string.IsNullOrWhiteSpace))
                    {
                        continue;
                    }

                    var id = ReadCol(row, "id");
                    var type = ReadCol(row, "type");
                    var prompt = ReadCol(row, "question");
                    var optionsRaw = ReadCol(row, "options");
                    var answerRaw = ReadCol(row, "answer");
                    var explanation = ReadCol(row, "explanation");
                    var translation = ReadCol(row, "translation");

                    List<string>? options = string.IsNullOrWhiteSpace(optionsRaw) ? null : SplitPipeValues(optionsRaw);
                    List<string>? answers = string.IsNullOrWhiteSpace(answerRaw) ? null : SplitPipeValues(answerRaw);
                    if (string.Equals(type, Question.TypeTrueFalse, StringComparison.OrdinalIgnoreCase) && answers is not null)
                    {
                        answers = answers.Select(NormalizeTrueFalseAnswer).ToList();
                    }

                    questions.Add(new QuizQuestionInput(
                        string.IsNullOrWhiteSpace(id) ? null : id,
                        type,
                        prompt,
                        options,
                        answers,
                        explanation,
                        translation));
                }

                var quiz = BuildRequestFromStrictMetadataMap(meta, questions, AddErr);
                if (fieldErrors.Count > 0)
                {
                    return (null, new ImportedFileErrorDto(
                        string.Empty,
                        "validation_failed",
                        "Dữ liệu trong tệp .xlsx không hợp lệ.",
                        fieldErrors.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray())));
                }

                return ([quiz], null);
            }
            catch (InvalidDataException)
            {
                return (null, new ImportedFileErrorDto(string.Empty, "invalid_xlsx", "Tệp .xlsx không hợp lệ hoặc không thể giải nén."));
            }
            catch (XmlException)
            {
                return (null, new ImportedFileErrorDto(string.Empty, "invalid_xlsx", "Nội dung XML bên trong tệp .xlsx bị hỏng."));
            }
        }

        private static XDocument? ReadZipXml(ZipArchive archive, string entryPath)
        {
            var entry = archive.Entries.FirstOrDefault(e =>
                string.Equals(e.FullName.Replace('\\', '/').TrimStart('/'), entryPath.TrimStart('/'), StringComparison.OrdinalIgnoreCase));
            if (entry is null)
            {
                return null;
            }

            if (entry.Length > MaxXlsxUncompressedEntryBytes)
            {
                throw new InvalidDataException("XLSX entry exceeds maximum uncompressed size.");
            }

            using var stream = entry.Open();
            using var reader = XmlReader.Create(stream, SafeXmlSettings);
            return XDocument.Load(reader);
        }

        private static string NormalizeWorkbookTarget(string target)
        {
            var cleaned = target.Replace('\\', '/').Trim();
            if (cleaned.StartsWith('/'))
            {
                return cleaned.TrimStart('/');
            }

            if (cleaned.StartsWith("xl/", StringComparison.OrdinalIgnoreCase))
            {
                return cleaned;
            }

            return "xl/" + cleaned.TrimStart('/');
        }

        private static List<string> ReadSharedStrings(ZipArchive archive)
        {
            var doc = ReadZipXml(archive, "xl/sharedStrings.xml");
            if (doc?.Root is null)
            {
                return [];
            }

            var list = new List<string>();
            foreach (var si in doc.Root.Elements(SpreadsheetNs + "si"))
            {
                var sb = new StringBuilder();
                foreach (var t in si.Descendants(SpreadsheetNs + "t"))
                {
                    sb.Append(t.Value);
                }
                list.Add(sb.ToString());
            }
            return list;
        }

        private static List<Dictionary<int, string>> ReadWorksheetRows(XDocument sheetDoc, List<string> sharedStrings)
        {
            var rows = new List<Dictionary<int, string>>();
            var sheetData = sheetDoc.Root?.Element(SpreadsheetNs + "sheetData");
            if (sheetData is null)
            {
                return rows;
            }

            foreach (var rowEl in sheetData.Elements(SpreadsheetNs + "row"))
            {
                var row = new Dictionary<int, string>();
                var fallbackCol = 0;
                foreach (var cellEl in rowEl.Elements(SpreadsheetNs + "c"))
                {
                    var cellRef = cellEl.Attribute("r")?.Value;
                    var colIndex = TryParseColumnIndex(cellRef, out var parsedCol) ? parsedCol : fallbackCol;
                    fallbackCol = colIndex + 1;

                    var cellType = cellEl.Attribute("t")?.Value;
                    var value = ReadCellValue(cellEl, cellType, sharedStrings);
                    row[colIndex] = value;
                }

                if (row.Count > 0)
                {
                    rows.Add(row);
                }
            }

            return rows;
        }

        private static string ReadCellValue(XElement cellEl, string? cellType, List<string> sharedStrings)
        {
            if (string.Equals(cellType, "inlineStr", StringComparison.OrdinalIgnoreCase))
            {
                var sb = new StringBuilder();
                foreach (var t in cellEl.Descendants(SpreadsheetNs + "t"))
                {
                    sb.Append(t.Value);
                }
                return sb.ToString();
            }

            var raw = cellEl.Element(SpreadsheetNs + "v")?.Value ?? string.Empty;
            if (string.Equals(cellType, "s", StringComparison.OrdinalIgnoreCase))
            {
                return int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var idx)
                    && idx >= 0 && idx < sharedStrings.Count
                    ? sharedStrings[idx]
                    : string.Empty;
            }

            if (string.Equals(cellType, "b", StringComparison.OrdinalIgnoreCase))
            {
                return raw == "1" ? "true" : "false";
            }

            return raw;
        }

        private static bool TryParseColumnIndex(string? cellRef, out int colIndex)
        {
            colIndex = 0;
            if (string.IsNullOrWhiteSpace(cellRef))
            {
                return false;
            }

            var match = CellReferencePattern().Match(cellRef.Trim());
            if (!match.Success)
            {
                return false;
            }

            var letters = match.Groups[1].Value.ToUpperInvariant();
            var value = 0;
            foreach (var ch in letters)
            {
                value = value * 26 + (ch - 'A' + 1);
            }
            colIndex = value - 1;
            return colIndex >= 0;
        }

        private static string GetCell(Dictionary<int, string> row, int colIndex) =>
            row.TryGetValue(colIndex, out var value) ? value : string.Empty;

        // ── Shared Metadata & Helpers ───────────────────────────────

        private static QuizUpsertRequest BuildRequestFromStrictMetadataMap(
            Dictionary<string, string> meta,
            List<QuizQuestionInput> questions,
            Action<string, string> addErr)
        {
            string? GetText(string key) =>
                meta.TryGetValue(key, out var val) && !string.IsNullOrWhiteSpace(val) ? val : null;

            int? GetInt(string field)
            {
                var raw = GetText(field);
                if (raw is null) return null;
                if (int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed))
                {
                    return parsed;
                }
                addErr(field, $"Trường {field} phải là số nguyên.");
                return null;
            }

            bool? GetBool(string field)
            {
                var raw = GetText(field);
                if (raw is null) return null;
                if (string.Equals(raw, "true", StringComparison.OrdinalIgnoreCase)) return true;
                if (string.Equals(raw, "false", StringComparison.OrdinalIgnoreCase)) return false;
                addErr(field, $"Trường {field} phải là true hoặc false.");
                return null;
            }

            return new QuizUpsertRequest(
                Title: GetText("title"),
                Description: GetText("description"),
                Slug: GetText("slug"),
                Category: GetText("category"),
                Topic: GetText("topic"),
                CefrLevel: GetText("cefrLevel"),
                Visibility: GetText("visibility"),
                TimeLimitSeconds: GetInt("timeLimitSeconds"),
                PassScore: GetInt("passScore"),
                ShuffleQuestions: GetBool("shuffleQuestions"),
                ShuffleAnswers: GetBool("shuffleAnswers"),
                ShowResultsImmediately: GetBool("showResultsImmediately"),
                AllowRetake: GetBool("allowRetake"),
                ShowExplanations: GetBool("showExplanations"),
                IsPublished: GetBool("isPublished"),
                Questions: questions);
        }

        private static QuizUpsertRequest ToUpsertRequest(NormalizedQuiz normalized) => new(
            Title: normalized.Title,
            Description: normalized.Description,
            Slug: normalized.Slug,
            Category: normalized.Category,
            Topic: normalized.Topic,
            CefrLevel: normalized.CefrLevel,
            Visibility: normalized.Visibility,
            TimeLimitSeconds: normalized.TimeLimitSeconds,
            PassScore: normalized.PassScore,
            ShuffleQuestions: normalized.ShuffleQuestions,
            ShuffleAnswers: normalized.ShuffleAnswers,
            ShowResultsImmediately: normalized.ShowResultsImmediately,
            AllowRetake: normalized.AllowRetake,
            ShowExplanations: normalized.ShowExplanations,
            IsPublished: normalized.IsPublished,
            Questions: normalized.Questions
                .Select(q => new QuizQuestionInput(
                    q.Key,
                    q.Type,
                    q.Prompt,
                    q.Options,
                    q.Answers,
                    q.Explanation,
                    q.Translation))
                .ToList());

        private static bool TryDecodeStrictUtf8(byte[] bytes, out string text)
        {
            var span = bytes.AsSpan();
            if (span.Length >= 3 && span[0] == 0xEF && span[1] == 0xBB && span[2] == 0xBF)
            {
                span = span[3..];
            }

            try
            {
                text = StrictUtf8.GetString(span);
                return true;
            }
            catch (DecoderFallbackException)
            {
                text = string.Empty;
                return false;
            }
        }

        private static string Unquote(string value)
        {
            if (value.Length >= 2)
            {
                var quote = value[0];
                if ((quote == '"' || quote == '\'') && value[^1] == quote)
                {
                    var inner = value[1..^1];
                    if (!inner.Contains(quote))
                    {
                        return inner;
                    }
                }
            }
            return value;
        }

        private static List<string> SplitPipeValues(string raw) =>
            raw.Split('|', StringSplitOptions.TrimEntries)
                .Where(item => !string.IsNullOrEmpty(item))
                .ToList();

        private static string NormalizeTrueFalseAnswer(string value)
        {
            var trimmed = value.Trim();
            if (string.Equals(trimmed, "true", StringComparison.OrdinalIgnoreCase)) return "true";
            if (string.Equals(trimmed, "false", StringComparison.OrdinalIgnoreCase)) return "false";
            return trimmed;
        }

        private static string BoolText(bool value) => value ? "true" : "false";
    }
}
